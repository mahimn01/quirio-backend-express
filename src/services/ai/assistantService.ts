/**
 * @file assistantService.ts
 * Main orchestrator service for Liora's Claude 3.7 integration
 * Coordinates knowledge gathering, extended thinking, and response generation
 */

import logger from '../../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import threadManager from './threadManagerService';
import {
	classifyIntent,
	IntentClassification,
} from './intentClassificationService';
import { createExpertPrompt } from './expertPromptService';
import clientContextService from '../client/clientContextService';
import knowledgeGatheringService from './knowledgeGatheringService';
import responseGenerator from './responseGenerator';
import { formatUserMessage } from './formatters/messageFormatter';
import { Message } from '../../models/message.model';
import websocketService from '../websocketService';
import type { KnowledgeSource } from '../../models/message.model';
import { handleRetrieveRealEstateKnowledgeTool } from './rag/ragToolDefinition';

// Import types
import {
	MessageAttachment,
	AIResponse,
	StreamingOptions,
	ChatCompletionMessageParam,
} from './types';
import { ClientDetails } from '../client/types';
import { ClaudeToolCall } from './types';

/**
 * Process tool calls from Claude and execute them
 *
 * @param toolCalls - Array of tool calls to process
 * @param attachments - Message attachments for context
 * @param text - Original user text for context
 * @param streamingCallbacks - Callbacks for streaming updates
 * @returns Object with processed tool results and UI controls
 */
export async function processToolResults(
	toolCalls: ClaudeToolCall[],
	attachments: MessageAttachment[] = [],
	text: string,
	streamingCallbacks: StreamingOptions = {},
): Promise<{ toolResults: any[]; uiControlCommands: any[] | null }> {
	const toolResults: any[] = [];
	let uiControlCommands: any[] | null = null;

	try {
		if (!toolCalls || toolCalls.length === 0) {
			return { toolResults, uiControlCommands };
		}

		logger.info(`Processing ${toolCalls.length} tool calls`);

		const { onToolCallComplete = () => {} } = streamingCallbacks;

		// Process each tool call sequentially
		for (const toolCall of toolCalls) {
			// Inside the loop in processToolResults or equivalent logic:
			try {
				logger.info(`Executing REAL tool call: ${toolCall.name}`);
				const toolStartTime = Date.now();
				let output;

				switch (toolCall.name) {
					case 'retrieve_real_estate_knowledge':
						// Assuming handleRetrieveRealEstateKnowledgeTool is imported
						// And assuming it correctly interacts with your retrievalService
						output = await handleRetrieveRealEstateKnowledgeTool(
							toolCall.input,
						);
						break;
					// case 'another_tool_name':
					//  output = await handleAnotherTool(toolCall.input);
					//  break;
					default:
						logger.warn(`Unknown tool called: ${toolCall.name}`);
						output = JSON.stringify({
							success: false,
							error: `Unknown tool: ${toolCall.name}`,
						});
				}

				const toolResult = {
					tool_call_id: toolCall.id, // Use the ID from Claude's request
					name: toolCall.name,
					// Use the ACTUAL output from the tool handler function
					output:
						typeof output === 'string'
							? output
							: JSON.stringify(output),
					execution_time: Date.now() - toolStartTime,
				};

				toolResults.push(toolResult); // Add the REAL result
				if (streamingCallbacks.onToolCallComplete) {
					streamingCallbacks.onToolCallComplete({
						...toolCall, // Spread the original tool call info
						status: 'complete', // Mark as complete
						output: toolResult.output, // Include the actual output if needed by UI
					});
				}
				logger.info(
					`Tool call ${toolCall.name} completed successfully in ${toolResult.execution_time}ms`,
				);
			} catch (error) {
				logger.error(`Error executing tool ${toolCall.name}:`, error);
				const errorMessage =
					error instanceof Error
						? error.message
						: 'Unknown tool execution error';
				const errorOutput = JSON.stringify({
					success: false,
					error: errorMessage,
				});

				toolResults.push({
					tool_call_id: toolCall.id,
					name: toolCall.name,
					output: errorOutput, // Send error back to Claude
					execution_time: 0, // Indicate failure time if relevant
				});

				if (streamingCallbacks.onToolCallComplete) {
					streamingCallbacks.onToolCallComplete({
						...toolCall,
						status: 'error',
						output: errorOutput, // Send error details if needed by UI
					});
				}
			}
		}

		return { toolResults, uiControlCommands };
	} catch (error) {
		logger.error('Error processing tool results:', error);
		return { toolResults, uiControlCommands };
	}
}

/**
 * Enhanced Assistant Service
 * Orchestrates the entire AI response flow with advanced knowledge gathering
 * and Claude 3.7 Sonnet extended thinking integration
 */
export class assistantService {
	constructor() {
		logger.info('Enhanced Assistant Service initialized');
	}

