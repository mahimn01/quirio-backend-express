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
import { getActionTools, getAllTools } from './tools/definitions';
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler';
import { formatMessagesWithAttachments } from './formatters/messageFormatter';
import { claudeService } from './claudeService';
import { ClientDetails } from '../client/types';
import { IntentClassification } from './intentClassificationService';
import websocketService from '../websocketService';
import streamingService from '../streamingService';
import handleToolCalls from './tools/handlers'; // Central handler for parallel tool calls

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

/**
 * Enhanced response generation with extended thinking, knowledge integration, and parallel tool calls
 */
export class responseGeneratorService {
	// Claude context limit for generation
	private claudeContextLimit: number = 100000;

	constructor() {
		logger.info('Enhanced Response Generator Service initialized');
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
		systemMessage: string,
		messages: any[],
		attachments: MessageAttachment[] = [],
		userQuery: string,
		streamingCallbacks: StreamingOptions = {},
		threadId = '',
		intentData?: IntentClassification,
		clientDetails?: ClientDetails | null,
		messageId?: string,
	): Promise<ThreadResponse> {
		const requestId = uuidv4().substring(0, 8);
		const startTime = Date.now();
		logger.info(
			`[${requestId}] Generating enhanced Claude response with extended thinking - ${new Date().toISOString()}`,
		);

		try {
			const chatId = threadId; // For socket updates
			let gatheredKnowledge = '';
			let knowledgeSources: KnowledgeSource[] = [];
			let thinkingTokens = 0;

			// Initialize response tracking for the multi-turn loop
			let finalText = '';
			let currentMessages = [...messages]; // Copy initial messages array
			let toolCallsIterations = 0;
			const MAX_TOOL_ITERATIONS = 5; // Safety limit to prevent infinite loops

			// PHASE 1: Check if knowledge gathering has been completed
			if (messageId) {
				logger.info(
					`[${requestId}] Checking knowledge gathering status for message ${messageId}`,
				);

				const knowledgeComplete =
					await streamingService.waitForKnowledgeCompletion(
						messageId,
					);

				if (knowledgeComplete) {
					logger.info(
						`[${requestId}] Knowledge gathering complete for message ${messageId}`,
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
			const shouldUseThinking = this.shouldUseExtendedThinking(
				userQuery,
				intentData,
				gatheredKnowledge,
			);
			let thinkingUsed = shouldUseThinking;
			let thinkingContentBuffer = ''; // Moved buffer definition higher
			let  thinkingBudget = 0;


			if (shouldUseThinking) {
				logger.info(
					`[${requestId}] Extended thinking enabled for complex query: "${userQuery.substring(0, 50)}..."`,
				);
				thinkingUsed = true;

				// Calculate optimal thinking budget based on query complexity, intent, and knowledge
				thinkingBudget = this.calculateOptimalThinkingBudget(
					userQuery,
					intentData,
					gatheredKnowledge,
				);

				logger.info(
					`[${requestId}] Using optimized thinking budget of ${thinkingBudget} tokens`,
				);

				// Update database to indicate thinking is starting
				if (messageId) {
					try {
						await MessageModel.update(
							{
								hasThinking: true,
								thinkingProgress: 0,
								thinkingBudget,
								thinkingStartedAt: new Date(),
							},
							{ where: { id: messageId } },
						);

						// Emit event via websocket
						websocketService.emitMessageUpdate(chatId, messageId, {
							thinkingStarted: true,
							thinkingProgress: 0,
							thinkingBudget,
						});
					} catch (dbError) {
						logger.warn(
							`[${requestId}] Failed to update thinking status in database: ${dbError}`,
						);
					}
				}
			}

			// PHASE 3: Enhance system message with knowledge and thinking guidance
			const enhancedSystemMessage =
				this.enhanceSystemMessageWithKnowledge(
					systemMessage,
					gatheredKnowledge,
					knowledgeSources,
					shouldUseThinking,
					intentData,
				);

			// PHASE 4: Prepare tools for response generation
			const actionTools = getActionTools();
			// const tools = getAllTools();
			const claudeTools =
				claudeService.convertToolsToClaudeFormat(actionTools);

			// PHASE 5: Setup API parameters for response with appropriate thinking configuration
			const apiParams: any = {
				model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
				max_tokens: parseInt(
					process.env.CLAUDE_MAX_TOKENS || '50000',
					10,
				),
				messages: currentMessages, // Use our copy that will be updated during the loop
				system: enhancedSystemMessage,
				temperature: thinkingUsed ? 1 : 0.7,
				tools: claudeTools.length > 0 ? claudeTools : undefined,
			};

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

			// Add parallel tool use encouragement in system message for appropriate queries
			if (claudeTools.length > 0 && this.isQueryLikelyToNeedMultipleTools(userQuery, intentData)) {
				apiParams.system = this.addParallelToolInstructions(apiParams.system);
				logger.info(`[${requestId}] Added parallel tool instructions to system message`);
			}

			// --- MODIFICATION START: Tool Chain Processing ---
			logger.info(
				`[${requestId}] Starting iterative response generation with ${claudeTools.length} tools, ${thinkingUsed ? 'with' : 'without'} thinking, knowledge: ${gatheredKnowledge.length > 0}`,
			);

			let currentMessagesForTools = [...messages]; // Use a mutable copy for the loop
			let toolChainIteration = 0;
			const MAX_TOOL_CHAIN_ITERATIONS = 5; // Safety limit
			let shouldContinueToolChain = true;
			let lastResponseText = ''; // Stores the text from the latest iteration
			const allToolResults: ToolResult[] = [];
			let finalUiControlCommands: any[] | null = null;


			while (shouldContinueToolChain && toolChainIteration < MAX_TOOL_CHAIN_ITERATIONS) {
				toolChainIteration++;
				logger.info(`[${requestId}] Starting tool chain iteration #${toolChainIteration}`);

				// Variables to capture results from this specific iteration's stream
				let currentIterationText = '';
				let currentIterationToolCalls: ClaudeToolCall[] = [];
				let currentIterationError: Error | null = null;

				// Create a promise that the iteration's onComplete/onError will resolve/reject
				const iterationStreamCompleted = new Promise<void>((resolve, reject) => {
					// Define streaming options specific to THIS iteration
					const iterationStreamingOptions: StreamingOptions = {
						// Pass through base handlers, but override onComplete/onError
						...streamingCallbacks, // Pass original onStart, onChunk etc.

						// *** ADD THESE LINES ***
						enableExtendedThinking: thinkingUsed, // Explicitly pass the flag
						thinkingBudget: thinkingBudget,       // Pass the calculated budget						

						// --- CRITICAL OVERRIDE: onComplete ---
						onComplete: (fullMsg) => {
							try {
								logger.info(`[${requestId}] API Stream onComplete for Iteration #${toolChainIteration}`);
								// Extract text and tool calls from this iteration's response
								if (typeof fullMsg === 'string') {
									currentIterationText = fullMsg;
								} else if (Array.isArray((fullMsg as any).content)) {
									currentIterationText = claudeService.extractTextContent((fullMsg as any).content);
									currentIterationToolCalls = claudeService.extractToolCalls((fullMsg as any).content);
									const thinkingChunk = claudeService.extractThinkingContent((fullMsg as any).content);
									if (thinkingChunk) thinkingContentBuffer += thinkingChunk; // Append thinking
								} else {
									currentIterationText = String(fullMsg);
								}
								// DO NOT call streamingService.completeStream here
								resolve(); // Signal this iteration's stream finished
							} catch (completionError) {
								logger.error(`[${requestId}] Error in onComplete handler: ${completionError}`);
								currentIterationError = completionError instanceof Error ? completionError : new Error(String(completionError));
								reject(currentIterationError); // Signal error
							}
						},

						// --- CRITICAL OVERRIDE: onError ---
						onError: (err) => {
							logger.error(`[${requestId}] API Stream onError for Iteration #${toolChainIteration}: ${err.message}`);
							currentIterationError = err;
							// Propagate original error handler if exists
							streamingCallbacks.onError?.(err);
							reject(err); // Signal error
						},

						// --- Pass Iteration Info to handleTextChunk ---
						// Modify onChunk slightly to always pass the request ID
						onChunk: (chunk, fullText, isFollowUp, position) => {
							// Pass the main requestId and the isFollowUp flag correctly
							streamingCallbacks.onChunk?.(
								chunk,
								fullText,
								toolChainIteration > 1, // isFollowUp is true for iterations > 1
								position,
								requestId // Pass the consistent requestId for the whole process
							);
						},

						// Handle thinking accumulation
						onThinkingChunk: (chunk, fullThinking) => {
							thinkingContentBuffer = fullThinking; // Keep track of full thinking
							streamingCallbacks.onThinkingChunk?.(chunk, fullThinking);
						},

						messageId: messageId, // Ensure messageId is passed for DB updates within claudeService
					};

					// Prepare messages, filtering out any invalid ones (e.g., empty content)
					const safeMessages = currentMessagesForTools.filter(m => {
						if (!m || typeof m !== 'object') return false;
						const content = (m as any).content;
						// Allow empty string for assistant message if it contains tool_calls
						if ((m as any).role === 'assistant' && Array.isArray(content) && content.some(block => block.type === 'tool_use')) {
							return true;
						}
						// Otherwise, content should be a non-empty string or a valid array
						return (typeof content === 'string' && content.trim().length > 0) || (Array.isArray(content) && content.length > 0);
					});


					// Make the Claude API call for this iteration
					claudeService.streamMessage(
						{
							...apiParams, // Use base params
							messages: safeMessages, // Use current, safe message list
							system: enhancedSystemMessage, // Use the enhanced system message
						},
						iterationStreamingOptions, // Use the iteration-specific callbacks
					).catch(streamError => {
						// Catch errors initiating the stream itself
						logger.error(`[${requestId}] Error calling streamMessage: ${streamError}`);
						currentIterationError = streamError;
						reject(streamError); // Reject the promise if stream initiation fails
					});
				});

				// Wait for the stream part of this iteration to finish (or fail)
				try {
					await iterationStreamCompleted;
				} catch (iterationError) {
					logger.error(`[${requestId}] Iteration ${toolChainIteration} failed during streaming. Aborting chain.`);
					// Rethrow or handle error state appropriately
					throw iterationError;
				}


				// Update the latest known text response
				lastResponseText = currentIterationText;

				// Check if tool calls were returned in this iteration
				if (currentIterationToolCalls.length > 0) {
					logger.info(`[${requestId}] Processing ${currentIterationToolCalls.length} tool calls from iteration ${toolChainIteration}`);

					// Update message state to indicate tool execution (optional but good UX)
					if (messageId) {
						MessageModel.update({ status: MessageStatus.TOOL_RUNNING }, { where: { id: messageId } });
						websocketService.emitMessageUpdate(chatId, messageId, { status: MessageStatus.TOOL_RUNNING });
					}

					// Execute tools using the central handler
					const { toolResults, uiControlCommands } = await handleToolCalls(
						currentIterationToolCalls,
						attachments, // Pass necessary context
						userQuery,
						streamingCallbacks // Pass base callbacks for potential tool-specific streaming
					);

					// Accumulate results
					allToolResults.push(...toolResults);
					if (uiControlCommands?.length) finalUiControlCommands = uiControlCommands;

					// --- Prepare messages for the *next* iteration ---
					// 1. Add the Assistant's message (text + tool_calls)
					const assistantMessageContent: any[] = [];
					if (lastResponseText && lastResponseText.trim().length > 0) {
						assistantMessageContent.push({ type: 'text', text: lastResponseText });
					}
					// Add the tool *use* blocks, not the results
					currentIterationToolCalls.forEach(tc => {
						assistantMessageContent.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.input });
					});
					currentMessagesForTools.push({ role: 'assistant', content: assistantMessageContent });

					// 2. Add the User's message containing tool results
					const toolResultsMessageContent: any[] = toolResults.map(tr => ({
						type: 'tool_result',
						tool_use_id: tr.tool_call_id, // Use tool_call_id from the result which matches the use ID
						content: tr.output, // Can be string or JSON block
						// is_error: tr.is_error // Add if your ToolResult includes this
					}));
					// Optionally add guidance for the next step
					// toolResultsMessageContent.push({type: 'text', text: "Based on these results, please continue if necessary."})

					currentMessagesForTools.push({ role: 'user', content: toolResultsMessageContent });


					// Check if we've hit the iteration limit
					if (toolChainIteration >= MAX_TOOL_CHAIN_ITERATIONS) {
						logger.warn(`[${requestId}] Reached max tool iterations (${MAX_TOOL_CHAIN_ITERATIONS}). Finalizing.`);
						shouldContinueToolChain = false;
					}
					// Otherwise, the loop continues naturally
				} else {
					// No tool calls in this iteration, the chain is complete
					logger.info(`[${requestId}] No tool calls in iteration ${toolChainIteration}. Response chain finished.`);
					shouldContinueToolChain = false;
				}
			} // End of while loop

			// --- MODIFICATION END: Tool Chain Processing ---


			// --- Finalization Step (AFTER the loop) ---
			const totalDuration = Date.now() - startTime;
			logger.info(`[${requestId}] Response generation completed in ${totalDuration}ms with ${toolChainIteration} iterations and ${allToolResults.length} tool calls.`);

			// Save final thinking content and tokens if thinking was used
			if (thinkingUsed && messageId) {
				const finalThinkingTokens = Math.round(thinkingContentBuffer.length / 4);
				await MessageModel.update(
					{
						thinkingContent: thinkingContentBuffer,
						thinkingTokens: finalThinkingTokens,
						thinkingCompletedAt: new Date(),
						thinkingStatus: 'thinking_complete',
						// Update status if it wasn't already error/cancelled
						status: (await MessageModel.findByPk(messageId))?.status === MessageStatus.TOOL_RUNNING
							? MessageStatus.THINKING_COMPLETE // Or FORMING if needed
							: undefined // Don't override final status yet
					},
					{ where: { id: messageId } },
				).catch(err => logger.warn(`[${requestId}] Failed to save final thinking content: ${err}`));
			}


			// **CRITICAL**: Call completeStream ONCE, AFTER the loop is finished.
			// This ensures the stream state (accumulated text, final tool calls etc.) is finalized correctly.
			if (messageId) {
				logger.info(`[${requestId}] Finalizing stream state for message ${messageId}`);
				await streamingService.completeStream(
					messageId,
					chatId,
					lastResponseText, // Pass the final text from the last iteration
					allToolResults, // Pass all accumulated tool results
					finalUiControlCommands,
					gatheredKnowledge,
					undefined, // knowledgeSummary (can be generated in completeStream if needed)
					false // IMPORTANT: Set preserveStream to false to allow cleanup now
				);
			} else {
				// Handle case where no messageId was provided (e.g., direct API call without DB persistence)
				logger.warn(`[${requestId}] No messageId provided, cannot finalize stream state via streamingService.`);
			}

			// Return the final compiled response
			return {
				responseText: lastResponseText.trim(),
				uiControlCommands: finalUiControlCommands,
				toolResults: allToolResults,
				// toolCallPositions: [], // Let completeStream handle saving final positions
				knowledgeGathered: gatheredKnowledge.length > 0,
				knowledgeToolResults: knowledgeSources.length, // Or count from actual knowledge tools if different
				thinkingUsed,
				thinkingTokens: Math.round(thinkingContentBuffer.length / 4),
			};
		} catch (error) {
			logger.error(
				`[${requestId}] Error generating Claude response:`,
				error,
			);
			throw error;
		}
	}
	/**
	 * Determine if the query is likely to need multiple tool calls
	 * This helps decide when to add parallel tool use instructions
	 */
	private isQueryLikelyToNeedMultipleTools(
		query: string,
		intentData?: IntentClassification
	): boolean {
		if (!query) return false;

		// Check for intents that typically require multiple tools
		if (intentData) {
			const multiToolIntents = [
				'investment_analysis',
				'market_analysis',
				'property_evaluation',
				'financing_advice'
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
	private shouldUseExtendedThinking(
		query: string,
		intentData?: IntentClassification,
		gatheredKnowledge?: string,
	): boolean {
		// Always use extended thinking for complex intents
		const complexIntents = [
			'investment_analysis',
			'market_analysis',
			'property_evaluation',
			'legal_compliance',
			'financing_advice',
		];

		if (intentData && complexIntents.includes(intentData.primaryIntent)) {
			logger.info(
				`Extended thinking enabled due to complex intent: ${intentData.primaryIntent}`,
			);
			return true;
		}

		// Check query length - longer queries often need more thinking
		if (query.length > 250) {
			logger.info(
				'Extended thinking enabled due to query length > 250 chars',
			);
			return true;
		}

		// Check for complex query patterns
		const complexityPatterns = {
			financial: [
				/roi|return on investment|cash flow|cap rate|yield|internal rate of return|irr|cash on cash|appreciation/i,
				/profit|loss|income|expense|revenue|cost|budget|finance|investment|investor/i,
			],
			analysis: [
				/compare|evaluation|assess|analyze|calculate|estimate|quantify|determine|measure|evaluate/i,
				/should I|would it be|better option|best choice|optimal|maximize|strategic|decision/i,
			],
			mathematical: [
				/calculate|compute|ratio|percentage|formula|equation|projection|trend|estimate|quantify/i,
				/forecast|statistical|regression|correlation|variance|deviation|probability|average|median/i,
			],
			complex: [
				/complex|multifaceted|nuanced|intricate|sophisticated|elaborate|comprehensive|thorough/i,
				/detailed analysis|in-depth|exhaustive|multi-step|strategic|long-term|planning/i,
			],
		};

		// Count how many complexity patterns match
		let complexityScore = 0;
		for (const category of Object.values(complexityPatterns)) {
			for (const pattern of category) {
				if (pattern.test(query)) {
					complexityScore++;
				}
			}
		}

		// Enable extended thinking for moderately complex queries
		if (complexityScore >= 2) {
			logger.info(
				`Extended thinking enabled due to complexity score: ${complexityScore}`,
			);
			return true;
		}

		// If substantial knowledge was gathered, it probably needs thinking to process
		if (gatheredKnowledge && gatheredKnowledge.length > 5000) {
			logger.info(
				`Extended thinking enabled due to knowledge size: ${gatheredKnowledge.length} chars`,
			);
			return true;
		}

		// Default to standard mode for simple queries
		return false;
	}

	/**
	 * Calculate optimal thinking budget based on query complexity and gathered knowledge
	 */
	private calculateOptimalThinkingBudget(
		query: string,
		intentData?: IntentClassification,
		gatheredKnowledge?: string,
	): number {
		// Base budget - always provide minimum required by Anthropic API
		const baseBudget = 4000;

		// Intent-based scaling factors
		const intentFactors: Record<string, number> = {
			investment_analysis: 1.0,
			market_analysis: 0.9,
			property_evaluation: 0.8,
			legal_compliance: 0.8,
			financing_advice: 0.7,
			transaction_guidance: 0.6,
			renovation_assessment: 0.6,
			property_search: 0.5,
			client_communication: 0.3,
			general: 0.5,
		};

		// Get intent scaling factor
		const intentFactor = intentData?.primaryIntent
			? intentFactors[intentData.primaryIntent] || 0.5
			: 0.5;

		// Calculate complexity based on query length
		const lengthFactor = Math.min(1.0, query.length / 500);

		// Factor in knowledge size
		const knowledgeFactor = gatheredKnowledge
			? Math.min(1.0, gatheredKnowledge.length / 10000)
			: 0.3;

		// Weighted combination of all factors
		const totalFactor =
			0.4 * intentFactor + 0.3 * lengthFactor + 0.3 * knowledgeFactor;

		// Scale budget between base and max
		const maxBudget = 32000;
		const budget = Math.round(
			baseBudget + totalFactor * (maxBudget - baseBudget),
		);

		logger.info(
			`Calculated thinking budget: ${budget} tokens (intent: ${intentFactor.toFixed(2)}, length: ${lengthFactor.toFixed(2)}, knowledge: ${knowledgeFactor.toFixed(2)})`,
		);

		return budget;
	}

	/**
	 * Enhance system message with gathered knowledge for Claude 3.7
	 */
	private enhanceSystemMessageWithKnowledge(
		systemMessage: string,
		gatheredKnowledge: string,
		knowledgeSources: KnowledgeSource[],
		useExtendedThinking: boolean,
		intentData?: IntentClassification,
	): string {
		// If no knowledge gathered, just return original system message
		if (!gatheredKnowledge || gatheredKnowledge.length === 0) {
			return systemMessage;
		}

		// Start with base system message
		let enhancedMessage = systemMessage;

		// Add knowledge section with clear integration instructions
		enhancedMessage += '\n\n## GATHERED KNOWLEDGE\n\n';

		// Add a knowledge summary if we have lots of knowledge
		if (gatheredKnowledge.length > 8000) {
			// Create a summary from the first and most important chunks
			const knowledgeSummary = this.createKnowledgeSummary(
				gatheredKnowledge,
				knowledgeSources,
			);
			enhancedMessage += `### Knowledge Summary\n${knowledgeSummary}\n\n`;

			// Add truncated knowledge
			enhancedMessage += `### Detailed Knowledge\n${this.truncateForPrompt(gatheredKnowledge, 8000)}\n\n`;
		} else {
			// Add complete knowledge for smaller volumes
			enhancedMessage += gatheredKnowledge + '\n\n';
		}

		// Add knowledge integration instructions
		enhancedMessage += `
## KNOWLEDGE INTEGRATION INSTRUCTIONS

1. Use the above gathered knowledge to inform your response to the user's query
2. Seamlessly integrate this information without explicitly mentioning "gathered knowledge"
3. Include relevant facts, data points, and insights from the gathered knowledge
4. When referencing specific facts, include proper source attribution using [Source: Name] format
5. Balance comprehensive information with concise, accessible delivery
6. If the gathered knowledge has contradictions or uncertainties, acknowledge them appropriately
7. Prioritize the most relevant and recent information for the user's specific query
`;

		// Add extended thinking instructions if enabled
		if (useExtendedThinking) {
			enhancedMessage += `
## EXTENDED THINKING APPROACH

When analyzing this query with extended thinking:
1. Break down the problem into logical components
2. Consider multiple perspectives on the real estate situation
3. Evaluate the gathered knowledge systematically
4. Identify key insights most relevant to the user's specific situation
5. Consider both financial and practical implications of your analysis
6. When appropriate, note limitations or uncertainties in your reasoning
7. Structure your final response to clearly communicate your analysis in an accessible way, however when the task is complex, you may not need to be as accessible
`;
		}

		// Add parallel tool use instructions if the response may need multiple tools
		if (this.isQueryLikelyToNeedMultipleTools(gatheredKnowledge, intentData)) {
			enhancedMessage += `
## PARALLEL TOOL USE INSTRUCTIONS

If you need to use tools to respond to this query:
1. Make multiple tool calls simultaneously when needed rather than one at a time
2. Do not wait for the result of one tool before deciding to call another related tool
3. For data-heavy queries, use multiple specialized tool calls rather than one general call
4. If you need different pieces of information, get them all at once with parallel tool calls
5. When analyzing complex data, break it down and use parallel calls for different components
`;
		}

		// Add intent-specific guidance
		if (intentData?.primaryIntent) {
			enhancedMessage += this.getIntentSpecificGuidance(
				intentData.primaryIntent,
			);
		}

		return enhancedMessage;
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