/**
 * @file ThreadManagerService.ts
 * Enterprise-grade conversation thread manager for Claude API
 *
 * Manages conversation history, including tool results and attachment references,
 * optimized for Claude's stateless nature and token limits.
 */

import { Chat } from '../../models/chat.model';
import {
	Message as ChatMessage,
	MessageAttachment,
} from '../../models/message.model'; // Import MessageAttachment
import clientContextService from '../client/clientContextService';
import logger from '../../lib/logger';
import {
	ChatCompletionMessageParam,
	ClaudeToolCall,
	ToolResult,
} from './types'; // Adjust path if needed
import { Op } from 'sequelize';
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler'; // Still needed for NEW messages

// Configuration
const HISTORY_TOKEN_LIMIT = 100000; // Max tokens for history context (adjust based on model and needs)
const CHARACTER_TO_TOKEN_RATIO = 4; // Rough estimate
const MIN_HISTORY_MESSAGES = 5; // Keep at least the last few messages

/**
 * Estimates token count for a string (very basic).
 * Replace with a more accurate tokenizer if available for Claude.
 */
function estimateTokens(text: string): number {
	if (!text) return 0;
	return Math.ceil(text.length / CHARACTER_TO_TOKEN_RATIO);
}

/**
 * Generates a concise placeholder text for an attachment in history.
 */
function formatAttachmentPlaceholder(attachment: MessageAttachment): string {
	const typeLabel = attachment.type || 'file';
	const name = (attachment as any).name || 'unnamed';
	const id = attachment.id;
	// const sizeKB = attachment.size ? Math.round(attachment.size / 1024) : '?';
	// return `[User attached ${typeLabel}: "${name}" (${sizeKB} KB, ID: ${id})]`;
	// Simpler version for fewer tokens:
	return `[User attached ${typeLabel}: "${name}" (ID: ${id})]`;
}

class ThreadManagerService {
	// Cache for client context (existing)
	private clientContextCache: Map<
		string,
		{ context: string; timestamp: number; clientId: string }
	> = new Map();
	private readonly CONTEXT_CACHE_TTL = 5 * 60 * 1000;

	// Extended thinking usage tracking (existing)
	private extendedThinkingUsage: Map<
		string,
		{
			count: number;
			lastUsed: number;
			queriesUsedFor: string[];
		}
	> = new Map();

	// --- Methods like createThread, getThreadId, deleteThread, etc. remain largely the same ---
	// (Make sure they use claudeThreadId correctly if needed, but primary focus is getConversationHistory)

