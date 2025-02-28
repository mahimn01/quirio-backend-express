// services/threadManagerService.ts
import OpenAI from 'openai';
import { Chat } from '../models/chat.model';
import { Message as ChatMessage } from '../models/message.model';
import { Op } from 'sequelize';
import clientContextService from './clientContextService';

// Initialize OpenAI client
const openai = new OpenAI({
	apiKey: process.env.OPENAI_API_KEY,
});

class ThreadManagerService {
	/**
	 * Create a new OpenAI thread and associate it with a chat
	 * @param chatId ID of the chat to create a thread for
	 * @returns The created thread ID
	 */
	async createThread(chatId: string): Promise<string> {
		try {
			console.log(`Creating new OpenAI thread for chat ${chatId}`);

			// Create a new thread in OpenAI
			const thread = await openai.beta.threads.create();

			// Update the chat with the thread ID
			const chat = await Chat.findByPk(chatId);
			if (!chat) {
				throw new Error(`Chat with ID ${chatId} not found`);
			}

			chat.openaiThreadId = thread.id;
			await chat.save();

			// If this chat has a client, add the client context as the first system message
			if (chat.clientId) {
				const clientContext = await clientContextService.generateClientContextForChat(chatId);

				if (clientContext) {
					console.log(`Adding client context to thread ${thread.id} for chat ${chatId}`);

					// Add client context as a user message (since assistants API doesn't directly support system messages)
					await openai.beta.threads.messages.create(thread.id, {
						role: 'user',
						content: `Here is the client information for this conversation:\n\n${clientContext}\n\nPlease use this information to personalize your responses and recommendations.`
					});

					// Add an assistant message to acknowledge the context
					await openai.beta.threads.messages.create(thread.id, {
						role: 'assistant',
						content: "I've noted the client information and will tailor my assistance accordingly."
					});
				}
			}

			console.log(`Created thread ${thread.id} for chat ${chatId}`);
			return thread.id;
		} catch (error) {
			console.error('Error creating thread:', error);
			throw error;
		}
	}

	/**
	 * Get the thread ID for a chat, creating one if it doesn't exist
	 * @param chatId ID of the chat
	 * @returns The thread ID
	 */
	async getThreadId(chatId: string): Promise<string> {
		try {
			// Get the chat from the database
			const chat = await Chat.findByPk(chatId);
			if (!chat) {
				throw new Error(`Chat with ID ${chatId} not found`);
			}

			// If the chat already has a thread ID, return it
			if (chat.openaiThreadId) {
				// Verify the thread exists in OpenAI
				try {
					await openai.beta.threads.retrieve(chat.openaiThreadId);
					return chat.openaiThreadId;
				} catch (error) {
					console.warn(`Thread ${chat.openaiThreadId} not found in OpenAI, creating new thread`, error);
					// If the thread doesn't exist, create a new one
					return await this.createThread(chatId);
				}
			}

			// If the chat doesn't have a thread ID, create a new thread
			return await this.createThread(chatId);
		} catch (error) {
			console.error('Error getting thread ID:', error);
			throw error;
		}
	}

