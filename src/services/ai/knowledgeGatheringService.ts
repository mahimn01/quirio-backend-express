/**
 * @file knowledgeGatheringService.ts
 * Optimized knowledge gathering service for Liora's advanced RAG capabilities
 * Uses an iterative, agent-style loop for dynamic knowledge retrieval via tools,
 * followed by a synthesis step. Designed for Claude 3.7 Sonnet.
 */

import logger from '../../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import { Message as MessageModel, MessagePhase } from '../../models/message.model';
import { KnowledgeSource, MessageStatus } from '../../models/message.model';
import { Chat } from '../../models/chat.model';
import { getKnowledgeTools } from './tools/definitions'; // Knowledge-specific tools
import attachmentManager from './attachments/AttachmentManager';
import { formatMessagesWithAttachments } from './formatters/messageFormatter';
import websocketService from '../websocketService';
// Removed import for streamingService as it's not directly used here;
// DB/WS updates are handled directly or via claudeService internal mechanisms if applicable.
import { claudeService } from './claudeService'; // Use the provided claudeService
import { openaiService } from './openai/OpenAIService';
import { ClientDetails } from '../client/types';
import { IntentClassification } from './intentClassificationService';
import handleToolCalls from './tools/handlers'; // Central tool handler
import { ToolResult } from './types'; // Central ToolResult type
import { batchRetrieveRealEstateKnowledgeTool } from './rag/ragToolDefinition'; // Import the new tool

// Import types from central types definition
import {
	MessageAttachment,
	ChatCompletionMessageParam,
	StreamingOptions, // Keep for handleToolCalls if needed, but loop uses direct claudeService calls
	ClaudeToolCall, // Keep for handling tool calls
	ThinkingProgress, // Keep for potential future use
	ClaudeResponse, // Type for Claude API response
} from './types';

// --- Prompts for Iterative Knowledge Gathering ---

// **ENHANCED INITIAL PROMPT:** More forceful instructions, example queries
const INITIAL_GATHERING_PROMPT = `You are Liora's specialized knowledge gathering assistant. Your SOLE TASK in this first turn is to INITIATE information gathering for the user's query by making MULTIPLE parallel tool calls to 'retrieve_real_estate_knowledge'. DO NOT WRITE ANY CONVERSATIONAL TEXT.

USER QUERY: "{query}"
INTENT: {intent}
TRANSACTION STAGE: {stage}
CLIENT CONTEXT: {clientContext}

AVAILABLE TOOLS:
{tool_descriptions}

INITIAL GATHERING INSTRUCTIONS:
1.  Analyze the user query, intent, and context carefully.
2.  Identify **3-5 distinct key pieces of specific information** needed to form a baseline understanding.
3.  **CRITICAL:** Generate **multiple (3-5) parallel tool calls** using 'retrieve_real_estate_knowledge' simultaneously in this response.
4.  **For EACH tool call, formulate a SPECIFIC, DETAILED question in the "query" parameter.**
    *   GOOD Example Query: "What were the median home prices in Austin, TX for Q1 2024?"
    *   BAD Example Query: "Find market info for Austin" <-- TOO GENERIC!
    *   BAD Example Query: "" <-- EMPTY IS INVALID!
5.  Strategically use parameters like 'documentType', 'location', 'precisenessLevel' etc., varying them across calls to gather diverse information efficiently.
6.  **ABSOLUTELY NO conversational text or summaries.** Your output MUST contain ONLY the tool call requests.`;

// **ENHANCED ITERATIVE PROMPT:** Clearer instructions on using previous results and signaling completion
const ITERATIVE_GATHERING_PROMPT = `Based on the original query ("{query}"), client context ("{clientContext}"), and the tool results provided in the previous turn (see message history):

ITERATIVE GATHERING INSTRUCTIONS:
1.  **Analyze Previous Results:** Review the content retrieved in the last turn. Identify specific knowledge gaps, ambiguities, or areas needing more detail relative to the original query. Note any tool calls that failed or returned no results.
2.  **Decide Next Steps:**
    *   **If More Specific Info Needed:** Formulate 1-3 NEW, highly targeted questions to fill ONLY the identified gaps. Generate simultaneous 'retrieve_real_estate_knowledge' tool calls with these precise "query" parameters. Focus ONLY on getting the missing pieces. DO NOT repeat previous successful queries unless refining them significantly. Address any previous tool failures by retrying with a modified, valid query if appropriate. **Output ONLY the new tool calls.**
    *   **If Sufficient Info Gathered OR Cannot Proceed:** Respond with **NO tool calls and NO text**. An empty response signals completion of the gathering phase. Do this if all necessary information seems present OR if previous tool calls consistently failed (e.g., due to invalid queries you couldn't fix) and you cannot gather more.
3.  **CRITICAL:** Your purpose is ONLY to request *additional specific* information via tool calls OR signal completion. **DO NOT summarize, synthesize, or write any conversational text.**`;

// **ENHANCED SYNTHESIS PROMPT:** (Minor refinement for clarity)
const SYNTHESIS_PROMPT = `You are an expert real estate knowledge synthesis system. Your task is to extract and organize the key factual information from the provided tool results relevant to the user's query.

USER QUERY: "{query}"
INTENT: {intent}
TRANSACTION STAGE: {stage}
CLIENT CONTEXT: {clientContext}

--- GATHERED TOOL RESULTS (Raw data from successful knowledge tool calls) ---
{allToolResults}
--- END OF TOOL RESULTS ---

SYNTHESIS INSTRUCTIONS:
1.  Review the provided tool results. Focus ONLY on the 'content' within successful results.
2.  Extract the most important facts, data points, and descriptions directly answering or relating to the user's original query: "{query}".
3.  Organize the extracted information logically using clear markdown headings (e.g., ## Key Form Details, ## Transaction Stages). Keep it concise.
4.  If results provide conflicting information, note it briefly (e.g., "Note: Source A states X, while Source B states Y."). Do not elaborate extensively.
5.  Maintain factual accuracy based *only* on the provided results. Do not add external information, opinions, or assumptions. Do not interpret heavily.
6.  **DO NOT** create an "Executive Summary" unless there are more than 5 substantial result sections.
7.  **DO NOT** include conversational filler, greetings, or apologies. Output ONLY the organized factual information. If no relevant information was found in the results, output only the text: "No specific details were found in the retrieved documents regarding the query."`;

