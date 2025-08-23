import { Chat } from '../../../models/chat.model';
import {
	Message as ChatMessage,
	MessageAttachment,
} from '../../../models/message.model';
import clientContextService from '../../client/clientContextService';
import logger from '../../../lib/logger';
import {
	ChatCompletionMessageParam,
	ClaudeToolCall,
	ContentBlock, // Use the correct ContentBlock union type from your types.ts
	ToolResult,
} from '../types';
import { Op } from 'sequelize';
import { v4 as uuidv4 } from 'uuid';
import Anthropic from '@anthropic-ai/sdk'; // Import Anthropic for MessageParam types
import { Message as MessageModel } from '../../../models/message.model';
import { sequelize } from '../../../config/database';

// Configuration (ensure these are defined or imported)
// const HISTORY_TOKEN_LIMIT = 100000; Previously used now updated.
const CHARACTER_TO_TOKEN_RATIO = 4;
const HISTORY_TOKEN_LIMIT = 8000; // Or 10000, 12000 etc. A much smaller, more reasonable number.
const MIN_HISTORY_MESSAGES = 6; // Maybe keep a few more recent turns for flow

function estimateTokens(text: string): number {
	if (!text) return 0;
	return Math.ceil(text.length / CHARACTER_TO_TOKEN_RATIO);
}

function formatAttachmentPlaceholder(attachment: MessageAttachment): string {
	const typeLabel = attachment.type || 'file';
	const name = (attachment as any).name || 'unnamed';
	// Don't show attachment ID - it confuses Claude and causes tool call errors with non-UUID identifiers
	return `[User attached ${typeLabel}: "${name}"]`;
}

class ThreadManagerService {
	// ... (other class properties and methods as before) ...

	private clientContextCache = new Map<
		string,
		{ context: string; timestamp: number; clientId: string }
	>();
	private readonly CONTEXT_CACHE_TTL = 5 * 60 * 1000;

	private extendedThinkingUsage = new Map<
		string,
		{
			count: number;
			lastUsed: number;
			queriesUsedFor: string[];
		}
	>();

