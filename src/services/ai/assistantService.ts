/**
 * @file assistantService.ts
 * Main orchestrator service for Liora's Claude 3.7 integration
 * Coordinates knowledge gathering, extended thinking, and response generation
 * with parallel tool calls support.
 * --- VERSION: 2025-05-04 - Corrected Callbacks & Variable Scope ---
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
import {
	Message,
	MessagePhase,
	MessageStatus,
	KnowledgeSource,
} from '../../models/message.model'; // Ensure path is correct
import { Chat } from '../../models/chat.model'; // Ensure path is correct
import websocketService from '../websocketService';
import handleToolCalls from './tools/handlers'; // Central handler for parallel tool calls
import homeGatheringService, {
	HomeGatheringResult,
} from './homeGatheringService'; // Import the new service
import { PropertyDetail } from '../property/types'; // Ensure path is correct

// Import types
import {
	MessageAttachment,
	AIResponse,
	StreamingOptions,
	ChatCompletionMessageParam,
	ClaudeToolCall,
	ToolResult,
	ThreadResponse,
} from './types'; // Ensure path is correct
import { ClientDetails } from '../client/types'; // Ensure path is correct
import streamingService from '../streamingService';

/**
 * Enhanced Assistant Service (Refactored for Perfection)
 * Orchestrates the entire AI response flow: Intent -> Parallel Gathering (KG/HG) -> Response Generation.
 * Manages assistant message state and coordinates with StreamingService.
 */
export class assistantService {
	constructor() {
		logger.info(
			'Enhanced Assistant Service initialized with parallel tool support',
		);
	}