/**
 * Knowledge Gathering Service using an iterative, agent-style loop.
 */
export class KnowledgeGatheringService {
	private knowledgeTools: any[];
	// Context limit is mainly relevant for the prompt, not strictly enforced here
	private claudeContextLimit: number = 180000; // Use a realistic limit (Sonnet 3.5 is 200k)

	constructor() {
		this.knowledgeTools = getKnowledgeTools(); // Load knowledge-specific tools
		logger.info(
			'Iterative Knowledge Gathering Service (Agent Style) initialized WITH BATCH TOOL',
		);
	}

	/**
	 * Executes the knowledge gathering process using an iterative loop and final synthesis.
	 *
	 * @param userQuery The user's query text.
	 * @param intentData Intent classification information.
	 * @param attachments Optional message attachments for context.
	 * @param chatId The current chat ID for websocket updates.
	 * @param threadId The current thread ID (might be same as chatId).
	 * @param messageId The current message ID for DB updates and tracking.
	 * @param clientDetails Optional client profile information.
	 * @returns A promise resolving to the gathered knowledge, sources, results, and summary.
	 */
	async gatherKnowledgeForQuery(
		userQuery: string,
		intentData: IntentClassification,
		attachments: MessageAttachment[] = [],
		chatId: string,
		threadId: string,
		messageId: string,
		clientDetails?: ClientDetails | null,
	): Promise<{
		gatheredKnowledge: string; // Synthesized knowledge text
		knowledgeSources: KnowledgeSource[]; // Structured sources derived from results
		toolResults: ToolResult[]; // Raw tool results from all iterations
		knowledgeSummary: string; // Summary extracted from synthesis
		maxIterationsReached?: boolean; // Flag to indicate if max iterations was reached
	}> {
		const requestId = uuidv4().substring(0, 8);
		const startTime = Date.now();
		logger.info(
			`[${requestId}] Starting iterative knowledge gathering for message ${messageId}, query: "${userQuery.substring(0, 50)}..."`,
		);

		// --- State Initialization ---
		const allToolResults: ToolResult[] = [];
		let allKnowledgeSources: KnowledgeSource[] = [];
		let knowledgeSummary = '';
		let synthesizedKnowledge = ''; // Will hold the final synthesized text
		let currentPhase = MessagePhase.KNOWLEDGE;
		let knowledgeProgress = 0;
		let maxIterationsReached = false; // Track if max iterations was reached
		const MAX_TOOL_CHAIN_ITERATIONS = 10; // Adjusted max iterations for gathering

		try {
			// Initial progress update
			await this.updateKnowledgeProgress(
				messageId,
				chatId,
				0,
				'Starting knowledge gathering',
				currentPhase,
				MessageStatus.GATHERING, // Initial status
			);

			// Prepare context and tools
			const clientContextStr = this.formatClientContext(clientDetails);
			const toolDescriptions = this.knowledgeTools
				.map((t) => `- ${t.name}: ${t.description}`) // Simple list format
				.join('\n');
			const claudeTools = claudeService.convertToolsToClaudeFormat(
				this.knowledgeTools,
				'knowledge', // Assuming tool definitions have a 'toolType' property
			);

			// Minimal guidance for knowledge gathering - let Claude 4's natural behavior handle context
			let fileHandlingGuidance = '';
			if (attachments && attachments.length > 0) {
				fileHandlingGuidance = `

<knowledge_gathering_context>
Note: ${attachments.length} file(s) attached. Focus knowledge gathering on external real estate information, not attached files.
</knowledge_gathering_context>

`;
			}

			// Prepare initial prompt
			const initialPromptText = INITIAL_GATHERING_PROMPT.replace(
				'{query}',
				userQuery,
			)
				.replace('{intent}', intentData.primaryIntent || 'unknown')
				.replace(
					'{stage}',
					intentData.transactionStage || 'not_applicable',
				)
				.replace('{clientContext}', clientContextStr)
				.replace('{tool_descriptions}', toolDescriptions) + fileHandlingGuidance;

			// Process attachments if any (convert them to Claude format)
			let attachmentContent: any[] = [];
			if (attachments && attachments.length > 0) {
				try {
					const rawAttachmentResults = await attachmentManager.processAttachments(attachments);
					// Filter attachment metadata to reduce confusion for Claude - only keep essential fields
					const attachmentResults = attachmentManager.filterAttachmentMetadataForClaude(rawAttachmentResults);
					attachmentContent = attachmentResults
						.filter(result => result.success)
						.map(result => {
							if (result.fileBlock) {
								// For PDFs and images with fileBlock
								return result.fileBlock;
							} else if (result.metadata.base64Data) {
								// For other files with base64 data
								return {
									type: 'text',
									text: `File: ${result.metadata.fileName}\nContent: ${result.metadata.base64Data}`
								};
							}
							return null;
						})
						.filter(content => content !== null);
				} catch (error) {
					logger.error(
						`[${requestId}] Error processing attachments: ${error}`,
					);
					// Decide how to handle: continue without attachments or throw?
					// Continuing without for now.
				}
			}

			// Format initial message(s) with attachments
			// Place the detailed prompt in the first user message.
			let initialMessages: ChatCompletionMessageParam[] = [
				{ role: 'user', content: initialPromptText },
			];
			initialMessages = formatMessagesWithAttachments(
				initialMessages,
				attachmentContent,
			);


			// --- Prepare for Iterative Loop ---
			const currentMessagesForLoop: ChatCompletionMessageParam[] = initialMessages;
			let toolChainIteration = 0;
			let shouldContinueToolChain = true;

			const baseApiParams: Omit<
				Parameters<typeof claudeService.streamMessage>[0],
				'messages'
			> = {
				model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
				max_tokens: 4096, // Max tokens for the gathering *turn* (mainly tool calls + maybe short text)
				system: `You are an iterative knowledge gathering assistant for a real estate AI named Liora. Your sole purpose in this phase is to use the available knowledge tools to collect all necessary information required to eventually answer the user's query: "${userQuery}". Follow the instructions in the user messages precisely. Focus ONLY on identifying information gaps and requesting information via parallel tool calls. Do NOT generate conversational text or summaries until the final synthesis phase (which is handled separately). Signal completion by making NO tool calls.`,
				// temperature omitted; sanitizer removes when not thinking
				tools: claudeTools.length > 0 ? claudeTools : undefined,
				// No 'thinking' needed for the gathering loop itself usually
			};

			logger.info(
				`[${requestId}] Starting iterative knowledge gathering loop (Max iterations: ${MAX_TOOL_CHAIN_ITERATIONS}).`,
			);

			// --- Iterative Tool Calling Loop ---
			while (
				shouldContinueToolChain &&
				toolChainIteration < MAX_TOOL_CHAIN_ITERATIONS
			) {
				toolChainIteration++;
				currentPhase =
					toolChainIteration === 1
						? MessagePhase.KNOWLEDGE
						: MessagePhase.KNOWLEDGE_DEEP;
				knowledgeProgress = Math.min(
					80, // Cap progress during gathering phase
					Math.floor(
						(toolChainIteration / MAX_TOOL_CHAIN_ITERATIONS) * 80,
					),
				);
				const currentStatus =
					toolChainIteration === 1
						? MessageStatus.GATHERING
						: MessageStatus.GATHERING_DEEP;

				logger.info(
					`[${requestId}] Starting knowledge gathering iteration #${toolChainIteration}`,
				);
				await this.updateKnowledgeProgress(
					messageId,
					chatId,
					knowledgeProgress,
					`Gathering iteration ${toolChainIteration}`,
					currentPhase,
					currentStatus,
				);

				// --- Call Provider for this iteration ---
				let currentIterationToolCalls: ClaudeToolCall[] = [];
				let currentIterationText = ''; // To capture any (unwanted) text from LLM
				let claudeIterationResponse: ClaudeResponse | null = null;

				try {
					const iterationStreamingOptions: StreamingOptions = {
						messageId: messageId,
						onComplete: (fullMsg: ClaudeResponse) => {
							logger.debug(
								`[${requestId}] Iteration ${toolChainIteration} stream completed internally.`,
							);
							claudeIterationResponse = fullMsg;
						},
						onError: (err: Error) => {
							logger.error(
								`[${requestId}] Iteration ${toolChainIteration} stream error callback: ${err.message}`,
							);
						},
						onToolCall: (toolCall) => {
							this.updateMessageWithKnowledgeTool(messageId, chatId, toolCall, false);
						},
						onToolCallComplete: (toolCall) => {
							// Optional: Mark tool call as stream-complete in DB/UI
						},
					};

					const provider = (process.env.AI_PROVIDER || 'openai').toLowerCase();
					if (provider === 'openai') {
						const openaiParams: any = {
							model: process.env.OPENAI_MODEL || 'gpt-5',
							max_tokens: 4000,
							messages: currentMessagesForLoop,
							system: `You are an iterative knowledge gathering assistant. Use the available tools to collect necessary information only. Output tool calls or stay empty.`,
							tools: this.knowledgeTools,
						};
						claudeIterationResponse = await openaiService.streamMessage(
							openaiParams,
							iterationStreamingOptions,
						);
					} else {
						claudeIterationResponse = await claudeService.streamMessage(
							{
								...baseApiParams,
								messages: currentMessagesForLoop,
								model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
								max_tokens: Number(process.env.CLAUDE_MAX_TOKENS) || 50000,
							},
							iterationStreamingOptions,
						);
					}

					if (claudeIterationResponse) {
						currentIterationToolCalls = claudeService.extractToolCalls(
							claudeIterationResponse.content,
						);
						currentIterationText = claudeService.extractTextContent(
							claudeIterationResponse.content,
						);
						if (currentIterationText.trim()) {
							logger.warn(
								`[${requestId}] Iteration ${toolChainIteration}: LLM generated unexpected text: "${currentIterationText.substring(0, 100)}..."`,
							);
						}
					} else {
						throw new Error(
							'Claude service streamMessage did not return a response object.',
						);
					}

				} catch (iterationError: any) {
					logger.error(
						`[${requestId}] Iteration ${toolChainIteration} failed during API call: ${iterationError.message}`,
						iterationError,
					);
					await this.updateMessageStatus(
						messageId,
						chatId,
						MessageStatus.ERROR,
					);
					throw iterationError;
				}

				// --- Process Tool Calls (if any) ---
				if (currentIterationToolCalls.length > 0) {
					logger.info(
						`[${requestId}] Iteration ${toolChainIteration}: Received ${currentIterationToolCalls.length} tool call(s). Executing...`,
					);
					await this.updateMessageStatus(
						messageId,
						chatId,
						MessageStatus.TOOL_RUNNING,
					);

					// Get userId from chat for tool authentication
					let userId: string | undefined;
					if (chatId) {
						try {
							const chat = await Chat.findByPk(chatId);
							userId = chat?.userId;
						} catch (error) {
							logger.warn(`[${requestId}] Could not retrieve userId from chat ${chatId}:`, error);
						}
					}

					let executedToolResults: ToolResult[] = [];
					try {
						const handlerResult = await handleToolCalls(
							currentIterationToolCalls,
							attachments,
							userQuery,
							{ messageId: messageId },
							userId, // Pass userId for tool authentication
						);

						executedToolResults = handlerResult.toolResults;
						allToolResults.push(...executedToolResults);

						await this.appendKnowledgeToolResults(
							messageId,
							executedToolResults,
						);

						// **ENHANCED: Check for critical tool errors before proceeding**
						const criticalErrorOccurred = false;
						let feedbackForClaude = ''; // Message to guide Claude in the next turn

						executedToolResults.forEach(tr => {
							if (tr.is_error || (typeof tr.output === 'string' && tr.output.includes('"success": false'))) {
								logger.warn(`[${requestId}] Tool call ${tr.tool_call_id} resulted in an error or failure.`);
								try {
									const errorJson = JSON.parse(tr.output as string);
									logger.warn(`[${requestId}] Parsed error details: ${JSON.stringify(errorJson)}`);

									// Specifically check for the MISSING_QUERY error
									if (errorJson.error_type === 'MISSING_QUERY') {
										feedbackForClaude += `\nIMPORTANT FEEDBACK: Tool call ${tr.tool_call_id} failed because the 'query' parameter was missing or empty. You MUST provide a specific question. Please retry this specific information request with a valid 'query'.`;
										// Don't mark as critical, let Claude retry
									} else if (errorJson.error_type === 'INVALID_INPUT') {
										feedbackForClaude += `\nIMPORTANT FEEDBACK: Tool call ${tr.tool_call_id} failed due to invalid input structure. Ensure parameters match the tool schema.`;
										// Don't mark as critical, let Claude retry
									} else if (errorJson.error_type === 'INTERNAL_ERROR') {
										feedbackForClaude += `\nINFO: Tool call ${tr.tool_call_id} failed due to an internal system error. This has been logged. Consider trying a slightly different query for this information if needed.`;
										// Possibly critical depending on context, but maybe let loop finish
										// criticalErrorOccurred = true; // Uncomment to stop loop on internal errors
									} else {
										feedbackForClaude += `\nINFO: Tool call ${tr.tool_call_id} failed. Details: ${errorJson.message || errorJson.error}`;
									}
								} catch (parseError) {
									logger.warn(`[${requestId}] Could not parse error output for tool ${tr.tool_call_id}: ${tr.output}`);
									feedbackForClaude += `\nINFO: Tool call ${tr.tool_call_id} failed with an unclear error message.`;
								}
							}
						});

						if (criticalErrorOccurred) {
							logger.error(`[${requestId}] Critical error occurred during tool execution. Stopping knowledge gathering loop.`);
							await this.updateMessageStatus(messageId, chatId, MessageStatus.ERROR);
							shouldContinueToolChain = false; // Stop the loop
							// Potentially throw an error here to exit the function if preferred
							// throw new Error("Critical tool execution error during knowledge gathering.");
						}


						// Only proceed to update status and prepare next turn if no critical error stopped the loop
						if (shouldContinueToolChain) {
							await this.updateMessageStatus(
								messageId,
								chatId,
								MessageStatus.TOOL_COMPLETE, // Mark tools as done for this iteration
							);

							// --- Prepare messages for the NEXT iteration ---
							// 1. Assistant message with tool usage
							const assistantToolUseContent =
								currentIterationToolCalls.map((tc) => ({
									type: 'tool_use' as const,
									id: tc.id,
									name: tc.name,
									input: tc.input,
								}));
							// Only add assistant message if there were tool calls requested
							if (assistantToolUseContent.length > 0) {
								currentMessagesForLoop.push({
									role: 'assistant',
									content: assistantToolUseContent,
								});
							}

							// 2. User message with tool results AND next instructions + feedback
							const toolResultsMessageContent: ({
								type: 'tool_result';
								tool_use_id: string;
								content: string | object; // Should be the JSON string from the handler
								is_error?: boolean;
							} | {
								type: 'text';
								text: string;
							})[] = executedToolResults.map((tr) => ({
								type: 'tool_result',
								tool_use_id: tr.tool_call_id,
								content: tr.output, // Pass the raw output string (JSON) back
								is_error: tr.is_error ?? (typeof tr.output === 'string' && (tr.output.includes('"success": false') || tr.output.toLowerCase().includes('error'))),
							}));

							

							// Add the next iterative prompt AND any feedback collected
							toolResultsMessageContent.push({
								type: 'text',
								text: ITERATIVE_GATHERING_PROMPT
									.replace('{query}', userQuery)
									.replace('{clientContext}', clientContextStr)
									+ (feedbackForClaude ? `\n\n--- ACTIONABLE FEEDBACK ---\n${feedbackForClaude}\n--- END FEEDBACK ---` : '') // Add feedback here
							});

							currentMessagesForLoop.push({
								role: 'user',
								content: toolResultsMessageContent,
							});

							// Check iteration limit
							if (toolChainIteration >= MAX_TOOL_CHAIN_ITERATIONS) {
								logger.warn(
									`[${requestId}] Reached max knowledge gathering iterations (${MAX_TOOL_CHAIN_ITERATIONS}). Stopping with continuation option.`,
								);
								shouldContinueToolChain = false;
								maxIterationsReached = true; // Set the flag
								
								logger.info(`[${requestId}] Max iterations reached - user can continue with "continue" command`);
							}
						} // end if (shouldContinueToolChain)

					} catch (toolExecError: any) {
						logger.error(
							`[${requestId}] Unhandled error during tool execution phase in iteration ${toolChainIteration}:`,
							toolExecError,
						);
						await this.updateMessageStatus(
							messageId,
							chatId,
							MessageStatus.ERROR,
						);
						shouldContinueToolChain = false; // Stop the loop on unhandled errors in this block

						// Add minimal error info to history before stopping? (Optional)
						const errorResults: ToolResult[] = currentIterationToolCalls.map(tc => ({
							tool_call_id: tc.id,
							output: JSON.stringify({ success: false, error: `Unhandled execution error: ${toolExecError.message}` }),
							is_error: true,
						}));
						allToolResults.push(...errorResults);
						await this.appendKnowledgeToolResults(messageId, errorResults);
					}
				} else { // Else condition for: if (currentIterationToolCalls.length > 0)
					logger.info(
						`[${requestId}] Iteration ${toolChainIteration}: No tool calls requested by Claude. Assuming knowledge gathering loop finished.`,
					);
					shouldContinueToolChain = false; // Stop the loop
				}

			} // --- End of while loop ---

			logger.info(
				`[${requestId}] Knowledge gathering loop completed after ${toolChainIteration} iterations. Total tool results gathered: ${allToolResults.length}.`,
			);

			// --- PHASE: Synthesis (After Gathering Loop) ---
			currentPhase = MessagePhase.SYNTHESIZING;
			await this.updateKnowledgeProgress(
				messageId,
				chatId,
				90,
				'Synthesizing gathered knowledge',
				currentPhase,
				MessageStatus.SYNTHESIZING,
			);

			const formattedToolResults =
				this.formatToolResultsForSynthesisPrompt(allToolResults);

			// **ADD LOGGING FOR SYNTHESIS INPUT**
			logger.debug(`[${requestId}] === Synthesis Input Start ===`);
			logger.debug(formattedToolResults); // Log the actual formatted string
			logger.debug(`[${requestId}] === Synthesis Input End ===`);

			const synthesisPromptText = SYNTHESIS_PROMPT.replace(
				'{query}',
				userQuery,
			)
				.replace('{intent}', intentData.primaryIntent || 'unknown')
				.replace(
					'{stage}',
					intentData.transactionStage || 'not_applicable',
				)
				.replace('{clientContext}', clientContextStr)
				.replace(
					'{allToolResults}',
					this.truncateForPrompt(formattedToolResults, 150000),
				);

			logger.info(`[${requestId}] Synthesis prompt: ${synthesisPromptText}`);

			const synthesisParams = {
				model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
				max_tokens: 16000,
				messages: [{ role: 'user', content: synthesisPromptText }],
				system: `You are a Knowledge Synthesis Expert. Your task is to consolidate the provided raw tool results into a structured, accurate, and objective knowledge base, following the user's instructions precisely. Focus ONLY on the provided results. Do not add external info or make tool calls.`,
				// temperature omitted; sanitizer removes when not thinking
				// No tools needed for synthesis
				tools: undefined,
				// Optional thinking for synthesis
				// thinking: { type: 'enabled' as const, budget_tokens: 16000 }
			};

			// --- Streaming the Synthesis Call ---
			let accumulatedSynthesisText: string | null = "";
			let synthesisResponse: ClaudeResponse | null = null;

			try {
				logger.info(`[${requestId}] Starting knowledge synthesis stream.`);
				const synthesisStreamingOptions: StreamingOptions = {
					messageId: messageId, // For logging/tracking
					onChunk: (chunk, fullText) => {
						accumulatedSynthesisText = fullText; // Accumulate the text as it streams
						// Optional: Emit synthesis progress via websocket if needed
						// websocketService.emitMessageUpdate(chatId, messageId, {
						//     knowledgeStatusLabel: `Synthesizing... (${accumulatedSynthesisText.length} chars)`,
						//     synthesisChunk: chunk // Or send chunks if UI wants to display live
						// });
						logger.debug(`[${requestId}] Synthesis chunk received (${chunk.length} chars)`);
					},
					onComplete: (fullMsg: ClaudeResponse) => {
						logger.info(`[${requestId}] Synthesis stream completed.`);
						synthesisResponse = fullMsg; // Store the final message objec
						logger.info(`[${requestId}] Synthesis response: ${JSON.stringify(fullMsg, null, 2)}`);
						// Final text extraction happens *after* the promise resolves
					},
					onError: (err: Error) => {
						logger.error(
							`[${requestId}] Synthesis stream error callback: ${err.message}`,
						);
						// Error handled by catch block
					},
				};

				// Execute the streaming call for synthesis
				synthesisResponse = await claudeService.streamMessage(
					synthesisParams,
					synthesisStreamingOptions,
				);

				// Now that the stream is complete, extract the final text
				logger.info(`[${requestId}] Synthesis response: ${JSON.stringify(synthesisResponse, null, 2)}`);
				if (synthesisResponse) {
					synthesizedKnowledge = claudeService.extractTextContent(
						synthesisResponse.content,
					);
					// Ensure accumulated text matches final extracted text (useful for debugging)
					if (synthesizedKnowledge.length !== accumulatedSynthesisText.length) {
						logger.warn(`[${requestId}] Discrepancy between accumulated (${accumulatedSynthesisText.length}) and final extracted (${synthesizedKnowledge.length}) synthesis text.`);
						// Prefer the final extracted version
					}
				} else {
					throw new Error('Synthesis streamMessage did not return a response object.');
				}

				knowledgeSummary =
					this.extractSummaryFromSynthesis(synthesizedKnowledge);

				logger.info(
					`[${requestId}] Knowledge synthesis successful. Synthesized text length: ${synthesizedKnowledge.length}, Summary length: ${knowledgeSummary.length}`,
				);

				await this.updateSynthesizedKnowledge(
					messageId,
					synthesizedKnowledge,
					knowledgeSummary,
				);

			} catch (synthError: any) {
				logger.error(
					`[${requestId}] Knowledge synthesis phase failed: ${synthError.message}`,
					synthError,
				);
				synthesizedKnowledge = `Error: Knowledge synthesis failed. Raw results follow:\n\n${formattedToolResults}`;
				knowledgeSummary = 'Synthesis failed.';
				await this.updateSynthesizedKnowledge(
					messageId,
					synthesizedKnowledge,
					knowledgeSummary,
					MessageStatus.ERROR,
				);
			}

			// --- Finalization ---
			allKnowledgeSources =
				this.extractSourcesFromToolResults(allToolResults);
			await this.updateFinalKnowledgeSources(messageId, allKnowledgeSources);

			logger.info(`[${requestId}] Final knowledge sources count: ${allKnowledgeSources.length}`); // Log the correct count

			const totalDuration = Date.now() - startTime;
			logger.info(
				`[${requestId}] Total iterative knowledge gathering and synthesis process completed for message ${messageId} in ${totalDuration}ms.`,
			);

			await this.updateKnowledgeProgress(
				messageId,
				chatId,
				100,
				'Knowledge Gathering Complete',
				MessagePhase.COMPLETE,
				MessageStatus.FORMING, // Ready for response generation
			);

			// Add continuation message if max iterations reached
			if (maxIterationsReached) {
				const continueMessage = `\n\n---\n**Maximum research iterations reached (${MAX_TOOL_CHAIN_ITERATIONS})**\n\nI've reached the maximum number of research iterations while gathering information for your request. I've collected substantial information so far, but there may be more to explore.\n\n**To continue from where I left off, simply type "continue" in your next message.**`;
				synthesizedKnowledge += continueMessage;
			}

			return {
				gatheredKnowledge: synthesizedKnowledge,
				knowledgeSources: allKnowledgeSources,
				toolResults: allToolResults,
				knowledgeSummary: knowledgeSummary,
				maxIterationsReached, // Include this flag in the return
			};
		} catch (error: any) {
			logger.error(
				`[${requestId}] Unhandled error in iterative knowledge gathering for message ${messageId}: ${error.message}`,
				error,
			);
			await this.updateMessageStatus(
				messageId,
				chatId,
				MessageStatus.ERROR,
			);
			return {
				gatheredKnowledge:
					'Knowledge gathering encountered a critical error.',
				knowledgeSources: [],
				toolResults: allToolResults, // Return partial results if any
				knowledgeSummary: 'Error during gathering.',
			};
		}
	}