	/**
	 * Ensure a thread has all the necessary messages from the chat history
	 * @param chatId ID of the chat
	 * @param limit Maximum number of messages to sync (default: 20)
	 * @returns The thread ID that was synced
	 */
	async syncThreadWithChatHistory(chatId: string, limit = 20): Promise<string> {
		try {
			// Get the thread ID for the chat
			const threadId = await this.getThreadId(chatId);

			// Get the chat to check for client context
			const chat = await Chat.findByPk(chatId, {
				attributes: ['id', 'clientId', 'settings']
			});

			if (!chat) {
				throw new Error(`Chat with ID ${chatId} not found`);
			}

			// Check if client context needs to be added
			let hasClientContext = false;

			// If there's a client associated with this chat
			if (chat.clientId && chat.settings?.clientContext?.enabled) {
				// Get existing messages in the thread to check if client context exists
				try {
					const response = await openai.beta.threads.messages.list(threadId, {
						limit: 10,
						order: 'asc'
					});

					// Check first few messages for client context
					for (const msg of response.data.slice(0, 3)) {
						if (msg.content && msg.content.length > 0) {
							for (const content of msg.content) {
								if (content.type === 'text' &&
									content.text.value.includes('client information for this conversation')) {
									hasClientContext = true;
									break;
								}
							}
							if (hasClientContext) break;
						}
					}

					// If client context doesn't exist, add it
					if (!hasClientContext) {
						console.log(`Adding missing client context to thread ${threadId}`);
						const clientContext = await clientContextService.generateClientContextForChat(chatId);

						if (clientContext) {
							// First, add the client context
							await openai.beta.threads.messages.create(threadId, {
								role: 'user',
								content: `Here is the client information for this conversation:\n\n${clientContext}\n\nPlease use this information to personalize your responses and recommendations.`
							});

							// Then add an acknowledgment
							await openai.beta.threads.messages.create(threadId, {
								role: 'assistant',
								content: "I've noted the client information and will tailor my assistance accordingly."
							});
						}
					}
				} catch (error) {
					console.error(`Error checking client context in thread ${threadId}:`, error);
					// Continue even if we can't check for client context
				}
			}

			// Get the chat messages from the database (most recent first)
			const messages = await ChatMessage.findAll({
				where: { chatId },
				order: [['createdAt', 'DESC']],
				limit
			});

			// Reverse the messages to get them in chronological order
			const chronologicalMessages = [...messages].reverse();

			// Get existing messages in the thread
			let existingMessages: any[] = [];
			try {
				const response = await openai.beta.threads.messages.list(threadId, {
					limit: 100,
					order: 'asc'
				});
				existingMessages = response.data;
			} catch (error) {
				console.error(`Error getting existing messages for thread ${threadId}:`, error);
				// Continue even if we can't get existing messages
			}

			// Create a map of existing message texts for quick lookup
			const existingMessageTexts = new Map<string, boolean>();
			existingMessages.forEach(msg => {
				if (msg.content && msg.content.length > 0) {
					// For each content part that's text
					msg.content.forEach((content: any) => {
						if (content.type === 'text') {
							existingMessageTexts.set(content.text.value, true);
						}
					});
				}
			});

			// Add any missing messages to the thread
			for (const message of chronologicalMessages) {
				// Skip if the message text already exists in the thread (avoid duplicates)
				if (existingMessageTexts.has(message.text)) {
					continue;
				}

				// Add the message to the thread
				await openai.beta.threads.messages.create(threadId, {
					role: message.isBot ? 'assistant' : 'user',
					content: message.text
				});

				console.log(`Added message to thread ${threadId} for chat ${chatId}: ${message.text.substring(0, 50)}...`);
			}

			return threadId;
		} catch (error) {
			console.error('Error syncing thread with chat history:', error);
			throw error;
		}
	}

	/**
	 * Add a message to a thread
	 * @param threadId ID of the thread
	 * @param content Message content
	 * @param role Role of the message sender (user or assistant)
	 * @returns The created message
	 */
	async addMessageToThread(threadId: string, content: string, role: 'user' | 'assistant' = 'user'): Promise<any> {
		try {
			const message = await openai.beta.threads.messages.create(threadId, {
				role,
				content
			});

			return message;
		} catch (error) {
			console.error(`Error adding message to thread ${threadId}:`, error);
			throw error;
		}
	}

	/**
	 * Get all messages from a thread
	 * @param threadId ID of the thread
	 * @returns Array of messages
	 */
	async getThreadMessages(threadId: string): Promise<any[]> {
		try {
			const response = await openai.beta.threads.messages.list(threadId);
			return response.data;
		} catch (error) {
			console.error(`Error getting messages from thread ${threadId}:`, error);
			throw error;
		}
	}

	/**
	 * Delete a thread
	 * @param threadId ID of the thread to delete
	 */
	async deleteThread(threadId: string): Promise<void> {
		try {
			await openai.beta.threads.del(threadId);
			console.log(`Deleted thread ${threadId}`);

			// Update any chats that used this thread
			await Chat.update(
				{ openaiThreadId: undefined },
				{ where: { openaiThreadId: threadId } }
			);
		} catch (error) {
			console.error(`Error deleting thread ${threadId}:`, error);
			throw error;
		}
	}

	/**
	 * Update client context in a thread
	 * @param chatId ID of the chat
	 * @returns The thread ID with updated context
	 */
	async updateClientContextInThread(chatId: string): Promise<string> {
		try {
			// Get the thread ID
			const threadId = await this.getThreadId(chatId);

			// Get the chat
			const chat = await Chat.findByPk(chatId);
			if (!chat || !chat.clientId) {
				return threadId;
			}

			// Generate client context
			const clientContext = await clientContextService.generateClientContextForChat(chatId);
			if (!clientContext) {
				return threadId;
			}

			// Add a message with the updated client context
			await this.addMessageToThread(
				threadId,
				`### Updated Client Information ###\n\n${clientContext}\n\nPlease use this updated information going forward.`,
				'user'
			);

			// Add acknowledgment
			await this.addMessageToThread(
				threadId,
				"I've noted the updated client information. I'll use these details in our ongoing conversation.",
				'assistant'
			);

			return threadId;
		} catch (error) {
			console.error(`Error updating client context in thread for chat ${chatId}:`, error);
			throw error;
		}
	}
}

export default new ThreadManagerService();