	async createThread(chatId: string): Promise<string> {
		try {
			logger.info(
				`Creating/confirming conversation thread for chat ${chatId}`,
			);
			const chat = await Chat.findByPk(chatId);
			if (!chat) throw new Error(`Chat with ID ${chatId} not found`);

			if (!chat.claudeThreadId) {
				chat.claudeThreadId = chatId;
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
		return this.createThread(chatId);
	}
	/**
	 * Get conversation history for a thread, including tool results and attachment placeholders.
	 * Optimized for Claude API context limits and structural requirements.
	 *
	 * @param threadId ID of the thread (chat ID)
	 * @param maxTokens Max tokens allowed for the history portion of the context.
	 * @returns Array of messages formatted for Claude API.
	 */
	async getConversationHistory(
		threadId: string, // This is the chatId
		maxTokens: number = HISTORY_TOKEN_LIMIT,
	): Promise<Anthropic.Messages.MessageParam[]> { // Use Anthropic's MessageParam type
		const startTime = Date.now();
		logger.info(
			`[ThreadManager:${threadId}] Initiating conversation history retrieval. Max tokens: ${maxTokens}`,
		);

		try {
			const messages = await ChatMessage.findAll({
				where: { chatId: threadId },
				order: [[sequelize.col('created_at'), 'ASC']],
			});

			if (messages.length === 0) {
				logger.info(
					`[ThreadManager:${threadId}] No messages found for this chat.`,
				);
				return [];
			}

			logger.debug(
				`[ThreadManager:${threadId}] Fetched ${messages.length} raw messages. Processing into Claude format.`,
			);

			const claudeMessages: Anthropic.Messages.MessageParam[] = [];
			for (const dbMessage of messages) {
				if (!dbMessage || !dbMessage.id) {
					logger.warn(
						`[ThreadManager:${threadId}] Skipping malformed message record: ${JSON.stringify(dbMessage)}`,
					);
					continue;
				}

				// --- Handle User Message ---
				if (!dbMessage.isBot) {
					const userContentBlocks: Anthropic.Messages.TextBlockParam[] = []; // Specifically TextBlockParam for user text/placeholders
					if (dbMessage.text && dbMessage.text.trim().length > 0) {
						userContentBlocks.push({
							type: 'text',
							text: dbMessage.text,
						});
					}

					let parsedAttachments = dbMessage.attachments;
					if (typeof parsedAttachments === 'string') {
						try {
							parsedAttachments = JSON.parse(parsedAttachments);
						} catch (e) {
							logger.warn(
								`[ThreadManager:${threadId}] Message ${dbMessage.id}: Failed to parse attachments JSON: ${dbMessage.attachments}. Error: ${e}`,
							);
							parsedAttachments = [];
						}
					}

					if (
						Array.isArray(parsedAttachments) &&
						parsedAttachments.length > 0
					) {
						parsedAttachments.forEach((att) => {
							if (att && att.id && att.type) {
								userContentBlocks.push({
									type: 'text',
									text: formatAttachmentPlaceholder(
										att as MessageAttachment,
									),
								});
							}
						});
					}

					if (userContentBlocks.length > 0) {
						claudeMessages.push({
							role: 'user',
							content: userContentBlocks,
						});
					} else {
						logger.debug(
							`[ThreadManager:${threadId}] User message ${dbMessage.id} skipped (no text/valid attachments).`,
						);
					}
				}
				// --- Handle Assistant Message ---
				else {
					// dbMessage.isBot === true
					const assistantContentBlocks: ContentBlock[] = []; // General content blocks for assistant

					// ** FIX START: Correctly handle assistant's text content **
					if (dbMessage.text && dbMessage.text.trim().length > 0) {
						assistantContentBlocks.push({
							type: 'text', // This should be a 'text' block
							text: dbMessage.text,
						});
					}
					// ** FIX END **

					// Inject redacted thinking marker if encrypted thinking exists (for GPT-5 continuity)
					try {
						if ((dbMessage as any).hasEncryptedThinking && (dbMessage as any).thinkingSignature) {
							assistantContentBlocks.push({
								type: 'redacted_thinking',
								redacted_thinking: '[Encrypted reasoning]',
								signature: (dbMessage as any).thinkingSignature,
							} as any);
						}
					} catch {}

					let parsedDbToolCalls: ClaudeToolCall[] = []; // Renamed to avoid confusion with API type
					if (
						Array.isArray(dbMessage.toolCalls) &&
						dbMessage.toolCalls.length > 0
					) {
						parsedDbToolCalls = (
							dbMessage.toolCalls as any[]
						).filter(
							(tc): tc is ClaudeToolCall =>
								tc &&
								typeof tc.id === 'string' &&
								typeof tc.name === 'string' &&
								// Ensure tc.input is an object. If it's a string (like from the previous error), log and skip or try to parse.
								// For now, we'll assume it *should* be an object.
								// If it's sometimes a string representing JSON, it needs parsing here too.
								typeof tc.input === 'object' && tc.input !== null,
						);

						parsedDbToolCalls.forEach((call) => {
							assistantContentBlocks.push({ // This is correct for actual tool_use blocks
								type: 'tool_use',
								id: call.id,
								name: call.name,
								input: call.input, // This MUST be an object (dictionary)
							});
						});
					}

					if (assistantContentBlocks.length > 0) {
						claudeMessages.push({
							role: 'assistant',
							content: assistantContentBlocks,
						});
						
						// Debug logging for tool_use blocks
						const toolUseBlocks = assistantContentBlocks.filter(block => block.type === 'tool_use');
						if (toolUseBlocks.length > 0) {
							logger.debug(
								`[ThreadManager:${threadId}] Added assistant message ${dbMessage.id} with ${toolUseBlocks.length} tool_use blocks: ${toolUseBlocks.map(b => (b as any).id).join(', ')}`,
							);
						}
					} else {
						logger.debug(
							`[ThreadManager:${threadId}] Assistant message ${dbMessage.id} skipped (no text/valid tool_use).`,
						);
					}

					// --- MANDATORY: Add User Message with Tool Results if Assistant Used Tools ---
					// CRITICAL FIX: Only add tool_result blocks if the assistant message was actually added to claudeMessages
					const assistantMessageWasAdded = assistantContentBlocks.length > 0;
					if (parsedDbToolCalls.length > 0 && assistantMessageWasAdded) { // Check that assistant message exists in final output
						const toolResultsContentBlocks: Anthropic.Messages.ToolResultBlockParam[] = [];
						let parsedDbToolResults: ToolResult[] = [];

						if (
							Array.isArray(dbMessage.toolResults) &&
							dbMessage.toolResults.length > 0
						) {
							parsedDbToolResults = (
								dbMessage.toolResults as any[]
							).filter(
								(tr): tr is ToolResult =>
									tr &&
									typeof tr.tool_call_id === 'string' &&
									tr.output !== undefined,
							);

							parsedDbToolResults = parsedDbToolResults.map(
								(tr) => ({
									...tr,
									output:
										typeof tr.output === 'string'
											? tr.output
											: JSON.stringify(tr.output), // Ensure output is a string
								}),
							);
						}

						// Validate that we only add tool_result blocks for tool_use blocks that were actually added
						const addedToolUseIds = new Set(parsedDbToolCalls.map(tc => tc.id));

						parsedDbToolCalls.forEach((toolCall) => {
							const matchingResult = parsedDbToolResults.find(
								(res) => res.tool_call_id === toolCall.id,
							);

							if (matchingResult) {
								// Only add tool_result if the corresponding tool_use was added
								if (addedToolUseIds.has(toolCall.id)) {
									toolResultsContentBlocks.push({
										type: 'tool_result',
										tool_use_id: toolCall.id, // Use the tool_use block's id, not the result's tool_call_id
										content: matchingResult.output,
										is_error:
											matchingResult.is_error === true,
									});
								} else {
									logger.warn(
										`[ThreadManager:${threadId}] Skipping tool_result for ${toolCall.id} because corresponding tool_use was not added`,
									);
								}
							} else {
								logger.warn(
									`[ThreadManager:${threadId}] Assistant message ${dbMessage.id}: Tool call '${toolCall.name}' (ID: ${toolCall.id}) has no matching toolResult. Generating error result for API compliance.`,
								);
								// Only add error result if the corresponding tool_use was added
								if (addedToolUseIds.has(toolCall.id)) {
									toolResultsContentBlocks.push({
										type: 'tool_result',
										tool_use_id: toolCall.id,
										content: JSON.stringify({ // Content should be a string or specific blocks
											success: false,
											error: `Tool execution result for '${toolCall.name}' (ID: ${toolCall.id}) was not found or an error occurred during previous processing.`,
											details:
												'The system could not retrieve the outcome of this tool operation due to an earlier interruption or data inconsistency.',
										}),
										is_error: true,
									});
								}
							}
						});

						if (toolResultsContentBlocks.length > 0) {
							claudeMessages.push({
								role: 'user',
								content: toolResultsContentBlocks,
							});
							
							// Debug logging for tool_result blocks
							logger.debug(
								`[ThreadManager:${threadId}] Added user message with ${toolResultsContentBlocks.length} tool_result blocks: ${toolResultsContentBlocks.map(b => b.tool_use_id).join(', ')}`,
							);
						} else {
							logger.error(
								`[ThreadManager:${threadId}] CRITICAL: Assistant message ${dbMessage.id} had tool_calls but no tool_result blocks were generated. This indicates a logic flaw.`,
							);
						}
					} else if (parsedDbToolCalls.length > 0 && !assistantMessageWasAdded) {
						// CRITICAL FIX: Assistant message was not added but has tool calls - this prevents orphaned tool_result blocks
						logger.error(
							`[ThreadManager:${threadId}] CRITICAL: Assistant message ${dbMessage.id} has tool_calls but was not added to conversation history. Skipping tool_result blocks to prevent API validation errors. Tool IDs: ${parsedDbToolCalls.map(tc => tc.id).join(', ')}`,
						);
					}
				}
			}

			// --- Validate tool_use/tool_result pairing before token counting ---
			// CRITICAL FIX: Use validated messages to ensure no invalid tool_result blocks reach Claude API
			const validatedClaudeMessages = this.validateToolUsePairing(claudeMessages, threadId);

			// --- Token Counting and Truncation ---
			const finalHistory: Anthropic.Messages.MessageParam[] = [];
			let currentTokenCount = 0;

			for (let i = validatedClaudeMessages.length - 1; i >= 0; i--) {
				const message = validatedClaudeMessages[i];
				let messageTokens = 0;

				if (Array.isArray(message.content)) {
					message.content.forEach((block) => {
                        // Using Anthropic's ContentBlock types here
						if (block.type === 'text') {
							messageTokens += estimateTokens(block.text);
						} else if (block.type === 'tool_use') {
							messageTokens += estimateTokens(JSON.stringify(block.input));
							messageTokens += 20; 
						} else if (block.type === 'tool_result') {
                            // Content for tool_result can be string or array of TextBlock/ImageBlock
                            if (typeof block.content === 'string') {
                                messageTokens += estimateTokens(block.content);
                            } else if (Array.isArray(block.content)) {
                                block.content.forEach(subBlock => {
                                    if(subBlock.type === 'text') messageTokens += estimateTokens(subBlock.text);
                                    // Add estimation for image blocks if you use them
                                });
                            }
							messageTokens += 20; 
						}
					});
				} else if (typeof message.content === 'string') {
					messageTokens += estimateTokens(message.content);
				}

				if (
					currentTokenCount + messageTokens <= maxTokens ||
					finalHistory.length < MIN_HISTORY_MESSAGES
				) {
					finalHistory.unshift(message);
					currentTokenCount += messageTokens;
				} else {
					logger.debug(
						`[ThreadManager:${threadId}] Token limit (${maxTokens}) reached. Current token count: ${currentTokenCount}. Truncating history before message at original index ${i}.`,
					);
					break;
				}
			}

			const duration = Date.now() - startTime;
			logger.info(
				`[ThreadManager:${threadId}] Constructed history with ${finalHistory.length} Claude messages (~${currentTokenCount} tokens) in ${duration}ms.`,
			);
			return finalHistory;
		} catch (error) {
			logger.error(
				`[ThreadManager:${threadId}] Critical error during conversation history retrieval:`,
				error,
			);
			return [];
		}
	}


	// --- Other methods (refreshClientContext, syncThreadWithChatHistory, etc.) ---
	private async refreshClientContext(
		chatId: string,
		clientId?: string,
		forceRefresh = false,
	): Promise<string> {
		try {
			if (!clientId) {
				const chat = await Chat.findByPk(chatId, {
					attributes: ['id', 'clientId', 'settings'],
				});
				if (!chat || !chat.clientId) {
					logger.debug(
						`[ThreadManager:${chatId}] No client ID associated with chat. Cannot refresh context.`,
					);
					return '';
				}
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
				logger.debug(
					`[ThreadManager:${chatId}] Using cached client context for client ${clientId}.`,
				);
				return cachedContext.context;
			}

			logger.info(
				`[ThreadManager:${chatId}] Generating fresh client context for client ${clientId}. Force refresh: ${forceRefresh}.`,
			);
			const context =
				await clientContextService.generateClientContextForChat(chatId);
			this.clientContextCache.set(cacheKey, {
				context,
				timestamp: now,
				clientId,
			});
			logger.debug(
				`[ThreadManager:${chatId}] Client context for ${clientId} refreshed and cached. Length: ${context.length}`,
			);
			return context;
		} catch (error) {
			logger.error(
				`[ThreadManager:${chatId}] Error refreshing client context for client ${clientId}:`,
				error,
			);
			return '';
		}
	}

	async syncThreadWithChatHistory(
		chatId: string,
		limit = 20, // This limit is not directly used in this Claude implementation
	): Promise<string> {
		try {
			const threadId = await this.getThreadId(chatId); // Ensures thread (Chat record) exists
			const chat = await Chat.findByPk(chatId, {
				attributes: ['id', 'clientId', 'settings'],
			});
			if (!chat) throw new Error(`Chat with ID ${chatId} not found`);

			if (chat.clientId && chat.settings?.clientContext?.enabled) {
				await this.refreshClientContext(chatId, chat.clientId, true);
				logger.info(
					`[ThreadManager:${chatId}] Refreshed client context during sync for chat.`,
				);
			}
			logger.info(
				`[ThreadManager:${chatId}] Thread ${threadId} (chat record) synced. Context cache refreshed if applicable.`,
			);
			return threadId;
		} catch (error) {
			logger.error(
				`[ThreadManager:${chatId}] Error syncing thread:`,
				error,
			);
			throw error;
		}
	}

	async addMessageToThread(
		threadId: string, // chatId
		content: string,
		role: 'user' | 'assistant' = 'user',
	): Promise<boolean> {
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
						`[ThreadManager:${threadId}] Assistant response suggests potential extended thinking usage (logged).`,
					);
				}
			}