	// --- Helper Methods ---

	/** Formats client details into a string for the prompt. */
	private formatClientContext(clientDetails?: ClientDetails | null): string {
		if (!clientDetails) {
			return 'No specific client information available.';
		}
		
		// Using a more structured format might be better than JSON stringify
		let context = `Client Name: ${clientDetails.fullName || 'N/A'}\n`;
		context += `Client Type: ${clientDetails.clientType || 'N/A'}\n`;
		
		// Financial information
		if (clientDetails.annualIncome) context += `Annual Income: $${clientDetails.annualIncome.toLocaleString()}\n`;
		if (clientDetails.creditScore) context += `Credit Score: ${clientDetails.creditScore}\n`;
		if (clientDetails.employmentStatus) context += `Employment: ${clientDetails.employmentStatus}\n`;
		
		// Home ownership/selling status for sellers
		const isSellerType = clientDetails.clientType?.toLowerCase().includes('seller');
		if (isSellerType || clientDetails.currentHome || clientDetails.homeBeingSold) {
			context += `\n--- Home Ownership & Selling Status ---\n`;
			if (clientDetails.currentHome)
				context += `Current Home: ${clientDetails.currentHome}\n`;
			if (clientDetails.homeBeingSold) {
				context += `Home Being Sold: ${clientDetails.homeBeingSold}\n`;
				if (clientDetails.currentHome && clientDetails.homeBeingSold) {
					const isSame = clientDetails.currentHome.toLowerCase().trim() === clientDetails.homeBeingSold.toLowerCase().trim();
					context += `Same Property: ${isSame ? 'Yes' : 'No'}\n`;
				}
			}
			if (clientDetails.isSellingCurrentHome !== null && clientDetails.isSellingCurrentHome !== undefined)
				context += `Selling Current Home: ${clientDetails.isSellingCurrentHome ? 'Yes' : 'No'}\n`;
		}
		
		// Contextual buyer preferences based on client type
		const clientTypeLower = clientDetails.clientType?.toLowerCase() || '';
		if (clientTypeLower.includes('seller')) {
			context += `\n--- Previous Buyer Preferences (from when client was buying) ---\n`;
		} else if (clientTypeLower.includes('inactive') || clientTypeLower.includes('past')) {
			context += `\n--- Previous Buyer Preferences (client currently inactive) ---\n`;
		} else {
			context += `\n--- Current Buyer Preferences ---\n`;
		}
		
		if (clientDetails.desiredPropertyType) context += `Desired Property Type: ${clientDetails.desiredPropertyType}\n`;
		if (clientDetails.budgetMin || clientDetails.budgetMax) context += `Budget: $${clientDetails.budgetMin?.toLocaleString() ?? 'Any'} - $${clientDetails.budgetMax?.toLocaleString() ?? 'Any'}\n`;
		if (clientDetails.preferredLocations?.length) context += `Preferred Locations: ${clientDetails.preferredLocations.join(', ')}\n`;
		if (clientDetails.desiredBedrooms) context += `Bedrooms: ${clientDetails.desiredBedrooms}\n`;
		if (clientDetails.desiredBathrooms) context += `Bathrooms: ${clientDetails.desiredBathrooms}\n`;
		if (clientDetails.desiredGarageSpaces !== null && clientDetails.desiredGarageSpaces !== undefined) context += `Garage Spaces: ${clientDetails.desiredGarageSpaces}\n`;
		if (clientDetails.desiredStories !== null && clientDetails.desiredStories !== undefined) context += `Stories: ${clientDetails.desiredStories}\n`;
		if ((clientDetails.desiredLivingAreaMin !== null && clientDetails.desiredLivingAreaMin !== undefined) || 
			(clientDetails.desiredLivingAreaMax !== null && clientDetails.desiredLivingAreaMax !== undefined))
			context += `Living Area: ${clientDetails.desiredLivingAreaMin?.toLocaleString() ?? 'Any'} - ${clientDetails.desiredLivingAreaMax?.toLocaleString() ?? 'Any'} sq ft\n`;
		if ((clientDetails.desiredLotSizeMin !== null && clientDetails.desiredLotSizeMin !== undefined) || 
			(clientDetails.desiredLotSizeMax !== null && clientDetails.desiredLotSizeMax !== undefined))
			context += `Lot Size: ${clientDetails.desiredLotSizeMin?.toLocaleString() ?? 'Any'} - ${clientDetails.desiredLotSizeMax?.toLocaleString() ?? 'Any'} sq ft\n`;
		
		return context.trim();
	}

