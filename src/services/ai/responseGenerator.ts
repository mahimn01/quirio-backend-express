/**
 * @file responseGeneratorService.ts
 * Optimized response generation service for Liora with Claude 3.7 Sonnet integration
 * Seamlessly combines knowledge gathering results with extended thinking
 */

import logger from '../../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import { Message as MessageModel } from '../../models/message.model';
import {
	MessageStatus,
	MessagePhase,
	KnowledgeSource,
} from '../../models/message.model';
import { getActionTools } from './tools/definitions';
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler';
import { formatMessagesWithAttachments } from './formatters/messageFormatter';
import { claudeService } from './claudeService';
import { ClientDetails } from '../client/types';
import { IntentClassification } from './intentClassificationService';
import websocketService from '../websocketService';
import streamingService from '../streamingService';
import handleToolCalls from './tools/handlers'; // <--- IMPORT THE HANDLER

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
 * Enhanced response generation with extended thinking and knowledge integration
 */
export class responseGeneratorService {
	// Claude context limit for generation
	private claudeContextLimit: number = 100000;

	constructor() {
		logger.info('Enhanced Response Generator Service initialized');
	}

	/**
	 * Generate an optimized response using Claude 3.7 Sonnet with extended thinking
	 * and seamless knowledge integration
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
			let thinkingUsed = false;
			let thinkingTokens = 0;

			// Declare these variables properly at the top level so they're accessible throughout
			let processedToolResults: any[] = [];
			let finalUiControlCommands: any[] | null = null;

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

			if (shouldUseThinking) {
				logger.info(
					`[${requestId}] Extended thinking enabled for complex query: "${userQuery.substring(0, 50)}..."`,
				);
				thinkingUsed = true;

				// Calculate optimal thinking budget based on query complexity, intent, and knowledge
				const thinkingBudget = this.calculateOptimalThinkingBudget(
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
			const claudeTools =
				claudeService.convertToolsToClaudeFormat(actionTools);

			// PHASE 5: Setup API parameters for response with appropriate thinking configuration
			const apiParams: any = {
				model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
				max_tokens: parseInt(
					process.env.CLAUDE_MAX_TOKENS || '50000',
					10,
				),
				messages: messages,
				system: enhancedSystemMessage,
				temperature: 0.7,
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

			logger.info(
				`[${requestId}] Starting response generation with ${claudeTools.length} action tools, ${thinkingUsed ? 'with' : 'without'} extended thinking, and ${gatheredKnowledge ? gatheredKnowledge.length : 0} chars of knowledge`,
			);

			// PHASE 6: Setup enhanced callbacks to track thinking and update database
			let currentResponseText = '';
			const currentToolCalls: ClaudeToolCall[] = [];
			let toolResults: any[] = [];
			let uiControlCommands: any[] | null = null;

			const enhancedStreamingOptions: StreamingOptions = {
				onStart: () => {
					logger.info(
						`[${requestId}] Starting ${thinkingUsed ? 'extended thinking' : 'standard'} response for message ${messageId || 'unknown'}`,
					);

					if (streamingCallbacks.onStart) {
						streamingCallbacks.onStart();
					}

					// Update database
					if (messageId) {
						MessageModel.update(
							{
								status: thinkingUsed
									? MessageStatus.THINKING
									: MessageStatus.RESPONDING,
								responseStartedAt: new Date(),
							},
							{ where: { id: messageId } },
						);
					}
				},

				onChunk: (chunk: string, fullText: string) => {
					currentResponseText = fullText;

					// Forward to original callback
					if (streamingCallbacks.onChunk) {
						streamingCallbacks.onChunk(chunk, fullText);
					}
				},

				onThinkingProgress: (progress: ThinkingProgress) => {
					// Update thinking progress in database
					if (messageId && thinkingUsed) {
						MessageModel.update(
							{
								thinkingProgress: progress.progress,
								thinkingStatus: progress.status,
								thinkingUpdatedAt: new Date(),
							},
							{ where: { id: messageId } },
						).catch((err) => {
							logger.warn(
								`[${requestId}] Failed to update thinking progress: ${err}`,
							);
						});

						// Log thinking progress
						logger.info(
							`[${requestId}] Thinking progress for message ${messageId}: ${progress.progress}% (${progress.status}) with ${progress.totalChars || 0} chars`,
						);

						// Emit thinking progress update via websocket
						websocketService.emitMessageUpdate(chatId, messageId, {
							thinkingProgress: progress.progress,
							thinkingStatus: progress.status,
						});
					}

					// Forward to original callback if exists
					if (streamingCallbacks.onThinkingProgress) {
						streamingCallbacks.onThinkingProgress(progress);
					}
				},

				onThinkingChunk: (chunk: string, fullThinking: string) => {
					// Log thinking chunk
					if (chunk.length > 100) {
						logger.debug(
							`[${requestId}] Received thinking chunk (${chunk.length} chars): ${chunk.substring(0, 100)}${chunk.length > 100 ? '...' : ''}`,
						);
					}

					// Forward to original callback if exists
					if (streamingCallbacks.onThinkingChunk) {
						streamingCallbacks.onThinkingChunk(chunk, fullThinking);
					}
				},

				onToolCall: (toolCall) => {
					// Track tool calls
					currentToolCalls.push({ ...toolCall });

					// Forward to original callback
					if (streamingCallbacks.onToolCall) {
						streamingCallbacks.onToolCall(toolCall);
					}
				},

				onToolCallUpdate: (toolCall) => {
					// Update tracked tool call
					const index = currentToolCalls.findIndex(
						(tc) => tc.id === toolCall.id,
					);
					if (index >= 0) {
						currentToolCalls[index] = { ...toolCall };
					}

					// Forward to original callback
					if (streamingCallbacks.onToolCallUpdate) {
						streamingCallbacks.onToolCallUpdate(toolCall);
					}
				},

				onToolCallComplete: (toolCall) => {
					// Update tracked tool call status
					const index = currentToolCalls.findIndex(
						(tc) => tc.id === toolCall.id,
					);
					if (index >= 0) {
						currentToolCalls[index] = {
							...toolCall,
							status: 'ready',
						};
					} else {
						currentToolCalls.push({ ...toolCall, status: 'ready' });
					}

					// Forward to original callback
					if (streamingCallbacks.onToolCallComplete) {
						streamingCallbacks.onToolCallComplete(toolCall);
					}
				},

				onComplete: async (fullMessage) => {
					// Extract final content
					currentResponseText = claudeService.extractTextContent(
						fullMessage.content,
					);

					// Extract tool calls from the completed message stream
					const toolCalls = claudeService.extractToolCalls(
						fullMessage.content,
					);

					// Process tool calls using handleToolCalls if any are present
					if (toolCalls && toolCalls.length > 0) {
						try {
							logger.info(
								`[${requestId}] Processing ${toolCalls.length} tool calls from response generation phase using handleToolCalls`,
							);

							// Call the central tool handler
							const handlerResult = await handleToolCalls(
								toolCalls,
								attachments, // Pass necessary context
								userQuery, // Pass necessary context
								enhancedStreamingOptions, // Pass callbacks if needed by handlers
							);

							// Store the results and UI commands from the handler
							processedToolResults = handlerResult.toolResults;
							finalUiControlCommands =
								handlerResult.uiControlCommands; // Capture UI commands

							logger.info(
								`[${requestId}] Successfully processed ${processedToolResults.length} tool calls from response generation. UI Commands: ${!!finalUiControlCommands}`,
							);
						} catch (toolError) {
							logger.error(
								`[${requestId}] Error processing tool results via handleToolCalls during response generation: ${toolError}`,
							);
							// Add error results if needed
							processedToolResults = toolCalls.map((tc) => ({
								tool_call_id: tc.id,
								output: JSON.stringify({
									success: false,
									error: `Failed to execute tool ${tc.name}: ${toolError instanceof Error ? toolError.message : 'Unknown error'}`,
								}),
							}));
							finalUiControlCommands = null;
						}
					} else {
						logger.info(
							`[${requestId}] No tool calls to process from response generation.`,
						);
						processedToolResults = []; // Ensure it's an empty array
						finalUiControlCommands = null; // Ensure it's null
					}

					// Update message as completed
					if (messageId) {
						try {
							await MessageModel.update(
								{
									status: MessageStatus.COMPLETED,
									content: currentResponseText,
									responseCompletedAt: new Date(),
									phase: MessagePhase.COMPLETE,
									toolResults: processedToolResults, // Save actual tool results
									uiControls: finalUiControlCommands
										? { commands: finalUiControlCommands }
										: null, // Save UI controls
								},
								{ where: { id: messageId } },
							);
							logger.info(
								`[${requestId}] Message ${messageId} updated successfully in DB with final content and tool results.`,
							);
						} catch (dbError) {
							logger.error(
								`[${requestId}] FAILED to update message ${messageId} in DB:`,
								dbError,
							);
						}
					} else {
						logger.warn(
							`[${requestId}] No messageId provided, cannot update message in DB.`,
						);
					}

					// Call original onComplete if provided
					if (streamingCallbacks.onComplete) {
						await streamingCallbacks.onComplete(fullMessage);
					}
				},

				onError: (error) => {
					logger.error(
						`[${requestId}] Error in Claude API response: ${error}`,
					);

					// Update message with error status
					if (messageId) {
						MessageModel.update(
							{
								status: MessageStatus.ERROR,
								error: error.message,
							},
							{ where: { id: messageId } },
						);
					}

					if (streamingCallbacks.onError) {
						streamingCallbacks.onError(error);
					}
				},

				// Pass messageId through for database updates
				messageId,
				enableExtendedThinking: thinkingUsed,
				thinkingBudget: thinkingUsed
					? this.calculateOptimalThinkingBudget(
							userQuery,
							intentData,
							gatheredKnowledge,
						)
					: undefined,
			};

			// PHASE 7: Make the API call with enhanced streaming options
			await claudeService.streamMessage(
				apiParams,
				enhancedStreamingOptions,
			);

			// PHASE 8: Return enhanced response
			const totalDuration = Date.now() - startTime;
			logger.info(
				`[${requestId}] Total response generation completed in ${totalDuration}ms`,
			);

			return {
				responseText: currentResponseText.trim(),
				uiControlCommands: finalUiControlCommands,
				toolResults: processedToolResults,
				toolCallPositions: [],
				knowledgeGathered: gatheredKnowledge.length > 0,
				knowledgeToolResults: knowledgeSources.length,
				thinkingUsed,
				thinkingTokens,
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
7. Structure your final response to clearly communicate your analysis in an accessible way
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
`;

			case 'market_analysis':
				return `
## MARKET ANALYSIS GUIDANCE
- Emphasize recent market trends and their implications
- Connect broader market conditions to the specific query
- Balance quantitative data with qualitative insights
- Acknowledge market uncertainties where appropriate
- Focus on forward-looking implications rather than just historical data
`;

			case 'property_evaluation':
				return `
## PROPERTY EVALUATION GUIDANCE
- Balance objective property metrics with subjective quality factors
- Present comparative context for property features and pricing
- Address both current value and future potential
- Note significant property advantages and disadvantages
- Consider location factors and their long-term implications
`;

			case 'legal_compliance':
				return `
## LEGAL COMPLIANCE GUIDANCE
- Emphasize factual accuracy while acknowledging regulatory complexity
- Note that guidance is informational, not legal advice
- Highlight critical compliance requirements clearly
- Balance compliance details with practical implementation guidance
- Note jurisdictional factors where relevant
`;

			case 'financing_advice':
				return `
## FINANCING GUIDANCE
- Present financing options with balanced perspective on advantages and drawbacks
- Connect financial structures to client-specific factors when possible
- Emphasize key decision factors rather than exhaustive details
- Balance short-term considerations with long-term implications
- Include qualifying factors for financing options when relevant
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
