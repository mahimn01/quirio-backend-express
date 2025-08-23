/**
 * @file assistantService.ts
 * Main orchestrator service for Liora's Claude 4.0 integration
 * Coordinates knowledge gathering, extended thinking, and response generation
 * with parallel tool calls support and Claude 4.0 native file processing.
 * --- VERSION: 2025-05-04 - Updated for Claude 4.0 AttachmentManager ---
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
import attachmentManager, { AttachmentResult } from './attachments/AttachmentManager';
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
import { DEFAULT_CHAT_TITLE } from '../../models/chat.model'; // Import Chat model and default title
import OpenAI from 'openai'; // Import OpenAI
import { sanitizeNanoChatParams, executeNanoChatCompletion } from './openai/openAIParamSanitizer';

// Initialize OpenAI client (if not already available globally/imported)
// Ensure API key is configured
const openai = new OpenAI({
	apiKey: process.env.OPENAI_API_KEY,
});

/**
 * Generates a concise chat title using fast nano model based on the first exchange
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
	// Define the prompt for fast title model
		const titlePrompt = `
Based on the following first user query and the first AI assistant response in a real estate context, generate a very concise and relevant chat title (max 7 words).

USER QUERY: "${initialUserQuery.substring(0, 300)}..."

ASSISTANT RESPONSE: "${firstAssistantResponse.substring(0, 500)}..."

Provide ONLY the generated title in your response, nothing else. Do not wrap it in quotes.
Example: Analyzing 123 Main St Investment
`;

		// Call OpenAI API (fast nano model)
		const titleResponse = await executeNanoChatCompletion(openai, sanitizeNanoChatParams({
			model: 'gpt-5-nano',
			messages: [{ role: 'user', content: titlePrompt }],
			max_completion_tokens: 20,
		}));

		let generatedTitle = titleResponse.choices[0]?.message?.content?.trim();

		if (!generatedTitle) {
			logger.warn(`[${titleGenRequestId}] Title model returned empty title for chat ${chatId}. Falling back.`);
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
			'Enhanced Assistant Service initialized with parallel tool support and Claude 4.0 native file processing',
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

		// Check for "continue" command to resume from max iterations
		const trimmedText = text.trim().toLowerCase();
		if (trimmedText === 'continue') {
			logger.info(`[${requestId}] User requested to continue from previous max iterations state`);
			// Add a note to the text to help the AI understand the context
			text = text + '\n\n[SYSTEM: User requested to continue from where the previous response left off due to max iterations being reached. Resume processing from the last state.]';
		}

		logger.info(`[${requestId}] === ATTACHMENT DEBUG ===`, {
			attachmentsReceived: !!attachments,
			attachmentsLength: attachments?.length || 0,
			attachmentsContent: attachments?.map(a => ({
				id: a.id,
				name: a.name || 'unknown',
				mimeType: a.mimeType || 'unknown', 
				hasFilePath: !!(a as any).filePath,
				hasFileReference: !!(a as any).fileReference,
				hasContent: !!(a as any).content
			})) || 'No attachments array'
		});	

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
			const provider = (process.env.AI_PROVIDER || 'openai').toLowerCase();
			const initialPhase = provider === 'openai' ? MessagePhase.RESPONSE : MessagePhase.THINKING;
			const internalStreamingCallbacks =
				streamingService.createStreamingCallbacks(
					messageId,
					chatId,
					initialPhase,
					initialPhase,
					requestId,
					true,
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

			// --- Phase: RESPONSE GENERATION ---
			await this.updateAssistantMessageState(messageId, MessageStatus.FORMING, MessagePhase.RESPONSE);
			logger.info(`[${requestId}] --- Phase: RESPONSE GENERATION ---`);

			// 1. Process attachments for Claude 4.0 native file processing (with TTFT fast mode option)
			let processedAttachments: AttachmentResult[] = [];
			const fastAttachments = (process.env.FAST_TTFT_ATTACHMENTS || 'false').toLowerCase() === 'true';
			const hasHeavyDocs = (attachments || []).some((a: any) => {
				const mt = (a?.mimeType || '').toLowerCase();
				return mt.includes('pdf') || mt.includes('word') || mt.includes('officedocument') || mt.includes('excel') || mt.includes('spreadsheet');
			});
			const manyAttachments = (attachments?.length || 0) > 2;
            if (attachments && attachments.length > 0) {
                if (fastAttachments && (hasHeavyDocs || manyAttachments)) {
					logger.info(`[${requestId}] FAST_TTFT_ATTACHMENTS enabled and heavy/many attachments detected — deferring conversion to post-initial response.`);
					processedAttachments = [];
				} else {
					try {
                        // Emit WS: reading attachments started (for precise ActivityFooter state)
                        try {
                            if (messageId) {
                                logger.info(`[${requestId}] WS: readingAttachments=true for message ${messageId}`);
                                websocketService.emitMessageUpdate(chatId, messageId, { readingAttachments: true });
                            }
                        } catch { /* noop */ }
						logger.info(`[${requestId}] Processing ${attachments.length} attachments for Claude 4.0 native processing...`);
						const rawAttachmentResults = await attachmentManager.processAttachments(attachments);
						
						// Filter attachment metadata to reduce confusion for Claude - only keep essential fields
						processedAttachments = attachmentManager.filterAttachmentMetadataForClaude(rawAttachmentResults);

						const successCount = processedAttachments.filter(r => r.success).length;
						const failedCount = processedAttachments.length - successCount;

						if (failedCount > 0) {
							logger.warn(`[${requestId}] ${failedCount} attachments failed to process`, {
								failures: processedAttachments.filter(r => !r.success).map(f => ({ id: f.id, error: f.error }))
							});
						}

						logger.info(`[${requestId}] Successfully processed ${successCount}/${attachments.length} attachments for Claude 4.0`);
                    } catch (conversionError) {
						logger.error(`[${requestId}] Failed to process attachments with AttachmentManager:`, conversionError);
						processedAttachments = [];
                    } finally {
                        // Emit WS: reading attachments finished
                        try {
                            if (messageId) {
                                logger.info(`[${requestId}] WS: readingAttachments=false for message ${messageId}`);
                                websocketService.emitMessageUpdate(chatId, messageId, { readingAttachments: false });
                            }
                        } catch { /* noop */ }
					}
				}
			}

			// 2. Format the current user message content with attachments using Claude 4.0 format
			const currentUserMessageContent = attachmentManager.convertToClaudeContent(text, processedAttachments);

			// 3. Prepare the full message history for the Response Generator
			const messagesForGenerator: ChatCompletionMessageParam[] = [
				...conversationHistory, // Use history from UPDATED threadManager (contains placeholders)
				// Add the CURRENT user message with properly formatted content
				{
					role: 'user',
					content: currentUserMessageContent
				} as ChatCompletionMessageParam
			];

			// Provider-specific sanitation: remove PDF/document blocks for OpenAI path
			if ((process.env.AI_PROVIDER || 'openai').toLowerCase() === 'openai') {
				try {
					for (let i = 0; i < messagesForGenerator.length; i++) {
						const m: any = messagesForGenerator[i];
						if (Array.isArray(m?.content)) {
							m.content = m.content.filter((b: any) => b && b.type !== 'document');
						}
					}
				} catch { /* noop */ }
			}

			// 4. Log processing results and message structure
			logger.debug(`[${requestId}] Prepared ${messagesForGenerator.length} messages for Response Generator (using Claude 4.0 attachment format).`);

			// Log attachment processing results
			if (processedAttachments.length > 0) {
				const successfulAttachments = processedAttachments.filter(r => r.success);
				const failedAttachments = processedAttachments.filter(r => !r.success);
				logger.debug(`[${requestId}] Attachment processing: ${successfulAttachments.length} successful, ${failedAttachments.length} failed`);

				if (successfulAttachments.length > 0) {
					const attachmentTypes = successfulAttachments.map(a => a.fileBlock?.type).join(', ');
					logger.debug(`[${requestId}] Successful attachment types: ${attachmentTypes}`);
				}
			}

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
					attachments, // Pass original attachments - responseGenerator will handle processing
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
					userId, // Pass userId for rate limiting and tracking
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
				} catch (chatUpdateError) {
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