	/** Truncates text, preserving readability if possible. */
	private truncateForPrompt(text: string, maxLength: number): string {
		if (!text || text.length <= maxLength) {
			return text;
		}
		// Simple truncation for now, could be smarter (e.g., sentence boundary)
		return text.substring(0, maxLength - 15) + '... [truncated]';
	}

	/** Formats accumulated tool results for the synthesis prompt. */
	private formatToolResultsForSynthesisPrompt(
		toolResults: ToolResult[],
	): string {
		if (!toolResults || toolResults.length === 0) {
			return 'No tool results were gathered.';
		}
		return toolResults
			.map((tr, index) => {
				let outputStr =
					typeof tr.output === 'string'
						? tr.output
						: JSON.stringify(tr.output, null, 2);
				// Basic indicator of error in the formatted output
				const errorIndicator = tr.is_error ? '[ERROR] ' : '';
				// Limit length of individual results in the prompt for safety
				outputStr = this.truncateForPrompt(outputStr, 8000);
				return `=== Tool Result ${index + 1} (Call ID: ${tr.tool_call_id}) ===\n${errorIndicator}${outputStr}\n`;
			})
			.join('\n---\n');
	}

	/** Extracts the Executive Summary section from the synthesized text. */
	private extractSummaryFromSynthesis(synthesizedText: string): string {
		if (!synthesizedText) return '';
		// Regex to find "EXECUTIVE SUMMARY" section, case-insensitive, multi-line
		const summaryMatch = synthesizedText.match(
			/## EXECUTIVE SUMMARY\s*([\s\S]*?)(?=\n##|$)/i,
		);
		if (summaryMatch && summaryMatch[1]) {
			return summaryMatch[1].trim();
		}
		// Fallback: Take the first paragraph or ~300 chars if specific section not found
		const firstParagraph = synthesizedText.split('\n\n')[0];
		return this.truncateForPrompt(firstParagraph || synthesizedText, 350);
	}

