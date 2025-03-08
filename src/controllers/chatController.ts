// controllers/chatController.ts
import { Request, Response } from 'express';
import { Chat } from '../models/chat.model';
import { Message, MessageStatus } from '../models/message.model';
import { Op } from 'sequelize';
import { generateAIResponseForChat } from '../services/ai/assistantService';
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

/**
 * Create a new message in the database for real-time streaming
 */
async function createStreamingMessage(
	chatId: string,
	isBot: boolean,
): Promise<Message> {
	try {
		const initialMessage = await Message.create({
			chatId,
			text: '',
			isBot,
			status: isBot ? MessageStatus.STREAMING : MessageStatus.CREATING,
			streamSequence: 0,
			streamComplete: false,
			processingComplete: !isBot, // User messages are immediately processing-complete
		});

		// If this is a bot message, update the chat's activeStreamingId
		if (isBot) {
			await Chat.update(
				{
					activeStreamingId: initialMessage.id,
					lastActivity: new Date(),
				},
				{ where: { id: chatId } },
			);
		}

		return initialMessage;
	} catch (error) {
		logger.error('Error creating streaming message:', error);
		throw error;
	}
}

/**
 * Update a streaming message with a new chunk of text
 */
async function updateStreamingMessage(
	message: Message,
	newText: string,
	sequence: number,
): Promise<Message> {
	try {
		// Calculate the chunk properly - what's new since last update
		const previousText = message.text || '';
		const chunk = newText.substring(previousText.length);

		// Update the message
		message.text = newText;
		message.streamSequence = sequence;
		await message.save();

		// ALWAYS emit the update via WebSocket with the proper chunk
		websocketService.emitStreamChunk(
			message.chatId,
			message.id,
			chunk, // Just the new part
			newText, // The full text
			sequence,
		);

		return message;
	} catch (error) {
		logger.error('Error updating streaming message:', error);
		throw error;
	}
}

/**
 * Complete a streaming message, updating final state and content
 */
async function completeStreamingMessage(
	message: Message,
	finalText: string,
	uiControls: any = null,
	toolResults: any[] = [],
	status: MessageStatus = MessageStatus.SENT,
): Promise<Message> {
	try {
		// First, emit a 'finishing' status if coming from streaming
		if (message.status === MessageStatus.STREAMING || 
		    message.status === MessageStatus.TOOL_COMPLETE) {
			
			// Emit intermediate finishing status
			websocketService.emitMessageUpdate(message.chatId, message.id, {
				status: MessageStatus.FINISHING,
				text: finalText,
			});
			
			// Small delay to allow UI to show finishing state
			await new Promise(resolve => setTimeout(resolve, 300));
		}
		
		// Now update the message with final content and status
		message.text = finalText;
		message.status = status;
		message.streamComplete = true;
		message.processingComplete = true;

		if (uiControls) {
			message.uiControls = uiControls;
		}

		if (toolResults.length > 0) {
			message.toolResults = toolResults;
		}

		await message.save();

		// Clear the activeStreamingId from the chat
		await Chat.update(
			{
				activeStreamingId: null,
				lastMessage: finalText.substring(0, 255),
				lastActivity: new Date(),
			},
			{ where: { id: message.chatId } },
		);

		// First emit the normal update
		websocketService.emitMessageUpdate(message.chatId, message.id, {
			status,
			text: finalText,
			uiControls,
			toolResults,
		});
		
		// Then after a small delay, emit the completion with explicit complete flag
		// This two-phase approach ensures the final status is properly displayed before removing
		setTimeout(() => {
			websocketService.emitMessageUpdate(message.chatId, message.id, {
				status,
				complete: true,  // <-- Very important flag
			});
		}, 500);
		
		// Log completion for debugging
		logger.info(`Message ${message.id} completed with status ${status}`);

		return message;
	} catch (error) {
		logger.error('Error completing streaming message:', error);
		throw error;
	}
}

/**
 * Handle error for a message, updating its state appropriately
 */