	/**
	 * Generate an AI response, orchestrating all phases.
	 * This is the main entry point called by the controller.
	 */
	async generateAIResponseForChat(
		chatId: string,
		text: string,
		attachments: MessageAttachment[] = [],
		// streamingCallbacks are NOT expected from controller, internal ones will be created
		_providedCallbacks: Partial<StreamingOptions> = {},
		userId?: string,
	): Promise<AIResponse> {
		// Keep AIResponse for external consistency
		const requestId = uuidv4().substring(0, 8);
		const startTime = Date.now();
		let messageId: string | undefined;
		let assistantMessage: Message | null = null;
		// internalStreamingCallbacks are created later, *after* messageId exists.
		// This avoids potential issues if message creation fails.

		try {
			logger.info(
				`[${requestId}] ===> START Orchestration for Chat ${chatId}: "${text.substring(0, 50)}..."`,
			);

			// --- Phase: SETUP ---
			// 1. Create the Assistant's Message Record
			try {
				assistantMessage = await Message.create({
					chatId: chatId,
					threadId: chatId,
					userId: userId,
					role: 'assistant',
					isBot: true,
					content: '',
					text: '',
					type: 'message',
					initialQuery: text,
					status: MessageStatus.PROCESSING, // Initial processing status
					phase: MessagePhase.SETUP, // Initial setup phase
					// Initialize all relevant fields to avoid null issues later
					attachments: [],
					toolCalls: [],
					toolResults: [],
					knowledgeSources: [],
					knowledgeToolResults: [],
					homeDataResults: [],
					hasKnowledgeGathering: false,
					hasHomeGathering: false,
					hasThinking: false,
					knowledgeProgress: 0,
					homeProgress: 0,
					thinkingProgress: 0,
					streamSequence: 0,
					streamComplete: false,
					processingComplete: false,
				});
				messageId = assistantMessage.id;
				logger.info(
					`[${requestId}] Created assistant message record: ${messageId}`,
				);

				// 2. Set Chat's Active Streaming ID
				await Chat.update(
					{ activeStreamingId: messageId, lastActivity: new Date() },
					{ where: { id: chatId } },
				);
				logger.info(
					`[${requestId}] Set chat ${chatId} activeStreamingId to ${messageId}`,
				);
			} catch (dbError) {
				logger.error(
					`[${requestId}] CRITICAL FAILURE: Cannot create initial assistant message or update chat. Aborting.`,
					dbError,
				);
				throw new Error(
					`Database setup failed for request ${requestId}`,
				);
			}

			// 3. Create Internal Streaming Callbacks *now* that messageId is confirmed
			const internalStreamingCallbacks =
				streamingService.createStreamingCallbacks(
					messageId,
					chatId,
					MessagePhase.SETUP, // Start phase
				);
			logger.info(
				`[${requestId}] Internal streaming callbacks created for ${messageId}`,
			);

			// --- Phase: CONTEXT & INTENT ---
			await this.updateAssistantMessageState(
				messageId,
				MessageStatus.PROCESSING,
				MessagePhase.INTENT,
			);
			logger.info(`[${requestId}] --- Phase: CONTEXT & INTENT ---`);

			const [clientDetails, threadId, conversationHistory] =
				await Promise.all([
					clientContextService.getClientDetailsForChat(chatId),
					threadManager.syncThreadWithChatHistory(chatId),
					threadManager.getConversationHistory(chatId),
				]);
			logger.info(
				`[${requestId}] Context loaded. Thread: ${threadId}, History: ${conversationHistory.length} messages.`,
			);

			// **Declare clientContextMessage here**
			const clientContextMessage =
				await threadManager.getClientContextMessage(threadId);
			if (clientContextMessage) {
				logger.info(`[${requestId}] Client context message retrieved.`);
			} else {
				logger.info(
					`[${requestId}] No specific client context message found for thread.`,
				);
			}

			const intentClassification = await classifyIntent(
				text,
				attachments,
				conversationHistory.map((msg) => ({
					role: msg.role,
					content: typeof msg.content === 'string' ? msg.content : '',
				})),
			);
			logger.info(
				`[${requestId}] Intent classified: ${intentClassification.primaryIntent}, ` +
					`Stage: ${intentClassification.transactionStage || 'N/A'}, ` +
					`NeedsKG=${intentClassification.needsKnowledgeGathering}, ` +
					`NeedsHG=${intentClassification.needsHomeGathering}`,
			);

			const expertPrompt = await createExpertPrompt(
				text,
				intentClassification,
				clientDetails,
				threadId,
				userId,
			);
			logger.info(
				`[${requestId}] Expert prompt created (${expertPrompt.length} chars).`,
			);

			const formattedUserMessage = formatUserMessage(text, attachments);
			// Conceptually, user message is already in history from controller's perspective.

			// --- Phase: GATHERING DECISION & EXECUTION ---
			// await this.updateAssistantMessageState(
			// 	messageId,
			// 	MessageStatus.PROCESSING,
			// 	MessagePhase.GATHERING,
			// );
			// logger.info(
			// 	`[${requestId}] --- Phase: GATHERING DECISION & EXECUTION ---`,
			// );

			// const shouldGatherKnowledge = this.shouldUseKnowledgeGathering(
			// 	text,
			// 	intentClassification,
			// );
			// const shouldGatherHomeData = this.shouldUseHomeGathering(
			// 	text,
			// 	intentClassification,
			// );
			// logger.info(
			// 	`[${requestId}] FINAL Parallel Gathering Decision: KG=${shouldGatherKnowledge}, HG=${shouldGatherHomeData}`,
			// );

			// // Prepare Promises
			// let knowledgePromise: Promise<any> = Promise.resolve({
			// 	toolResults: [],
			// 	gatheredKnowledge: '',
			// 	knowledgeSources: [],
			// 	knowledgeSummary: '',
			// });
			// let homePromise: Promise<HomeGatheringResult> = Promise.resolve({
			// 	properties: [],
			// 	toolResults: [],
			// });

			// // Start KG if needed
			// if (shouldGatherKnowledge) {
			// 	logger.info(
			// 		`[${requestId}] Initializing Knowledge Gathering...`,
			// 	);
			// 	try {
			// 		// Update State & Notify Frontend
			// 		await this.updateAssistantMessageState(
			// 			messageId,
			// 			MessageStatus.GATHERING,
			// 			MessagePhase.KNOWLEDGE,
			// 			{
			// 				hasKnowledgeGathering: true,
			// 				knowledgeStartedAt: new Date(),
			// 				knowledgeProgress: 0,
			// 			},
			// 		);
			// 		websocketService.emitMessageUpdate(chatId, messageId, {
			// 			status: MessageStatus.GATHERING,
			// 			phase: MessagePhase.KNOWLEDGE,
			// 			knowledgeProgress: 0,
			// 			knowledgeStatusLabel: 'Starting Knowledge Search...',
			// 			knowledgeGatheringStarted: true, // Keep flag for potential UI use
			// 		});

			// 		knowledgePromise =
			// 			knowledgeGatheringService.gatherKnowledgeForQuery(
			// 				text,
			// 				intentClassification,
			// 				attachments,
			// 				chatId,
			// 				threadId,
			// 				messageId,
			// 				clientDetails,
			// 			);
			// 		logger.info(
			// 			`[${requestId}] Knowledge Gathering process START`,
			// 		);
			// 	} catch (kgInitError) {
			// 		logger.error(
			// 			`[${requestId}] Failed to initialize KG: ${kgInitError}`,
			// 		);
			// 		knowledgePromise = Promise.resolve({
			// 			toolResults: [],
			// 			error: 'KG Init Failed',
			// 			knowledgeSummary: 'KG Init Failed',
			// 			gatheredKnowledge: '',
			// 			knowledgeSources: [],
			// 		});
			// 	}
			// }

			// // Start HG if needed
			// if (shouldGatherHomeData) {
			// 	logger.info(`[${requestId}] Initializing Home Gathering...`);
			// 	try {
			// 		// Update State & Notify Frontend
			// 		await this.updateAssistantMessageState(
			// 			messageId,
			// 			MessageStatus.GATHERING,
			// 			MessagePhase.HOME_GATHERING,
			// 			{
			// 				hasHomeGathering: true,
			// 				homeStartedAt: new Date(),
			// 				homeProgress: 0,
			// 			},
			// 		);
			// 		websocketService.emitMessageUpdate(chatId, messageId, {
			// 			status: MessageStatus.GATHERING,
			// 			phase: MessagePhase.HOME_GATHERING,
			// 			homeProgress: 0, // Use specific progress if available
			// 			knowledgeStatusLabel: 'Starting Property Search...', // Use label
			// 			homeGatheringStarted: true, // Keep flag
			// 		});

			// 		homePromise = homeGatheringService.gatherHomesForQuery(
			// 			text,
			// 			intentClassification,
			// 			attachments,
			// 			chatId,
			// 			messageId,
			// 			clientDetails,
			// 		);
			// 		logger.info(`[${requestId}] Home Gathering process START`);
			// 	} catch (hgInitError) {
			// 		logger.error(
			// 			`[${requestId}] Failed to initialize HG: ${hgInitError}`,
			// 		);
			// 		homePromise = Promise.resolve({
			// 			properties: [],
			// 			toolResults: [],
			// 			error: 'HG Init Failed',
			// 		});
			// 	}
			// }

			// // Await Gathering Results
			// logger.info(`[${requestId}] Awaiting parallel gathering tasks...`);
			// const settledResults = await Promise.allSettled([
			// 	knowledgePromise,
			// 	homePromise,
			// ]);
			// logger.info(`[${requestId}] Parallel gathering tasks settled.`);

			// // Process Results (Safely)
			// const knowledgeResult =
			// 	settledResults[0].status === 'fulfilled'
			// 		? settledResults[0].value
			// 		: {
			// 				gatheredKnowledge: '',
			// 				knowledgeSources: [],
			// 				toolResults: [],
			// 				knowledgeSummary: `Knowledge Gathering Failed: ${(settledResults[0] as PromiseRejectedResult).reason}`,
			// 			};
			// const homeResult =
			// 	settledResults[1].status === 'fulfilled'
			// 		? settledResults[1].value
			// 		: {
			// 				properties: [],
			// 				toolResults: [],
			// 				error: `Home Gathering Failed: ${(settledResults[1] as PromiseRejectedResult).reason}`,
			// 			};

			// logger.info(
			// 	`[${requestId}] Parallel Gathering Results: ` +
			// 		`KG Status: ${settledResults[0].status} (${knowledgeResult.toolResults?.length || 0} tools), ` +
			// 		`HG Status: ${settledResults[1].status} (${homeResult.properties?.length || 0} props, ${homeResult.toolResults?.length || 0} tools)` +
			// 		`${homeResult.error ? ` | HG Error: ${homeResult.error}` : ''}` +
			// 		`${(knowledgeResult as any).error ? ` | KG Error: ${(knowledgeResult as any).error}` : ''}`,
			// );

			// // Combine tool results from gathering phases
			// const gatheringToolResults = [
			// 	...(knowledgeResult.toolResults || []),
			// 	...(homeResult.toolResults || []),
			// ];

			// // Persist Home Data Results (if any)
			// if (homeResult.properties && homeResult.properties.length > 0) {
			// 	try {
			// 		await Message.update(
			// 			{ homeDataResults: homeResult.properties },
			// 			{ where: { id: messageId } },
			// 		);
			// 		logger.info(
			// 			`[${requestId}] Stored ${homeResult.properties.length} home results in message ${messageId}`,
			// 		);
			// 	} catch (dbError) {
			// 		logger.error(
			// 			`[${requestId}] Failed to save home results to DB: ${dbError}`,
			// 		);
			// 	}
			// }

			// --- Phase: RESPONSE GENERATION ---
			await this.updateAssistantMessageState(
				messageId,
				MessageStatus.FORMING,
				MessagePhase.RESPONSE,
			);
			logger.info(`[${requestId}] --- Phase: RESPONSE GENERATION ---`);

			// Prepare message history for Response Generator
			const messagesForGenerator: ChatCompletionMessageParam[] = [];
			// **Use the correctly scoped clientContextMessage**
			if (clientContextMessage) {
				messagesForGenerator.push(clientContextMessage);
			}
			messagesForGenerator.push(...conversationHistory);
			messagesForGenerator.push({
				role: 'user',
				content: formattedUserMessage,
			}); // Add the *user's* message

			const responseResult: ThreadResponse =
				await responseGenerator.generateClaudeResponseWithThinking(
					expertPrompt,
					messagesForGenerator,
					attachments,
					text,
					internalStreamingCallbacks!, // Pass the internal callbacks created earlier
					threadId,
					intentClassification,
					clientDetails,
					messageId,
					// knowledgeResult,
					{
						gatheredKnowledge: '',
						knowledgeSources: [],
						toolResults: [],
						knowledgeSummary: '',
					},
					{
						properties: [],
						toolResults: [],
						error: '',
					},
				);
			logger.info(
				`[${requestId}] Response Generator completed. Thinking Used: ${responseResult.thinkingUsed}, ` +
					`RG Tools: ${responseResult.toolResults?.length || 0}, Final Text Length: ${responseResult.responseText.length}`,
			);

			// --- Phase: FINALIZATION ---
			logger.info(`[${requestId}] --- Phase: FINALIZATION ---`);
			// NOTE: `streamingService.completeStream` is called *within* responseGenerator -> claudeService flow.
			// It handles the final message update (text, status, phase, tool results etc.) and WS emit.

			// Add final response to Thread Manager history
			await threadManager.addMessageToThread(
				threadId,
				responseResult.responseText,
				'assistant',
			);
			logger.info(
				`[${requestId}] Added final assistant text to thread manager history.`,
			);

			// Clear active streaming ID (redundant if completeStream works, but safe)
			try {
				await Chat.update(
					{ activeStreamingId: undefined },
					{ where: { id: chatId } },
				);
				logger.info(
					`[${requestId}] Cleared activeStreamingId for chat ${chatId}.`,
				);
			} catch (chatUpdateError) {
				logger.warn(
					`[${requestId}] Failed to clear activeStreamingId for chat ${chatId} post-completion: ${chatUpdateError}`,
				);
			}

			// Construct final AIResponse for the caller
			const processedResponse: AIResponse = {
				responseText: responseResult.responseText,
				uiControlJSON: responseResult.uiControlCommands
					? JSON.stringify({
							commands:
								responseResult.uiControlCommands /* metadata */,
						})
					: null,
			};

			const totalDuration = Date.now() - startTime;
			// logger.info(
			// 	`[${requestId}] ===> END Orchestration for message ${messageId} completed in ${totalDuration}ms. ` +
			// 		`KG Ran: ${shouldGatherKnowledge}, HG Ran: ${shouldGatherHomeData} (${homeResult.properties?.length || 0} found)`,
			// );

			return processedResponse;
		} catch (error: any) {
			const errorDuration = Date.now() - startTime;
			logger.error(
				`[${requestId}] !!!!!!!!!! Orchestration FAILED (after ${errorDuration}ms) !!!!!!!!!!`,
				error,
			);

			// --- Robust Error Handling ---
			if (messageId) {
				// Ensure messageId exists before trying to handle error
				try {
					// Use streamingService to handle the error state update and cleanup
					await streamingService.handleStreamError(
						messageId,
						chatId,
						error instanceof Error
							? error
							: new Error('Unknown orchestration error'),
						MessagePhase.ERROR, // Set final phase to ERROR
					);
					// handleStreamError should ideally also clear activeStreamingId
				} catch (streamErrorHandlingError) {
					logger.error(
						`[${requestId}] CRITICAL: Error during stream error handling: ${streamErrorHandlingError}`,
					);
					// Fallback: Try a direct DB update if streamingService failed
					try {
						await Message.update(
							{
								status: MessageStatus.ERROR,
								phase: MessagePhase.ERROR,
								errorMessage: error.message,
							},
							{ where: { id: messageId } },
						);
						await Chat.update(
							{ activeStreamingId: undefined },
							{ where: { id: chatId } },
						);
					} catch (finalDbError) {
						logger.error(
							`[${requestId}] CRITICAL: Failed final DB error state update for message ${messageId}: ${finalDbError}`,
						);
					}
				}
			} else {
				logger.error(
					`[${requestId}] Cannot perform error cleanup: messageId was not created or available.`,
				);
			}

			// Return a standard error response
			return {
				responseText:
					'I apologize, but an internal error occurred while processing your request.',
				uiControlJSON: null,
			};
		}
	}

