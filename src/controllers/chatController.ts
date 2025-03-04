// controllers/chatController.ts
import { Request, Response } from 'express';
import { Chat } from '../models/chat.model';
import { Message } from '../models/message.model';
import { Server as SocketIOServer } from 'socket.io';
import { Op } from 'sequelize';
import { generateAIResponseForChat, MessageAttachment } from '../services/ai';
import { processAIMessage } from '../utils/aiMessageProcessor';
import threadManager from '../services/ai/threadManagerService';
import logger from '../lib/logger';

interface AuthenticatedRequest extends Request {
	user: {
		userId: string;
	};
	io?: SocketIOServer;
}

const chatController = {
	// Create a new chat
	async createChat(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const {
				title,
				initialMessage,
				initialAttachments,
				clientId,
				settings,
			} = req.body;
			const userId = authenticatedReq.user.userId;

			if (!title) {
				res.status(400).json({ error: 'Title is required' });
				return;
			}

			const chat = await Chat.create({
				title,
				userId,
				lastMessage: initialMessage ? initialMessage.substring(0, 255) : '',
				messageCount: initialMessage ? 2 : 0,
				settings: settings || {
					tools: { enabled: true, selectedTools: [] },
				},
				clientId: clientId || null,
			});

			// Create a thread for this chat in Claude's system
			try {
				await threadManager.createThread(chat.id);
			} catch (threadError) {
				console.error('Error creating Claude thread:', threadError);
				// Continue even if thread creation fails - it will be created later
			}

			let userMessage = null;
			let botMessage = null;

			if (initialMessage) {
				userMessage = await Message.create({
					chatId: chat.id,
					text: initialMessage,
					isBot: false,
					attachments: initialAttachments || [],
					status: 'sent',
				});

				try {
					// Generate AI response 
					const { responseText, uiControlJSON } = await generateAIResponseForChat(
						chat.id,
						initialMessage,
						initialAttachments || []
					);

					// Create bot message with the AI response
					const botMessageText = uiControlJSON
						? `${responseText.trim()}\n\n${uiControlJSON}`
						: responseText.trim();

					botMessage = await Message.create({
						chatId: chat.id,
						text: botMessageText,
						isBot: true,
						status: 'sent',
					});
				} catch (aiError) {
					console.error('Error generating initial AI response:', aiError);

					// Fallback greeting if AI response fails
					const greeting = initialAttachments && initialAttachments.length > 0
						? "Thanks for sharing! I'm your real estate assistant. How can I help you today?"
						: "Hello! I'm your real estate assistant. How can I help you today?";

					botMessage = await Message.create({
						chatId: chat.id,
						text: greeting,
						isBot: true,
						status: 'sent',
					});
				}

				chat.lastMessage = botMessage.text.substring(0, 255); // Truncate if needed
				await chat.save();

				if (authenticatedReq.io) {
					authenticatedReq.io
						.to(chat.id)
						.emit('newMessage', userMessage.toJSON());
					authenticatedReq.io
						.to(chat.id)
						.emit('newMessage', botMessage.toJSON());
				}
			}

			res.status(201).json({ chatId: chat.id, userMessage, botMessage });
		} catch (error) {
			console.error('Error creating chat:', error);
			res.status(500).json({ error: 'Failed to create chat' });
		}
	},

	// Get all chats for a user
	async getChats(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const userId = authenticatedReq.user.userId;
			const chats = await Chat.findAll({
				where: { userId },
				order: [['updatedAt', 'DESC']],
			});
			res.json(chats);
		} catch (error) {
			console.error('Error fetching chats:', error);
			res.status(500).json({ error: 'Failed to fetch chats' });
		}
	},

	// Get a specific chat
	async getChat(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const userId = authenticatedReq.user.userId;
			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}
			res.json(chat);
		} catch (error) {
			console.error('Error fetching chat:', error);
			res.status(500).json({ error: 'Failed to fetch chat' });
		}
	},

	// Update chat information
	async updateChat(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const { title, settings } = req.body;
			const userId = authenticatedReq.user.userId;
			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}
			if (title) chat.title = title;
			if (settings) chat.settings = { ...chat.settings, ...settings };
			await chat.save();
			res.json(chat);
		} catch (error) {
			console.error('Error updating chat:', error);
			res.status(500).json({ error: 'Failed to update chat' });
		}
	},

	// Update chat settings
	async updateChatSettings(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const { settings } = req.body;
			const userId = authenticatedReq.user.userId;
			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}
			chat.settings = { ...chat.settings, ...settings };
			await chat.save();
			res.json(chat);
		} catch (error) {
			console.error('Error updating chat settings:', error);
			res.status(500).json({ error: 'Failed to update chat settings' });
		}
	},

	// Update chat tools
	async updateChatTools(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const { tools } = req.body;
			const userId = authenticatedReq.user.userId;
			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Ensure tools is always enabled to allow AI to use tools
			const updatedTools = {
				...tools,
				enabled: true
			};

			chat.settings = {
				...chat.settings,
				tools: { ...chat.settings.tools, ...updatedTools },
			};
			await chat.save();
			res.json(chat);
		} catch (error) {
			console.error('Error updating chat tools:', error);
			res.status(500).json({ error: 'Failed to update chat tools' });
		}
	},

	// Delete a chat
	async deleteChat(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const userId = authenticatedReq.user.userId;
			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Delete the thread if it exists (could be OpenAI or Claude)
			if (chat.openaiThreadId) {
				try {
					await threadManager.deleteThread(chat.openaiThreadId);
				} catch (threadError) {
					console.error(`Error deleting OpenAI thread ${chat.openaiThreadId}:`, threadError);
					// Continue with deletion even if thread deletion fails
				}
			}
			
			if (chat.claudeThreadId) {
				try {
					await threadManager.deleteThread(chat.claudeThreadId);
				} catch (threadError) {
					console.error(`Error deleting Claude thread ${chat.claudeThreadId}:`, threadError);
					// Continue with deletion even if thread deletion fails
				}
			}

			await chat.destroy();
			res.json({ message: 'Chat deleted successfully' });
		} catch (error) {
			console.error('Error deleting chat:', error);
			res.status(500).json({ error: 'Failed to delete chat' });
		}
	},

	// Enhanced method to add messages with improved AI and thread-based context
	async addMessage(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		const startTime = Date.now();

		try {
			const { chatId } = req.params;
			const { text, attachments = [] } = req.body;
			logger.info(`[Chat: ${chatId}] Processing user message: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);
			logger.info(`[Chat: ${chatId}] Attachments count:`, attachments.length);
			// Print detailed information about each attachment
			if (attachments && attachments.length > 0) {
				console.log(`[Chat: ${chatId}] Detailed attachment information:`);
				attachments.forEach((attachment: MessageAttachment, index: number) => {
					console.log(`Attachment ${index + 1}:`, JSON.stringify(attachment, null, 2));
					// Log specific properties that might be relevant
					const keys = Object.keys(attachment);
					console.log(`Properties: ${keys.join(', ')}`);
					if (attachment.filename) console.log(`Filename: ${attachment.filename}`);
					if (attachment.fileType) console.log(`File type: ${attachment.fileType}`);
					if (attachment.fileSize) console.log(`File size: ${attachment.fileSize}`);
					if (attachment.url) console.log(`URL: ${attachment.url}`);
					if (attachment.data) console.log(`Has data: ${!!attachment.data}`);
					if (attachment.metadata) console.log(`Metadata: ${JSON.stringify(attachment.metadata)}`);
				});
			}
			const userId = authenticatedReq.user.userId;

			// Input validation
			if (!text || typeof text !== 'string') {
				res.status(400).json({ error: 'Message text is required and must be a string' });
				return;
			}

			// Chat validation
			const chat = await Chat.findOne({
				where: { id: chatId, userId },
				attributes: ['id', 'title', 'settings', 'messageCount', 'lastMessage', 'openaiThreadId', 'claudeThreadId']
			});

			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Create user message
			const userMessage = await Message.create({
				chatId,
				text,
				isBot: false,
				attachments: attachments || [],
				status: 'sent',
			});

			console.log(`[Chat: ${chatId}] Processing user message: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);
			console.log(`[Chat: ${chatId}] Attachments count:`, attachments.length);

			// Pre-process file attachments if needed
			const typedAttachments = (attachments || []) as MessageAttachment[];

			try {
				// Generate AI response using Claude
				const { responseText, uiControlJSON } = await generateAIResponseForChat(
					chatId,
					text,
					typedAttachments
				);

				// Clean up response text to prevent any potential issues
				const sanitizedResponseText = responseText.trim();

				// Process the AI message to extract UI controls
				const processedMessage = processAIMessage(sanitizedResponseText);

				// Build the final bot message
				let botMessageText = processedMessage.text;

				// If we have UI controls, either from JSON in the message or from tool calls
				if (uiControlJSON && uiControlJSON.length > 0) {
					// Append UI control JSON as a code block
					botMessageText += `\n\n${uiControlJSON}`;
				}

				// Create bot message with the AI response
				const botMessage = await Message.create({
					chatId,
					text: botMessageText,
					isBot: true,
					status: 'sent',
				});

				// Update chat metadata
				chat.lastMessage = processedMessage.text.substring(0, 255); // Truncate for database
				chat.messageCount = (chat.messageCount || 0) + 2;
				await chat.save();

				// Emit to socket if available
				if (authenticatedReq.io) {
					authenticatedReq.io
						.to(chatId)
						.emit('newMessage', userMessage.toJSON());
					authenticatedReq.io
						.to(chatId)
						.emit('newMessage', botMessage.toJSON());
				}

				// Log performance metrics
				const duration = Date.now() - startTime;
				console.log(`[Chat: ${chatId}] AI response generated in ${duration}ms`);

				// Send response with consistent structure
				res.status(201).json({
					userMessage: userMessage.toJSON(),
					botMessage: botMessage.toJSON(),
				});
			} catch (aiError) {
				console.error('Error generating AI response:', aiError);

				// Create a fallback bot message
				const fallbackMessage = await Message.create({
					chatId,
					text: "I'm sorry, I encountered an error processing your request. Please try again.",
					isBot: true,
					status: 'error',
				});

				// Update chat metadata
				chat.messageCount = (chat.messageCount || 0) + 2;
				await chat.save();

				// Still return a valid response to the client
				res.status(201).json({
					userMessage: userMessage.toJSON(),
					botMessage: fallbackMessage.toJSON(),
					error: 'AI processing error',
				});
			}
		} catch (error) {
			console.error('Error in addMessage:', error);
			res.status(500).json({
				error: 'Failed to add message',
				details: error instanceof Error ? error.message : 'Unknown error',
			});
		}
	},

	// Update chat client with context synchronization
	async updateChatClient(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const { clientId } = req.body;
			const userId = authenticatedReq.user.userId;

			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});

			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Check if client ID is changing
			const isClientChanging = chat.clientId !== clientId;

			// Update the chat
			chat.clientId = clientId || null;
			chat.settings = {
				...chat.settings,
				clientContext: clientId
					? { enabled: true, clientId, contextType: 'general' }
					: { enabled: false, contextType: 'general' },
			};

			await chat.save();
			console.log(`Updated chat ${chatId} with clientId ${clientId}`);

			// If client is changing, update client context
			if (isClientChanging) {
				try {
					// Update client context in the thread
					await threadManager.updateClientContextInThread(chatId);
					console.log(`Updated client context in thread for chat ${chatId}`);
				} catch (threadError) {
					console.error(`Error updating client context in thread for chat ${chatId}:`, threadError);
					// Continue even if thread update fails
				}
			}

			res.json(chat);
		} catch (error) {
			console.error('Error updating chat client:', error);
			res.status(500).json({ error: 'Failed to update chat client' });
		}
	},

	// Refresh client context in a chat thread
	async refreshClientContext(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const userId = authenticatedReq.user.userId;

			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});

			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			if (!chat.clientId) {
				res.status(400).json({ error: 'Chat does not have an associated client' });
				return;
			}

			// Update client context in the thread
			await threadManager.updateClientContextInThread(chatId);

			res.json({
				message: 'Client context refreshed successfully',
				chatId,
				clientId: chat.clientId
			});
		} catch (error) {
			console.error('Error refreshing client context:', error);
			res.status(500).json({
				error: 'Failed to refresh client context',
				details: error instanceof Error ? error.message : 'Unknown error'
			});
		}
	},

	// Get messages for a chat
	async getMessages(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const userId = authenticatedReq.user.userId;

			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});

			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			const messages = await Message.findAll({
				where: { chatId },
				order: [['createdAt', 'ASC']],
			});

			// Process messages to extract UI controls from bot messages
			const processedMessages = messages.map((message) => {
				const messageJson = message.toJSON();

				// For bot messages, check for UI controls
				if (message.isBot && message.text) {
					const { text, uiControls } = processAIMessage(message.text);

					// If UI controls found, add them to the message
					if (uiControls) {
						return {
							...messageJson,
							text,
							uiControls
						};
					}
				}

				return messageJson;
			});

			res.json(processedMessages);
		} catch (error) {
			console.error('Error fetching messages:', error);
			res.status(500).json({ error: 'Failed to fetch messages' });
		}
	},

	// Search chats
	async searchChats(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { query } = req.query;
			const userId = authenticatedReq.user.userId;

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
			});

			res.json(chats);
		} catch (error) {
			console.error('Error searching chats:', error);
			res.status(500).json({ error: 'Failed to search chats' });
		}
	},

	// Force sync the thread with the chat history
	// For Claude, this simply ensures we have a thread ID
	async syncChatThread(req: Request, res: Response): Promise<void> {
		const authenticatedReq = req as AuthenticatedRequest;
		try {
			const { chatId } = req.params;
			const userId = authenticatedReq.user.userId;

			const chat = await Chat.findOne({
				where: { id: chatId, userId },
			});

			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Sync the thread with chat history
			const threadId = await threadManager.syncThreadWithChatHistory(chatId);

			res.json({
				message: 'Chat thread synchronized successfully',
				threadId
			});
		} catch (error) {
			console.error('Error syncing chat thread:', error);
			res.status(500).json({
				error: 'Failed to sync chat thread',
				details: error instanceof Error ? error.message : 'Unknown error'
			});
		}
	}
};

export default chatController;