async function handleMessageError(
	message: Message,
	error: Error,
): Promise<Message> {
	try {
		message.status = MessageStatus.ERROR;
		message.errorMessage = error.message;
		await message.save();

		// Clear the activeStreamingId from the chat
		await Chat.update(
			{ activeStreamingId: null },
			{ where: { id: message.chatId } },
		);

		// Emit the error via WebSocket
		websocketService.emitMessageUpdate(message.chatId, message.id, {
			status: MessageStatus.ERROR,
			errorMessage: error.message,
		});

		logger.error(`Message error for ${message.id}:`, error);
		return message;
	} catch (catchError) {
		logger.error('Error handling message error:', catchError);
		throw catchError;
	}
}

/**
 * Handle tool calls during streaming
 */
async function updateMessageWithToolCall(
	message: Message,
	toolCall: ClaudeToolCall,
	status: 'starting' | 'update' | 'complete',
): Promise<Message> {
	try {
		// Initialize toolCalls array if it doesn't exist
		if (!message.toolCalls) {
			message.toolCalls = [];
		}

		// Find existing tool call or add new one
		const existingToolCallIndex = message.toolCalls.findIndex(
			(tc: any) => tc.id === toolCall.id,
		);

		if (existingToolCallIndex >= 0) {
			// Update existing tool call
			message.toolCalls[existingToolCallIndex] = {
				...message.toolCalls[existingToolCallIndex],
				...toolCall,
				status: status === 'complete' ? 'complete' : 'processing',
			};
		} else {
			// Add new tool call
			message.toolCalls.push({
				...toolCall,
				status: status === 'complete' ? 'complete' : 'processing',
			});
		}

		// If entering tool processing, update message status
		if (status === 'starting') {
			message.status = MessageStatus.PROCESSING;
		}

		await message.save();

		// Emit tool call update via WebSocket
		websocketService.emitToolCallUpdate(message.chatId, message.id, {
			toolCall,
			status,
			toolCalls: message.toolCalls,
		});

		return message;
	} catch (error) {
		logger.error('Error updating message with tool call:', error);
		throw error;
	}
}

/**
 * Handle the real-time streaming response from Claude
 */