			if (
				role === 'assistant' &&
				(content.includes("I've updated your") ||
					content.includes('client information'))
			) {
				const chat = await Chat.findByPk(threadId, {
					attributes: ['id', 'clientId', 'settings'],
				});
				if (chat && chat.clientId) {
					await this.refreshClientContext(
						chat.id,
						chat.clientId,
						true,
					); 
					logger.info(
						`[ThreadManager:${threadId}] Refreshed client context due to potential assistant update to client info.`,
					);
				}
			}
			logger.debug(
				`[ThreadManager:${threadId}] Message content noted for role ${role} (not directly added to Claude state via this method).`,
			);
			return true;
		} catch (error) {
			logger.error(
				`[ThreadManager:${threadId}] Error in addMessageToThread (logging/tracking):`,
				error,
			);
			return false;
		}
	}

	async deleteThread(threadId: string): Promise<void> {
		try {
			const chat = await Chat.findByPk(threadId);
			if (chat) {
				if (chat.claudeThreadId) { 
					chat.claudeThreadId = undefined; 
					await chat.save();
				}
				if (chat.clientId) {
					this.clientContextCache.delete(
						`${chat.id}-${chat.clientId}`,
					);
				}
			}
			this.extendedThinkingUsage.delete(threadId);
			logger.info(
				`[ThreadManager:${threadId}] Thread context (Claude-specific ID, client context cache, thinking usage) cleared for chat.`,
			);
		} catch (error) {
			logger.error(
				`[ThreadManager:${threadId}] Error deleting/clearing thread context:`,
				error,
			);
			throw error;
		}
	}

	async getClientContextMessage(
		chatId: string,
	): Promise<Anthropic.Messages.MessageParam | null> { // Use Anthropic's MessageParam type
		try {
			const chat = await Chat.findByPk(chatId, {
				attributes: ['id', 'clientId', 'settings'],
			});
			if (
				!chat ||
				!chat.clientId ||
				!chat.settings?.clientContext?.enabled
			) {
				logger.debug(
					`[ThreadManager:${chatId}] Client context not enabled or client ID missing.`,
				);
				return null;
			}
			await this.refreshClientContext(chatId, chat.clientId);
			logger.info(
				`[ThreadManager:${chatId}] Client context cache refreshed (if necessary). System prompt should source this.`,
			);
			return null;
		} catch (error) {
			logger.error(
				`[ThreadManager:${chatId}] Error checking/refreshing client context state:`,
				error,
			);
			return null;
		}
	}

	async updateClientContextInThread(chatId: string): Promise<string> {
		try {
			const threadId = await this.getThreadId(chatId); 
			const chat = await Chat.findByPk(chatId, {
				attributes: ['id', 'clientId', 'settings'],
			});
			if (!chat)
				throw new Error(
					`Chat with ID ${chatId} not found during context update.`,
				);

			if (chat.clientId) {
				await this.refreshClientContext(chatId, chat.clientId, true); 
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
					`[ThreadManager:${chatId}] Client context explicitly updated (cache refreshed).`,
				);
			} else {
				logger.warn(
					`[ThreadManager:${chatId}] Attempted to update client context, but no client ID is associated with this chat.`,
				);
			}
			return threadId;
		} catch (error) {
			logger.error(
				`[ThreadManager:${chatId}] Error updating client context in thread:`,
				error,
			);
			throw error;
		}
	}

	invalidateClientContextCache(clientId: string): void {
		let invalidatedCount = 0;
		for (const [key, value] of this.clientContextCache.entries()) {
			if (value.clientId === clientId) {
				this.clientContextCache.delete(key);
				invalidatedCount++;
				logger.debug(
					`[ThreadManager] Invalidated client context cache for client ${clientId} (Key: ${key})`,
				);
			}
		}
		if (invalidatedCount > 0) {
			logger.info(
				`[ThreadManager] Invalidated ${invalidatedCount} cache entries for client ${clientId}.`,
			);
		}
	}

	getExtendedThinkingUsage(threadId: string): {
		used: boolean;
		count: number;
		lastUsed: number;
	} {
		const usageInfo = this.extendedThinkingUsage.get(threadId);
		if (!usageInfo) return { used: false, count: 0, lastUsed: 0 };
		return {
			used: true,
			count: usageInfo.count,
			lastUsed: usageInfo.lastUsed,
		};
	}

	/**
	 * Validate that every tool_result has a corresponding tool_use in the previous message
	 */
	private validateToolUsePairing(messages: Anthropic.Messages.MessageParam[], threadId: string): Anthropic.Messages.MessageParam[] {
		const validatedMessages: Anthropic.Messages.MessageParam[] = [];
		let hasErrors = false;

		for (let i = 0; i < messages.length; i++) {
			const message = messages[i];
			
			if (message.role === 'user' && Array.isArray(message.content)) {
				const toolResultBlocks = message.content.filter(block => block.type === 'tool_result');
				
				if (toolResultBlocks.length > 0) {
					// Check if previous message is assistant with tool_use blocks
					const prevMessage = i > 0 ? messages[i - 1] : null;
					
					if (!prevMessage || prevMessage.role !== 'assistant' || !Array.isArray(prevMessage.content)) {
						logger.error(
							`[ThreadManager:${threadId}] CRITICAL VALIDATION ERROR: Found tool_result blocks without preceding assistant message at index ${i}. REMOVING THIS MESSAGE to prevent API error.`,
						);
						hasErrors = true;
						continue; // Skip this invalid message entirely
					}
					
					const toolUseBlocks = prevMessage.content.filter(block => block.type === 'tool_use');
					const toolUseIds = new Set(toolUseBlocks.map(block => (block as any).id));
					
					// Filter out invalid tool_result blocks
					const validToolResultBlocks = [];
					for (const toolResult of toolResultBlocks) {
						const toolResultBlock = toolResult as any;
						if (!toolUseIds.has(toolResultBlock.tool_use_id)) {
							logger.error(
								`[ThreadManager:${threadId}] VALIDATION ERROR: tool_result with tool_use_id '${toolResultBlock.tool_use_id}' has no corresponding tool_use block in previous message. Available tool_use IDs: ${Array.from(toolUseIds).join(', ')}. REMOVING this tool_result block.`,
							);
							hasErrors = true;
						} else {
							validToolResultBlocks.push(toolResult);
						}
					}
					
					// Only add the message if it has valid tool_result blocks
					if (validToolResultBlocks.length > 0) {
						const nonToolResultBlocks = message.content.filter(block => block.type !== 'tool_result');
						validatedMessages.push({
							...message,
							content: [...nonToolResultBlocks, ...validToolResultBlocks]
						});
					} else if (message.content.some(block => block.type !== 'tool_result')) {
						// Keep the message if it has non-tool_result content
						const nonToolResultBlocks = message.content.filter(block => block.type !== 'tool_result');
						validatedMessages.push({
							...message,
							content: nonToolResultBlocks
						});
					}
					// If message only had invalid tool_result blocks, it gets removed entirely
				} else {
					// Normal user message without tool results
					validatedMessages.push(message);
				}
			} else {
				// Assistant message or user message without array content
				validatedMessages.push(message);
			}
		}

		if (hasErrors) {
			logger.error(
				`[ThreadManager:${threadId}] Conversation history had tool_use/tool_result pairing errors. Original: ${messages.length} messages, Cleaned: ${validatedMessages.length} messages.`,
			);
		}

		return validatedMessages;
	}
}

export default new ThreadManagerService();