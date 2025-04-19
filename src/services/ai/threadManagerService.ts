/**
 * @file ThreadManagerService.ts
 * Enterprise-grade conversation thread manager for Claude API
 *
 * Unlike OpenAI, Claude doesn't have a persistent thread/assistant model,
 * so we implement our own sophisticated conversation history and context management
 */

import { Chat } from '../../models/chat.model';
import { Message as ChatMessage } from '../../models/message.model';
import clientContextService from '../client/clientContextService';
import logger from '../../lib/logger';
import { ChatCompletionMessageParam } from './types';
import { Op } from 'sequelize';

/**
 * ThreadManagerService
 *
 * Manages conversation history, client context, and threading
 * for Claude API integrations with enhanced context management.
 * Now optimized for extended thinking and parallel tool usage patterns.
 */
class ThreadManagerService {
	// Cache for client context to avoid redundant generation
	private clientContextCache: Map<
		string,
		{
			context: string;
			timestamp: number;
			clientId: string;
		}
	> = new Map<
		string,
		{
			context: string;
			timestamp: number;
			clientId: string;
		}
	>();

	// Max age for cached client context (5 minutes)
	private readonly CONTEXT_CACHE_TTL = 5 * 60 * 1000;

	// New: Keep track of extended thinking usage patterns
	private extendedThinkingUsage: Map<string, {
		count: number,
		lastUsed: number,
		queriesUsedFor: string[]
	}> = new Map();

	/**
	 * Create a new thread record for a chat
	 * @param chatId ID of the chat to create a thread for
	 * @returns The created thread ID (we use the chat ID as the thread ID)
	 */
	async createThread(chatId: string): Promise<string> {
		try {
			logger.info(`Creating new conversation thread for chat ${chatId}`);

			// Update the chat with conversation tracking
			const chat = await Chat.findByPk(chatId);
			if (!chat) {
				throw new Error(`Chat with ID ${chatId} not found`);
			}

			// We use the chat ID as our thread ID for Claude - no external thread needed
			chat.claudeThreadId = chatId;
			await chat.save();

			// If this chat has a client, add the client context
			if (chat.clientId) {
				await this.refreshClientContext(chatId, chat.clientId);

				// Store that client context is enabled for this chat
				if (!chat.settings?.clientContext) {
					chat.settings = {
						...chat.settings,
						clientContext: {
							enabled: true,
							clientId: chat.clientId,
							contextType: 'standard',
						},
					};
					await chat.save();
				}
			}

			logger.info(`Created thread for chat ${chatId}`);
			return chatId; // We use the chat ID as the thread ID
		} catch (error) {
			logger.error('Error creating thread:', error);
			throw error;
		}
	}

	/**
	 * Get the thread ID for a chat, creating one if it doesn't exist
	 * @param chatId ID of the chat
	 * @returns The thread ID (which is the chat ID in our Claude implementation)
	 */
	async getThreadId(chatId: string): Promise<string> {
		try {
			// Get the chat from the database
			const chat = await Chat.findByPk(chatId);
			if (!chat) {
				throw new Error(`Chat with ID ${chatId} not found`);
			}

			// If the chat already has a thread ID for Claude, return it
			if (chat.claudeThreadId) {
				return chat.claudeThreadId;
			}

			// If the chat doesn't have a thread ID, create a new one
			return await this.createThread(chatId);
		} catch (error) {
			logger.error('Error getting thread ID:', error);
			throw error;
		}
	}

	/**
	 * Get conversation history for a thread
	 * @param threadId ID of the thread (chat ID)
	 * @param limit Maximum number of messages to retrieve
	 * @returns Array of messages formatted for Claude
	 */
	async getConversationHistory(
		threadId: string,
		limit = 20,
	): Promise<ChatCompletionMessageParam[]> {
		try {
			// Get the chat messages from the database (most recent first)
			const messages = await ChatMessage.findAll({
				where: { chatId: threadId },
				order: [['createdAt', 'DESC']],
				limit,
			});

			// Reverse the messages to get them in chronological order
			const chronologicalMessages = [...messages].reverse();

			// Format the messages for Claude
			return chronologicalMessages.map((msg) => ({
				role: msg.isBot ? 'assistant' : 'user',
				content: msg.text,
			}));
		} catch (error) {
			logger.error(
				`Error getting conversation history from thread ${threadId}:`,
				error,
			);
			return [];
		}
	}

