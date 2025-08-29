/**
 * @file responseGeneratorService.ts
 * Optimized response generation service for Liora with Claude 3.7 Sonnet integration
 * Seamlessly combines knowledge gathering results with extended thinking and parallel tool calls
 */

import logger from '../../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import { Message as MessageModel } from '../../models/message.model';
import {
	MessageStatus,
	MessagePhase,
	KnowledgeSource,
} from '../../models/message.model';
import { Chat } from '../../models/chat.model';
import { getActionTools, getAllTools } from './tools/definitions';
import { claudeService } from './claudeService';
import { estimateTokensForMessages, getContextWindowTokens, getTriggerPct, getTargetPct } from './tokenUtils';
import { summarizeConversationHead } from './contextSummarizerService';
import { openaiService } from './openai/OpenAIService';
import { ClientDetails } from '../client/types';
import { IntentClassification } from './intentClassificationService';
import websocketService from '../websocketService';
import streamingService from '../streamingService';
import handleToolCalls from './tools/handlers'; // Central handler for parallel tool calls
import { WebSearchBatchResult } from '../../models/message.model'; // Import the specific type
import conversationMemoryService, {
	RetrievalMemory,
} from './memory/conversationMemoryService'; // NEW IMPORT

// Import types
import {
	MessageAttachment,
	AIResponse,
	ThreadResponse,
	ChatCompletionMessageParam,
	StreamingOptions,
	ClaudeToolCall,
	ThinkingProgress,
	ToolResult,
} from './types';
import { Location, PropertyDetail } from '../property/types';
import { LIORA_SYSTEM_PROMPT } from './expertPromptService';
import homeSaveService from '../homeSaveService';
import { Client } from '../../models/client.model';

// Define interfaces for the input results locally if not imported
interface KnowledgeResult {
	gatheredKnowledge: string;
	knowledgeSources: KnowledgeSource[];
	toolResults: ToolResult[]; // Results from the KG phase
	knowledgeSummary: string;
	maxIterationsReached?: boolean; // Flag to indicate if max iterations was reached
}
interface HomeResult {
	properties: PropertyDetail[];
	toolResults: ToolResult[]; // Results from the HG phase
	error?: string;
	maxIterationsReached?: boolean; // Flag to indicate if max iterations was reached
	continueMessage?: string; // Message to show user about continuing
}

interface StructuredResults {
	properties?: PropertyDetail[];
	webSearches?: WebSearchBatchResult[];
	marketStats?: { location: Location; stats: any }[]; // Add if marketStats structure is defined and returned
	// Add other structured types as needed
}

/**
 * Enhanced response generation with extended thinking, knowledge integration, and parallel tool calls
 */
export class responseGeneratorService {
	// Claude context limit for generation
	private claudeContextLimit: number = 180000; // Adjusted context limit
	private memoryService: typeof conversationMemoryService; // NEW PROPERTY
	
	// CANCELLATION SUPPORT: Track active requests for cancellation
	private activeRequests = new Map<string, {
		messageId: string;
		cancelled: boolean;
		startTime: number;
	}>();

	// Helper: Check and throw on cancellation to unwind quickly
	private assertNotCancelled(requestId: string) {
		if (this.isRequestCancelled(requestId)) {
			throw new Error('REQUEST_CANCELLED');
		}
	}

	constructor() {
		logger.info('Enhanced Response Generator Service initialized');
		this.memoryService = conversationMemoryService;
	}

	/**
	 * Cancel an active request
	 */
	async cancelRequest(messageId: string): Promise<boolean> {
		try {
			// Find the request by messageId
			for (const [requestId, requestData] of this.activeRequests.entries()) {
				if (requestData.messageId === messageId) {
					requestData.cancelled = true;
					logger.info(`[RESPONSE_GEN] Cancelled request ${requestId} for message ${messageId}`);
					return true;
				}
			}
			logger.warn(`[RESPONSE_GEN] No active request found for message ${messageId} to cancel`);
			return false;
		} catch (error) {
			logger.error(`[RESPONSE_GEN] Error cancelling request for message ${messageId}: ${error}`);
			return false;
		}
	}

	/**
	 * Check if a request has been cancelled
	 */
	private isRequestCancelled(requestId: string): boolean {
		const requestData = this.activeRequests.get(requestId);
		return requestData?.cancelled || false;
	}

	/**
	 * Clean up request tracking
	 */
	private cleanupRequest(requestId: string): void {
		this.activeRequests.delete(requestId);
	}

