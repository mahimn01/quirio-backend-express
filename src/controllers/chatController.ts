// chatController.ts
import { Request, Response } from 'express';
import { Chat } from '../models/chat.model';
import {
    Message,
    MessageStatus,
    KnowledgeSource,
	MessagePhase,
} from '../models/message.model';
import { Op } from 'sequelize';
// Update the imports to get the proper service instances
import assistantService from '../services/ai/assistantService';
import knowledgeGatheringService from '../services/ai/knowledgeGatheringService';
import responseGeneratorService from '../services/ai/responseGenerator';
import {
    MessageAttachment,
    StreamingOptions,
    ClaudeToolCall,
} from '../services/ai/types';
import { processAIMessage } from '../utils/aiMessageProcessor';
import threadManager from '../services/ai/threadManagerService';
import logger from '../lib/logger';
import websocketService from '../services/websocketService';
import { AuthenticatedRequest } from '../middleware/auth';
import streamingService from '../services/streamingService';
import clientContextService from '../services/client/clientContextService';
import { classifyIntent } from '../services/ai/intentClassificationService';
import { formatUserMessage } from '../services/ai/formatters/messageFormatter';
import { formatMessagesWithAttachments } from '../services/ai/formatters/messageFormatter';
import { createExpertPrompt } from '../services/ai/expertPromptService';
import { convertAttachmentsToClaudeFormat } from '../services/ai/utils/attachmentHandler';
import { v4 as uuidv4 } from 'uuid';

/**
 * Create a new message in the database
 */
async function createUserMessage(
	chatId: string,
	text: string,
	attachments: MessageAttachment[] = [],
	userId?: string, // Add userId if available from AuthenticatedRequest
): Promise<Message> {
	logger.info(`Creating new user message for chat ${chatId}`);
	try {
		const userMessage = await Message.create({
			chatId,
			userId, // Store the user ID
			role: 'user', // Explicitly set role
			text,
			isBot: false, // Role makes this redundant
			status: MessageStatus.SENT, // User messages are sent immediately
			streamSequence: 0, // Default value
			streamComplete: true, // User messages aren't streamed
			processingComplete: true, // User messages are immediately complete
			attachments,
		});
		logger.info(`Created user message ${userMessage.id} for chat ${chatId}`);

		// Update chat's last activity
		await Chat.update(
			{ lastActivity: new Date(), lastMessage: text.substring(0, 255) }, // Update last message preview
			{ where: { id: chatId } },
		);

		// Emit user message via WebSocket immediately
		websocketService.emitMessageUpdate(chatId, userMessage.id, {
			...userMessage.toJSON(), // Send full user message data
			status: MessageStatus.SENT,
			complete: true,
		});


		return userMessage;
	} catch (error) {
		logger.error(`Error creating user message for chat ${chatId}:`, error);
		throw error;
	}
}

/**
 * Enhanced handleStreamingResponse function to integrate with the new enhanced services
 * Implements improved knowledge gathering and extended thinking phases
 */