	/**
	 * Generate or retrieve fresh client context for a chat
	 * @param chatId ID of the chat
	 * @param clientId ID of the client (optional, will be fetched from chat if not provided)
	 * @param forceRefresh Force a refresh of the context even if cached
	 * @returns The generated client context
	 */
	private async refreshClientContext(
		chatId: string,
		clientId?: string,
		forceRefresh = false,
	): Promise<string> {
		try {
			// If clientId not provided, get it from the chat
			if (!clientId) {
				const chat = await Chat.findByPk(chatId, {
					attributes: ['id', 'clientId', 'settings'],
				});

				if (!chat || !chat.clientId) {
					return '';
				}

				clientId = chat.clientId;
			}

			const cacheKey = `${chatId}-${clientId}`;
			const cachedContext = this.clientContextCache.get(cacheKey);
			const now = Date.now();

			// Return cached context if it's still valid and refresh not forced
			if (
				!forceRefresh &&
				cachedContext &&
				cachedContext.clientId === clientId &&
				now - cachedContext.timestamp < this.CONTEXT_CACHE_TTL
			) {
				logger.debug(`Using cached client context for chat ${chatId}`);
				return cachedContext.context;
			}

			// Generate fresh client context
			logger.info(
				`Generating fresh client context for chat ${chatId}, client ${clientId}`,
			);
			const context =
				await clientContextService.generateClientContextForChat(chatId);

			// Cache the new context
			this.clientContextCache.set(cacheKey, {
				context,
				timestamp: now,
				clientId,
			});

			return context;
		} catch (error) {
			logger.error(
				`Error refreshing client context for chat ${chatId}:`,
				error,
			);
			return '';
		}
	}

	/**
	 * Ensure a thread has all the necessary messages from the chat history
	 * and refresh client context if needed
	 * @param chatId ID of the chat
	 * @param limit Maximum number of messages to sync (default: 20)
	 * @returns The thread ID that was synced
	 */
	async syncThreadWithChatHistory(
		chatId: string,
		limit = 20,
	): Promise<string> {
		try {
			// Get the thread ID for the chat
			const threadId = await this.getThreadId(chatId);

			// Get the chat to check for client context
			const chat = await Chat.findByPk(chatId, {
				attributes: ['id', 'clientId', 'settings'],
			});

			if (!chat) {
				throw new Error(`Chat with ID ${chatId} not found`);
			}

			// If the chat has a client, refresh the client context
			if (chat.clientId && chat.settings?.clientContext?.enabled) {
				await this.refreshClientContext(chatId, chat.clientId, true);
				logger.info(`Refreshed client context for chat ${chatId}`);
			}

			logger.info(`Thread ${threadId} synced for chat ${chatId}`);

			return threadId;
		} catch (error) {
			logger.error('Error syncing thread with chat history:', error);
			throw error;
		}
	}

	/**
	 * Add a message to a thread - for Claude, messages are stored in our DB,
	 * this method exists for compatibility with the previous OpenAI implementation
	 *
	 * @param threadId ID of the thread
	 * @param content Message content
	 * @param role Role of the message sender (user or assistant)
	 * @returns Success status
	 */
	async addMessageToThread(
		threadId: string,
		content: string,
		role: 'user' | 'assistant' = 'user',
	): Promise<boolean> {
		try {
			// For Claude implementation, we store messages in our database
			// This method exists for backward compatibility

			// New: Check for extended thinking patterns in assistant responses
			if (role === 'assistant') {
				// Track if this response likely used extended thinking
				// Look for indicators in the content
				const thinkingIndicators = [
					/I carefully analyzed|thoroughly examined|considered multiple factors/i,
					/Taking a step back to consider|Let me think through this systematically/i,
					/Taking a comprehensive approach/i,
					/Weighing all the factors/i,
					/balance of multiple considerations/i,
				];
				
				const usedExtendedThinking = thinkingIndicators.some(pattern => pattern.test(content));
				
				if (usedExtendedThinking) {
					// Update the extended thinking usage tracking
					const usageInfo = this.extendedThinkingUsage.get(threadId) || {
						count: 0,
						lastUsed: 0,
						queriesUsedFor: [],
					};
					
					usageInfo.count++;
					usageInfo.lastUsed = Date.now();
					
					// To track the query, we'd need the user's last message
					// This would require a separate DB query, so we'll skip for now
					
					this.extendedThinkingUsage.set(threadId, usageInfo);
					
					logger.info(`Thread ${threadId} utilized extended thinking in response`);
				}
			}

			// If it's an assistant message that contains a tool call result,
			// refresh the client context to ensure latest data is used
			if (
				role === 'assistant' &&
				(content.includes("I've updated your") ||
					content.includes('client information') ||
					content.includes('successfully updated'))
			) {
				// Get the chat to find the client ID
				const chat = await Chat.findOne({
					where: { claudeThreadId: threadId },
					attributes: ['id', 'clientId', 'settings'],
				});

				if (chat && chat.clientId) {
					// Force refresh client context after changes
					await this.refreshClientContext(
						chat.id,
						chat.clientId,
						true,
					);
					logger.info(
						`Refreshed client context after assistant update in chat ${chat.id}`,
					);
				}
			}

			logger.debug(
				`Message added to thread ${threadId} with role ${role}`,
			);
			return true;
		} catch (error) {
			logger.error(`Error adding message to thread ${threadId}:`, error);
			throw error;
		}
	}