	/** Converts raw ToolResult array into structured KnowledgeSource array. */
	private extractSourcesFromToolResults(
		toolResults: ToolResult[],
	): KnowledgeSource[] {
		const sources: KnowledgeSource[] = [];
		const now = new Date();

		toolResults.forEach((result, index) => {
			try {
				const baseMetadata: Partial<KnowledgeSource['metadata']> = {
					toolCallId: result.tool_call_id,
					extractionMethod: 'direct_tool_result',
					timestamp: now.toISOString(),
					isError: result.is_error ?? false,
				};
				const confidence = result.is_error ? 0.3 : 0.85; // Lower confidence for errors

				let parsedOutput: any;
				let isJson = false;
				if (typeof result.output === 'string') {
					try {
						parsedOutput = JSON.parse(result.output);
						isJson = true;
					} catch (e) {
						parsedOutput = result.output; // Treat as plain text
						isJson = false;
					}
				} else {
					parsedOutput = result.output; // Assume already object/array
					isJson = true; // Might be an error object etc.
				}

				// Handle structured results (like from retrieve_real_estate_knowledge)
				if (isJson && parsedOutput.results && Array.isArray(parsedOutput.results)) {
					parsedOutput.results.forEach((item: any, itemIndex: number) => {
						if (item?.content) {
							const itemMetadata = {
								...baseMetadata,
								source: item.metadata?.source || 'knowledge_base',
								documentType: item.metadata?.documentType,
								originalScore: item.metadata?.score,
								itemId: item.metadata?.id, // Include specific item ID if available
								indexInBatch: itemIndex,
							};
							sources.push({
								id: `tool-${result.tool_call_id || index}-${itemIndex}-${Date.now()}`,
								type: 'tool_result_item',
								title: item.metadata?.title || item.title || `Tool Result Item ${index + 1}-${itemIndex + 1}`,
								content: item.content, // Main content
								confidence: item.metadata?.score ?? confidence,
								timestamp: now,
								metadata: itemMetadata,
							});
						}
					});
				} else {
					// Handle generic tool result (JSON or plain text)
					const content = typeof parsedOutput === 'string' ? parsedOutput : JSON.stringify(parsedOutput, null, 2);
					sources.push({
						id: `tool-${result.tool_call_id || index}-${Date.now()}`,
						type: 'tool_result_generic',
						title: `Tool Result ${index + 1} (Call: ${result.tool_call_id})`,
						content: content,
						confidence: confidence,
						timestamp: now,
						metadata: {
							...baseMetadata,
							contentType: isJson ? 'json' : 'text'
						},
					});
				}
			} catch (error: any) {
				logger.warn(
					`Failed to process tool result ${index + 1} (Call ID: ${result.tool_call_id}) into a source: ${error.message}`,
				);
				// Add a basic error source
				sources.push({
					id: `error-source-${result.tool_call_id || index}-${Date.now()}`,
					type: 'error_source',
					title: `Error Processing Tool Result ${index + 1}`,
					content: `Failed to parse or structure result. Error: ${error.message}`,
					confidence: 0.1,
					timestamp: now,
					metadata: {
						toolCallId: result.tool_call_id,
						extractionError: error.message,
					},
				});
			}
		});

		return sources;
	}