	async createThread(chatId: string): Promise<string> {
		// Existing implementation seems fine - uses chatId as threadId
		try {
			logger.info(
				`Creating/confirming conversation thread for chat ${chatId}`,
			);
			const chat = await Chat.findByPk(chatId);
			if (!chat) throw new Error(`Chat with ID ${chatId} not found`);

			if (!chat.claudeThreadId) {
				chat.claudeThreadId = chatId; // Assign if missing
				await chat.save();
			}

			if (chat.clientId) {
				await this.refreshClientContext(chatId, chat.clientId);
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
			return chat.claudeThreadId;
		} catch (error) {
			logger.error(`Error ensuring thread for chat ${chatId}:`, error);
			throw error;
		}
	}

	async getThreadId(chatId: string): Promise<string> {
		// This can likely just call createThread which ensures it exists
		return this.createThread(chatId);
	}

	/**
	 * Get conversation history for a thread, including tool results and attachment placeholders.
	 * Optimized for Claude API context limits.
	 *
	 * @param threadId ID of the thread (chat ID)
	 * @param maxTokens Max tokens allowed for the history portion of the context.
	 * @returns Array of messages formatted for Claude API.
	 */
	async getConversationHistory(
		threadId: string, // This is the chatId
		maxTokens: number = HISTORY_TOKEN_LIMIT,
	): Promise<ChatCompletionMessageParam[]> {
		const startTime = Date.now();
		let history: ChatCompletionMessageParam[] = [];
		let currentTokenCount = 0;

		try {
			// Fetch messages chronologically (oldest first) to allow easy truncation later
			const messages = await ChatMessage.findAll({
				where: { chatId: threadId },
				order: [['createdAt', 'ASC']],
				// Fetch more initially, then truncate based on tokens
				// limit: limit * 2 // Example: Fetch double the typical turn limit initially
			});

			if (messages.length === 0) {
				return [];
			}

			logger.debug(
				`[ThreadManager:${threadId}] Fetched ${messages.length} raw messages for history.`,
			);

			// Process messages into Claude format
			const claudeMessages: ChatCompletionMessageParam[] = [];
			for (const msg of messages) {
				// Defensive check for malformed messages
				if (!msg || !msg.id) {
					logger.warn(
						`[ThreadManager:${threadId}] Skipping potentially malformed message record.`,
					);
					continue;
				}

				// --- Handle User Message ---
				if (!msg.isBot) {
					const userContent: any[] = [];
					// Add text content
					if (msg.text && msg.text.trim().length > 0) {
						userContent.push({ type: 'text', text: msg.text });
					}

					// Add attachment placeholders
					if (
						Array.isArray(msg.attachments) &&
						msg.attachments.length > 0
					) {
						// Ensure attachments are parsed if stored as string
						let attachments = msg.attachments;
						if (typeof attachments === 'string') {
							try {
								attachments = JSON.parse(attachments);
							} catch (e) {
								attachments = [];
							}
						}

						if (Array.isArray(attachments)) {
							attachments.forEach((att) => {
								if (att && att.id) {
									// Basic validation
									userContent.push({
										type: 'text',
										text: formatAttachmentPlaceholder(
											att as MessageAttachment,
										),
									});
								}
							});
						}
					}

					// Add message only if it has content
					if (userContent.length > 0) {
						claudeMessages.push({
							role: 'user',
							content: userContent,
						});
					} else {
						logger.debug(
							`[ThreadManager:${threadId}] Skipping user message ${msg.id} with no text or attachments.`,
						);
					}
				}
				// --- Handle Assistant Message ---
				else {
					// isBot == true
					const assistantContent: any[] = [];
					// Add text content
					if (msg.text && msg.text.trim().length > 0) {
						assistantContent.push({ type: 'text', text: msg.text });
					}

					// Add tool *use* blocks
					let toolCalls: ClaudeToolCall[] = [];
					if (
						Array.isArray(msg.toolCalls) &&
						msg.toolCalls.length > 0
					) {
						// Ensure toolCalls are parsed if stored as string
						let rawCalls = msg.toolCalls;
						if (typeof rawCalls === 'string') {
							try {
								rawCalls = JSON.parse(rawCalls);
							} catch (e) {
								rawCalls = [];
							}
						}
						if (Array.isArray(rawCalls)) {
							toolCalls = rawCalls.filter(
								(tc) => tc && tc.id && tc.name && tc.input,
							) as ClaudeToolCall[]; // Validate basic structure
							toolCalls.forEach((call) => {
								assistantContent.push({
									type: 'tool_use',
									id: call.id,
									name: call.name,
									input: call.input,
								});
							});
						}
					}

					// Add assistant message only if it has text or tool calls
					if (assistantContent.length > 0) {
						claudeMessages.push({
							role: 'assistant',
							content: assistantContent,
						});
					} else {
						logger.debug(
							`[ThreadManager:${threadId}] Skipping assistant message ${msg.id} with no text or tool calls.`,
						);
						// Continue to check for tool results even if assistant message itself was skipped
					}

					// --- Add *Synthetic* User Message with Tool Results ---
					// Check if *this assistant message* contained tool calls AND has results stored
					let toolResults: ToolResult[] = [];
					if (
						toolCalls.length > 0 &&
						Array.isArray(msg.toolResults) &&
						msg.toolResults.length > 0
					) {
						// Ensure toolResults are parsed if stored as string
						let rawResults = msg.toolResults;
						if (typeof rawResults === 'string') {
							try {
								rawResults = JSON.parse(rawResults);
							} catch (e) {
								rawResults = [];
							}
						}

						if (Array.isArray(rawResults)) {
							// Map raw results to the ToolResult structure, ensuring output is stringified
							toolResults = rawResults
								.map((res) => ({
									tool_call_id:
										res.tool_call_id || res.tool_use_id, // Handle potential key variations
									output:
										typeof res.output === 'string'
											? res.output
											: JSON.stringify(res.output), // Ensure string output
									// Include is_error if available
									...(res.is_error !== undefined && {
										is_error: Boolean(res.is_error),
									}),
								}))
								.filter(
									(tr) =>
										tr.tool_call_id &&
										tr.output !== undefined,
								) as ToolResult[]; // Validate

							if (toolResults.length > 0) {
								const toolResultContent = toolResults.map(
									(result) => ({
										type: 'tool_result' as const, // Use const assertion
										tool_use_id: result.tool_call_id,
										content: result.output, // Should already be stringified JSON or simple string
										...(result.is_error && {
											is_error: true,
										}), // Add is_error flag if true
									}),
								);

								// Add the synthetic user message containing results
								claudeMessages.push({
									role: 'user',
									content: toolResultContent,
								});
							}
						}
					} else if (toolCalls.length > 0) {
						// Log if assistant had tool calls but no results were found on the record
						logger.warn(
							`[ThreadManager:${threadId}] Assistant message ${msg.id} had ${toolCalls.length} tool calls but no corresponding toolResults found.`,
						);
					}
				}
			}

			// --- Token Counting and Truncation ---
			let finalHistory: ChatCompletionMessageParam[] = [];
			let estimatedTokens = 0;

			// Iterate backwards through the processed Claude messages
			for (let i = claudeMessages.length - 1; i >= 0; i--) {
				const message = claudeMessages[i];
				let messageTokens = 0;

				// Estimate tokens for the message content
				if (Array.isArray(message.content)) {
					message.content.forEach((block) => {
						if (block.type === 'text') {
							messageTokens += estimateTokens(block.text);
						} else if (block.type === 'tool_use') {
							messageTokens += estimateTokens(
								JSON.stringify(block.input),
							); // Estimate based on input size
							messageTokens += 10; // Base cost for tool use block structure
						} else if (block.type === 'tool_result') {
							// Content can be large stringified JSON
							messageTokens += estimateTokens(
								String(block.content),
							); // Estimate based on result size
							messageTokens += 10; // Base cost for tool result block structure
						}
					});
				} else if (typeof message.content === 'string') {
					// Should ideally always be array now
					messageTokens += estimateTokens(message.content);
				}

				// Add message if it fits within the budget
				if (
					estimatedTokens + messageTokens <= maxTokens ||
					finalHistory.length < MIN_HISTORY_MESSAGES
				) {
					finalHistory.unshift(message); // Add to the beginning to maintain order
					estimatedTokens += messageTokens;
				} else {
					// Stop adding messages once limit is reached (respecting MIN_HISTORY_MESSAGES)
					logger.debug(
						`[ThreadManager:${threadId}] Token limit reached (${estimatedTokens} tokens). Truncating history before message index ${i}.`,
					);
					break;
				}
			}

			history = finalHistory; // Assign the truncated history
		} catch (error) {
			logger.error(
				`[ThreadManager:${threadId}] Error getting conversation history:`,
				error,
			);
			return []; // Return empty array on error
		}

		const duration = Date.now() - startTime;
		logger.info(
			`[ThreadManager:${threadId}] Constructed history with ${history.length} messages (~${currentTokenCount} tokens) in ${duration}ms.`,
		);
		return history;
	}

	// --- refreshClientContext, getClientContextMessage, addMessageToThread etc. ---
	// Keep existing implementations, ensuring they use the correct patterns for Claude context/system prompts

	private async refreshClientContext(
		chatId: string,
		clientId?: string,
		forceRefresh = false,
	): Promise<string> {
		// Existing implementation looks okay
		try {
			if (!clientId) {
				const chat = await Chat.findByPk(chatId, {
					attributes: ['id', 'clientId', 'settings'],
				});
				if (!chat || !chat.clientId) return '';
				clientId = chat.clientId;
			}

			const cacheKey = `${chatId}-${clientId}`;
			const cachedContext = this.clientContextCache.get(cacheKey);
			const now = Date.now();

			if (
				!forceRefresh &&
				cachedContext &&
				cachedContext.clientId === clientId &&
				now - cachedContext.timestamp < this.CONTEXT_CACHE_TTL
			) {
				logger.debug(`Using cached client context for chat ${chatId}`);
				return cachedContext.context;
			}

			logger.info(
				`Generating fresh client context for chat ${chatId}, client ${clientId}`,
			);
			const context =
				await clientContextService.generateClientContextForChat(chatId);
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

	async syncThreadWithChatHistory(
		chatId: string,
		limit = 20,
	): Promise<string> {
		// Existing implementation looks okay - mainly refreshes context cache
		try {
			const threadId = await this.getThreadId(chatId); // Ensures threadId exists
			const chat = await Chat.findByPk(chatId, {
				attributes: ['id', 'clientId', 'settings'],
			});
			if (!chat) throw new Error(`Chat with ID ${chatId} not found`);

			if (chat.clientId && chat.settings?.clientContext?.enabled) {
				await this.refreshClientContext(chatId, chat.clientId, true); // Force refresh on sync
				logger.info(
					`Refreshed client context during sync for chat ${chatId}`,
				);
			}
			logger.info(
				`Thread ${threadId} synced (context refreshed) for chat ${chatId}`,
			);
			return threadId;
		} catch (error) {
			logger.error(`Error syncing thread for chat ${chatId}:`, error);
			throw error;
		}
	}

	async addMessageToThread(
		threadId: string,
		content: string,
		role: 'user' | 'assistant' = 'user',
	): Promise<boolean> {
		// Keep existing implementation for logging/compatibility and extended thinking tracking
		try {
			if (role === 'assistant') {
				const thinkingIndicators = [
					/I carefully analyzed|thoroughly examined|considered multiple factors/i,
					/Taking a step back|systematically/i,
					/comprehensive approach/i,
					/Weighing all factors/i,
				];
				const usedExtendedThinking = thinkingIndicators.some(
					(pattern) => pattern.test(content),
				);
				if (usedExtendedThinking) {
					const usageInfo = this.extendedThinkingUsage.get(
						threadId,
					) || { count: 0, lastUsed: 0, queriesUsedFor: [] };
					usageInfo.count++;
					usageInfo.lastUsed = Date.now();
					this.extendedThinkingUsage.set(threadId, usageInfo);
					logger.info(
						`Thread ${threadId} potentially utilized extended thinking in response (logged).`,
					);
				}
			}
			// Potential context refresh trigger (existing logic)
			if (
				role === 'assistant' &&
				(content.includes("I've updated your") ||
					content.includes('client information'))
			) {
				const chat = await Chat.findOne({
					where: { claudeThreadId: threadId },
					attributes: ['id', 'clientId', 'settings'],
				});
				if (chat && chat.clientId) {
					await this.refreshClientContext(
						chat.id,
						chat.clientId,
						true,
					);
					logger.info(
						`Refreshed client context after potential assistant update in chat ${chat.id}`,
					);
				}
			}
			logger.debug(
				`Message content noted for thread ${threadId} with role ${role} (not directly added to Claude state).`,
			);
			return true;
		} catch (error) {
			logger.error(
				`Error logging message for thread ${threadId}:`,
				error,
			);
			throw error; // Rethrow or return false? Rethrow seems better.
		}
	}

	async deleteThread(threadId: string): Promise<void> {
		// Existing implementation seems fine
		try {
			const chats = await Chat.findAll({
				where: { [Op.or]: [{ claudeThreadId: threadId }] },
			});
			for (const chat of chats) {
				if (chat.claudeThreadId === threadId) {
					chat.claudeThreadId = undefined;
				} // Use null/undefined per DB schema
				await chat.save();
				if (chat.clientId) {
					this.clientContextCache.delete(
						`${chat.id}-${chat.clientId}`,
					);
				}
			}
			this.extendedThinkingUsage.delete(threadId);
			logger.info(
				`Thread reference ${threadId} removed from associated chats and caches.`,
			);
		} catch (error) {
			logger.error(`Error in deleteThread for ${threadId}:`, error);
			throw error;
		}
	}

	async getClientContextMessage(
		chatId: string,
	): Promise<ChatCompletionMessageParam | null> {
		// This method provides context intended for the SYSTEM PROMPT.
		// The assistantService should call this and merge its content into the system prompt.
		// It should NOT return a message intended for the main messages array.
		// Returning null if no context, or the raw context string to be merged elsewhere.
		try {
			const chat = await Chat.findByPk(chatId);
			if (
				!chat ||
				!chat.clientId ||
				!chat.settings?.clientContext?.enabled
			) {
				return null; // No context to provide
			}
			const clientContext = await this.refreshClientContext(
				chatId,
				chat.clientId,
			);
			if (!clientContext) {
				return null;
			}
			logger.info(
				`Client context string retrieved for chat ${chatId} (for system prompt usage). Length: ${clientContext.length}`,
			);

			// Return the context string directly - assistantService will merge it
			// OR return a structured object if assistantService expects that
			// For now, let's return null because the previous implementation returned a message
			// object formatted for the 'messages' array, which is incorrect for system context.
			// AssistantService needs to be updated to call refreshClientContext directly or handle a string return here.
			// Let's return null to signal it shouldn't be added to the messages array.
			// return { role: 'system', content: `## Client Info...` }; // OLD/INCORRECT for message array
			return null; // Correct approach: Context handled by system prompt in assistantService
		} catch (error) {
			logger.error(
				`Error getting client context content for chat ${chatId}:`,
				error,
			);
			return null;
		}
	}

	async updateClientContextInThread(chatId: string): Promise<string> {
		// Existing implementation looks okay - forces a cache refresh
		try {
			const threadId = await this.getThreadId(chatId);
			const chat = await Chat.findByPk(chatId);
			if (!chat || !chat.clientId) return threadId;

			await this.refreshClientContext(chatId, chat.clientId, true); // Force refresh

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
			logger.info(
				`Client context updated (cache refreshed) for chat ${chatId}`,
			);
			return threadId;
		} catch (error) {
			logger.error(
				`Error updating client context in thread for chat ${chatId}:`,
				error,
			);
			throw error;
		}
	}

	invalidateClientContextCache(clientId: string): void {
		// Existing implementation looks okay
		for (const [key, value] of this.clientContextCache.entries()) {
			if (value.clientId === clientId) {
				this.clientContextCache.delete(key);
				logger.debug(
					`Invalidated client context cache for client ${clientId} (Key: ${key})`,
				);
			}
		}
	}

	getExtendedThinkingUsage(threadId: string): {
		used: boolean;
		count: number;
		lastUsed: number;
	} {
		// Existing implementation looks okay
		const usageInfo = this.extendedThinkingUsage.get(threadId);
		if (!usageInfo) return { used: false, count: 0, lastUsed: 0 };
		return {
			used: true,
			count: usageInfo.count,
			lastUsed: usageInfo.lastUsed,
		};
	}
}

export default new ThreadManagerService();