	/**
	 * Generate an AI response for a user message with enhanced knowledge gathering
	 * and Claude 3.7 extended thinking capabilities
	 *
	 * @param chatId The chat ID
	 * @param text The user's query text
	 * @param attachments Optional message attachments
	 * @param streamingCallbacks Callbacks for streaming response updates
	 * @param userId Optional user ID
	 * @returns The AI response
	 */
	async generateAIResponseForChat(
		chatId: string,
		text: string,
		attachments: MessageAttachment[] = [],
		streamingCallbacks: StreamingOptions = {},
		userId?: string,
	): Promise<AIResponse> {
		const requestId = uuidv4().substring(0, 8);
		const startTime = Date.now();

		try {
			logger.info(
				`[${requestId}] Generating AI response for chat ${chatId}: "${text.substring(0, 50)}..."`,
			);

			// Step 1: Get client context
			const clientDetails =
				await clientContextService.getClientDetailsForChat(chatId);
			logger.info(`[${requestId}] Retrieved client context`);

			// Step 2: Get or create thread
			const threadId =
				await threadManager.syncThreadWithChatHistory(chatId);
			logger.info(
				`[${requestId}] Thread synchronized with chat history: ${threadId}`,
			);

			// Step 3: Get conversation history
			const conversationHistory =
				await threadManager.getConversationHistory(threadId);
			logger.info(
				`[${requestId}] Retrieved ${conversationHistory.length} conversation history messages`,
			);

			// Step 4: Classify intent
			const intentClassification = await classifyIntent(
				text,
				attachments,
				conversationHistory.map((msg) => ({
					role: msg.role,
					content:
						typeof msg.content === 'string'
							? msg.content
							: 'Content unavailable',
				})),
			);
			logger.info(
				`[${requestId}] Classified intent: ${intentClassification.primaryIntent}, stage: ${intentClassification.transactionStage || 'N/A'}`,
			);

			// Step 5: Create expert prompt
			const expertPrompt = await createExpertPrompt(
				text,
				intentClassification,
				clientDetails,
				threadId,
				userId,
			);
			logger.info(
				`[${requestId}] Created expert prompt with ${expertPrompt.length} chars`,
			);

			// Step 6: Format the user message
			const formattedUserMessage = formatUserMessage(text, attachments);

			// Step 7: Add message to thread history
			await threadManager.addMessageToThread(
				threadId,
				formattedUserMessage,
				'user',
			);
			logger.info(`[${requestId}] Added user message to thread history`);

			// Step 8: Get messageId from callbacks or create new message
			let messageId =
				'messageId' in streamingCallbacks
					? (streamingCallbacks as any).messageId
					: undefined;

			if (!messageId) {
				// Create a new message record if none provided
				const message = await Message.create({
					chatId: chatId,
					threadId: threadId,
					userId: userId,
					role: 'assistant',
					content: '',
					type: 'message',
					initialQuery: text,
				});
				messageId = message.id;

				// Update streaming callbacks with messageId
				streamingCallbacks.messageId = messageId;
				logger.info(
					`[${requestId}] Created new message with ID: ${messageId}`,
				);
			}

			// Step 9: Determine if we should use knowledge gathering
			const shouldGatherKnowledge = this.shouldUseKnowledgeGathering(
				text,
				intentClassification,
			);

			// Step 10: Prepare all messages with context
			const allMessages: ChatCompletionMessageParam[] = [];
			const clientContextMessage =
				await threadManager.getClientContextMessage(threadId);

			if (clientContextMessage) {
				allMessages.push(clientContextMessage);
			}

			allMessages.push(...conversationHistory);
			allMessages.push({
				role: 'user',
				content: formattedUserMessage,
			});

			// Step 10.1: Construct the final user message CONTENT for Claude
			// This combines the detailed expert context/task with the original query.
			const finalUserContentForClaude = `
${expertPrompt}

--- Original User Query ---
${text}
`;
			// Step 10.2: Add the *combined* user message as the final turn for Claude
			allMessages.push({
				role: 'user',
				content: finalUserContentForClaude,
			});
			logger.info(
				`[${requestId}] Prepared final combined user message for Claude API call.`,
			);

			// Step 11: Execute knowledge gathering if appropriate
			let knowledgeGathering: Promise<{
				gatheredKnowledge: string;
				knowledgeSources: KnowledgeSource[];
				toolResults: any[];
				knowledgeSummary: string;
			}> = Promise.resolve({
				gatheredKnowledge: '',
				knowledgeSources: [],
				toolResults: [],
				knowledgeSummary: '',
			});

			if (shouldGatherKnowledge) {
				logger.info(
					`[${requestId}] Starting knowledge gathering phase`,
				);

				// Initialize knowledge gathering in the database
				await Message.update(
					{
						hasKnowledgeGathering: true,
						knowledgeProgress: 0,
						knowledgeStartedAt: new Date(),
					},
					{ where: { id: messageId } },
				);

				// Emit websocket update for knowledge gathering start
				websocketService.emitMessageUpdate(chatId, messageId, {
					knowledgeGatheringStarted: true,
					knowledgeProgress: 0,
				});

				// Start knowledge gathering process asynchronously
				knowledgeGathering =
					knowledgeGatheringService.gatherKnowledgeForQuery(
						text,
						intentClassification,
						attachments,
						chatId,
						threadId,
						messageId,
						clientDetails,
					);
			}

			// Step 12: Generate response with integrated knowledge and extended thinking
			const knowledgeResult = await knowledgeGathering;

			logger.info(
				`[${requestId}] Knowledge gathering completed with ${knowledgeResult.gatheredKnowledge.length} chars and ${knowledgeResult.knowledgeSources.length} sources`,
			);

			// Generate the final response
			const result =
				await responseGenerator.generateClaudeResponseWithThinking(
					expertPrompt,
					allMessages,
					attachments,
					text,
					streamingCallbacks,
					threadId,
					intentClassification,
					clientDetails,
					messageId,
				);

			logger.info(`[${requestId}] Response generation completed`);

			// Step 13: Post-processing and final structure
			const processedResponse = {
				responseText: result.responseText,
				uiControlJSON: result.uiControlCommands
					? JSON.stringify({
							commands: result.uiControlCommands,
							metadata: {
								generatedAt: new Date().toISOString(),
								intent:
									intentClassification?.primaryIntent ||
									'unknown',
								knowledgeGathered:
									result.knowledgeGathered || false,
								thinkingUsed: result.thinkingUsed || false,
								userQueryLength: text?.length || 0,
							},
						})
					: null,
			};

			// Step 14: Add the assistant's response to conversation history
			await threadManager.addMessageToThread(
				threadId,
				processedResponse.responseText,
				'assistant',
			);
			logger.info(
				`[${requestId}] Added assistant response to thread history`,
			);

			// Calculate total duration and log completion
			const totalDuration = Date.now() - startTime;
			logger.info(
				`[${requestId}] Total request handling completed in ${totalDuration}ms with knowledge integration: ${result.knowledgeGathered ? 'YES' : 'NO'}, extended thinking: ${result.thinkingUsed ? 'YES' : 'NO'}`,
			);

			return processedResponse;
		} catch (error) {
			// Error handling
			const errorDuration = Date.now() - startTime;
			logger.error(
				`[${requestId}] Error generating AI response (after ${errorDuration}ms):`,
				error,
			);

			return {
				responseText:
					'I apologize, but I encountered an issue processing your request. Please try again in a moment.',
				uiControlJSON: null,
			};
		}
	}