	// --- Database & Websocket Update Helpers ---

	/** Updates knowledge progress, phase, and optionally status in DB and emits WS event. */
	private async updateKnowledgeProgress(
		messageId: string,
		chatId: string,
		progress: number,
		progressLabel: string,
		phase: MessagePhase,
		status?: MessageStatus, // Allow updating status simultaneously
	): Promise<void> {
		try {
			const updateData: Partial<MessageModel> = {
				knowledgeProgress: progress,
				// Use knowledgeSummary for progress label during gathering/synthesis
				knowledgeSummary: progressLabel,
				phase: phase,
				updatedAt: new Date()
			};
			if (status) {
				updateData.status = status;
			}

			await MessageModel.update(updateData, { where: { id: messageId } });

			// Emit progress update via websocket
			websocketService.emitMessageUpdate(chatId, messageId, {
				knowledgeProgress: progress,
				knowledgeStatusLabel: progressLabel,
				phase: phase,
				status: status, // Include status if it was updated
			});
		} catch (error: any) {
			logger.error(
				`Error updating knowledge progress for message ${messageId}: ${error.message}`,
			);
		}
	}

	/** Updates the final synthesized knowledge and summary in the DB. */
	private async updateSynthesizedKnowledge(
		messageId: string,
		synthesizedKnowledge: string,
		knowledgeSummary: string,
		status?: MessageStatus, // Optional final status (e.g., if synthesis failed)
	): Promise<void> {
		try {
			const updateData: Partial<MessageModel> = {
				// Store final synthesized text in the main gatheredKnowledge field
				gatheredKnowledge: synthesizedKnowledge,
				// Store extracted summary in its dedicated field
				knowledgeSummary: knowledgeSummary,
				updatedAt: new Date()
			};
			if (status) {
				updateData.status = status;
			}

			await MessageModel.update(updateData, { where: { id: messageId } });
			logger.info(
				`Successfully updated synthesized knowledge and summary for message ${messageId}`,
			);
		} catch (error: any) {
			logger.error(
				`Error updating synthesized knowledge for message ${messageId}: ${error.message}`,
			);
		}
	}