	/**
	 * Delete a thread - for Claude, we don't have external threads to delete,
	 * but we maintain this method for compatibility with the OpenAI implementation
	 *
	 * @param threadId ID of the thread to delete
	 * @returns Success status
	 */
	async deleteThread(threadId: string): Promise<void> {
		try {
			// For Claude, we don't need to delete anything externally
			// Just update the chat record to remove the thread reference

			// Find chats that use this thread ID (either OpenAI or Claude)
			const chats = await Chat.findAll({
				where: {
					[Op.or]: [
						{ claudeThreadId: threadId },
					],
				},
			});

			// Update each chat to remove the thread ID
			for (const chat of chats) {
				if (chat.claudeThreadId === threadId) {
					chat.claudeThreadId = undefined; // Use null instead of undefined for database fields
				}
				await chat.save();

				// Clear any cached context for this chat
				if (chat.clientId) {
					this.clientContextCache.delete(
						`${chat.id}-${chat.clientId}`,
					);
				}
			}

			// Also remove extended thinking usage tracking
			this.extendedThinkingUsage.delete(threadId);

			logger.info(
				`Thread reference ${threadId} removed from associated chats`,
			);
		} catch (error) {
			logger.error(`Error in deleteThread for ${threadId}:`, error);
			throw error;
		}
	}

	/**
	 * Get client context for a chat formatted for Claude
	 * Also includes tool instructions to encourage parallel tool usage
	 * @param chatId ID of the chat
	 * @returns Client context message or null if not available
	 */
	async getClientContextMessage(
		chatId: string,
	): Promise<ChatCompletionMessageParam | null> {
		try {
			const chat = await Chat.findByPk(chatId);
			if (
				!chat ||
				!chat.clientId ||
				!chat.settings?.clientContext?.enabled
			) {
				return null;
			}

			// Get fresh client context (this will use cache if available)
			const clientContext = await this.refreshClientContext(
				chatId,
				chat.clientId,
			);
			if (!clientContext) {
				return null;
			}

			logger.info(
				`Client context retrieved for chat ${chatId}, Context length: ${clientContext.length} chars`,
			);

			// Return as a system message for Claude with enhanced instructions for parallel tool use
			return {
				role: 'system',
				content: `## Client Information:\n${clientContext}\n\n## SYSTEM REFERENCE DATA:\nCLIENT_ID: "${chat.clientId}"\n\n## CRITICAL TOOL USAGE INSTRUCTIONS:\n\nWhen using the manage_client_information tool, you MUST ALWAYS format your tool call EXACTLY like this example:\n\n\`\`\`json\n{\n  "action": "update_client_details",\n  "clientId": "${chat.clientId}",\n  "clientData": {\n    // other parameters here\n  }\n}\n\`\`\`\n\nThe clientId MUST be "${chat.clientId}" in ALL tool calls.\nDo NOT omit the clientId.\nDo NOT change the clientId.\nDo NOT create a new clientId.\n\n## PARALLEL TOOL USE INSTRUCTIONS:\nWhen appropriate, make multiple tool calls simultaneously rather than sequentially. This is especially important when you need to gather different pieces of information or perform multiple actions that don't depend on each other's results. When making tool calls:\n- Generate all necessary tool calls in a single response\n- Don't wait for one tool's result before deciding to call another\n- Use parallel tool calls when working with different aspects of a request\n\n## Instructions for Using Client Data:\n- Always reference client data when responding to questions about the client's preferences, history, or status\n- If the client's stage is updated, confirm the new stage and explain what it means for their journey\n- When suggesting properties, refer to the client's preferences and budget\n- Mention the client by name when appropriate to personalize responses\n- If updating client information, explicitly confirm what was changed`
			};
		} catch (error) {
			logger.error(
				`Error getting client context for chat ${chatId}:`,
				error,
			);
			return null;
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

			// Force refresh client context
			await this.refreshClientContext(chatId, chat.clientId, true);

			// Make sure client context is enabled in settings
			if (!chat.settings?.clientContext?.enabled) {
				chat.settings = {
					...chat.settings,
					clientContext: {
						enabled: true,
						clientId: chat.clientId,
						contextType: 'standard',
					},
				};
				await chat.save();
			}

			logger.info(`Client context updated for chat ${chatId}`);
			return threadId;
		} catch (error) {
			logger.error(
				`Error updating client context in thread for chat ${chatId}:`,
				error,
			);
			throw error;
		}
	}

	/**
	 * Invalidate client context cache for a specific client
	 * This should be called when client data is updated outside the normal flow
	 *
	 * @param clientId ID of the client whose context should be invalidated
	 */
	invalidateClientContextCache(clientId: string): void {
		// Find and remove all cache entries for this client
		for (const [key, value] of this.clientContextCache.entries()) {
			if (value.clientId === clientId) {
				this.clientContextCache.delete(key);
				logger.debug(
					`Invalidated client context cache for client ${clientId}`,
				);
			}
		}
	}

	/**
	 * Get extended thinking usage statistics for a thread
	 * This can be used to adapt system prompts over time
	 * 
	 * @param threadId The thread ID to check
	 * @returns Extended thinking usage information
	 */
	getExtendedThinkingUsage(threadId: string): {
		used: boolean;
		count: number;
		lastUsed: number;
	} {
		const usageInfo = this.extendedThinkingUsage.get(threadId);
		
		if (!usageInfo) {
			return { used: false, count: 0, lastUsed: 0 };
		}
		
		return {
			used: true,
			count: usageInfo.count,
			lastUsed: usageInfo.lastUsed,
		};
	}
}

export default new ThreadManagerService();