	/**
	 * Determine if knowledge gathering should be used for this query
	 *
	 * @param query The user's query
	 * @param intentData Intent classification data
	 * @returns Boolean indicating if knowledge gathering should be used
	 */
	public shouldUseKnowledgeGathering(
		query: string,
		intentData: IntentClassification,
	): boolean {
		// Knowledge-intensive intents that should use gathering
		const knowledgeIntensiveIntents = [
			'market_analysis',
			'investment_analysis',
			'legal_compliance',
			'property_evaluation',
			'financing_advice',
		];

		// Check if intent is knowledge-intensive
		if (knowledgeIntensiveIntents.includes(intentData.primaryIntent)) {
			logger.info(
				`Knowledge gathering needed due to knowledge-intensive intent: ${intentData.primaryIntent}`,
			);
			return true;
		}

		// Check for knowledge-seeking patterns in query
		const knowledgePatterns = [
			/what is|what are|what does|how does|how do|how can|when should|where can|why does/i,
			/market conditions|market data|market trends|statistics|analysis|compare|data|facts|information about/i,
			/latest|recent|current|updated|trends|forecast|projection|performance|history|historical/i,
			/regulations|requirements|laws|rules|compliance|legal|code|ordinance|statute|guidelines/i,
			/rates|prices|costs|fees|returns|roi|cap rate|appreciation|yield|investment|profit/i,
		];

		// Count knowledge pattern matches
		let patternMatches = 0;
		for (const pattern of knowledgePatterns) {
			if (pattern.test(query)) {
				patternMatches++;
			}
		}

		// Enable knowledge gathering for queries with multiple knowledge patterns
		if (patternMatches >= 2) {
			logger.info(
				`Knowledge gathering needed due to knowledge-seeking patterns: ${patternMatches} matches`,
			);
			return true;
		}

		// Enable for long, complex queries
		if (query.length > 300) {
			logger.info(
				`Knowledge gathering needed due to query length: ${query.length} chars`,
			);
			return true;
		}

		// Default to not using knowledge gathering
		return false;
	}
}

export default new assistantService();