	/** Appends new raw tool results to the JSONB field in the DB. */
	private async appendKnowledgeToolResults(
		messageId: string,
		newToolResults: ToolResult[],
	): Promise<void> {
		if (!newToolResults || newToolResults.length === 0) return;
		try {
			const message = await MessageModel.findByPk(messageId, {
				attributes: ['knowledgeToolResults'] // Only fetch the required field
			});
			if (message) {
				const currentResults = message.knowledgeToolResults || [];
				// Ensure results are plain objects suitable for JSONB storage
				const plainNewResults = newToolResults.map((r) => ({ ...r }));
				const updatedResults = [...currentResults, ...plainNewResults];
				await MessageModel.update(
					{ knowledgeToolResults: updatedResults, updatedAt: new Date() },
					{ where: { id: messageId } },
				);
				logger.debug(`Appended ${newToolResults.length} tool results to message ${messageId}`);
			} else {
				logger.warn(`Could not find message ${messageId} to append tool results.`);
			}
		} catch (error: any) {
			logger.error(
				`Error appending knowledge tool results for message ${messageId}: ${error.message}`,
			);
			// Consider re-throwing if this is critical?
		}
	}

	/** Updates the final array of structured knowledge sources in the DB. */
	private async updateFinalKnowledgeSources(
		messageId: string,
		finalSources: KnowledgeSource[],
	): Promise<void> {
		try {
			// Ensure sources are plain objects for JSONB
			const plainSources = finalSources.map((s) => ({ ...s }));
			await MessageModel.update(
				{ knowledgeSources: plainSources, updatedAt: new Date() },
				{ where: { id: messageId } },
			);
			logger.info(
				`Updated final knowledge sources (${finalSources.length}) for message ${messageId}`,
			);
		} catch (error: any) {
			logger.error(
				`Error updating final knowledge sources for message ${messageId}: ${error.message}`,
			);
		}
	}