	/**
	 * Generate an optimized response using Claude 3.7 Sonnet with extended thinking,
	 * parallel tool calls, and seamless knowledge integration
	 *
	 * @param systemMessage System prompt for Claude
	 * @param messages Conversation history and user messages
	 * @param attachments Message attachments for context
	 * @param userQuery The user's original query
	 * @param streamingCallbacks Streaming callbacks for updates
	 * @param threadId The thread ID
	 * @param intentData Intent classification information
	 * @param clientDetails Optional client profile information
	 * @param messageId The current message ID
	 * @returns A structured response with text and tools/UI commands
	 */
	async generateClaudeResponseWithThinking(
		expertPrompt: string,
		messages: any[],
		attachments: MessageAttachment[] = [],
		userQuery: string,
		streamingCallbacks: StreamingOptions = {},
		threadId = '',
		intentData?: IntentClassification,
		clientDetails?: ClientDetails | null,
		messageId?: string, // CRITICAL: Must be provided for property saves to work
		knowledgeResult?: KnowledgeResult,
		homeResult?: HomeResult,
		requestId?: string, // Accept requestId parameter for stream tracking
		userId?: string, // Add userId parameter for rate limiting and tracking
	): Promise<ThreadResponse> {
		const finalRequestId = requestId || uuidv4().substring(0, 8); // Use provided requestId or generate new one
		const startTime = Date.now();
		const provider = (process.env.AI_PROVIDER || 'openai').toLowerCase();
		const selectedModel = provider === 'openai'
			? (process.env.OPENAI_MODEL || 'gpt-5')
			: (process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514');
		
		// Log provider/model being used for this response generation
		logger.info(`[${finalRequestId}] Generating AI response (provider=${provider}, model=${selectedModel}) at ${new Date().toISOString()}`);
		logger.info(
			`[${finalRequestId}] DEBUG: messageId parameter: ${messageId} (type: ${typeof messageId})`,
		);

		// CANCELLATION SUPPORT: Track this request
		if (messageId) {
			this.activeRequests.set(finalRequestId, {
				messageId,
				cancelled: false,
				startTime: Date.now(),
			});
		}

		// LONG-TERM BRAIN - MEMORY RETRIEVAL ---
		// Defer memory retrieval until after stream starts to reduce TTFT.
		let retrievedMemories: RetrievalMemory[] = [];
		const shouldDeferMemory = (process.env.DEFER_MEMORY_RETRIEVAL || 'true').toLowerCase() !== 'false';
		if (!shouldDeferMemory && threadId && userQuery) {
			retrievedMemories = await this.memoryService.retrieveRelevantMemories(threadId, userQuery);
		}

		// Declare variables outside try block so they're accessible in catch block
		const chatId = threadId; // For socket updates
		let gatheredKnowledge = knowledgeResult?.gatheredKnowledge || '';
		let knowledgeSources: KnowledgeSource[] =
			knowledgeResult?.knowledgeSources || [];
		const thinkingTokens = 0;

		// Initialize response tracking for the multi-turn loop
		const finalText = '';
		const currentMessages = [...messages]; // Copy initial messages array
		const toolCallsIterations = 0;
		const MAX_TOOL_ITERATIONS = 5; // Safety limit to prevent infinite loops

		// Initialize variables that need to be accessible in catch block
		let lastResponseText = ''; // Stores the text from the latest iteration
		const allToolResults: ToolResult[] = [];
		let finalUiControlCommands: any[] | null = null;

		let allSavedHomeIds: string[] = [];
		const aggregatedProperties: PropertyDetail[] = [];
		const aggregatedWebSearches: WebSearchBatchResult[] = [];

		try {

			// PHASE 1: Check if knowledge gathering has been completed
			if (messageId) {
				logger.info(
					`[${finalRequestId}] Checking knowledge gathering status for message ${messageId}`,
				);

				const knowledgeComplete =
					await streamingService.waitForKnowledgeCompletion(
						messageId,
					);

				if (knowledgeComplete) {
					logger.info(
						`[${finalRequestId}] Knowledge gathering complete for message ${messageId}`,
					);

					const knowledgeData =
						await streamingService.getGatheredKnowledge(messageId);
					gatheredKnowledge = knowledgeData.gatheredKnowledge;
					knowledgeSources = knowledgeData.knowledgeSources;

					logger.info(
						`[${requestId}] Retrieved ${gatheredKnowledge.length} chars of knowledge with ${knowledgeSources.length} sources`,
					);
				} else {
					logger.warn(
						`[${requestId}] Knowledge gathering did not complete for message ${messageId}`,
					);
				}
			}

			// PHASE 2: Determine if extended thinking should be used for this query

			const homeProperties = homeResult?.properties || [];
			const homeSearchError = homeResult?.error || '';

			const shouldUseThinking = this.shouldUseExtendedThinking(
				userQuery,
				intentData,
				gatheredKnowledge,
				homeProperties, // Pass properties to decision logic
			);
			let thinkingUsed = shouldUseThinking;

			// HARD DISABLE: Turn off extended thinking for OpenAI GPT-5 implementation
			// This prevents repeated planning loops and any interleaved reasoning emissions
			// that could interfere with tool-call placement during streaming.
			if ((process.env.AI_PROVIDER || 'openai').toLowerCase() === 'openai') {
				thinkingUsed = false;
			}
			let thinkingBudget = 0;

			// *** Determine Initial Phase ***
			const initialApiPhase = thinkingUsed
				? MessagePhase.THINKING
				: MessagePhase.RESPONSE;
			logger.info(
				`[${requestId}] Setting initial API phase for callbacks: ${initialApiPhase}`,
			);

			// *** Create Callbacks with Correct Initial Phase ***
			// Note: The callbacks created here might be overridden by iterationStreamingOptions later,
			// but setting the initial phase correctly might help context.
			// It might be better to pass the phase directly to streamMessage if possible.
			// Let's assume claudeService doesn't use a phase from StreamingOptions directly,
			// but relies on streamingService's internal state.
			// So, let's update streamingService's state *before* the first call.
			if (messageId) {
				const stream = streamingService.activeStreams.get(messageId);
				if (stream) {
					stream.phase = initialApiPhase;
					stream.status = thinkingUsed
						? MessageStatus.THINKING
						: MessageStatus.STREAMING; // Set appropriate initial status
					streamingService.activeStreams.set(messageId, stream);
					logger.info(
						`[${requestId}] Updated stream cache phase to ${initialApiPhase} before first API call.`,
					);
				} else {
					logger.warn(
						`[${requestId}] Could not find stream cache for ${messageId} to set initial phase.`,
					);
				}

				// Do not emit synthetic thinking bumps; rely on official reasoning events only
			}

            let thinkingContentBuffer = ''; // Initialize buffer
			let thinkingSignatureBuffer: string | null = null; // Buffer for the signature

            // GPT-5 reasoning: enable only when our heuristic says it's useful
            if (provider === 'openai') {
                // Do not force-enable; rely on shouldUseExtendedThinking heuristic
            }

            if (thinkingUsed) {
                const maxThinking = parseInt(process.env.GPT5_THINKING_MAX_TOKENS || '6000', 10);
                const computed = this.calculateOptimalThinkingBudget(
                    userQuery,
                    intentData,
                    gatheredKnowledge,
                    homeProperties, // Pass properties to budget calculation
                );
                thinkingBudget = Math.min(maxThinking, computed);
                logger.info(
                    `[${requestId}] Extended thinking enabled with budget: ${thinkingBudget} tokens (cap=${maxThinking})`,
                );
                // DB/WS updates for thinking start are handled within claudeService now
            }

			// PHASE 3: Enhance system message with knowledge and thinking guidance
			const staticSystemPrompt = LIORA_SYSTEM_PROMPT;
			logger.debug(`[${requestId}] Using static system prompt.`);

			// const enhancedSystemMessage = this.enhanceSystemMessageWithContext(
			// 	baseSystemPrompt, // Start with a base prompt
			// 	expertPrompt, // Add the dynamic expert prompt/task
			// 	gatheredKnowledge,
			// 	knowledgeSources,
			// 	homeProperties, // Pass properties
			// 	homeSearchError, // Pass search error
			// 	thinkingUsed,
			// 	intentData,
			// );

			const currentMessagesCopy = [...messages]; // Work on a copy

			// If memory retrieval is deferred, kick it off in background and inject if it returns quickly
			if (shouldDeferMemory && threadId && userQuery) {
				try {
					// Fire-and-forget; we won't await here
					this.memoryService.retrieveRelevantMemories(threadId, userQuery, 3)
						.then((mems) => {
							if (Array.isArray(mems) && mems.length > 0) {
								try {
									// Inject into active stream cache so later chunks can reference
									// We avoid modifying currentMessagesCopy post-stream start; rely on model context going forward
								logger.info(`[${requestId}] (Deferred) Retrieved ${mems.length} long-term memories`);
							} catch (injectErr: any) {
								const msg = (injectErr && (injectErr as any).message) ? (injectErr as any).message : String(injectErr);
								logger.debug(`[${requestId}] Deferred memory injection skipped: ${msg}`);
							}
							}
						})
						.catch((err) => logger.warn(`[${requestId}] Deferred memory retrieval failed: ${err?.message || err}`));
				} catch (e) {
					logger.warn(`[${requestId}] Failed to start deferred memory retrieval: ${e}`);
				}
			}

			// INJECT LONG-TERM MEMORY CONTEXT ---
			if (retrievedMemories.length > 0) {
				const memoryContextBlock = {
					role: 'user', // Use 'user' role for context injection as it's very effective
					content: [
						{
							type: 'text',
							text: `<contextual_memory>
			Here is a summary of relevant information from earlier in our conversation. Use this to inform your response, avoid asking repeated questions, and maintain continuity.
			
			[RELEVANT PAST DISCUSSIONS]:
			${retrievedMemories.map((mem) => `- (Previously) ${mem.summary}`).join('\n')}
			</contextual_memory>`,
						},
					],
				};
				// Insert the memory context right before the latest user message
				currentMessagesCopy.splice(
					messages.length - 1,
					0,
					memoryContextBlock,
				);
				logger.info(
					`[${requestId}] Injected ${retrievedMemories.length} long-term memories into context.`,
				);
			}

			const lastUserMessageIndex = currentMessagesCopy.length - 1;

			if (
				lastUserMessageIndex >= 0 &&
				currentMessagesCopy[lastUserMessageIndex].role === 'user'
			) {
				const originalUserContent =
					currentMessagesCopy[lastUserMessageIndex].content;

				// Ensure original content is an array (Anthropic prefers array format)
				let originalContentBlocks: any[] = [];
				if (typeof originalUserContent === 'string') {
					if (originalUserContent.trim()) {
						originalContentBlocks.push({
							type: 'text',
							text: originalUserContent,
						});
					}
				} else if (Array.isArray(originalUserContent)) {
					originalContentBlocks = originalUserContent;
				}

				// Minimal file handling guidance - let Claude 4's natural behavior handle domain context
				let fileHandlingGuidance = '';
				if (attachments && attachments.length > 0) {
					fileHandlingGuidance = `

<file_context>
CRITICAL: ${attachments.length} file(s) attached to this message with all content already processed and available below. 
STRICTLY USE THE ATTACHED FILE CONTENT DIRECTLY - DO NOT use user_documents or user_documents_search tools for these files.
User-docs tools are ONLY for searching your broader document database when you need additional context beyond these attached files.
</file_context>

`;
				}

				// Create the new content array for the last user message
				const newUserContentBlocks: any[] = [
					// a) Prepend the expert prompt with file handling guidance
					{ type: 'text', text: expertPrompt + fileHandlingGuidance },
					// b) Append the original user text/attachment blocks
					...originalContentBlocks,
				];

				// Update the last message's content
				currentMessagesCopy[lastUserMessageIndex].content =
					newUserContentBlocks;
				logger.info(
					`[${requestId}] Prepended expert prompt to the last user message content.`,
				);

				// Log structure for verification
				const contentStructure = Array.isArray(newUserContentBlocks)
					? newUserContentBlocks.map((c: any) => c.type).join(', ')
					: typeof newUserContentBlocks;
				logger.debug(
					`[${requestId}] Updated last message content structure: [${contentStructure}]`,
				);
			} else {
				logger.error(
					`[${requestId}] CRITICAL: Could not find the last user message in the provided history to inject expert prompt. History length: ${messages.length}. Last message role: ${messages[lastUserMessageIndex]?.role}. Aborting.`,
				);
				throw new Error(
					'Internal error: Invalid message structure for response generation.',
				);
			}

			// log the updated messages
			logger.info(
				`[${requestId}] UPDATED messages: ${JSON.stringify(currentMessagesCopy, null, 2)}`,
			);
			// Expert Prompt
			logger.info(`[${requestId}] EXPERT Prompt: ${expertPrompt}`);

			// PHASE 4: Prepare tools for response generation - ALL TOOLS ALWAYS AVAILABLE
			// IMPORTANT: Always provide ALL tools to AI for maximum flexibility
			// AI may need to fetch additional documents based on attached content
			const allTools = getAllTools();
			const claudeToolsAll = claudeService.convertToolsToClaudeFormat(allTools);
			const claudeTools = claudeToolsAll;
			
			if (process.env.RE_ENABLE_TOOL_GATING === 'true') {
				logger.warn(`[${requestId}] RE_ENABLE_TOOL_GATING flag is ON — All tools still provided for AI flexibility.`);
			}
			
			// Log attachment context for AI guidance (prompting-based, not tool filtering)
			if (attachments && attachments.length > 0) {
				logger.info(`[${requestId}] Files attached (${attachments.length}): All ${allTools.length} tools available. AI guided via prompting to use attachments first, then tools for additional context as needed.`);
			} else {
				logger.info(`[${requestId}] No attachments: All ${allTools.length} tools available for comprehensive AI capabilities.`);
			}
			
			logger.info(`[${requestId}] Tool exposure: ${claudeToolsAll.length} tools (all tools always available for AI flexibility)`);
			const prunedTools = claudeTools; // maintain variable name for downstream usage

			// PHASE 5: Setup API parameters for response with appropriate thinking configuration
			// In responseGenerator.ts
			const apiParams: any = {
				model: process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514', // Updated
				max_tokens: parseInt(
					process.env.CLAUDE_MAX_TOKENS || '64000',
					10,
				), // Increased from 50000
				messages: currentMessagesCopy,
				system: staticSystemPrompt,
				// temperature: Do not set explicitly; sanitizer will enforce rules
				tools: prunedTools.length > 0 ? prunedTools : undefined,
			};

			// Prepare OpenAI parameters (normalized in service)
			const openaiParams: any = {
				model: process.env.OPENAI_MODEL || 'gpt-5',
				max_tokens: parseInt(process.env.OPENAI_MAX_TOKENS || '8000', 10),
				messages: currentMessagesCopy,
				system: staticSystemPrompt,
				tools: prunedTools.length > 0 ? prunedTools : undefined,
			};
			// Inject a plan-ack + Markdown formatting hint for OpenAI path
			try {
				if (Array.isArray(openaiParams.messages)) {
					openaiParams.messages.unshift({
						role: 'system',
						content: 'Before launching tool calls, briefly acknowledge the request and state a one-sentence plan exactly once; then proceed. Afterwards, avoid repeating prefaces and focus on tool results and a final answer. Format assistant text in Markdown (GFM).'
					});
					// Enforce a soft cap on per-iteration tool calls for GPT-5 to avoid storms
					openaiParams.messages.unshift({
						role: 'system',
						content: 'When deciding to use tools, keep each iteration to at most six tool calls. If more are needed, group logically and continue in subsequent iterations rather than launching too many at once.'
					});
				}
			} catch (e) {
				logger.debug(`[${requestId}] Skipped adding plan-ack hint: ${e instanceof Error ? e.message : String(e)}`);
			}

			// Add extended thinking parameters if enabled with correct format
			if (thinkingUsed) {
				apiParams.thinking = {
					type: 'enabled',
					budget_tokens: this.calculateOptimalThinkingBudget(
						userQuery,
						intentData,
						gatheredKnowledge,
					),
				};
			}

			// Add parallel tool use encouragement in system message for appropriate queries (If Needed for Action Tools)
			// if (claudeTools.length > 0 && this.isQueryLikelyToNeedMultipleTools(userQuery, intentData)) {
			// 	apiParams.system = this.addParallelToolInstructions(apiParams.system);
			// 	logger.info(`[${requestId}] Added parallel tool instructions to system message`);
			// }

			logger.info(`[${requestId}] Starting iterative response generation (provider=${provider}, model=${selectedModel}) with ${claudeTools.length} tools, ${thinkingUsed ? 'with' : 'without'} thinking, knowledge: ${gatheredKnowledge.length > 0}`);

			const currentMessagesForTools = [...messages]; // Use a mutable copy for the loop
			let toolChainIteration = 0;
			const MAX_TOOL_CHAIN_ITERATIONS = 10; // Keep full functionality for agentic system
			// Limits can be configured via env if desired; do not force defaults here to allow unlimited per-iteration when unset
			// (TOOL_CALLS_PER_ITER_LIMIT, TOOL_ITERATION_TIMEOUT_MS)
			const MAX_TOTAL_TOOL_CALLS: number = Number(process.env.TOTAL_TOOL_CALLS_CAP || '30');
			const CALLS_PER_ITER_LIMIT: number = Number(process.env.TOOL_CALLS_PER_ITER_LIMIT || '5');
			let totalToolCallsPlanned: number = 0;
			let shouldContinueToolChain = true;
			// Variables moved outside try block for catch block access

			while (
				shouldContinueToolChain &&
				toolChainIteration < MAX_TOOL_CHAIN_ITERATIONS
			) {
				// Hard gate: stop immediately if cancelled
				this.assertNotCancelled(finalRequestId);
				// CANCELLATION CHECK: Stop processing if request was cancelled
				if (this.isRequestCancelled(finalRequestId)) {
					logger.info(`[${finalRequestId}] Request cancelled, stopping tool chain at iteration ${toolChainIteration}`);
					break;
				}

				toolChainIteration++;
				if (toolChainIteration > MAX_TOOL_CHAIN_ITERATIONS) {
					logger.warn(`[${requestId}] Iteration cap exceeded (>${MAX_TOOL_CHAIN_ITERATIONS}). Breaking out defensively.`);
					break;
				}
				if (toolChainIteration > MAX_TOOL_CHAIN_ITERATIONS) {
					logger.warn(
						`[${requestId}] Iteration cap exceeded (>${MAX_TOOL_CHAIN_ITERATIONS}). Breaking out defensively.`,
					);
					break;
				}
				logger.info(
					`[${requestId}] Starting tool chain iteration #${toolChainIteration} (max: ${MAX_TOOL_CHAIN_ITERATIONS})`,
				);

				// Variables to capture results from this iteration's stream
				let currentIterationText = '';
				let currentIterationToolCalls: ClaudeToolCall[] = [];
				let currentIterationError: Error | null = null;

				// Create a promise that the iteration's onComplete/onError will resolve/reject
				const iterationStreamCompleted = new Promise<void>(
					(resolve, reject) => {
						// Define streaming options specific to THIS iteration
                        const iterationStreamingOptions: StreamingOptions = {
							// Pass through base handlers, but override onComplete/onError
							...streamingCallbacks, // Pass original onStart, onChunk etc.

                            // Pass through official OpenAI reasoning; no synthetic heartbeats
                            enableExtendedThinking: thinkingUsed,
                            thinkingBudget: thinkingBudget,
                            enableInterleavedThinking: false,
                            // Dynamically modulate reasoning effort similar to Claude Sonnet
                            reasoningEffort: (() => {
                                if (!thinkingUsed) return 'low';
                                if ((thinkingBudget || 0) > 1024) return 'high';
                                if ((thinkingBudget || 0) > 256) return 'medium';
                                return 'low';
                            })(),

							// --- CRITICAL OVERRIDE: onComplete ---
							onComplete: (fullMsg) => {
								try {
									logger.info(
										`[${requestId}] API Stream onComplete for Iteration #${toolChainIteration}`,
									);
									// Extract text and tool calls from this iteration's response
									if (typeof fullMsg === 'string') {
										currentIterationText = fullMsg;
									} else if (
										Array.isArray((fullMsg as any).content)
									) {
										currentIterationText =
											claudeService.extractTextContent(
												(fullMsg as any).content,
											);
										currentIterationToolCalls =
											claudeService.extractToolCalls(
												(fullMsg as any).content,
											);
										const thinkingChunk =
											claudeService.extractThinkingContent(
												(fullMsg as any).content,
											);
										if (thinkingChunk)
											thinkingContentBuffer +=
												thinkingChunk; // Append thinking
									} else {
										currentIterationText = String(fullMsg);
									}
									// DO NOT call streamingService.completeStream here
									resolve(); // Signal this iteration's stream finished
								} catch (completionError) {
									logger.error(
										`[${requestId}] Error in onComplete handler: ${completionError}`,
									);
									currentIterationError =
										completionError instanceof Error
											? completionError
											: new Error(
													String(completionError),
												);
									reject(currentIterationError); // Signal error
								}
							},

							// --- CRITICAL OVERRIDE: onError ---
							onError: (err) => {
								// Handle cancellation gracefully - don't treat as error
								if (err?.message === 'REQUEST_CANCELLED' || err?.name === 'AbortError' || err?.message?.includes('abort') || this.isRequestCancelled(finalRequestId)) {
									logger.info(
										`[${requestId}] API Stream cancelled gracefully for Iteration #${toolChainIteration}: ${err.message || 'cancelled'}`,
									);
									currentIterationError = new Error('REQUEST_CANCELLED');
									// Don't propagate to original error handler for cancellation
									resolve(); // Resolve instead of reject for graceful cancellation
									return;
								}
								
								logger.error(
									`[${requestId}] API Stream onError for Iteration #${toolChainIteration}: ${err.message}`,
								);
								currentIterationError = err;
								// Propagate original error handler if exists
								streamingCallbacks.onError?.(err);
								reject(err); // Signal error
							},

							// --- Pass Iteration Info to handleTextChunk ---
							// Modify onChunk slightly to always pass the request ID
                            onChunk: (
                                chunk,
                                fullText,
                                isFollowUp,
                                position,
                                reqIdFromProvider,
                            ) => {
								// Pass the main requestId and the isFollowUp flag correctly
								streamingCallbacks.onChunk?.(
									chunk,
									fullText,
									toolChainIteration > 1, // isFollowUp is true for iterations > 1
									position,
                                    reqIdFromProvider || requestId, // ensure request id flows all the way down
								);
							},

							// Handle thinking accumulation
							onThinkingChunk: (
								chunk,
								fullThinking,
								signature,
							) => {
								// Added signature parameter
								logger.debug(
									`[ResponseGenerator onThinkingChunk] Received chunk. Signature value: ${signature} (Type: ${typeof signature})`,
								);
								thinkingContentBuffer = fullThinking; // Keep track of full thinking content

								// Update the buffer ONLY if a valid signature string is received.
								// This ensures we store the latest valid signature for the sequence.
								if (
									typeof signature === 'string' &&
									signature.trim().length > 0
								) {
									thinkingSignatureBuffer = signature;
									logger.debug(
										`[ResponseGenerator onThinkingChunk] Updated thinkingSignatureBuffer: ${thinkingSignatureBuffer}`,
									);
								} else if (signature !== undefined) {
									// Log if we receive something unexpected (like null or empty string) but don't store it
									logger.debug(
										`[ResponseGenerator onThinkingChunk] Received non-string or empty signature, buffer remains: ${thinkingSignatureBuffer}`,
									);
								}

								// Call original callback if needed (pass original args)
								streamingCallbacks.onThinkingChunk?.(
									chunk,
									fullThinking,
								);
							},

							messageId: messageId, // Ensure messageId is passed for DB updates within claudeService
							// REMOVED: requestId to allow provider to generate unique stream ids per iteration
							// requestId: finalRequestId,
							// Provide chatId to downstream OpenAI streaming for WS thinking chunk emission
							...(chatId ? { chatId } as any : {}),
						};

                        // Prepare messages, filtering out any invalid ones (e.g., empty content)
                        let safeMessages = currentMessagesForTools.filter(
							(m) => {
								if (!m || typeof m !== 'object') return false;
								const content = (m as any).content;
								// Allow empty string for assistant message if it contains tool_calls
								if (
									(m as any).role === 'assistant' &&
									Array.isArray(content) &&
									content.some(
										(block) => block.type === 'tool_use',
									)
								) {
									return true;
								}
								// Otherwise, content should be a non-empty string or a valid array
								return (
									(typeof content === 'string' &&
										content.trim().length > 0) ||
									(Array.isArray(content) &&
										content.length > 0)
								);
							},
						);

                        // Provider-specific sanitation: remove document/PDF blocks for OpenAI (GPT-5)
                        if (provider === 'openai') {
                            try {
                                safeMessages = safeMessages.map((m) => {
                                    if (Array.isArray((m as any).content)) {
                                        const filtered = (m as any).content.filter((b: any) => b && b.type !== 'document');
                                        return { ...m, content: filtered };
                                    }
                                    return m;
                                });
                            } catch { /* noop */ }
                        }

						// Add global tool call cap guidance to system prompt to discourage runaway calls
						try {
							if (provider === 'openai') {
								openaiParams.system = `${staticSystemPrompt}\n\nTOOL USAGE POLICY: You may emit at most ${MAX_TOTAL_TOOL_CALLS} total tool calls across this entire turn. Prefer merging related calls, and stop using tools if the cap is reached.`;
							} else {
								apiParams.system = `${staticSystemPrompt}\n\nTOOL USAGE POLICY: You may emit at most ${MAX_TOTAL_TOOL_CALLS} total tool calls across this entire turn. Prefer merging related calls, and stop using tools if the cap is reached.`;
							}
                        } catch { /* noop */ }
						// INSERTED: iteration acknowledgement suppression to avoid repeated plans/prefaces
						try {
							const ackPolicy = toolChainIteration > 1
								? 'ITERATION POLICY: Do not repeat acknowledgements, plans, confirmations, or prefaces. Start directly with actions. If tools are needed, emit tool_use blocks with no extra assistant text; provide assistant text only when presenting results.'
								: 'ITERATION POLICY: You may include a single brief acknowledgement at the very start, then avoid further prefaces.';
							if (provider === 'openai') {
								openaiParams.system = `${openaiParams.system}\n\n${ackPolicy}`;
							} else {
								apiParams.system = `${apiParams.system}\n\n${ackPolicy}`;
							}
						} catch { /* noop */ }

						let summarizationDidLaunch: boolean = false;

						// ENTERPRISE: Context-limit detection with high-quality summarization
						try {
							const providerForCtx = provider === 'openai' ? 'openai' : 'anthropic';
							const modelName = provider === 'openai' ? (openaiParams.model || process.env.OPENAI_MODEL) : (apiParams.model || process.env.CLAUDE_MODEL);
							const contextWindow = getContextWindowTokens(providerForCtx as any, String(modelName || ''));
							const triggerPct = getTriggerPct(); // e.g., 0.85
							const targetPct = getTargetPct(); // e.g., 0.40
							const estBefore = estimateTokensForMessages(safeMessages, staticSystemPrompt, (provider === 'openai' ? openaiParams.max_tokens : apiParams.max_tokens) || 0);
							const triggerThreshold = Math.floor(contextWindow * triggerPct);
							if (estBefore >= triggerThreshold) {
								const targetBudget = Math.floor(contextWindow * targetPct);
								const sysMsgs = safeMessages.filter((m: any) => m.role === 'system');
								const nonSysMsgs = safeMessages.filter((m: any) => m.role !== 'system');

								// Find head (older) messages to summarize and tail (recent) to keep
								let headCount = 0;
								let tailStart = 0;
								// Heuristic: keep at least the last 12 non-system messages if possible
								const minTail = Math.min(12, Math.max(4, Math.floor(nonSysMsgs.length * 0.25)));
								tailStart = Math.max(0, nonSysMsgs.length - minTail);
								let tail = nonSysMsgs.slice(tailStart);
								const summaryStub = [{ role: 'system', content: '[Summarizing earlier context…]' }];
								let candidate = [...sysMsgs, ...summaryStub, ...tail];
								let est = estimateTokensForMessages(candidate, staticSystemPrompt, (provider === 'openai' ? openaiParams.max_tokens : apiParams.max_tokens) || 0);

								// If still above target, shrink tail further
								while (est > targetBudget && tail.length > 4) {
									tail = tail.slice(1); // drop one from the front of tail
									candidate = [...sysMsgs, ...summaryStub, ...tail];
									est = estimateTokensForMessages(candidate, staticSystemPrompt, (provider === 'openai' ? openaiParams.max_tokens : apiParams.max_tokens) || 0);
								}

								// Head messages are those not in tail
								headCount = nonSysMsgs.length - tail.length;
								const head = nonSysMsgs.slice(0, headCount);

								// Build high-quality summary for head (safe without top-level await in callback)
								let summaryText: string = 'Conversation so far summarized.';
								summarizeConversationHead({
									chatId: chatId as any,
									userId: (streamingCallbacks as any)?.userId as any,
									messagesHead: head,
									knowledge: gatheredKnowledge,
									properties: aggregatedProperties as any,
									currentGoalsHint: undefined,
									openTasksHint: undefined,
									targetTokens: Math.max(1200, Math.floor(targetBudget * 0.15)),
								} as any)
									.then((summaryRes: any) => {
										// Notify UI that we are summarizing (better UX)
										try {
											if (messageId) {
												websocketService.emitMessageUpdate(chatId, messageId, {
													status: 'summarizing',
													phase: MessagePhase.RESPONSE,
												});
											}
										} catch (emitErr) {
											logger.warn(`[${requestId}] Failed to emit summarizing status: ${emitErr instanceof Error ? emitErr.message : String(emitErr)}`);
										}
										summaryText = String(summaryRes?.summaryText || summaryText);
										const summaryMessage = {
											role: 'system',
											content: `Conversation summary up to this point (lossless, evergreen):\n\n${summaryText}`,
										} as any;
										let finalPacked = [...sysMsgs, summaryMessage, ...tail];
										let finalEst = estimateTokensForMessages(finalPacked, staticSystemPrompt, (provider === 'openai' ? openaiParams.max_tokens : apiParams.max_tokens) || 0);
										while (finalEst > targetBudget && tail.length > 4) {
											tail = tail.slice(1);
											finalPacked = [...sysMsgs, summaryMessage, ...tail];
											finalEst = estimateTokensForMessages(finalPacked, staticSystemPrompt, (provider === 'openai' ? openaiParams.max_tokens : apiParams.max_tokens) || 0);
										}
										safeMessages = finalPacked;
										if (chatId) {
											return Chat.update({ summary: summaryText.substring(0, 5000) }, { where: { id: chatId } });
										}
									})
									.catch((summErr: any) => {
										logger.warn(`[${requestId}] Summarizer failed, using fallback: ${summErr instanceof Error ? summErr.message : String(summErr)}`);
									})
									.finally(() => {
										logger.info(`[${requestId}] Context summarization applied: pre=${estBefore}/${contextWindow} -> target<=${targetBudget}. Messages collapsed: head=${head.length}, tail_kept=${tail.length}`);
						const exec = provider === 'openai'
							? () => openaiService.streamMessage({ ...openaiParams, messages: safeMessages }, { ...iterationStreamingOptions, threadId })
							: () => claudeService.streamMessage({ ...apiParams, messages: safeMessages, system: staticSystemPrompt }, iterationStreamingOptions);
										summarizationDidLaunch = true;
										exec().catch((streamError) => {
											// Handle cancellation gracefully during stream initiation
											if (streamError?.message === 'REQUEST_CANCELLED' || streamError?.name === 'AbortError' || streamError?.message?.includes('abort') || this.isRequestCancelled(finalRequestId)) {
												logger.info(
													`[${requestId}] Stream initiation cancelled gracefully for Iteration #${toolChainIteration}: ${streamError?.message || 'cancelled'}`,
												);
												currentIterationError = new Error('REQUEST_CANCELLED');
												resolve(); // Resolve instead of reject for graceful cancellation
												return;
											}
											
											// Catch errors initiating the stream itself
											logger.error(
												`[${requestId}] Error calling streamMessage: ${streamError}`,
											);
											currentIterationError = streamError;
											reject(streamError); // Reject the promise if stream initiation fails
										});
									});

								// Persist summary to Chat.summary (optional)
								if (chatId) {
									Chat.update({ summary: summaryText.substring(0, 5000) }, { where: { id: chatId } })
										.catch((persistErr: any) => {
											logger.warn(`[${requestId}] Failed to persist chat summary: ${persistErr instanceof Error ? persistErr.message : String(persistErr)}`);
										});
								}

								logger.info(`[${requestId}] Context summarization applied: pre=${estBefore}/${contextWindow} -> target<=${targetBudget}. Messages collapsed: head=${head.length}, tail_kept=${tail.length}`);
							}
						} catch (ctxErr) {
							logger.warn(`[${requestId}] Context summarization skipped due to error: ${ctxErr instanceof Error ? ctxErr.message : String(ctxErr)}`);
						}

						// Route to provider-specific streaming if summarization did not launch it
						if (typeof (global as any) !== 'undefined') {
							// no-op to satisfy type system in mixed environments
						}
						try {
							// Only launch stream here if summarization path did not already do it
							if (!summarizationDidLaunch) {
								const exec = provider === 'openai'
									? () => openaiService.streamMessage({ ...openaiParams, messages: safeMessages }, { ...iterationStreamingOptions, threadId })
									: () => claudeService.streamMessage({ ...apiParams, messages: safeMessages, system: staticSystemPrompt }, iterationStreamingOptions);
								exec().catch((streamError) => {
									// Handle cancellation gracefully during stream initiation
									if (streamError?.message === 'REQUEST_CANCELLED' || streamError?.name === 'AbortError' || streamError?.message?.includes('abort') || this.isRequestCancelled(finalRequestId)) {
										logger.info(
											`[${requestId}] Stream initiation cancelled gracefully for Iteration #${toolChainIteration}: ${streamError?.message || 'cancelled'}`,
										);
										currentIterationError = new Error('REQUEST_CANCELLED');
										resolve(); // Resolve instead of reject for graceful cancellation
										return;
									}
									
									// Catch errors initiating the stream itself
									logger.error(
										`[${requestId}] Error calling streamMessage: ${streamError}`,
									);
									currentIterationError = streamError;
									reject(streamError); // Reject the promise if stream initiation fails
								});
							}
						} catch (e) {
							logger.warn(`[${requestId}] Failed to launch stream after summarization check: ${e instanceof Error ? e.message : String(e)}`);
						}
					},
				);

				// Wait for the stream part of this iteration to finish (or fail)
				try {
					await iterationStreamCompleted;
				} catch (iterationError) {
					logger.error(
						`[${requestId}] Iteration ${toolChainIteration} failed during streaming. Aborting chain.`,
					);
					// Rethrow or handle error state appropriately
					// If cancelled, stop cleanly
					if ((iterationError as any)?.message === 'REQUEST_CANCELLED' || this.isRequestCancelled(finalRequestId)) {
						shouldContinueToolChain = false;
						break;
					}
					throw iterationError;
				}

				// Update the latest known text response
				if (currentIterationText && currentIterationText.trim()) {
					const normalizedIterText = currentIterationText.trim();
					// Heuristic: ignore short acknowledgements/plans that cause repetition across iterations
					const isBoilerplate = /^(understood|got it|okay|sure|noted)[.!\s]*$/i.test(normalizedIterText)
						|| /^i(?:'|'?)ll\s+(update|verify|check|handle)/i.test(normalizedIterText)
						|| /^plan:/i.test(normalizedIterText)
						|| /^(ack|acknowledged)[.!\s]*$/i.test(normalizedIterText);
					if (!isBoilerplate) {
						lastResponseText = normalizedIterText;
					}
				}

				// Check cancellation again before handling tool calls
				if (this.isRequestCancelled(finalRequestId)) {
					logger.info(`[${requestId}] Cancellation detected after stream; stopping before tool execution.`);
					break;
				}

				// Check if tool calls were returned in this iteration
				if (currentIterationToolCalls.length > 0) {
					logger.info(
						`[${requestId}] Processing ${currentIterationToolCalls.length} tool calls from iteration ${toolChainIteration}`,
					);
					// Hard-cap tool calls per iteration to avoid runaway loops
					if (currentIterationToolCalls.length > CALLS_PER_ITER_LIMIT) {
						logger.warn(`[${requestId}] Trimming tool calls from ${currentIterationToolCalls.length} to ${CALLS_PER_ITER_LIMIT} to avoid overload.`);
						currentIterationToolCalls = currentIterationToolCalls.slice(0, CALLS_PER_ITER_LIMIT);
					}
					// Enforce global per-message cap across all iterations
					const remainingAllowance = Math.max(0, MAX_TOTAL_TOOL_CALLS - totalToolCallsPlanned);
					if (currentIterationToolCalls.length > remainingAllowance) {
						logger.warn(`[${requestId}] Global tool-call cap in effect. Trimming this iteration's tool calls to allowance ${remainingAllowance}/${MAX_TOTAL_TOOL_CALLS}.`);
						currentIterationToolCalls = currentIterationToolCalls.slice(0, remainingAllowance);
					}
					totalToolCallsPlanned += currentIterationToolCalls.length;
					if (totalToolCallsPlanned >= MAX_TOTAL_TOOL_CALLS) {
						logger.warn(`[${requestId}] Reached total tool-call cap (${MAX_TOTAL_TOOL_CALLS}). Will instruct model to finalize without more tools.`);
					}

					// Guard: if we have already done several iterations and no assistant text produced, force a final answer attempt
					if (toolChainIteration >= 3 && (!lastResponseText || lastResponseText.trim().length === 0)) {
						logger.warn(`[${requestId}] Multiple tool iterations without answer. Instructing model to synthesize an answer from gathered results.`);
						try {
							openaiParams.messages.push({ role: 'system', content: 'Now provide the best possible answer in Markdown using the tool results you have gathered. Keep it concise and structured.' });
						} catch (e) {
							logger.debug(`[${requestId}] Could not push final-answer guard: ${e instanceof Error ? e.message : String(e)}`);
						}
					}

					// Update message state to indicate tool execution (optional but good UX)
					if (messageId) {
						MessageModel.update(
							{ status: MessageStatus.TOOL_RUNNING },
							{ where: { id: messageId } },
						);
						websocketService.emitMessageUpdate(chatId, messageId, {
							status: MessageStatus.TOOL_RUNNING,
						});
					}

					// Get userId from chat for tool authentication
					let userId: string | undefined;
					if (chatId) {
						try {
							const chat = await Chat.findByPk(chatId);
							userId = chat?.userId;
						} catch (error) {
							logger.warn(`[${finalRequestId}] Could not retrieve userId from chat ${chatId}:`, error);
						}
					}

					// Execute tools using the central handler
					const {
						toolResults,
						uiControlCommands,
						structuredResults,
					} = await handleToolCalls(
						currentIterationToolCalls,
						attachments, // Pass necessary context
						userQuery,
						streamingCallbacks, // Pass base callbacks for potential tool-specific streaming
						userId, // Pass userId for tool authentication
						messageId, // Pass messageId for property saving
						chatId, // Pass chatId for property saving
					);

					// Accumulate results
					allToolResults.push(...toolResults);
					if (uiControlCommands?.length)
						finalUiControlCommands = uiControlCommands;
					
					// If we hit the cap, avoid continuing the chain
					if (totalToolCallsPlanned >= MAX_TOTAL_TOOL_CALLS) {
						shouldContinueToolChain = false;
					}

					// Dynamic tool gating feedback: track tools that produced no content/results
						try {
							const ineffectiveTools = new Set<string>();
							for (const tr of toolResults) {
								const outputStr = typeof tr.output === 'string' ? tr.output : JSON.stringify(tr.output || {});
								if (!outputStr || outputStr === '{}' || outputStr.length < 5) {
									ineffectiveTools.add(tr.tool_call_id?.split(':')[0] || 'unknown');
								}
							}
							if (ineffectiveTools.size) {
								const reqTrack = this.activeRequests.get(finalRequestId);
								(reqTrack as any).ineffectiveTools = Array.from(new Set([...(reqTrack as any)?.ineffectiveTools || [], ...ineffectiveTools]));
								this.activeRequests.set(finalRequestId, reqTrack as any);
								logger.info(`[${requestId}] Marked potentially ineffective tools: ${Array.from(ineffectiveTools).join(', ')}`);
							}
						} catch (toolFeedbackErr) {
							logger.warn(`[${requestId}] Tool feedback collection failed`, toolFeedbackErr);
						}

					// **PROPERTIES NOW SAVED DIRECTLY IN TOOL HANDLER**
					let savedHomeIdsThisIteration: string[] = [];

					if (
						structuredResults?.properties &&
						structuredResults.properties.length > 0
					) {
						logger.info(
							`[${requestId}] Iteration ${toolChainIteration}: Found ${structuredResults.properties.length} properties`,
						);

						// Properties are now saved directly in the tool handler
						// Extract saved IDs from structured results
						if (structuredResults.savedHomeIds && Array.isArray(structuredResults.savedHomeIds)) {
							savedHomeIdsThisIteration = structuredResults.savedHomeIds;
							logger.info(
								`[${requestId}] Iteration ${toolChainIteration}: Tool handler saved ${savedHomeIdsThisIteration.length} properties to database`,
							);
						} else {
							// Fallback: track API IDs if no saved IDs provided
							savedHomeIdsThisIteration = structuredResults.properties
								.map(prop => prop.id || prop.apiId || prop._id)
								.filter(Boolean);
							logger.warn(
								`[${requestId}] Iteration ${toolChainIteration}: No savedHomeIds from tool handler, using API IDs: ${savedHomeIdsThisIteration.length}`,
							);
						}
						
						// Add to accumulated IDs and remove duplicates
						allSavedHomeIds.push(...savedHomeIdsThisIteration);
						allSavedHomeIds = [...new Set(allSavedHomeIds)];

						// Add properties to aggregation for response context
						aggregatedProperties.push(...structuredResults.properties);
					}

					// Aggregate other structured data
					if (structuredResults) {
						if (
							structuredResults.properties &&
							Array.isArray(structuredResults.properties)
						) {
							// Mark properties with their source iteration
							structuredResults.properties =
								structuredResults.properties.map(
									(prop: any) => ({
										...prop,
										sourceIteration: toolChainIteration,
										savedAt:
											savedHomeIdsThisIteration.length > 0
												? new Date().toISOString()
												: undefined,
									}),
								);
						}
					}

					logger.info(
						`[${requestId}] Iteration ${toolChainIteration} complete: ${savedHomeIdsThisIteration.length} properties saved, tool results enhanced for next iteration`,
					);

					// --- Prepare messages for the *next* iteration ---

					// DEBUG: Check thinking signature before next iteration
					const signature =
						streamingService.getThinkingSignature(messageId);
					logger.debug(
						`[${requestId}] Current thinking signature status before iteration ${toolChainIteration + 1}: ${signature ? 'Available' : 'Missing'}`,
					);

					// 1. Add the Assistant's message (text + tool_calls)
					const assistantMessageContent: any[] = [];

					// Add thinking block FIRST if thinking was used in the previous step
					// and we have thinking content bufferred.
					// This is in the loop that prepares messages for the next iteration
					if (
						thinkingUsed &&
						thinkingContentBuffer &&
						thinkingContentBuffer.trim().length > 0
					) {
						const thinkingBlock: any = {
							type: 'thinking',
							thinking: thinkingContentBuffer,
						};

						// CRITICAL FIX: Make sure we have a signature
						if (thinkingSignatureBuffer) {
							logger.debug(
								`[${requestId}] Adding thinking block with signature to assistant message.`,
							);
							thinkingBlock.signature = thinkingSignatureBuffer;
						} else {
							// If buffer doesn't have signature, try to get it from DB or stream cache
							const messageSignature =
								await this.getThinkingSignatureFromMessageOrStream(
									messageId,
								);
							if (messageSignature) {
								thinkingBlock.signature = messageSignature;
								logger.info(
									`[${requestId}] Retrieved thinking signature from message for iteration ${toolChainIteration}`,
								);
							} else {
								// FALLBACK STRATEGY: Instead of breaking the loop, continue without thinking content
								logger.warn(
									`[${requestId}] No thinking signature available for iteration ${toolChainIteration}. Continuing without thinking block.`,
								);
								// Don't add the thinking block to assistantMessageContent, and continue without it
								thinkingUsed = false; // Disable thinking for this iteration
								// But DON'T stop the chain - allow it to continue without thinking
								// shouldContinueToolChain = true; // Keep the chain going
								// DO NOT add thinking block to assistantMessageContent
								// Just continue to next steps
							}
						}

						// Only add the thinking block if we have a signature
						if (thinkingBlock.signature) {
							assistantMessageContent.push(thinkingBlock);
						}
					}
					if (
						lastResponseText &&
						lastResponseText.trim().length > 0
					) {
						assistantMessageContent.push({
							type: 'text',
							text: lastResponseText,
						});
					}
					// Add the tool *use* blocks, not the results
					const _seenToolUseIds = new Set<string>();
					currentIterationToolCalls.forEach((tc) => {
						if (_seenToolUseIds.has(tc.id)) return;
						_seenToolUseIds.add(tc.id);
						assistantMessageContent.push({
							type: 'tool_use',
							id: tc.id,
							name: tc.name,
							input: tc.input,
						});
					});

					// Add the complete assistant message to the history for the next call
					// Ensure we don't push an empty message (though unlikely here)
					if (assistantMessageContent.length > 0) {
						currentMessagesForTools.push({
							role: 'assistant',
							content: assistantMessageContent,
						});
					} else {
						logger.warn(
							`[${requestId}] Attempted to add an empty assistant message content array in iteration ${toolChainIteration}. Skipping.`,
						);
					}

					// 2. Add the User's message containing tool results
					const toolResultsMessageContent: any[] = toolResults.map(
						(tr) => ({
							type: 'tool_result',
							tool_use_id: tr.tool_call_id, // Use tool_call_id from the result which matches the use ID
							content: tr.output, // Can be string or JSON block
							// is_error: tr.is_error // Add if your ToolResult includes this
						}),
					);
					// Optionally add guidance for the next step
					// toolResultsMessageContent.push({type: 'text', text: "Based on these results, please continue if necessary."})

					// Add the tool results message
					if (toolResultsMessageContent.length > 0) {
						currentMessagesForTools.push({
							role: 'user',
							content: toolResultsMessageContent,
						});
					} else {
						// This case might happen if tool execution failed to produce results
						logger.warn(
							`[${requestId}] No tool results generated for message in iteration ${toolChainIteration}.`,
						);
						// Decide how to proceed: maybe add a simple text message like:
						// currentMessagesForTools.push({ role: 'user', content: [{ type: 'text', text: '(Tool execution resulted in no usable output)' }] });
						// Or potentially break the loop if results are essential
						shouldContinueToolChain = false; // Example: Stop if tools failed to return results
					}

					// Check if we've hit the iteration limit
					if (toolChainIteration >= MAX_TOOL_CHAIN_ITERATIONS) {
						logger.warn(
							`[${requestId}] Reached max tool iterations (${MAX_TOOL_CHAIN_ITERATIONS}). Stopping with continuation option.`,
						);
						shouldContinueToolChain = false;
						
						// Add continuation message to the response
						const continueMessage = `\n\n---\n**Maximum iterations reached (${MAX_TOOL_CHAIN_ITERATIONS})**\n\nI've reached the maximum number of processing iterations while working on your request. I've made significant progress, but there may be more to explore.\n\n**To continue from where I left off, simply type "continue" in your next message.**`;
						
						// Append this message to the last response text
						if (lastResponseText) {
							lastResponseText += continueMessage;
						} else {
							// If no response text yet, create a standalone message
							lastResponseText = `I've been working on your request and reached the maximum number of processing iterations (${MAX_TOOL_CHAIN_ITERATIONS}). I've made significant progress, but there may be more to explore.\n\n**To continue from where I left off, simply type "continue" in your next message.**`;
						}
						
						logger.info(`[${requestId}] Max iterations reached - user can continue with "continue" command`);
					}
					// Otherwise, the loop continues naturally
				} else {
					// No tool calls in this iteration, the chain is complete
					logger.info(
						`[${requestId}] No tool calls in iteration ${toolChainIteration}. Response chain finished.`,
					);
					shouldContinueToolChain = false;
				}
			} // End of while loop

			// --- MODIFICATION END: Tool Chain Processing ---

			// Add home gathering continue message if max iterations reached
			if (homeResult?.maxIterationsReached && homeResult?.continueMessage) {
				const homeIterationsMessage = `\n\n---\n**Property search iterations limit reached**\n\n${homeResult.continueMessage}`;
				if (lastResponseText) {
					lastResponseText += homeIterationsMessage;
				} else {
					lastResponseText = homeResult.continueMessage;
				}
				logger.info(`[${requestId}] Added home gathering max iterations message to response`);
			}

			// Add knowledge gathering continue message if max iterations reached
			if (knowledgeResult?.maxIterationsReached) {
				// The continue message is already included in gatheredKnowledge, so no need to add it again
				logger.info(`[${requestId}] Knowledge gathering max iterations reached - message already included in response`);
			}

			// --- Finalization Step (AFTER the loop) ---
			const totalDuration = Date.now() - startTime;
			logger.info(
				`[${requestId}] Response generation completed in ${totalDuration}ms with ${toolChainIteration} iterations and ${allToolResults.length} tool calls.`,
			);

			// Save final thinking content and tokens if thinking was used
			if (thinkingUsed && messageId) {
				const finalThinkingTokens = Math.round(
					thinkingContentBuffer.length / 4,
				);
				await MessageModel.update(
					{
						thinkingContent: thinkingContentBuffer,
						thinkingTokens: finalThinkingTokens,
						thinkingCompletedAt: new Date(),
						thinkingStatus: 'thinking_complete',
						// Update status if it wasn't already error/cancelled
						status:
							(await MessageModel.findByPk(messageId))?.status ===
							MessageStatus.TOOL_RUNNING
								? MessageStatus.THINKING_COMPLETE // Or FORMING if needed
								: undefined, // Don't override final status yet
					},
					{ where: { id: messageId } },
				).catch((err) =>
					logger.warn(
						`[${requestId}] Failed to save final thinking content: ${err}`,
					),
				);
			}

			// LOG AGGREGATED PROPERTIES AND SEARCHES
			logger.info(
				`[${requestId}] Aggregated properties: ${JSON.stringify(
					aggregatedProperties,
				)}`,
			);
			logger.info(
				`[${requestId}] Aggregated web searches: ${JSON.stringify(
					aggregatedWebSearches,
				)}`,
			);

			// Save final tool results accumulated during the loop
			// if (messageId && allToolResults.length > 0) {
			// 	// allToolResults is accumulated in the loop
			// 	logger.info(
			// 		`[${requestId}] Attempting to save ${allToolResults.length} final tool results for message ${messageId}.`,
			// 	);
			// 	try {
			// 		await MessageModel.update(
			// 			{ toolResults: allToolResults },
			// 			{ where: { id: messageId } },
			// 		);
			// 		logger.info(
			// 			`[${requestId}] Successfully saved final tool results for message ${messageId}.`,
			// 		);
			// 	} catch (saveError) {
			// 		logger.error(
			// 			`[${requestId}] Failed to save final tool results for message ${messageId}:`,
			// 			saveError,
			// 		);
			// 	}
			// }

			// **SAVE AGGREGATED PROPERTIES TO HOME DATABASE (Only if not already saved during iterations)**
			// Check if we have unsaved properties by comparing aggregated count vs saved count
			const unsavedPropertiesCount = aggregatedProperties.length - allSavedHomeIds.length;
			
			// Initialize saveResult for logging consistency
			let saveResult: any = {
				totalProperties: 0,
				newHomesCreated: 0,
				existingHomesUpdated: 0,
				duplicatesSkipped: 0,
				errors: [],
				savedHomeIds: []
			};
			
			if (
				aggregatedProperties &&
				aggregatedProperties.length > 0 &&
				messageId
			) {
				try {
					if (unsavedPropertiesCount > 0) {
						logger.info(
							`[${requestId}] ${unsavedPropertiesCount} properties not yet saved during iterations. Attempting final save of ${aggregatedProperties.length} total properties...`,
						);
						
						// Filter out properties that were already saved during iterations
						// Keep only properties that haven't been converted to database format
						const unsavedProperties = aggregatedProperties.filter(prop => 
							prop.address && // Original PropertyDetail format has address object
							!allSavedHomeIds.some(savedId => 
								prop._id === savedId || prop.apiId === savedId || prop.id === savedId
							)
						);
						
						if (unsavedProperties.length > 0) {
							logger.info(
								`[${requestId}] Saving ${unsavedProperties.length} unsaved properties to Home database...`,
							);

							saveResult = await homeSaveService.savePropertiesToDatabase(
								unsavedProperties,
								messageId,
								chatId,
								(streamingCallbacks as any)?.userId ||
									messageId.split('-')[0],
							);

							// Add any final save IDs to our accumulated list
							if (saveResult.savedHomeIds.length > 0) {
								allSavedHomeIds.push(...saveResult.savedHomeIds);
								allSavedHomeIds = [...new Set(allSavedHomeIds)]; // Remove duplicates
							}
						} else {
							logger.info(
								`[${requestId}] No valid unsaved properties found after filtering. All properties may have been saved during iterations.`,
							);
						}
					} else {
						logger.info(
							`[${requestId}] All ${aggregatedProperties.length} properties were already saved during iterations. Skipping final save.`,
						);
					}

					logger.info(
						`[${requestId}] Home save operation completed:`,
						{
							totalProperties: saveResult.totalProperties,
							newHomesCreated: saveResult.newHomesCreated,
							existingHomesUpdated:
								saveResult.existingHomesUpdated,
							duplicatesSkipped: saveResult.duplicatesSkipped,
							errors: saveResult.errors.length,
							savedHomeIds: saveResult.savedHomeIds.length,
							totalAccumulatedIds: allSavedHomeIds.length, // NEW
						},
					);

					// **CRITICAL FIX: Update message with ALL accumulated data**
					if (messageId && allSavedHomeIds.length > 0) {
						try {
							await MessageModel.update(
								{
									savedHomeIds: allSavedHomeIds, // Use accumulated IDs
									savedHomesCount: allSavedHomeIds.length,
									hasSavedHomes: true,
									homesSavedAt: new Date(),
									homeDataResults: aggregatedProperties, // Use accumulated properties
									hasHomeGathering: true,
									homeProgress: 100,
									homesSaveResult: saveResult, // Store final save result for debugging
								},
								{ where: { id: messageId } },
							);
							logger.info(
								`[${requestId}] Updated message ${messageId} with ${allSavedHomeIds.length} accumulated home IDs and ${aggregatedProperties.length} properties`,
							);
						} catch (updateError) {
							logger.warn(
								`[${requestId}] Failed to update message with accumulated home data:`,
								updateError,
							);
						}
					}
				} catch (saveError) {
					logger.error(
						`[${requestId}] Failed to save properties to Home database:`,
						saveError,
					);

					// Don't fail the entire response generation due to save errors
					// Just log the error and continue
				}
			} else {
				logger.debug(
					`[${requestId}] No properties to save (${aggregatedProperties?.length || 0} properties, messageId: ${messageId || 'missing'})`,
				);
			}

			// **CRITICAL**: Call completeStream ONCE, AFTER the loop is finished.
			// This ensures the stream state (accumulated text, final tool calls etc.) is finalized correctly.
			if (messageId) {
				logger.info(
					`[${requestId}] Finalizing stream state for message ${messageId}`,
				);
				// If the message was cancelled mid-flight, skip finalization to preserve CANCELLED status
				const latest = await MessageModel.findByPk(messageId, { attributes: ['status'] });
				if (latest?.status === MessageStatus.CANCELLED) {
					logger.info(`[${requestId}] Skipping completeStream for ${messageId} (already CANCELLED)`);
				} else {
					// Merge OpenAI web search citations extracted from final text
					try {
						const isOpenAI = provider === 'openai';
						const modelName = (openaiParams as any)?.model || process.env.OPENAI_MODEL || '';
						const isGpt5 = /^gpt-5/i.test(String(modelName));
						const webEnabled = (process.env.OPENAI_WEB_SEARCH_ENABLED || 'true').toLowerCase() !== 'false';
						const text = String(lastResponseText || '');
						if (isOpenAI && isGpt5 && webEnabled && text.trim().length > 0) {
							const existing = new Set<string>();
							try {
								for (const ws of aggregatedWebSearches) {
									(ws?.results || []).forEach((r) => r?.url && existing.add(String(r.url)));
								}
							} catch (e) { /* noop */ }
							const urlRegex = /https?:\/\/[\w.-]+(?:\/[\w\-._~:/?#[\]@!$&'()*+,;=%]*)?/gi;
							const found = Array.from(new Set((text.match(urlRegex) || []).map((u) => u.trim())));
							const newUrls = found.filter((u) => !existing.has(u));
							if (newUrls.length > 0) {
								const items = newUrls.slice(0, 20).map((u) => ({
									url: u,
									title: (() => { try { return new URL(u).hostname; } catch (e) { return u; } })(),
									content: undefined,
								}));
								aggregatedWebSearches.push({
									queryUsed: 'OpenAI Web Search (citations)',
									answer: undefined,
									results: items,
									timestamp: new Date().toISOString(),
								});
							}
						}
					} catch (e) { /* noop */ }

					await streamingService.completeStream(
					messageId,
					chatId,
					lastResponseText, // Pass the final text from the last iteration
					allToolResults, // Pass all accumulated tool results
					finalUiControlCommands,
					gatheredKnowledge,
					undefined, // knowledgeSummary (can be generated in completeStream if needed)
					false, // IMPORTANT: Set preserveStream to false to allow cleanup now
					// *** Pass aggregated structured data ***
					aggregatedProperties,
					aggregatedWebSearches,
					);
				}
			} else {
				// Handle case where no messageId was provided (e.g., direct API call without DB persistence)
				logger.warn(
					`[${requestId}] No messageId provided, cannot finalize stream state via streamingService.`,
				);
			}

			// LONG-TERM BRAIN - MEMORY STORAGE ---
			// This is a "fire-and-forget" call. It runs in the background
			// after the response has been sent to the user.
			if (messageId) {
				this.memoryService.addMemoryFromTurn(messageId).catch(err => {
					logger.error(`[${requestId}] Background memory storage failed for message ${messageId}:`, err);
				});
			}

			logger.info(
				`[${requestId}] Response generation process finished internally.`,
			);

			// Return the final compiled response
			return {
				responseText: lastResponseText.trim(),
				uiControlCommands: finalUiControlCommands,
				toolResults: allToolResults, // Tools called *within this phase*
				knowledgeGathered: !!knowledgeResult?.gatheredKnowledge, // Based on input
				homesGathered:
					!!homeResult?.properties &&
					homeResult.properties.length > 0, // Based on input
				thinkingUsed,
				thinkingTokens: Math.round(thinkingContentBuffer.length / 4),
				parallelToolsUsed: toolCallsIterations > 1, // Detect parallel tools used *in this phase*
				// Ensure all expected fields for ThreadResponse are present
				knowledgeToolResults:
					knowledgeResult?.knowledgeSources?.length || 0, // Example field
				// Add counts for clarity if needed by caller
				propertyResultsCount: aggregatedProperties.length,
				webSearchResultsCount: aggregatedWebSearches.length,
			};
		} catch (error) {
			logger.error(
				`[${finalRequestId}] Error generating AI response:`,
				error,
			);

			// CRITICAL FIX: Save tool results even when an error occurs
			// This prevents losing successfully executed tool results when streaming is interrupted
			if (messageId && allToolResults.length > 0) {
				try {
					logger.warn(
						`[${finalRequestId}] Attempting to save ${allToolResults.length} tool results despite error for message ${messageId}`,
					);
					await streamingService.completeStream(
						messageId,
						chatId,
						lastResponseText || '', // Use accumulated text if available
						allToolResults, // Save the tool results that were successfully executed
						finalUiControlCommands,
						gatheredKnowledge,
						undefined, // knowledgeSummary
						false, // Don't preserve stream since we're in error state
						aggregatedProperties || [],
						aggregatedWebSearches || [],
					);
					logger.info(
						`[${finalRequestId}] Successfully saved ${allToolResults.length} tool results despite error for message ${messageId}`,
					);
				} catch (saveError) {
					logger.error(
						`[${finalRequestId}] Failed to save tool results during error handling for message ${messageId}:`,
						saveError,
					);
					// Don't throw here - we want the original error to be thrown
				}
			}

			throw error;
		} finally {
			// CANCELLATION SUPPORT: Clean up request tracking
			if (messageId) {
				this.cleanupRequest(finalRequestId);
			}
		}
	}

	/**
	 * Helper to retrieve thinking signature from either the message or the stream
	 * Used as a fallback when the buffer doesn't have the signature
	 */
	private async getThinkingSignatureFromMessageOrStream(
		messageId: string | undefined,
	): Promise<string | undefined> {
		try {
			// Try getting from streamingService first (memory cache)
			const signature = streamingService.getThinkingSignature(messageId);
			if (signature) {
				return signature;
			}

			// Fallback to database
			if (!messageId) return undefined;
			const message = await MessageModel.findByPk(messageId, {
				attributes: ['thinkingSignature'],
			});
			return message?.thinkingSignature;
		} catch (error) {
			logger.error(
				`Error retrieving thinking signature for message ${messageId}:`,
				error,
			);
			return undefined;
		}
	}

	/**
	 * Enhance property tool results with database save information
	 * Called after properties are saved to database in each iteration
	 */
	private enhancePropertyToolResultsWithSaveInfo(
		toolResults: ToolResult[],
		savedHomeIds: string[],
		savedHomes: any[], // Array of saved Home model instances
		iteration: number,
	): ToolResult[] {
		return toolResults.map((tr) => {
			try {
				const resultData = JSON.parse(tr.output);

				// Only enhance property search results that have coordination metadata
				if (
					resultData.success &&
					resultData.properties &&
					resultData.coordination?.requires_database_save
				) {
					logger.info(
						`Enhancing property tool result ${tr.tool_call_id} with ${savedHomeIds.length} saved homes`,
					);

					// Create ID mapping from API IDs to database UUIDs
					const idMapping: Record<string, string> = {};
					const enhancedProperties = resultData.properties.map(
						(prop: any) => {
							// Find the saved home that matches this property
							const savedHome = savedHomes.find((home) => {
								return (
									// Match by API ID
									home.apiId === (prop.id || prop.apiId) ||
									// Match by address if API ID doesn't work
									(home.street === prop.street &&
										home.city === prop.city &&
										home.state === prop.state)
								);
							});

							if (savedHome) {
								const originalApiId = prop.id || prop.apiId;
								idMapping[originalApiId] = savedHome.id;

								return {
									...prop,
									id: savedHome.id, // Update to database UUID
									databaseId: savedHome.id,
									originalApiId: originalApiId,
									savedSuccessfully: true,
									savedAt: new Date().toISOString(),
									savedIteration: iteration,
								};
							}

							return {
								...prop,
								savedSuccessfully: false,
								saveError:
									'Not found in saved homes - may indicate save failure',
								originalApiId: prop.id || prop.apiId,
							};
						},
					);

					// Count successful saves
					const successfulSaves = enhancedProperties.filter(
						(p: any) => p.savedSuccessfully,
					).length;

					// Enhanced result with comprehensive save information
					const enhancedResult = {
						...resultData,
						properties: enhancedProperties,

						// **UPDATED COORDINATION INFO**
						coordination: {
							...resultData.coordination,
							requires_database_save: false, // No longer needed
							client_tool_ready: true, // Now ready for client tools
							database_save_completed: true,
							save_iteration: iteration,
							save_timestamp: new Date().toISOString(),
							properties_saved_count: successfulSaves,
							properties_failed_count:
								enhancedProperties.length - successfulSaves,
						},

						// **COMPLETE ID MAPPING**
						id_mapping: {
							api_to_database: idMapping,
							ready_for_client_tools: true,
							save_pending: false,
							save_count: savedHomeIds.length,
							mapping_complete: true,
							// Provide easy reference for client tools
							database_ids: Object.values(idMapping),
							api_ids: Object.keys(idMapping),
						},

						// **DATABASE SAVE SUMMARY**
						database_save_info: {
							total_properties_found:
								resultData.properties.length,
							properties_saved_successfully: successfulSaves,
							properties_failed_to_save:
								enhancedProperties.length - successfulSaves,
							saved_database_ids: savedHomeIds,
							save_iteration: iteration,
							save_timestamp: new Date().toISOString(),
							id_mapping: idMapping,
							// Summary for AI understanding
							summary: `${successfulSaves}/${resultData.properties.length} properties saved successfully to database`,
						},

						// **UPDATED AI INSTRUCTIONS**
						ai_instructions: {
							workflow:
								'Properties saved to database successfully. Client tools now ready with database IDs.',
							client_tools_ready: true,
							use_database_ids: true,
							available_database_ids: Object.values(idMapping),
							example_client_usage: {
								action: 'add_suggested_home',
								homeId:
									Object.values(idMapping)[0] ||
									'[database_uuid]',
								note: 'Use the database IDs from database_save_info.saved_database_ids',
							},
						},
					};

					logger.debug(
						`Enhanced property tool result: ${successfulSaves} properties saved, ${Object.keys(idMapping).length} ID mappings created`,
					);

					return {
						...tr,
						output: JSON.stringify(enhancedResult),
					};
				}

				// Return non-property results unchanged
				return tr;
			} catch (parseError) {
				logger.warn(
					`Failed to enhance tool result ${tr.tool_call_id}:`,
					parseError,
				);
				return tr;
			}
		});
	}

	/**
	 * Determine if the query is likely to need multiple tool calls
	 * This helps decide when to add parallel tool use instructions
	 */
	private isQueryLikelyToNeedMultipleTools(
		query: string,
		intentData?: IntentClassification,
	): boolean {
		if (!query) return false;

		// Check for intents that typically require multiple tools
		if (intentData) {
			const multiToolIntents = [
				'investment_analysis',
				'market_analysis',
				'property_evaluation',
				'financing_advice',
			];

			if (multiToolIntents.includes(intentData.primaryIntent)) {
				return true;
			}
		}

		// Look for indicators of multiple requirements
		const multiRequestIndicators = [
			/and also/i,
			/additionally/i,
			/as well as/i,
			/compare/i,
			/versus|vs\./i,
			/multiple|several|various/i,
			/first.*then.*finally/i,
			/step by step/i,
		];

		for (const pattern of multiRequestIndicators) {
			if (pattern.test(query)) {
				return true;
			}
		}

		// Complex or detailed queries often need multiple tools
		if (query.length > 300) {
			return true;
		}

		return false;
	}

	/**
	 * Add instructions to encourage parallel tool use when appropriate
	 */
	private addParallelToolInstructions(systemMessage: string): string {
		// Only add if not already present
		if (systemMessage.includes('PARALLEL TOOL USE INSTRUCTIONS')) {
			return systemMessage;
		}

		const parallelToolInstructions = `
# PARALLEL TOOL USE INSTRUCTIONS
When appropriate, you should make multiple tool calls at once to gather information efficiently:

1. If a user query requires data from multiple sources, make all necessary tool calls simultaneously in your first response.
2. Do not wait for the result of one tool call before deciding to make another related call.
3. Generate all the tool calls you need in a single response when they address different aspects of the query.
4. When analyzing data with multiple components, call tools for each component in parallel.

Think carefully about what combination of tool calls would most efficiently address the user's needs.`;

		return `${systemMessage}\n\n${parallelToolInstructions}`;
	}

	/**
	 * Determine if extended thinking should be used based on query complexity,
	 * intent, and knowledge availability
	 */
	/**
	 * Determine if extended thinking should be used based on query, intent, knowledge, and property data.
	 */
	private shouldUseExtendedThinking(
		query: string,
		intentData?: IntentClassification,
		gatheredKnowledge?: string,
		homeProperties?: PropertyDetail[], // Add property data
	): boolean {
		// Existing complex intent check
		const complexIntents = [
			'investment_analysis',
			'market_analysis',
			'property_evaluation',
			'legal_compliance',
			'financing_advice',
			'transaction_guidance', // Added transaction
		];
		if (intentData && complexIntents.includes(intentData.primaryIntent)) {
			logger.debug(
				`[ResponseGenerator] Thinking enabled: Complex Intent (${intentData.primaryIntent})`,
			);
			return true;
		}

		// Existing query length check
		if (query.length > 250) {
			logger.debug(
				`[ResponseGenerator] Thinking enabled: Query Length (${query.length})`,
			);
			return true;
		}

		// Existing complexity patterns check (condensed)
		const complexPatternRegex =
			/roi|return on investment|cash flow|cap rate|yield|irr|cash on cash|appreciation|profit|loss|income|expense|revenue|cost|budget|finance|investment|investor|compare|evaluation|assess|analyze|calculate|estimate|quantify|determine|measure|evaluate|should I|would it be|better option|best choice|optimal|maximize|strategic|decision|compute|ratio|percentage|formula|equation|projection|trend|forecast|statistical|regression|correlation|variance|deviation|probability|average|median|complex|multifaceted|nuanced|intricate|sophisticated|elaborate|comprehensive|thorough|detailed analysis|in-depth|exhaustive|multi-step|long-term|planning/i;
		if (complexPatternRegex.test(query)) {
			// Count matches if needed for score > 1, or just test once
			logger.debug(
				`[ResponseGenerator] Thinking enabled: Complex Keywords`,
			);
			return true;
		}

		// Existing knowledge size check
		if (gatheredKnowledge && gatheredKnowledge.length > 4000) {
			logger.debug(
				`[ResponseGenerator] Thinking enabled: Knowledge Size (${gatheredKnowledge.length})`,
			);
			return true;
		}

		// New Check: Multiple properties found often require comparative thinking
		if (homeProperties && homeProperties.length >= 3) {
			logger.debug(
				`[ResponseGenerator] Thinking enabled: Multiple Properties Found (${homeProperties.length})`,
			);
			return true;
		}

		logger.debug(`[ResponseGenerator] Thinking not enabled.`);
		return false;
	}

	/**
	 * Calculate optimal thinking budget considering properties found.
	 */
	private calculateOptimalThinkingBudget(
		query: string,
		intentData?: IntentClassification,
		gatheredKnowledge?: string,
		homeProperties?: PropertyDetail[], // Add properties
	): number {
		const baseBudget = 4000; // Min budget
		const maxBudget = 48000; // Increased for Claude 4 (leaving room for response)

		const intentFactors: Record<string, number> = {
			investment_analysis: 1.0,
			market_analysis: 0.9,
			property_evaluation: 0.8,
			legal_compliance: 0.8,
			financing_advice: 0.7,
			transaction_guidance: 0.7, // Increased weight
			renovation_assessment: 0.6,
			property_search: 0.4, // Lower weight if just searching
			client_communication: 0.3,
			general: 0.5,
		};
		const intentFactor = intentData?.primaryIntent
			? (intentFactors[intentData.primaryIntent] ?? 0.5)
			: 0.5;

		const lengthFactor = Math.min(1.0, (query?.length || 0) / 500);
		const knowledgeFactor = gatheredKnowledge
			? Math.min(1.0, gatheredKnowledge.length / 10000)
			: 0.1; // Lower base if no knowledge
		const propertyCount = homeProperties?.length || 0;
		const propertyFactor = Math.min(1.0, propertyCount / 5); // Scale up to 5 properties

		// Weighted combination - Adjust weights as needed
		const totalFactor =
			0.3 * intentFactor +
			0.15 * lengthFactor +
			0.3 * knowledgeFactor +
			0.25 * propertyFactor; // Added property weight

		let budget = Math.round(
			baseBudget + totalFactor * (maxBudget - baseBudget),
		);

		// Ensure budget is within valid range [1024, max_tokens - safety_margin]
		budget = Math.max(1024, budget);
		const effectiveMaxTokens = parseInt(
			process.env.CLAUDE_MAX_TOKENS || '64000',
			10,
		);
		budget = Math.min(budget, effectiveMaxTokens - 16000); // Leave room for response

		logger.info(
			`[ResponseGenerator] Calculated thinking budget: ${budget} tokens (Factors: Intent=${intentFactor.toFixed(2)}, Len=${lengthFactor.toFixed(2)}, KG=${knowledgeFactor.toFixed(2)}, Props=${propertyFactor.toFixed(2)})`,
		);

		return budget;
	}

	/**
	 * Enhance system message with RAG knowledge, property data, expert prompt, and instructions.
	 */
	/**
	 * Enhance system message with gathered knowledge for Claude 3.7
	 */
	private enhanceSystemMessageWithContext(
		baseSystemPrompt: string,
		expertPrompt: string,
		gatheredKnowledge: string,
		knowledgeSources: KnowledgeSource[],
		homeProperties: PropertyDetail[],
		homeSearchError?: string, // Error from HG service catch block or Promise rejection
		useExtendedThinking?: boolean,
		intentData?: IntentClassification,
		// --- ADDED: Pass full results to check for tool errors ---
		knowledgeResult?: KnowledgeResult,
		homeResult?: HomeResult,
	): string {
		// Consolidate long-term memories if they were appended earlier to baseSystemPrompt under a marker
		// Pattern: "## LONG_TERM_MEMORIES" section; ensure it's bounded in size.
		if (baseSystemPrompt.includes('## LONG_TERM_MEMORIES')) {
			const sections = baseSystemPrompt.split('## LONG_TERM_MEMORIES');
			if (sections.length > 1) {
				const head = sections[0];
				let tail = sections[1];
				// Keep only first N lines of memories to cap token usage
				const lines = tail.split('\n').filter(l => l.trim().length > 0);
				const MAX_MEMORY_LINES = 25; // adjustable cap
				if (lines.length > MAX_MEMORY_LINES) {
					const kept = lines.slice(0, MAX_MEMORY_LINES);
					kept.push(`... (${lines.length - MAX_MEMORY_LINES} older memory lines omitted for brevity)`);
					tail = '\n' + kept.join('\n') + '\n';
				}
				baseSystemPrompt = head + '## LONG_TERM_MEMORIES' + tail;
			}
		}

		// Cap gatheredKnowledge length defensively (some upstream callers already truncate)
		const MAX_KNOWLEDGE_CHARS = 120000; // leave ample headroom under context window
		if (gatheredKnowledge && gatheredKnowledge.length > MAX_KNOWLEDGE_CHARS) {
			gatheredKnowledge = gatheredKnowledge.substring(0, MAX_KNOWLEDGE_CHARS) + `\n...[Truncated ${gatheredKnowledge.length - MAX_KNOWLEDGE_CHARS} chars]`;
		}
		let enhancedMessage = `${baseSystemPrompt}\n\n## CORE TASK & PERSONA\n${expertPrompt}\n\n`;

		// --- Knowledge Section ---
		enhancedMessage += '## KNOWLEDGE GATHERING RESULTS (RAG)\n';
		const kgServiceError = (knowledgeResult as any)?.error;
		const kgSummaryIndicatesError = knowledgeResult?.knowledgeSummary
			?.toLowerCase()
			.includes('fail');
		const kgToolErrors = (knowledgeResult?.toolResults || [])
			.map((tr) => this.parseToolError(tr))
			.filter((err) => err !== null);

		if (kgServiceError || kgSummaryIndicatesError) {
			enhancedMessage += `**Status:** Knowledge gathering phase encountered an error.\n`;
			// Show summarized error details (not raw stack traces)
			if (kgServiceError) {
				enhancedMessage += `**Error Details:** ${this.truncateForPrompt(String(kgServiceError), 300)}\n`;
			}
			if (kgSummaryIndicatesError && knowledgeResult?.knowledgeSummary) {
				enhancedMessage += `**Summary:** ${this.truncateForPrompt(knowledgeResult.knowledgeSummary, 200)}\n`;
			}
			enhancedMessage += `**Instruction:** Inform the user you couldn't retrieve all necessary background information due to a system issue. Proceed cautiously.\n`;
		} else if (kgToolErrors.length > 0) {
			enhancedMessage += `**Status:** Completed, but ${kgToolErrors.length} specific knowledge tool call(s) failed.\n`;
			kgToolErrors.forEach((err, idx) => {
				enhancedMessage += `- Tool Error ${idx + 1}: ${err?.error || 'Unknown error'}\n`;
			});
			enhancedMessage += `**Instruction:** Acknowledge that some specific data points might be missing due to tool errors.\n`;
		} else if (gatheredKnowledge) {
			enhancedMessage += `**Status:** Success.\n`;
			enhancedMessage += `**Knowledge Found:**\n${this.truncateForPrompt(gatheredKnowledge, 50000)}\n`;
			// List sources if present
			if (knowledgeSources && knowledgeSources.length > 0) {
				enhancedMessage += `\n**Sources Used:**\n`;
				knowledgeSources.slice(0, 5).forEach((src, idx) => {
					const srcTitle = src.title || src.id || 'Untitled Source';
					enhancedMessage += `  - [${srcTitle}]`;
					if (src.url) enhancedMessage += ` (${src.url})`;
					enhancedMessage += '\n';
				});
				if (knowledgeSources.length > 5) {
					enhancedMessage += `  - ...and ${knowledgeSources.length - 5} more.\n`;
				}
			}
		} else {
			enhancedMessage +=
				'**Status:** Completed, but no specific RAG knowledge was found or needed.\n';
		}
		enhancedMessage += '---\n';

		// --- Property Search Section ---
		enhancedMessage += '## PROPERTY SEARCH RESULTS\n';
		const hgToolErrors = (homeResult?.toolResults || [])
			.map((tr) => this.parseToolError(tr))
			.filter((err) => err !== null);
		let hgCombinedError = homeSearchError; // Start with service-level error

		// If no service error, check for tool errors
		if (!hgCombinedError && hgToolErrors.length > 0) {
			hgCombinedError = `Encountered issues with ${hgToolErrors.length} property search step(s). Results might be incomplete.`;
		}

		if (hgCombinedError) {
			enhancedMessage += `**Status:** Property search phase encountered an issue.\n`;
			enhancedMessage += `**Details:** ${this.truncateForPrompt(hgCombinedError, 250)}\n`;
			enhancedMessage += `**Instruction:** Inform the user you had trouble searching for properties due to a technical issue. Apologize and suggest refining the search or trying again later. Do NOT show raw technical errors.\n`;
		} else if (homeProperties && homeProperties.length > 0) {
			enhancedMessage += `**Status:** Success. Found ${homeProperties.length} properties.\n`;
			enhancedMessage += `**Full Property Details Found:**\n\n`; // Changed heading

			const propertyJson = JSON.stringify(homeProperties, null, 2);
			enhancedMessage += `\`\`\`json\n${propertyJson}\n\`\`\`\n\n`;
		} else {
			enhancedMessage +=
				'**Status:** Completed successfully, but the property search tool did not find relevant properties matching the current criteria.\n';
			enhancedMessage +=
				'**Instruction:** Inform the user that no properties matched their exact criteria. Suggest broadening the search (e.g., price range, location, features) or exploring different quicklists.\n';
		}
		enhancedMessage += '---\n';

		// --- Section: Core Response Instructions (Adjusted for Errors) ---
		enhancedMessage += `
## RESPONSE GENERATION INSTRUCTIONS
1.  **Synthesize:** Integrate information from GATHERED KNOWLEDGE and PROPERTY SEARCH RESULTS.
2.  **Address Issues:** If issues occurred (indicated above, e.g., KG errors, HG errors, or HG finding zero results), **politely inform the user**. Explain the situation simply (e.g., "I couldn't find properties matching *exactly* that," or "I encountered a temporary issue searching properties," or "Some background data might be missing"). **Do not expose raw error details.** Apologize if appropriate for errors.
3.  **Adapt:** If crucial data is missing due to errors or zero results, adapt your response and suggest alternative actions (e.g., refining search, asking clarifying questions).
4.  **Fulfill Core Task:** Focus on the CORE TASK & PERSONA using the *available* information.
5.  **Accuracy & Clarity:** Be accurate, use markdown, avoid jargon.
6.  **Action Tools:** Use if necessary.
${useExtendedThinking ? `7.  **Extended Thinking:** Apply deeper analysis as outlined below, considering any data limitations due to errors.\n` : ''}
`;

		// --- Add Extended Thinking Approach (if applicable) ---
		if (useExtendedThinking) {
			enhancedMessage += `
## EXTENDED THINKING APPROACH
-   **Deconstruct:** Break down complex queries into smaller, manageable parts.
-   **Analyze:** Systematically evaluate the provided knowledge and property data.
-   **Connect:** Identify relationships and implications between different pieces of information.
-   **Infer & Reason:** Draw logical conclusions and provide justification for your analysis.
-   **Consider Trade-offs:** Acknowledge pros and cons, risks and rewards where applicable.
-   **Structure:** Organize your complex thoughts into a clear, coherent, and accessible response.
`;
		}

		// --- Add Intent-Specific Guidance (if applicable) ---
		if (intentData?.primaryIntent) {
			enhancedMessage += this.getIntentSpecificGuidance(
				intentData.primaryIntent,
			);
		}

		// --- Add Parallel Tool Use Instructions (now mainly handled by claudeService, but can reinforce here) ---
		// enhancedMessage += `
		// ## PARALLEL TOOL USE INSTRUCTIONS (If using Action Tools)
		// - If multiple tool calls are needed to fulfill the request, generate them simultaneously in a single response turn.
		// `;

		return enhancedMessage.trim();
	}

	/**
	 * Automatically suggest newly saved homes to compatible clients
	 * Runs in background to avoid blocking the main response
	 */
	private async autoSuggestHomesToClients(
		savedHomeIds: string[],
		userId: string,
		requestId: string,
	): Promise<void> {
		try {
			logger.info(
				`[${requestId}] Starting auto-suggest process for ${savedHomeIds.length} homes...`,
			);

			// Get the user's active buyer clients
			const activeClients = await Client.findAll({
				where: {
					realtorId: userId,
					clientType: 'Current Buyer',
				},
			});

			if (activeClients.length === 0) {
				logger.debug(
					`[${requestId}] No active buyer clients found for user ${userId}`,
				);
				return;
			}

			// Get the saved homes
			const homes = await homeSaveService.getHomesByIds(savedHomeIds);

			let totalSuggestions = 0;
			const suggestionPromises: Promise<any>[] = [];

			for (const home of homes) {
				for (const client of activeClients) {
					// Check if client would be interested in this home
					if (client.matchesHomeCriteria(home)) {
						const compatibilityScore =
							client.getCompatibilityScore(home);

						// Only auto-suggest if compatibility score is high enough
						if (compatibilityScore >= 70) {
							const suggestionPromise = homeSaveService
								.associateHomeWithClient(
									home.id,
									client.id,
									'suggested',
									userId,
								)
								.then((result) => {
									if (result.success) {
										totalSuggestions++;
										logger.debug(
											`[${requestId}] Auto-suggested home ${home.id} to client ${client.id} (compatibility: ${compatibilityScore}%)`,
										);
									}
									return result;
								});

							suggestionPromises.push(suggestionPromise);
						}
					}
				}
			}

			// Wait for all suggestions to complete
			await Promise.allSettled(suggestionPromises);

			logger.info(
				`[${requestId}] Auto-suggest process completed. Made ${totalSuggestions} suggestions across ${activeClients.length} clients for ${homes.length} homes.`,
			);
		} catch (error) {
			logger.error(
				`[${requestId}] Error in auto-suggest process:`,
				error,
			);
		}
	}

	/**
	 * Helper to safely parse tool result output for error info.
	 * Returns error details object if found, otherwise null.
	 */
	private parseToolError(
		toolResult: ToolResult,
	): { success: false; error: string; errorDetails?: string } | null {
		if (!toolResult || typeof toolResult.output !== 'string') {
			return null; // Not a valid result or output isn't string
		}
		try {
			const data = JSON.parse(toolResult.output);
			if (data && data.success === false && data.error) {
				return {
					success: false,
					error: data.error,
					errorDetails: data.errorDetails,
				};
			}
			return null; // Parsed successfully, but not an error structure we recognize
		} catch (e) {
			return null; // Not valid JSON
		}
	}

	/**
	 * Create a concise summary of gathered knowledge
	 */
	public createKnowledgeSummary(
		knowledge: string,
		sources: KnowledgeSource[],
	): string {
		// Extract high-confidence sources
		const highConfidenceSources = sources
			.filter((s) => s.confidence && s.confidence > 0.8)
			.slice(0, 5);

		// Create a summary from high-confidence sources
		let summary = 'This knowledge base contains information on ';

		// Extract key topics from sources
		const topics = new Set<string>();
		highConfidenceSources.forEach((source) => {
			if (source.metadata?.topics) {
				source.metadata.topics.forEach((topic: string) =>
					topics.add(topic),
				);
			}
		});

		// Add topics to summary
		if (topics.size > 0) {
			summary += Array.from(topics).slice(0, 5).join(', ') + '. ';
		} else {
			// Extract from title if no topics
			const titles = highConfidenceSources
				.map((s) => s.title?.toLowerCase())
				.filter(Boolean);

			if (titles.length > 0) {
				summary += titles.slice(0, 3).join(', ') + '. ';
			}
		}

		// Add source information
		summary += `Information is drawn from ${sources.length} sources including `;

		// Get unique source names
		const sourceNames = new Set<string>();
		sources.forEach((source) => {
			if (source.metadata?.source) {
				sourceNames.add(source.metadata.source);
			}
		});

		if (sourceNames.size > 0) {
			summary += Array.from(sourceNames).slice(0, 3).join(', ') + '.';
		} else {
			summary += 'various real estate knowledge sources.';
		}

		return summary;
	}

	/**
	 * Get intent-specific guidance for response generation
	 */
	private getIntentSpecificGuidance(intent: string): string {
		switch (intent) {
			case 'investment_analysis':
				return `
## INVESTMENT ANALYSIS GUIDANCE
- Present financial metrics with clarity and context
- Acknowledge risk factors alongside potential returns
- Structure analysis to highlight key decision factors
- Include both short and long-term financial perspectives
- When possible, provide comparative context for metrics
- Provide Advice on what do to for the investment, with examples and real life scenarios, and backed by granularly intense reasoning
- Also give definitive advice, however when this is provided, add a note that this is not investment advice and should not be used as a substitute for investment counsel
`;

			case 'market_analysis':
				return `
## MARKET ANALYSIS GUIDANCE
- Emphasize recent market trends and their implications
- Connect broader market conditions to the specific query
- Balance quantitative data with qualitative insights
- Acknowledge market uncertainties where appropriate
- Focus on forward-looking implications rather than just historical data
- Provide Advice on what do to for the market, with examples and real life scenarios, and backed by granularly intense reasoning
- Also give definitive advice, however when this is provided, add a note that this is not financial advice and should not be used as a substitute for financial counsel
`;

			case 'property_evaluation':
				return `
## PROPERTY EVALUATION GUIDANCE
- Balance objective property metrics with subjective quality factors
- Present comparative context for property features and pricing
- Address both current value and future potential
- Note significant property advantages and disadvantages
- Consider location factors and their long-term implications
- Provide Advice on what do to for the property, with examples and real life scenarios, and backed by granularly intense reasoning
- Also give definitive advice, however when this is provided, add a note that this is not property advice and should not be used as a substitute for legal counsel
`;

			case 'legal_compliance':
				return `
## LEGAL COMPLIANCE GUIDANCE
- Emphasize factual accuracy while acknowledging regulatory complexity
- Note that guidance is informational, not legal advice
- Highlight critical compliance requirements clearly
- Balance compliance details with practical implementation guidance
- Note jurisdictional factors where relevant
- Provide Advice on how to comply with the regulations, what to do if you are not compliant, and what to do if you are compliant, with examples and real life scenarios
- Also give definitive advice, however when this is provided, add a note that this is not legal advice and should not be used as a substitute for legal counsel
`;

			case 'financing_advice':
				return `
## FINANCING GUIDANCE
- Present financing options with balanced perspective on advantages and drawbacks
- Connect financial structures to client-specific factors when possible
- Emphasize key decision factors rather than exhaustive details
- Balance short-term considerations with long-term implications
- Include qualifying factors for financing options when relevant
- Provide Advice their financial situation, what they should or should not do, with examples and real life scenarios, and backed by granularly intense reasoning
- Also give definitive advice, however when this is provided, add a note that this is not financial advice and should not be used as a substitute for financial counsel
`;

			default:
				return '';
		}
	}

	/**
	 * Truncate text for prompt inclusion with intelligent chunking
	 */
	private truncateForPrompt(text: string, maxLength: number): string {
		if (!text || text.length <= maxLength) return text;

		// Find a good breaking point near the middle
		const midpoint = Math.floor(maxLength / 2);

		// Get first half with clean section break
		let firstHalf = text.substring(0, midpoint);
		const lastBreakInFirst = Math.max(
			firstHalf.lastIndexOf('\n## '),
			firstHalf.lastIndexOf('\n\n'),
			firstHalf.lastIndexOf('. '),
		);

		if (lastBreakInFirst > maxLength * 0.3) {
			firstHalf = text.substring(0, lastBreakInFirst + 1);
		}

		// Get last half with clean section break
		let lastHalf = text.substring(text.length - midpoint);
		const firstBreakInLast = Math.min(
			lastHalf.indexOf('\n## ') !== -1
				? lastHalf.indexOf('\n## ')
				: Number.MAX_SAFE_INTEGER,
			lastHalf.indexOf('\n\n') !== -1
				? lastHalf.indexOf('\n\n')
				: Number.MAX_SAFE_INTEGER,
			lastHalf.indexOf('. ') !== -1
				? lastHalf.indexOf('. ')
				: Number.MAX_SAFE_INTEGER,
		);

		if (firstBreakInLast < midpoint * 0.3) {
			lastHalf = text.substring(
				text.length - midpoint + firstBreakInLast,
			);
		}

		return `${firstHalf}\n\n[...additional knowledge truncated...]\n\n${lastHalf}`;
	}
}

export default new responseGeneratorService();
