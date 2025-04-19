/**
 * @file assistantService.ts
 * Main orchestrator service for Liora's Claude 3.7 integration
 * Coordinates knowledge gathering, extended thinking, and response generation
 * with parallel tool calls support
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
import handleToolCalls from './tools/handlers'; // Central handler for parallel tool calls

// Import types
import {
	MessageAttachment,
	AIResponse,
	StreamingOptions,
	ChatCompletionMessageParam,
	ClaudeToolCall,
} from './types';
import { ClientDetails } from '../client/types';

/**
 * Enhanced Assistant Service
 * Orchestrates the entire AI response flow with advanced knowledge gathering,
 * Claude 3.7 Sonnet extended thinking integration, and parallel tool call support
 */
export class assistantService {
	constructor() {
		logger.info('Enhanced Assistant Service initialized with parallel tool support');
	}

	/**
	 * Generate an AI response for a user message with enhanced knowledge gathering,
	 * Claude 3.7 extended thinking capabilities, and parallel tool execution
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

				// Start knowledge gathering process asynchronously with parallel tool support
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

			// Step 12: Generate response with integrated knowledge, extended thinking, and parallel tool calls
			const knowledgeResult = await knowledgeGathering;

			logger.info(
				`[${requestId}] Knowledge gathering completed with ${knowledgeResult.gatheredKnowledge.length} chars and ${knowledgeResult.knowledgeSources.length} sources`,
			);

			// Check if parallel tool calls were used during knowledge gathering
			const parallelToolsUsed = this.detectParallelToolUse(knowledgeResult.toolResults);
			if (parallelToolsUsed) {
				logger.info(`[${requestId}] Parallel tool execution detected during knowledge gathering phase`);
			}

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
								parallelToolsUsed: parallelToolsUsed || this.detectParallelToolUse(result.toolResults) || false,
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
				`[${requestId}] Total request handling completed in ${totalDuration}ms with knowledge integration: ${result.knowledgeGathered ? 'YES' : 'NO'}, extended thinking: ${result.thinkingUsed ? 'YES' : 'NO'}, parallel tools: ${parallelToolsUsed ? 'YES' : 'NO'}`,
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

	/**
	 * Detect if parallel tool calls were used in the response
	 * 
	 * @param toolResults Array of tool results
	 * @returns Boolean indicating if parallel tool calls were used
	 */
	private detectParallelToolUse(toolResults: any[] | undefined): boolean {
		if (!toolResults || !Array.isArray(toolResults) || toolResults.length <= 1) {
			return false;
		}

		// Group tool calls by name
		const toolCounts: Record<string, number> = {};
		
		// Count tool calls of each type
		toolResults.forEach(tool => {
			// Try to extract tool name from the tool_call_id if not directly available
			let toolName = "unknown";
			
			// Typical pattern is tool-name-id
			if (tool.tool_call_id && typeof tool.tool_call_id === 'string') {
				const parts = tool.tool_call_id.split('-');
				if (parts.length > 1) {
					toolName = parts[0];
				}
			}
			
			// If we have a direct name property, use that instead
			if (tool.name) {
				toolName = tool.name;
			}
			
			toolCounts[toolName] = (toolCounts[toolName] || 0) + 1;
		});
		
		// Check if more than 3 tools were used or if any tool type was used multiple times
		const totalTools = toolResults.length;
		const multipleToolTypes = Object.keys(toolCounts).length > 1;
		const anyToolTypeUsedMultipleTimes = Object.values(toolCounts).some(count => count > 1);
		
		return totalTools >= 3 || (multipleToolTypes && totalTools >= 2) || anyToolTypeUsedMultipleTimes;
	}
}

export default new assistantService();