	/** Updates the message status in the DB and emits a WS event. */
	private async updateMessageStatus(
		messageId: string,
		chatId: string,
		status: MessageStatus,
	): Promise<void> {
		try {
			await MessageModel.update({ status: status, updatedAt: new Date() }, { where: { id: messageId } });
			websocketService.emitMessageUpdate(chatId, messageId, { status });
			logger.debug(`Updated status to ${status} for message ${messageId}`);
		} catch (error: any) {
			logger.error(
				`Error updating message status for ${messageId} to ${status}: ${error.message}`,
			);
		}
	}

	/** Updates message status when a knowledge tool is requested/running. */
	private async updateMessageWithKnowledgeTool(
		messageId: string,
		chatId: string,
		toolCall: ClaudeToolCall,
		isComplete: boolean = false, // Typically false when called from onToolCall
	): Promise<void> {
		// Usually called when tool *starts*, so status becomes TOOL_RUNNING
		const status = isComplete ? MessageStatus.TOOL_COMPLETE : MessageStatus.TOOL_RUNNING;
		try {
			await this.updateMessageStatus(messageId, chatId, status);

			// Emit specific tool update for UI feedback
			websocketService.emitMessageUpdate(chatId, messageId, {
				// Send the status again in the update payload
				status: status,
				// Provide details about the tool call itself
				lastToolCall: {
					id: toolCall.id,
					name: toolCall.name,
					status: isComplete ? 'complete' : 'running', // Reflects the tool's state
				},
				knowledgePhase: true, // Indicate this update is from the knowledge gathering part
			});
			logger.debug(`Updated message ${messageId} status for tool call ${toolCall.name} (ID: ${toolCall.id}) - Status: ${status}`);
		} catch (error: any) {
			logger.error(
				`Error updating message ${messageId} with knowledge tool ${toolCall.name}: ${error.message}`,
			);
		}
	}

	// Optional: Implement context pruning if needed
	// private pruneMessageHistory(messages: ChatCompletionMessageParam[], maxContextChars: number): ChatCompletionMessageParam[] { ... }

}

// Export a singleton instance
export default new KnowledgeGatheringService();