async function handleStreamingResponse(
    req: AuthenticatedRequest,
    res: Response,
    chatId: string,
    text: string,
    attachments: MessageAttachment[],
    userMessage: Message,
): Promise<void> {
    const requestId = uuidv4().substring(0, 8);
    
    try {
        logger.info(
            `[${requestId}] Starting streaming response for chat ${chatId}: "${text.substring(0, 50)}..."`
        );

        // Get thread ID and other context data needed for processing
        const threadId = await threadManager.getThreadId(chatId);
        const clientDetails = await clientContextService.getClientDetailsForChat(chatId);

        // Step 1: Get conversation history for intent classification
        const conversationHistory = await threadManager.getConversationHistory(threadId);

        // Step 2: Classify user intent and transaction stage
        const intentClassification = await classifyIntent(
            text,
            attachments,
            conversationHistory.map((msg) => ({
                role: msg.role,
                content: typeof msg.content === 'string' ? msg.content : 'Content unavailable',
            }))
        );

        logger.info(
            `[${requestId}] Intent classified as: ${intentClassification.primaryIntent}, Stage: ${intentClassification.transactionStage}`
        );

        // Step 3: Format the user message with attachment details
        const formattedUserMessage = formatUserMessage(text, attachments);

        // Step 4: Add message to thread history before generating response
        await threadManager.addMessageToThread(
            threadId,
            formattedUserMessage,
            'user'
        );

        // Check if knowledge gathering is needed based on our enhanced service determination
        const needsKnowledgeGathering = assistantService.shouldUseKnowledgeGathering(
            text,
            intentClassification
        );

        // Initialize the bot message via streaming service in the appropriate phase
        const initialPhase = needsKnowledgeGathering ? 'knowledge' : 'response';
        const botMessage = await streamingService.initializeStream(
            chatId,
            initialPhase
        );

        logger.info(
            `[${requestId}] Created streaming bot message ${botMessage.id} for chat ${chatId} in ${initialPhase} phase (knowledge gathering ${needsKnowledgeGathering ? 'needed' : 'NOT needed'})`
        );

        // Send immediate response to client
        res.json({
            chatId: chatId,
            userMessage: userMessage.toJSON(),
            botMessage: botMessage.toJSON(),
            streaming: true,
            phase: initialPhase,
        });

        // Variable declarations for knowledge content
        let gatheredKnowledge = '';
        let knowledgeSources: KnowledgeSource[] = [];
        let knowledgeToolResults: any[] = [];
        let knowledgeSummary = '';

        // Only perform knowledge gathering if needed
        if (needsKnowledgeGathering) {
            // Phase 1: Enhanced Knowledge Gathering (Background)
            // -----------------------------------------
            logger.info(
                `[${requestId}] Starting enhanced knowledge gathering for complex query: ${text.substring(0, 50)}...`
            );

            // Use the enhanced knowledge gathering service
            const knowledgeResult = await knowledgeGatheringService.gatherKnowledgeForQuery(
                text,
                intentClassification,
                attachments,
                chatId,
                threadId,
                botMessage.id,
                clientDetails
            );

            gatheredKnowledge = knowledgeResult.gatheredKnowledge;
            knowledgeSources = knowledgeResult.knowledgeSources;
            knowledgeToolResults = knowledgeResult.toolResults;
            knowledgeSummary = knowledgeResult.knowledgeSummary;

            // Update the message with final knowledge content
            await streamingService.updateKnowledgeSources(
                botMessage.id,
                chatId,
                knowledgeSources,
                100 // 100% complete
            );

            logger.info(
                `[${requestId}] Enhanced knowledge gathering complete with ${knowledgeSources.length} sources and ${knowledgeToolResults.length} tool results`
            );

            // Transition to response phase
            await streamingService.transitionToResponsePhase(
                botMessage.id,
                chatId,
                knowledgeSummary
            );

            // Add a verification step to ensure knowledge transfer
            const verificationWait = new Promise((resolve) => setTimeout(resolve, 800));
            await verificationWait;

            // Verify knowledge was transferred successfully
            const knowledgeData = await streamingService.getGatheredKnowledge(botMessage.id);
            logger.info(
                `[${requestId}] KNOWLEDGE VERIFICATION: ${knowledgeData.gatheredKnowledge ? knowledgeData.gatheredKnowledge.length : 0} chars available for response phase`
            );

            // Important: Add a small delay to ensure transition completes before response generation
            await new Promise((resolve) => setTimeout(resolve, 500));
        } else {
            logger.info(
                `[${requestId}] Skipping knowledge gathering for simple query: ${text.substring(0, 50)}...`
            );
        }

        // Phase 2: Response Generation with Extended Thinking
        // -----------------------------------------
        logger.info(
            `[${requestId}] Starting enhanced response generation for ${botMessage.id} with knowledge integration and extended thinking`
        );

        // Create streaming callbacks for response phase
        const responseStreamingCallbacks = streamingService.createStreamingCallbacks(
            botMessage.id,
            chatId,
            MessagePhase.RESPONSE
        );

        // Enhance the expert prompt with direct answer directive
        let responseSystemPrompt = await createExpertPrompt(
            text,
            intentClassification,
            clientDetails,
            threadId,
            req.user.userId
        );

        // Add direct answer requirement to the start of the prompt
        responseSystemPrompt = `DIRECT ANSWER REQUIREMENT: Start by directly answering the user's question with specific, concrete information. Do not ask clarifying questions before providing value. If the query is vague, provide your best answer based on the available context.\n\n${responseSystemPrompt}`;

        // Prepare all messages for Claude
        let allMessages = [];
        const clientContextMessage = await threadManager.getClientContextMessage(threadId);
        if (clientContextMessage) {
            allMessages.push(clientContextMessage);
        }
        allMessages.push(...conversationHistory);
        allMessages.push({
            role: 'user',
            content: formattedUserMessage,
        });

        // Format messages with attachments
        let attachmentBlocks = [];
        if (attachments && attachments.length > 0) {
            try {
                attachmentBlocks = await convertAttachmentsToClaudeFormat(attachments);
            } catch (error) {
                logger.error(`[${requestId}] Error processing attachments for Claude:`, error);
            }
        }

        // Format messages with attachments
        const claudeMessages = formatMessagesWithAttachments(
            allMessages,
            attachmentBlocks
        );

        // Add debugging to verify message formatting
        logger.info(`[${requestId}] Message count before formatting: ${allMessages.length}`);
        logger.info(`[${requestId}] Message count after formatting: ${claudeMessages.length}`);

        // Add a safety check to prevent empty messages
        if (
            claudeMessages.length === 0 ||
            (claudeMessages.length > 0 &&
                (!claudeMessages[0].content || claudeMessages[0].content === ''))
        ) {
            // Add a minimum viable message to ensure Claude has something to respond to
            claudeMessages.push({
                role: 'user',
                content: text || 'Tell me about real estate.',
            });
            logger.info(`[${requestId}] Added fallback message to empty claudeMessages array`);
        }

        // Generate AI response with enhanced response generator service
        try {
            // Use our new enhanced response generator with extended thinking
            const result = await responseGeneratorService.generateClaudeResponseWithThinking(
                responseSystemPrompt,
                claudeMessages,
                attachments,
                text,
                responseStreamingCallbacks,
                threadId,
                intentClassification,
                clientDetails,
                botMessage.id
            );

            logger.info(
                `[${requestId}] Enhanced response generation complete for ${botMessage.id} with ${result.thinkingUsed ? 'extended thinking' : 'standard thinking'}`
            );
            
            // Add message to thread history (assistant's response)
            if (result.responseText) {
                await threadManager.addMessageToThread(
                    threadId,
                    result.responseText,
                    'assistant'
                );
            }
            
            // Persist final assistant response text and mark stream complete
            await streamingService.completeStream(
                botMessage.id,
                chatId,
                result.responseText,
                result.toolResults || [],
                result.uiControlCommands || null
            );
            
            // Update message count
            await Chat.increment('messageCount', {
                by: 2,
                where: { id: chatId },
            });
            
        } catch (error) {
            logger.error(`[${requestId}] Error in enhanced response generation phase:`, error);

            // Handle error and complete the stream with an error message
            const errorMessage =
                error instanceof Error
                    ? error.message
                    : 'An unexpected error occurred while generating the response';

            await streamingService.completeStream(
                botMessage.id,
                chatId,
                `I apologize, but I encountered an issue while processing your request: ${errorMessage}. Let's try again.`,
                [],
                null,
                gatheredKnowledge,
                knowledgeSummary
            );

            // Update message count despite error
            await Chat.increment('messageCount', {
                by: 2,
                where: { id: chatId },
            });
        }
    } catch (error) {
        logger.error('Error in handleStreamingResponse:', error);

        // Try to handle errors gracefully via streaming service
        if (req.body.botMessageId) {
            await streamingService.handleStreamError(
                req.body.botMessageId,
                chatId,
                error instanceof Error ? error : new Error('Unknown streaming error')
            );
        }
    }
}

