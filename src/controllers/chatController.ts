// chatController.ts
import { Response } from 'express';
import { Chat } from '../models/chat.model';
import {
	Message,
	MessageStatus,
	MessagePhase,
} from '../models/message.model';
import { Op } from 'sequelize';
// Update the imports to get the proper service instances
import assistantService from '../services/ai/assistantService';
import {
    MessageAttachment,
} from '../services/ai/types';
import threadManager from '../services/ai/memory/threadManagerService';
import logger from '../lib/logger';
import websocketService from '../services/websocketService';
import { AuthenticatedRequest } from '../middleware/auth';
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

				// Define terminal statuses that should allow new messages
				const terminalStatuses = [
					MessageStatus.COMPLETED,
					MessageStatus.ERROR,
					MessageStatus.CANCELLED,
					MessageStatus.SENT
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
				} else if (!activeMessage) {
					// Message not found, clear the stale ID
					logger.warn(
						`[${requestId}] Clearing stale activeStreamingId ${chat.activeStreamingId} (Message not found).`,
					);
					await Chat.update(
						{ activeStreamingId: null },
						{ where: { id: chatId } },
					);
				} else if (terminalStatuses.includes(activeMessage.status)) {
					// Status is terminal (CANCELLED, ERROR, COMPLETED, SENT), clear the activeStreamingId
					logger.info(
						`[${requestId}] Clearing activeStreamingId ${chat.activeStreamingId} with terminal status: ${activeMessage.status}.`,
					);
					await Chat.update(
						{ activeStreamingId: null },
						{ where: { id: chatId } },
					);
				} else {
					// Unknown status, log and clear anyway to prevent blocking
					logger.warn(
						`[${requestId}] Unknown message status ${activeMessage.status} for ${chat.activeStreamingId}, clearing activeStreamingId to prevent blocking.`,
					);
					await Chat.update(
						{ activeStreamingId: null },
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
				order: [['created_at', 'DESC']],
				limit: Number(limit),
			};

			// Add pagination if 'before' parameter is provided
			if (before) {
				queryOptions.where.createdAt = {
					[Op.lt]: new Date(String(before)),
				};
			}

			const messages = await Message.findAll(queryOptions);

			// Helper: normalize tool calls and positions for historical messages or inconsistent rows
			const normalizeToolData = (m: any) => {
				try {
					const text: string = typeof m.text === 'string' ? m.text : '';
					let toolCalls: any[] = Array.isArray(m.toolCalls) ? m.toolCalls.filter((c: any) => c && c.id) : [];
					let positions: any[] = Array.isArray(m.toolCallPositions) ? m.toolCallPositions.filter((p: any) => p && p.id) : [];

					// Merge toolCalls by id (last write wins)
					const byId = new Map<string, any>();
					for (const c of toolCalls) {
						byId.set(c.id, c);
					}

					// If positions reference ids missing in toolCalls, synthesize minimal entries
					for (const p of positions) {
						if (!byId.has(p.id)) {
							byId.set(p.id, {
								id: p.id,
								name: p.name || 'Tool',
								status:
									m.status === MessageStatus.SENT || m.phase === MessagePhase.COMPLETE
										? 'complete'
										: 'in_progress',
								_historicalFix: true,
							});
						}
					}

					toolCalls = Array.from(byId.values());

					// If no positions but we have calls, generate positions at end of text
					if ((!Array.isArray(positions) || positions.length === 0) && toolCalls.length > 0) {
						positions = toolCalls.map((c: any, idx: number) => ({
							id: c.id,
							name: c.name,
							position: (text?.length || 0) + idx * 10,
							placeholder: `[TOOL_CALL:${c.id}]`,
							_historicalFix: true,
						}));
					} else {
						// Ensure placeholders and numeric positions
						const tmpById = new Map<string, any>();
						for (const p of positions) {
							const name = p.name || byId.get(p.id)?.name || 'Tool';
							tmpById.set(p.id, {
								id: p.id,
								name,
								position: typeof p.position === 'number' ? p.position : 0,
								placeholder: p.placeholder || `[TOOL_CALL:${p.id}]`,
							});
						}
						positions = Array.from(tmpById.values());
						positions.sort((a: any, b: any) => (a.position || 0) - (b.position || 0));
					}

					m.toolCalls = toolCalls;
					m.toolCallPositions = positions;
				} catch (e) {
					// No-op on normalization errors
				}
				return m;
			};

			// Transform messages to include aiError field and normalize tool data
			const transformedMessages = messages.map(message => {
				const messageData = message.toJSON();

				// Normalize tool call data so frontend can always render all calls
				normalizeToolData(messageData);

				// If the message has error information, transform it to aiError format
				if (messageData.errorType || messageData.errorCode || messageData.aiErrorMessage) {
					messageData.aiError = {
						type: messageData.errorType || 'unknown',
						code: messageData.errorCode || 'UNKNOWN_ERROR',
						message: messageData.aiErrorMessage || messageData.errorMessage || 'An error occurred',
						userMessage: messageData.aiErrorMessage || messageData.errorMessage || 'An error occurred while processing this message',
						retryable: messageData.isRetryable || false,
						retryAfter: undefined, // This would be calculated based on rate limiting rules
						context: {
							...messageData.errorContext,
							occurredAt: messageData.errorOccurredAt,
							retryCount: messageData.retryCount || 0,
							lastRetryAt: messageData.lastRetryAt,
							resolvedAt: messageData.errorResolvedAt
						},
						timestamp: messageData.errorOccurredAt
					};
				}

				return messageData;
			});
			
			res.json(transformedMessages.reverse()); // Return in chronological order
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
						order: [['created_at', 'DESC']],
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
