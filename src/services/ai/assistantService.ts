/**
 * @file assistantService.ts
 * Main orchestrator service for Liora's Claude 3.7 integration
 * Coordinates knowledge gathering, extended thinking, and response generation
 * with parallel tool calls support.
 * --- VERSION: 2025-05-04 - Corrected Callbacks & Variable Scope ---
 */

import logger from '../../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import threadManager from './memory/threadManagerService';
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
import { aiRateLimiter, RateLimitError } from './aiRateLimiter';
import { aiErrorHandler, AIErrorType } from './aiErrorHandler';
import { aiMonitoringIntegration, MonitoringEventType } from './aiMonitoringIntegration';
import { AIOperationType } from './aiLogger';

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
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler';
import { DEFAULT_CHAT_TITLE } from '../../models/chat.model'; // Import Chat model and default title
import OpenAI from 'openai'; // Import OpenAI

// Initialize OpenAI client (if not already available globally/imported)
// Ensure API key is configured
const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

/**
 * Generates a concise chat title using GPT-4o based on the first exchange
 * and updates the Chat record. Runs asynchronously.
 * @param chatId - The ID of the chat to update.
 * @param initialUserQuery - The text of the first user message.
 * @param firstAssistantResponse - The text of the first assistant response.
 */
async function generateAndSaveChatTitle(
    chatId: string,
    initialUserQuery: string,
    firstAssistantResponse: string,
    userId?: string // Pass userId for WebSocket emission
): Promise<void> {
    const titleGenRequestId = uuidv4().substring(0, 6);
    logger.info(`[${titleGenRequestId}] Starting background title generation for chat ${chatId}`);

    try {
        // Define the prompt for GPT-4o
        const titlePrompt = `
Based on the following first user query and the first AI assistant response in a real estate context, generate a very concise and relevant chat title (max 7 words).

USER QUERY: "${initialUserQuery.substring(0, 300)}..."

ASSISTANT RESPONSE: "${firstAssistantResponse.substring(0, 500)}..."

Provide ONLY the generated title in your response, nothing else. Do not wrap it in quotes.
Example: Analyzing 123 Main St Investment
`;

        // Call OpenAI API
        const titleResponse = await openai.chat.completions.create({
            model: 'gpt-4o', // Or another suitable model like gpt-3.5-turbo for speed/cost
            messages: [{ role: 'user', content: titlePrompt }],
            temperature: 0.5,
            max_tokens: 20, // Generous limit for a short title
            n: 1,
            stop: ['\n'], // Stop at newline
        });

        let generatedTitle = titleResponse.choices[0]?.message?.content?.trim();

        if (!generatedTitle) {
            logger.warn(`[${titleGenRequestId}] GPT-4o returned empty title for chat ${chatId}. Falling back.`);
            // Fallback: Use first few words of user query
            generatedTitle = initialUserQuery.split(' ').slice(0, 5).join(' ') + '...';
        } else {
            // Clean up potential quotes or extra formatting
            generatedTitle = generatedTitle.replace(/^["']|["']$/g, ''); // Remove surrounding quotes
            logger.info(`[${titleGenRequestId}] Generated title for chat ${chatId}: "${generatedTitle}"`);
        }

        // Ensure title isn't too long (final sanity check)
        if (generatedTitle.length > 100) {
            generatedTitle = generatedTitle.substring(0, 97) + '...';
        }

        // Update the Chat record in the database
        const [updateCount] = await Chat.update(
            { title: generatedTitle },
            { where: { id: chatId } }
        );

        if (updateCount > 0) {
            logger.info(`[${titleGenRequestId}] Successfully updated title for chat ${chatId}`);
            // Emit WebSocket update to the user who owns the chat
            if (userId) {
                websocketService.emitToUser(userId, 'chat:updated', {
					chatId: chatId,
					changes: { title: generatedTitle } // Send only the changed field
					// Optionally send the full chat object if needed by frontend
                });
                 logger.info(`[${titleGenRequestId}] Emitted chat:updated event to user ${userId} for chat ${chatId}`);
            } else {
                 logger.warn(`[${titleGenRequestId}] Cannot emit chat:updated event, userId not provided for chat ${chatId}`);
            }

        } else {
            logger.warn(`[${titleGenRequestId}] Chat ${chatId} not found or title already updated.`);
        }

    } catch (error) {
        logger.error(`[${titleGenRequestId}] Failed to generate or save chat title for ${chatId}:`, error);
        // Optional: Implement a fallback update here if needed
    }
}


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
		let isFirstAssistantMessage = false; // Flag to track if this is the first response
		// internalStreamingCallbacks are created later, *after* messageId exists.
		// This avoids potential issues if message creation fails.

		// Start monitoring tracking for this AI request
		const monitoringRequestId = aiMonitoringIntegration.startAIRequest({
			requestId,
			userId,
			operation: AIOperationType.CHAT_MESSAGE,
			contextSize: text.length + (attachments?.reduce((sum, att) => sum + (att.content?.length || 0), 0) || 0),
			tokenCount: Math.ceil(text.length / 4) // Rough token estimate
		});

		try {
			logger.info(
				`[${requestId}] ===> START Orchestration for Chat ${chatId}: "${text.substring(0, 50)}..."`,
			);

			// --- Phase: RATE LIMITING ---
			// Check rate limits before proceeding with AI operations
			// Requirement 1.1, 1.2: Integrate rate limiting checks into generateAIResponseForChat method
			logger.info(`[${requestId}] --- Phase: RATE LIMITING ---`);
			
			try {
				// Get user role for tier determination (simplified for now)
				const userRole = 'user'; // TODO: Get actual user role from user context
				
				// Check rate limits
				const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId || 'anonymous', userRole);
				
				logger.info(
					`[${requestId}] Rate limit check: allowed=${rateLimitStatus.allowed}, ` +
					`tier=${rateLimitStatus.tier}, remaining=[h:${rateLimitStatus.remaining.hour}, ` +
					`d:${rateLimitStatus.remaining.day}, m:${rateLimitStatus.remaining.month}, ` +
					`b:${rateLimitStatus.remaining.burst}]`
				);

				// Record rate limit event for monitoring
				aiMonitoringIntegration.recordRateLimitEvent({
					userId: userId || 'anonymous',
					operation: AIOperationType.CHAT_MESSAGE,
					allowed: rateLimitStatus.allowed,
					remaining: rateLimitStatus.remaining.hour, // Use hourly remaining as primary metric
					resetTime: new Date(Date.now() + 3600000), // Approximate next hour reset
					requestId
				});

				// Send rate limit status via WebSocket (warnings if approaching limits)
				// Requirement 5.2: Add rate limit status communication via WebSocket
				if (userId) {
					websocketService.handleRateLimitStatus(userId, rateLimitStatus);
				}

				// Handle rate limit exceeded scenario
				// Requirement 1.2, 2.1: Add error handling for rate limit exceeded scenarios
				if (!rateLimitStatus.allowed) {
					logger.warn(
						`[${requestId}] Rate limit exceeded for user ${userId}, tier: ${rateLimitStatus.tier}`
					);

					// Create rate limit error
					const rateLimitError = new RateLimitError(
						`Rate limit exceeded for ${rateLimitStatus.tier} tier`,
						rateLimitStatus,
						this.calculateRetryAfter(rateLimitStatus)
					);

					// Classify and handle the error
					const aiError = aiErrorHandler.classifyError(rateLimitError, {
						requestId,
						userId,
						operation: 'ai_chat_request',
						attemptCount: 1,
						originalError: rateLimitError
					});

					// Handle error with logging and context tracking
					await aiErrorHandler.handleError(aiError, {
						userId,
						operation: 'ai_chat_request',
						attemptCount: 1,
						originalError: rateLimitError,
						additionalData: { chatId, requestId }
					});

					// Send structured error to frontend via WebSocket
					// Requirement 5.2: Rate limit status communication via WebSocket
					if (userId) {
						websocketService.handleAIError(chatId, 'rate_limit_check', rateLimitError, {
							userId,
							operation: 'rate_limit_check',
							attemptCount: 1
						});
					}

					// Return user-friendly error response
					// Requirement 1.3, 2.1: Provide clear information about when user can make new requests
					return {
						responseText: aiError.userMessage,
						uiControlJSON: null,
					};
				}

				// Increment usage counter after successful rate limit check
				if (userId) {
					await aiRateLimiter.incrementUsage(userId);
					logger.debug(`[${requestId}] Incremented rate limit usage for user ${userId}`);
				}

			} catch (rateLimitError: any) {
				logger.error(`[${requestId}] Rate limiting check failed:`, rateLimitError);
				
				// Classify and handle the rate limiting system error
				const aiError = aiErrorHandler.classifyError(rateLimitError, {
					requestId,
					userId,
					operation: 'rate_limit_check',
					attemptCount: 1,
					originalError: rateLimitError
				});

				// Handle error with logging
				await aiErrorHandler.handleError(aiError, {
					userId,
					operation: 'rate_limit_check',
					attemptCount: 1,
					originalError: rateLimitError,
					additionalData: { chatId, requestId }
				});

				// For rate limiting system failures, we'll allow the request to proceed
				// but log the issue for monitoring
				logger.warn(
					`[${requestId}] Rate limiting system unavailable, allowing request to proceed. ` +
					`Error: ${rateLimitError.message || rateLimitError}`
				);
			}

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
					requestId: requestId, // Store requestId for stream tracking and cancellation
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

			// Phase: TITLE GENERATION
			// Determine if this is the first assistant message
            const chatInfo = await Chat.findByPk(chatId, { attributes: ['messageCount', 'title'] });
            // Check if message count is low (e.g., 0 or 1 before this response)
            // OR if the title is still the default placeholder
            if (chatInfo && (chatInfo.messageCount <= 1 || chatInfo.title === DEFAULT_CHAT_TITLE)) {
                isFirstAssistantMessage = true;
                logger.info(`[${requestId}] Detected first assistant message generation for chat ${chatId}. Will trigger title generation.`);
            }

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
			// HANDLED in Expoert Prompt
				// const clientContextMessage =
				// 	await threadManager.getClientContextMessage(threadId);
				// if (clientContextMessage) {
				// 	logger.info(`[${requestId}] Client context message retrieved.`);
				// } else {
				// 	logger.info(
				// 		`[${requestId}] No specific client context message found for thread.`,
				// 	);
				// }

			const intentClassification = await classifyIntent(
				text,
				attachments,
				conversationHistory,
			);
			logger.info(
				`[${requestId}] Intent classified: ${intentClassification.primaryIntent}, ` +
				`Stage: ${intentClassification.transactionStage || 'N/A'}, ` +
				`NeedsKG=${intentClassification.needsKnowledgeGathering}, ` +
				`NeedsHG=${intentClassification.needsHomeGathering}`
            );

			const expertPrompt = await createExpertPrompt(
				text,
				intentClassification,
				clientDetails,
				threadId, // Pass threadId (chatId) if needed by prompt logic
				userId,
			);
			logger.info(`[${requestId}] Expert prompt created (${expertPrompt.length} chars).`);


			const formattedUserMessageContent = formatUserMessage(text, attachments);

            // This content will be added to the history *before* calling the response generator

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
			await this.updateAssistantMessageState(messageId, MessageStatus.FORMING, MessagePhase.RESPONSE);
			logger.info(`[${requestId}] --- Phase: RESPONSE GENERATION ---`);


            // 1. Process attachments for the CURRENT turn to get content blocks
            let currentTurnAttachmentBlocks: any[] = [];
            if (attachments && attachments.length > 0) {
                try {
                    logger.info(`[${requestId}] Processing ${attachments.length} attachments for current turn API call.`);
                    // Use the existing handler to get Claude-compatible blocks
                    currentTurnAttachmentBlocks = await convertAttachmentsToClaudeFormat(attachments);
                    logger.info(`[${requestId}] Generated ${currentTurnAttachmentBlocks.length} content blocks for current attachments.`);
                } catch (conversionError) {
                    logger.error(`[${requestId}] Failed to convert current attachments to Claude format:`, conversionError);
                    // Decide how to handle: proceed without attachments, or throw error?
                    // Proceeding without attachment content for now:
                    currentTurnAttachmentBlocks = [{ type: 'text', text: '[Error processing attachments for this turn]' }];
                }
            }

            // 2. Format the text part of the user's CURRENT message
            // Assuming formatUserMessage might just return text, or handle placeholders differently for current turn.
            // Let's create the text block explicitly.
            const currentUserTextBlock = { type: 'text', text: text };

            // 3. Combine text and attachment blocks for the CURRENT user message content
            const currentUserMessageContent = [
                currentUserTextBlock, // Add text first
                ...currentTurnAttachmentBlocks // Add processed attachment blocks
            ];

            // 4. Prepare the full message history for the Response Generator
			const messagesForGenerator: ChatCompletionMessageParam[] = [
				...conversationHistory, // Use history from UPDATED threadManager (contains placeholders)
                // Add the CURRENT user message with its combined content
                // Ensure content array is not empty
                ...(currentUserMessageContent.some(block => (block.type === 'text' && block.text) || block.type !== 'text') // Check if there's any meaningful content
                    ? [{ role: 'user', content: currentUserMessageContent } as ChatCompletionMessageParam]
                    : [])
			];
            logger.debug(`[${requestId}] Prepared ${messagesForGenerator.length} messages for Response Generator (including current turn attachments).`);
            // Log the structure of the last message for verification
            if (messagesForGenerator.length > 0) {
                const lastMessageContent = messagesForGenerator[messagesForGenerator.length - 1].content;
                const contentStructure = Array.isArray(lastMessageContent)
                    ? lastMessageContent.map((c: any) => c.type) // Map types if it's an array
                    : typeof lastMessageContent; // Otherwise, just log the type (e.g., 'string')
                logger.debug(`[${requestId}] Last message content structure: ${JSON.stringify(contentStructure)}`);
            }

			const responseResult: ThreadResponse =
				await responseGenerator.generateClaudeResponseWithThinking(
					expertPrompt,
					messagesForGenerator,
					currentTurnAttachmentBlocks,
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
					requestId, // Pass requestId for stream tracking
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

            // <<< --- TRIGGER TITLE GENERATION --- >>>
            // Check if it was the first message AND the response generation was successful
            if (isFirstAssistantMessage && responseResult.responseText && responseResult.responseText.trim()) {
                logger.info(`[${requestId}] Triggering asynchronous chat title generation for chat ${chatId}...`);
                // Run in background - DO NOT await
                generateAndSaveChatTitle(
                    chatId,
                    text, // The original user query for this turn
                    responseResult.responseText, // The generated assistant response
                    userId // Pass userId for WebSocket
                ).catch(err => {
                    // Catch errors specifically from the title generation promise
                    logger.error(`[${requestId}] Asynchronous title generation failed for chat ${chatId}:`, err);
                });
            }
            // <<< --- END TRIGGER --- >>>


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

			// Complete monitoring tracking for successful request
			aiMonitoringIntegration.completeAIRequest(monitoringRequestId, {
				success: true,
				responseTokenCount: Math.ceil(processedResponse.responseText.length / 4), // Rough token estimate
				toolCallCount: responseResult.toolResults?.length || 0,
				retryCount: 0
			});

			return processedResponse;
		} catch (error: any) {
			const errorDuration = Date.now() - startTime;
            const isKnownError = error instanceof Error;
            let errorMessage = isKnownError ? error.message : 'Unknown orchestration error';

			logger.error(
				`[${requestId}] !!!!!!!!!! Orchestration FAILED (after ${errorDuration}ms) !!!!!!!!!!`,
				{ error: errorMessage, stack: isKnownError ? error.stack : undefined, cause: (error as any).cause, status: (error as any).status, type: (error as any).type }
			);

			// Enhanced error handling with AI error classification
			// Requirement 2.1, 5.2: Update message status handling for rate limit errors
			try {
				// Classify the error using AI error handler
				const aiError = aiErrorHandler.classifyError(error, {
					requestId,
					userId,
					operation: 'ai_orchestration',
					attemptCount: 1,
					originalError: error
				});

				// Handle the error with logging and context tracking
				await aiErrorHandler.handleError(aiError, {
					userId,
					operation: 'ai_orchestration',
					attemptCount: 1,
					originalError: error,
					additionalData: { chatId, messageId, requestId }
				});

				// Send structured error to frontend via WebSocket if we have context
				if (userId && messageId) {
					websocketService.handleAIError(chatId, messageId, error, {
						userId,
						operation: 'ai_orchestration',
						attemptCount: 1
					});
				}

				// Complete monitoring tracking for failed request
				aiMonitoringIntegration.completeAIRequest(monitoringRequestId, {
					success: false,
					error: aiError,
					retryCount: 0
				});

				// Use the user-friendly error message from AI error handler
				errorMessage = aiError.userMessage;
			} catch (errorHandlingError: any) {
				logger.error(`[${requestId}] Error during AI error classification:`, errorHandlingError);
				// Continue with original error handling
			}

			// --- Robust Error Handling ---
			if (messageId) {
				// Attempt cleanup using streamingService if messageId exists
				logger.info(`[${requestId}] Attempting graceful error handling via streamingService for message ${messageId}...`);
				try {
					await streamingService.handleStreamError(
						messageId,
						chatId,
						isKnownError ? error : new Error(errorMessage), // Pass the error object
                        MessagePhase.ERROR // Ensure final phase is ERROR
					);
                    logger.info(`[${requestId}] streamingService.handleStreamError completed for message ${messageId}.`);
				} catch (streamErrorHandlingError) {
					logger.error(`[${requestId}] CRITICAL: Error during streamingService.handleStreamError:`, streamErrorHandlingError);
					// Fallback: Direct DB update if streamingService failed
					try {
                        logger.warn(`[${requestId}] Falling back to direct DB update for error state on message ${messageId}.`);
						await Message.update(
							{ status: MessageStatus.ERROR, phase: MessagePhase.ERROR, errorMessage: errorMessage, streamComplete: true, processingComplete: true },
							{ where: { id: messageId } }
						);
						await Chat.update({ activeStreamingId: undefined }, { where: { id: chatId } });
                         logger.info(`[${requestId}] Direct DB error state update successful for message ${messageId}.`);
					} catch (finalDbError) {
						logger.error(`[${requestId}] CRITICAL: Failed final DB error state update for message ${messageId}:`, finalDbError);
					}
				}
			} else {
                // CRITICAL: messageId was never created (likely DB error during setup)
				logger.error(`[${requestId}] CRITICAL FAILURE: Cannot perform error cleanup because assistant message was not created. Chat ID: ${chatId}. Initial Error: ${errorMessage}`);
                // Attempt to clear activeStreamingId on chat if it might have been set before failure
                try {
                    await Chat.update({ activeStreamingId: undefined }, { where: { id: chatId } });
                     logger.warn(`[${requestId}] Attempted to clear activeStreamingId on chat ${chatId} after early failure.`);
                } catch(chatUpdateError) {
                    logger.error(`[${requestId}] Failed to clear activeStreamingId on chat ${chatId} after early failure:`, chatUpdateError);
                }
			}

			// Return a user-facing error response (use AI error handler message if available)
			return {
				responseText: errorMessage || "I apologize, but an internal error occurred while processing your request. Please try again later.",
				uiControlJSON: null,
			};
		} // End catch
	} // End generateAIResponseForChat

	/**
	 * Helper to update assistant message status and phase reliably.
	 */
	private async updateAssistantMessageState(
		messageId: string,
		status: MessageStatus,
		phase: MessagePhase,
		additionalFields: Partial<Message> = {},
	): Promise<void> {
        // (No changes needed here)
		if (!messageId) {
			logger.error('[AssistantService] Attempted to update state with invalid messageId.');
			return;
		}
		try {
			await Message.update(
				{ status, phase, ...additionalFields, updatedAt: new Date() },
				{ where: { id: messageId } },
			);
		} catch (error) {
			logger.error(`[AssistantService] Failed to update message ${messageId} state to Status: ${status}, Phase: ${phase}`, error);
		}
	}

	/**
	 * Calculate retry after time in seconds based on rate limit status
	 * Requirement 1.3: Provide clear information about when user can make new requests
	 */
	private calculateRetryAfter(rateLimitStatus: any): number {
		const now = new Date();
		
		// Find the earliest reset time from all rate limit windows
		const resetTimes = [
			rateLimitStatus.resetTime.burst,
			rateLimitStatus.resetTime.hour,
			rateLimitStatus.resetTime.day,
			rateLimitStatus.resetTime.month
		].filter(time => time instanceof Date);

		if (resetTimes.length === 0) {
			return 60; // Default 1 minute if no reset times available
		}

		// Get the earliest reset time
		const earliestReset = new Date(Math.min(...resetTimes.map(time => time.getTime())));
		
		// Calculate seconds until reset
		const retryAfter = Math.ceil((earliestReset.getTime() - now.getTime()) / 1000);
		
		// Ensure minimum of 1 second and maximum of 1 hour
		return Math.max(1, Math.min(retryAfter, 3600));
	}

	private isClaudeModel4(modelName: string): boolean {
		return modelName.includes('claude-sonnet-4') || modelName.includes('claude-opus-4');
	}
	
	public shouldUseInterleavedThinking(
		intentData: IntentClassification,
		hasTools: boolean,
		enabledThinking: boolean,
	): boolean {
		// Use interleaved thinking when we have both tools and complex thinking needs
		return enabledThinking && 
			   hasTools && 
			   this.isClaudeModel4(process.env.CLAUDE_MODEL || '') &&
			   process.env.CLAUDE_4_INTERLEAVED_THINKING === 'true';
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