const chatController = {
	// Create a new chat
	createChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		const requestId = uuidv4().substring(0, 8);
		logger.info(`[${requestId}] Received createChat request`);
		try {
			const {
				title,
				initialMessage,
				initialAttachments = [], // Default to empty array
				clientId,
				settings,
			} = req.body;
			const userId = req.user.userId;

			if (!title) {
				logger.warn(`[${requestId}] Missing title for createChat`);
				res.status(400).json({ error: 'Title is required' });
				return;
			}

			// Create the chat
			const chat = await Chat.create({
				title,
				userId,
				lastMessage: initialMessage?.substring(0, 255) || '',
				messageCount: initialMessage ? 1 : 0, // Start count at 1 if initial message exists
				settings: settings || { /* Default settings */ },
				clientId: clientId || null,
				status: 'active',
				lastActivity: new Date(),
			});
			logger.info(`[${requestId}] Created chat ${chat.id}`);

			// Create thread in the assistant service
			await threadManager.createThread(chat.id);
			logger.info(`[${requestId}] Created thread for chat ${chat.id}`);

			// If initial message provided, process it
			if (initialMessage) {
				logger.info(`[${requestId}] Processing initial message for chat ${chat.id}`);
				// Create user message (This now correctly sets isBot: false)
				const userMessage = await createUserMessage(
					chat.id,
					initialMessage,
					initialAttachments,
					userId,
				);
				logger.info(`[${requestId}] Initial user message ${userMessage.id} created.`);

				// Respond immediately that chat is created and processing started
				res.status(201).json({
					message: 'Chat created, processing initial message...',
					chatId: chat.id,
					userMessage: userMessage.toJSON(), // Send back the created user message
				});
				logger.info(`[${requestId}] Sent 201 response for chat creation.`);

				// Trigger AI response generation in the background
				logger.info(`[${requestId}] Triggering background AI processing for initial message...`);
				assistantService.generateAIResponseForChat(
					chat.id,
					initialMessage,
					initialAttachments,
					{}, // No initial callbacks needed
					userId,
				)
				.then(() => logger.info(`[${requestId}] Background AI processing for initial message initiated.`))
				.catch((initError) => logger.error(`[${requestId}] FAILED TO INITIATE background AI processing for initial message:`, initError));

			} else {
				// No initial message, just return the chat ID
				res.status(201).json({ chatId: chat.id });
				logger.info(`[${requestId}] Sent 201 response for chat creation (no initial message).`);
			}
		} catch (error) {
			logger.error(`[${requestId}] Error in createChat controller:`, error);
			// Avoid sending multiple responses
			if (!res.headersSent) {
				res.status(500).json({ error: 'Failed to create chat' });
			}
		}
	},

	// Add a message to a chat (ReFactored to be Simplified)
	addMessage: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		const { chatId } = req.params;
		const { text, attachments = [] } = req.body;
		const userId = req.user.userId; // Get userId from authenticated request
		const requestId = uuidv4().substring(0, 8); // For logging this specific request

		logger.info(
			`[${requestId}] Received addMessage request for chat ${chatId}`,
		);

		try {
			if (!text || typeof text !== 'string' || text.trim() === '') {
				logger.warn(`[${requestId}] Invalid message text received.`);
				res.status(400).json({ error: 'Message text is required' });
				return;
			}

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				logger.warn(`[${requestId}] Chat not found for user ${userId}.`);
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// --- Check for conflicting active stream ---
			if (chat.activeStreamingId) {
				logger.warn(
					`[${requestId}] Chat ${chatId} has an active stream ID: ${chat.activeStreamingId}. Checking message status.`,
				);
				const activeMessage = await Message.findByPk(
					chat.activeStreamingId,
					{ attributes: ['status'] } // Only fetch status
				);

				// Define non-interruptible statuses
                const nonInterruptibleStatuses = [
                    MessageStatus.STREAMING,
                    MessageStatus.THINKING,
                    MessageStatus.GATHERING,
                    MessageStatus.GATHERING_DEEP,
                    MessageStatus.SYNTHESIZING,
                    MessageStatus.TOOL_RUNNING,
                    MessageStatus.PROCESSING,
                    MessageStatus.FORMING,
					MessageStatus.RESPONDING,
                ];

				if (activeMessage && nonInterruptibleStatuses.includes(activeMessage.status)) {
					logger.error(
						`[${requestId}] Conflict: Message ${chat.activeStreamingId} is still in progress (Status: ${activeMessage.status}). Rejecting new message.`,
					);
					res.status(409).json({
						error: 'Another message is currently being processed. Please wait.',
						activeMessageId: chat.activeStreamingId,
						status: activeMessage.status,
					});
					return;
				} else {
					// Status is terminal (SENT, ERROR, COMPLETED) or message not found, clear the stale ID
					logger.warn(
						`[${requestId}] Clearing stale activeStreamingId ${chat.activeStreamingId} (Status: ${activeMessage?.status ?? 'Not Found'}).`,
					);
					await Chat.update(
						{ activeStreamingId: undefined },
						{ where: { id: chatId } },
					);
				}
			}
			// --- End conflict check ---


			// 1. Create and save the user message
			const userMessage = await createUserMessage(
				chatId,
				text,
				attachments,
				userId,
			);
			logger.info(`[${requestId}] User message ${userMessage.id} created.`);

			// 2. Respond to the client immediately (acknowledgement)
			// We send the user message back so the UI can display it instantly.
			res.status(202).json({
				message: 'Request accepted, processing...',
				userMessage: userMessage.toJSON(), // Send the created user message details
				chatId: chatId,
			});
			logger.info(
				`[${requestId}] Sent 202 Accepted response to client.`,
			);

			// 3. Trigger the AI response generation in the background (DO NOT await here)
			logger.info(
				`[${requestId}] Triggering assistantService.generateAIResponseForChat in background...`,
			);
			assistantService
				.generateAIResponseForChat(
					chatId,
					text,
					attachments,
					{}, // Pass empty streaming callbacks initially, assistantService will manage its own message ID and state
					userId,
				)
				.then(() => {
					logger.info(
						`[${requestId}] Background AI processing for chat ${chatId} initiated successfully.`,
					);
				})
				.catch((error) => {
					// This catch is for errors *initiating* the background task,
					// not errors *during* the AI processing (those are handled inside assistantService).
					logger.error(
						`[${requestId}] FAILED TO INITIATE background AI processing for chat ${chatId}:`,
						error,
					);
					// Optionally, update the chat or send a WebSocket error message here if initiation fails.
				});

		} catch (error) {
			logger.error(
				`[${requestId}] UNHANDLED error in addMessage controller for chat ${chatId}:`,
				error,
			);
			// Avoid sending a response if one might have already been sent (e.g., the 202)
			if (!res.headersSent) {
				res.status(500).json({ error: 'Failed to add message' });
			}
		}
	},

	// Get messages for a chat
	getMessages: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;
			const { limit = 50, before } = req.query;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Build query conditions
			const queryOptions: any = {
				where: { chatId },
				order: [['createdAt', 'DESC']],
				limit: Number(limit),
			};

			// Add pagination if 'before' parameter is provided
			if (before) {
				queryOptions.where.createdAt = {
					[Op.lt]: new Date(String(before)),
				};
			}

			const messages = await Message.findAll(queryOptions);
			res.json(messages.reverse()); // Return in chronological order
		} catch (error) {
			logger.error('Error fetching messages:', error);
			res.status(500).json({ error: 'Failed to fetch messages' });
		}
	},

	// Get all chats for a user
	getChats: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const userId = req.user.userId;
			const chats = await Chat.findAll({
				where: { userId },
				order: [['lastActivity', 'DESC']],
			});
			res.json(chats);
		} catch (error) {
			logger.error('Error fetching chats:', error);
			res.status(500).json({ error: 'Failed to fetch chats' });
		}
	},

	// Get a single chat by ID
	getChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({
				where: { id: chatId, userId },
				include: [
					{
						model: Message,
						as: 'messages',
						limit: 1,
						order: [['createdAt', 'DESC']],
					},
				],
			});

			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			res.json(chat);
		} catch (error) {
			logger.error('Error fetching chat:', error);
			res.status(500).json({ error: 'Failed to fetch chat' });
		}
	},

	// Update a chat
	updateChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { title, settings } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			if (title) chat.title = title;
			if (settings) chat.settings = { ...chat.settings, ...settings };
			chat.lastActivity = new Date();

			await chat.save();

			res.json(chat);
		} catch (error) {
			logger.error('Error updating chat:', error);
			res.status(500).json({ error: 'Failed to update chat' });
		}
	},

	// Update chat client association
	updateChatClient: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { clientId } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			const isClientChanging = chat.clientId !== clientId;
			chat.clientId = clientId || null;
			chat.settings = {
				...chat.settings,
				clientContext: clientId
					? { enabled: true, clientId, contextType: 'general' }
					: { enabled: false, contextType: 'general' },
			};
			chat.lastActivity = new Date();

			await chat.save();

			if (isClientChanging) {
				await threadManager.updateClientContextInThread(chatId);
			}

			res.json(chat);

			// Emit update via WebSocket
			websocketService.emitToChat(chatId, 'chat:updated', {
				chat: chat.toJSON(),
				changes: { clientId },
			});
		} catch (error) {
			logger.error('Error updating chat client:', error);
			res.status(500).json({ error: 'Failed to update chat client' });
		}
	},

	// Delete a chat
	deleteChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Delete associated thread in assistant service
			if (chat.claudeThreadId) {
				try {
					await threadManager.deleteThread(chat.claudeThreadId);
				} catch (threadError) {
					logger.error('Error deleting thread:', threadError);
				}
			}

			await chat.destroy();

			res.json({ message: 'Chat deleted successfully' });

			// Notify clients about deletion
			websocketService.emitToUser(userId, 'chat:deleted', { chatId });
		} catch (error) {
			logger.error('Error deleting chat:', error);
			res.status(500).json({ error: 'Failed to delete chat' });
		}
	},

	// Search chats
	searchChats: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { query } = req.query;
			const userId = req.user.userId;

			if (!query || typeof query !== 'string') {
				res.status(400).json({ error: 'Search query is required' });
				return;
			}

			const chats = await Chat.findAll({
				where: {
					userId,
					[Op.or]: [
						{ title: { [Op.iLike]: `%${query}%` } },
						{ lastMessage: { [Op.iLike]: `%${query}%` } },
					],
				},
				order: [['lastActivity', 'DESC']],
			});

			res.json(chats);
		} catch (error) {
			logger.error('Error searching chats:', error);
			res.status(500).json({ error: 'Failed to search chats' });
		}
	},

	// Sync chat thread with assistant service
	syncChatThread: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			const threadId =
				await threadManager.syncThreadWithChatHistory(chatId);
			res.json({ message: 'Chat thread synchronized', threadId });
		} catch (error) {
			logger.error('Error syncing chat thread:', error);
			res.status(500).json({ error: 'Failed to sync chat thread' });
		}
	},

	// Update chat settings
	updateChatSettings: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { settings } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			chat.settings = { ...chat.settings, ...settings };
			chat.lastActivity = new Date();
			await chat.save();

			res.json(chat);

			// Emit update via WebSocket
			websocketService.emitToChat(chatId, 'chat:settings_updated', {
				chat: chat.toJSON(),
				changes: { settings },
			});
		} catch (error) {
			logger.error('Error updating chat settings:', error);
			res.status(500).json({ error: 'Failed to update chat settings' });
		}
	},

	// Update chat tools
	updateChatTools: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { tools } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Update tools in settings
			chat.settings = {
				...chat.settings,
				tools: {
					...chat.settings.tools,
					...tools,
					enabled: true,
				},
			};

			chat.lastActivity = new Date();
			await chat.save();

			res.json(chat);

			// Emit update via WebSocket
			websocketService.emitToChat(chatId, 'chat:tools_updated', {
				chat: chat.toJSON(),
				changes: { tools },
			});
		} catch (error) {
			logger.error('Error updating chat tools:', error);
			res.status(500).json({ error: 'Failed to update chat tools' });
		}
	},

	// Refresh client context in thread
	refreshClientContext: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			if (!chat.clientId) {
				res.status(400).json({
					error: 'No client associated with chat',
				});
				return;
			}

			await threadManager.updateClientContextInThread(chatId);

			res.json({
				message: 'Client context refreshed',
				chatId,
				clientId: chat.clientId,
			});
		} catch (error) {
			logger.error('Error refreshing client context:', error);
			res.status(500).json({ error: 'Failed to refresh client context' });
		}
	},
};

export default chatController;