	/**
	 * Helper to update assistant message status and phase reliably.
	 */
	private async updateAssistantMessageState(
		messageId: string,
		status: MessageStatus,
		phase: MessagePhase,
		additionalFields: Partial<Message> = {},
	): Promise<void> {
		if (!messageId) {
			logger.error(
				'[AssistantService] Attempted to update state with invalid messageId.',
			);
			return;
		}
		try {
			await Message.update(
				{ status, phase, ...additionalFields, updatedAt: new Date() }, // Ensure updatedAt is set
				{ where: { id: messageId } },
			);
			// Logging happens where this function is called
		} catch (error) {
			logger.error(
				`[AssistantService] Failed to update message ${messageId} state to Status: ${status}, Phase: ${phase}`,
				error,
			);
		}
	}

	/**
	 * Determine if knowledge gathering should be used *strictly* based on intent classification flag.
	 */
	public shouldUseKnowledgeGathering(
		_query: string,
		intentData: IntentClassification,
	): boolean {
		const needsKG = intentData.needsKnowledgeGathering === true;
		logger.info(
			`Knowledge Gathering Decision: ${needsKG} (Based on intent flag: ${intentData.needsKnowledgeGathering})`,
		);
		// return needsKG;
		return false;
	}

	/**
	 * Determine if home gathering should be used *strictly* based on intent classification flag.
	 */
	public shouldUseHomeGathering(
		_query: string,
		intentData: IntentClassification,
	): boolean {
		const needsHG = intentData.needsHomeGathering === true;
		logger.info(
			`Home Gathering Decision: ${needsHG} (Based on intent flag: ${intentData.needsHomeGathering})`,
		);
		// return needsHG;
		return false;
	}
} // End of class assistantService

export default new assistantService();