async function handleStreamingResponse(
	req: AuthenticatedRequest,
	res: Response,
	chatId: string,
	text: string,
	attachments: MessageAttachment[],
	userMessage: Message,
): Promise<void> {
	// Step 1: Create the bot message record for streaming
	let botMessage: Message;
	try {
		botMessage = await createStreamingMessage(chatId, true);
		logger.info(
			`Created streaming bot message ${botMessage.id} for chat ${chatId}`,
		);
	} catch (error) {
		logger.error('Failed to create bot message:', error);
		res.status(500).json({
			error: 'Failed to create message for streaming',
		});
		return;
	}

	// Prepare variables to track streaming state
	let sequence = 0;
	let currentText = '';
	let hasToolCalls = false;
	let toolResults: any[] = [];
	let uiControls: any = null;

	// Create streaming callbacks
	// Prepare streaming callbacks with enhanced states
	const streamingCallbacks: StreamingOptions = {
		onStart: () => {
			logger.info(`Streaming started for message ${botMessage.id}`);

			// Start in "thinking" state before any content arrives
			botMessage.status = MessageStatus.THINKING;
			botMessage
				.save()
				.catch((err) =>
					logger.error('Error saving thinking state:', err),
				);

			websocketService.emitMessageUpdate(chatId, botMessage.id, {
				status: MessageStatus.THINKING,
				text: '',
				sequence: 0,
			});
		},

		onChunk: async (chunk, fullText) => {
			try {
				sequence++;
				currentText = fullText;

				// Transition from thinking to streaming on first chunk
				if (
					sequence === 1 &&
					botMessage.status === MessageStatus.THINKING
				) {
					botMessage.status = MessageStatus.STREAMING;
					await botMessage.save();

					websocketService.emitMessageUpdate(chatId, botMessage.id, {
						status: MessageStatus.STREAMING,
						text: fullText,
						sequence,
					});
				}

				// Always emit via WebSocket first for real-time updates
				const previousText = botMessage.text || '';
				const newChunk = fullText.substring(previousText.length);

				// Emit immediately for responsiveness
				websocketService.emitStreamChunk(
					chatId,
					botMessage.id,
					newChunk,
					fullText,
					sequence,
				);

				// Then update database periodically to reduce load
				if (sequence % 5 === 0 || sequence <= 2) {
					await updateStreamingMessage(
						botMessage,
						fullText,
						sequence,
					);
				}
			} catch (error) {
				logger.error(
					`Error handling chunk for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onToolCall: async (toolCall) => {
			try {
				hasToolCalls = true;

				// First transition to tool_starting state
				botMessage.status = MessageStatus.TOOL_STARTING;
				await botMessage.save();

				// Emit the status update with tool context
				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.TOOL_STARTING,
					toolName: toolCall.name,
					toolDescription: websocketService.getToolDescription(
						toolCall.name,
						toolCall.input,
					),
				});

				// Then update with the actual tool call info
				await updateMessageWithToolCall(
					botMessage,
					toolCall,
					'starting',
				);
			} catch (error) {
				logger.error(
					`Error handling tool call start for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onToolCallUpdate: async (toolCall) => {
			try {
				// Transition to tool_running state if not already
				if (botMessage.status !== MessageStatus.TOOL_RUNNING) {
					botMessage.status = MessageStatus.TOOL_RUNNING;
					await botMessage.save();

					// Emit the status update with context
					websocketService.emitMessageUpdate(chatId, botMessage.id, {
						status: MessageStatus.TOOL_RUNNING,
						toolName: toolCall.name,
						toolAction: getToolAction(toolCall),
					});
				}

				await updateMessageWithToolCall(botMessage, toolCall, 'update');
			} catch (error) {
				logger.error(
					`Error handling tool call update for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onToolCallComplete: async (toolCall) => {
			try {
				// Update to tool_complete state
				botMessage.status = MessageStatus.TOOL_COMPLETE;
				await botMessage.save();

				// Emit the complete status with context
				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.TOOL_COMPLETE,
					toolName: toolCall.name,
				});

				await updateMessageWithToolCall(
					botMessage,
					toolCall,
					'complete',
				);
			} catch (error) {
				logger.error(
					`Error handling tool call complete for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onComplete: async (fullMessage) => {
			try {
				// Signal finishing state before final completion
				botMessage.status = MessageStatus.FINISHING;
				await botMessage.save();

				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.FINISHING,
				});

				// Add a short delay to show the finishing state
				await new Promise((resolve) => setTimeout(resolve, 500));

				if (!hasToolCalls) {
					// If no tool calls, complete the message
					const processedMessage = processAIMessage(currentText);
					await completeStreamingMessage(
						botMessage,
						processedMessage.text,
						processedMessage.uiControls,
					);

					// Update the chat with the new message count
					await Chat.increment('messageCount', {
						by: 2,
						where: { id: chatId },
					});
				}
				// If has tool calls, we'll continue processing
			} catch (error) {
				logger.error(
					`Error handling completion for message ${botMessage.id}:`,
					error,
				);
				await handleMessageError(
					botMessage,
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		},

		onFollowUpStart: async () => {
			try {
				// When follow-up starts after tool calls, reset the text
				await updateStreamingMessage(botMessage, '', 0);

				// Update status to show we're back to generating content
				botMessage.status = MessageStatus.STREAMING;
				await botMessage.save();

				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.STREAMING,
					text: '',
				});
			} catch (error) {
				logger.error(
					`Error handling follow-up start for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onFollowUpComplete: async (fullMessage) => {
			try {
				// Signal finishing before final completion
				botMessage.status = MessageStatus.FINISHING;
				await botMessage.save();

				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.FINISHING,
				});

				// Short delay to show finishing state
				await new Promise((resolve) => setTimeout(resolve, 500));

				// Process the final message after tool calls
				const processedMessage = processAIMessage(currentText);

				await completeStreamingMessage(
					botMessage,
					processedMessage.text,
					processedMessage.uiControls,
					toolResults,
				);

				// Update the chat with the new message count
				await Chat.increment('messageCount', {
					by: 2,
					where: { id: chatId },
				});
			} catch (error) {
				logger.error(
					`Error handling follow-up completion for message ${botMessage.id}:`,
					error,
				);
				await handleMessageError(
					botMessage,
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		},

		onError: async (error) => {
			// Error handling remains similar
			try {
				logger.error(
					`Streaming error for message ${botMessage.id}:`,
					error,
				);

				// For connection errors, we may have partial content
				const fallbackText =
					currentText ||
					'I apologize, an error occurred. Please try again.';

				await completeStreamingMessage(
					botMessage,
					fallbackText,
					null,
					[],
					MessageStatus.ERROR,
				);

				// Update the chat with the new message count despite the error
				await Chat.increment('messageCount', {
					by: 2,
					where: { id: chatId },
				});
			} catch (catchError) {
				logger.error(
					`Error handling streaming error for message ${botMessage.id}:`,
					catchError,
				);
			}
		},
	};

	// Helper function to extract the tool action
	function getToolAction(toolCall: any): string {
		if (!toolCall || !toolCall.input) return '';

		return toolCall.input.action || Object.keys(toolCall.input)[0] || '';
	};

	try {
		// Start the AI response generation with streaming
		res.json({
			chatId: chatId,
			userMessage: userMessage.toJSON(),
			botMessage: botMessage.toJSON(),
			streaming: true,
		});

		// Send the response immediately, then continue processing
		await generateAIResponseForChat(
			chatId,
			text,
			attachments,
			streamingCallbacks,
		);
	} catch (error) {
		logger.error('Error in handleStreamingResponse:', error);

		// Try to handle errors gracefully
		try {
			await handleMessageError(
				botMessage,
				error instanceof Error
					? error
					: new Error('Unknown streaming error'),
			);
		} catch (catchError) {
			logger.error('Failed to handle message error:', catchError);
		}
	}
}

const chatController = {
	// Create a new chat
	createChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const {
				title,
				initialMessage,
				initialAttachments,
				clientId,
				settings,
			} = req.body;
			const userId = req.user.userId;

			if (!title) {
				res.status(400).json({ error: 'Title is required' });
				return;
			}

			// Create the chat
			const chat = await Chat.create({
				title,
				userId,
				lastMessage: initialMessage?.substring(0, 255) || '',
				messageCount: 0,
				settings: settings || {
					tools: { enabled: true, selectedTools: [] },
					clientContext: {
						enabled: !!clientId,
						clientId,
						contextType: 'general',
					},
				},
				clientId: clientId || null,
				status: 'active',
				lastActivity: new Date(),
			});

			// Create thread in the assistant service
			await threadManager.createThread(chat.id);

			// If initial message provided, process it
			if (initialMessage) {
				// Create user message
				const userMessage = await createStreamingMessage(
					chat.id,
					false,
				);
				userMessage.text = initialMessage;
				userMessage.status = MessageStatus.SENT;
				userMessage.attachments = initialAttachments || [];
				await userMessage.save();

				// Handle streaming response
				await handleStreamingResponse(
					req,
					res,
					chat.id,
					initialMessage,
					initialAttachments || [],
					userMessage,
				);
			} else {
				res.status(201).json({ chatId: chat.id });
			}
		} catch (error) {
			logger.error('Error creating chat:', error);
			res.status(500).json({ error: 'Failed to create chat' });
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

	// Add a message to a chat
	addMessage: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { text, attachments = [] } = req.body;
			const userId = req.user.userId;

			if (!text || typeof text !== 'string') {
				res.status(400).json({ error: 'Message text is required' });
				return;
			}

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Check if there's already an active streaming
			if (chat.activeStreamingId) {
				const activeMessage = await Message.findByPk(
					chat.activeStreamingId,
				);
				if (
					activeMessage &&
					activeMessage.status === MessageStatus.STREAMING
				) {
					res.status(409).json({
						error: 'Another message is currently streaming',
						activeMessageId: chat.activeStreamingId,
					});
					return;
				}
			}

			// Create user message
			const userMessage = await createStreamingMessage(chat.id, false);
			userMessage.text = text;
			userMessage.status = MessageStatus.SENT;
			userMessage.attachments = attachments;
			await userMessage.save();

			// Handle streaming response
			await handleStreamingResponse(
				req,
				res,
				chatId,
				text,
				attachments,
				userMessage,
			);
		} catch (error) {
			logger.error('Error adding message:', error);
			res.status(500).json({ error: 'Failed to add message' });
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

			// Process messages to extract UI controls
			const processedMessages = messages.map((message) => {
				const messageJson = message.toJSON();

				// Extract UI controls if present in the JSON structure
				if (message.isBot && message.uiControls) {
					return {
						...messageJson,
						uiControls: message.uiControls,
					};
				}
				return messageJson;
			});

			res.json(processedMessages.reverse()); // Return in chronological order
		} catch (error) {
			logger.error('Error fetching messages:', error);
			res.status(500).json({ error: 'Failed to fetch messages' });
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
