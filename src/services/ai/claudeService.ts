/**
 * @file claudeService.ts
 * Enterprise-grade Claude integration service with enhanced extended thinking capabilities
 */

import Anthropic from '@anthropic-ai/sdk';
import logger from '../../lib/logger';
import {
	ClaudeToolCall,
	ClaudeResponse,
	StreamingOptions,
	MessageAttachment,
	ToolResult,
	ThinkingProgress,
} from './types';
import { LIORA_SYSTEM_PROMPT } from './prompts/systemPrompt';
import { Message as MessageModel } from '../../models/message.model';
import { v4 as uuidv4 } from 'uuid';
import { EventEmitter } from 'events';

/**
 * Safely stringify objects for logging with size limits
 */
function safeJsonStringify(obj: any, maxLength = 2000): string {
	try {
		const stringified = JSON.stringify(obj, null, 2);
		if (stringified.length <= maxLength) {
			return stringified;
		}
		return (
			stringified.substring(0, maxLength) +
			`... [truncated, total length: ${stringified.length}]`
		);
	} catch (error) {
		return `[Error stringifying object: ${error}]`;
	}
}

/**
 * ClaudeService provides an optimized interface to the Anthropic Claude API
 * with enterprise-grade support for extended thinking, stream processing, and tool calls.
 */
export class ClaudeService {
	private anthropic: Anthropic;
	private model: string;
	private maxTokens: number;
	private maxRetries: number;
	private initialRetryDelay: number;
	private streamTimeout: number;
	private contentBlocksMap = new Map<string, any>();

	// Pattern library for complex query detection to determine when to use extended thinking
	private complexQueryPatterns = {
		financial: [
			/roi|return on investment|cash flow|cap rate|yield|internal rate of return|irr|cash on cash|appreciation/i,
			/profit|loss|income|expense|revenue|cost|budget|finance|investment|investor/i,
		],
		market: [
			/market trend|forecast|prediction|projected growth|historical performance|comparison|analyze the market/i,
			/property values|price trends|market conditions|housing market|inventory level/i,
			/days on market|months of inventory|absorption rate|seller\'s market|buyer\'s market/i,
		],
		analysis: [
			/compare|evaluation|assess|analyze|calculate|estimate|quantify|determine|measure|evaluate/i,
			/should I|would it be|better option|best choice|optimal|maximize|strategic|decision/i,
		],
		investment: [
			/scenario|what if|investment strategy|portfolio|diversification|leverage|passive income/i,
			/rental property|cash flow|equity|flip|rehab|buy and hold|landlord|tenant|airbnb/i,
		],
		mathematical: [
			/calculate|compute|ratio|percentage|formula|equation|projection|trend|estimate|quantify/i,
			/forecast|statistical|regression|correlation|variance|deviation|probability|average|median/i,
		],
		complex: [
			/complex|multifaceted|nuanced|intricate|sophisticated|elaborate|comprehensive|thorough/i,
			/detailed analysis|in-depth|exhaustive|multi-step|strategic|long-term|planning/i,
		],
	};

	/**
	 * Creates a new ClaudeService instance with optimized configuration.
	 */
	constructor() {
		try {
			// Initialize Anthropic client with validation
			const apiKey = process.env.ANTHROPIC_API_KEY;
			if (!apiKey) {
				throw new Error(
					'ANTHROPIC_API_KEY environment variable is required',
				);
			}

			this.anthropic = new Anthropic({ apiKey });

			// Configuration with production-ready defaults
			this.model =
				process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219';
			this.maxTokens = this.parseEnvInt('CLAUDE_MAX_TOKENS', 4096);
			this.maxRetries = this.parseEnvInt('MAX_RETRIES', 3);
			this.initialRetryDelay = this.parseEnvInt(
				'INITIAL_RETRY_DELAY',
				1000,
			);
			this.streamTimeout = this.parseEnvInt('STREAM_TIMEOUT', 600000); // 10 minutes default

			logger.info(
				`ClaudeService initialized with model: ${this.model}, max tokens: ${this.maxTokens}`,
			);
		} catch (error) {
			logger.error('Error initializing ClaudeService:', error);
			throw new Error(
				'Failed to initialize Claude service: API key missing or invalid',
			);
		}
	}

	/**
	 * Parse environment variable to integer with fallback
	 */
	private parseEnvInt(name: string, defaultValue: number): number {
		const value = process.env[name];
		if (!value) return defaultValue;

		const parsed = parseInt(value, 10);
		return isNaN(parsed) ? defaultValue : parsed;
	}

	/**
	 * Determines if extended thinking should be used for the given query
	 * based on its complexity and domain-specific patterns.
	 *
	 * @param query - The user's query text
	 * @param intentData - Optional intent classification to help decision
	 * @returns Boolean indicating if extended thinking should be enabled
	 */
	public shouldEnableExtendedThinking(
		query: string,
		intentData?: any,
	): boolean {
		// Check length - longer queries often benefit from extended thinking
		if (query.length > 300) {
			logger.debug(
				'Enabling extended thinking due to query length > 300 chars',
			);
			return true;
		}

		// Check complexity markers
		for (const [category, patterns] of Object.entries(
			this.complexQueryPatterns,
		)) {
			// Count how many patterns match
			const matchCount = patterns.filter((pattern) =>
				pattern.test(query),
			).length;

			// If multiple patterns match within a category, it's likely complex
			if (matchCount >= 2) {
				logger.debug(
					`Enabling extended thinking due to complex ${category} patterns`,
				);
				return true;
			}
		}

		// If we have intent data, use it to make better decisions
		if (intentData) {
			// Complex intents that benefit from extended thinking
			const complexIntents = [
				'investment_analysis',
				'market_analysis',
				'property_evaluation',
			];

			if (complexIntents.includes(intentData.primaryIntent)) {
				logger.debug(
					`Enabling extended thinking due to complex intent: ${intentData.primaryIntent}`,
				);
				return true;
			}
		}

		// Default to not using extended thinking for simple queries
		return false;
	}

	/**
	 * Calculates an appropriate thinking budget based on query complexity
	 *
	 * @param query - The user's query text
	 * @param intentData - Optional intent classification to help decision
	 * @param maxBudget - Maximum thinking budget to consider
	 * @returns The recommended thinking budget in tokens
	 */
	public getThinkingBudget(
		query: string,
		intentData?: any,
		maxBudget = 32000,
	): number {
		// Base budget - minimum required by Anthropic API
		const baseBudget = 1024;

		// Length-based scaling
		const lengthFactor = Math.min(1.0, query.length / 500);

		// Pattern-based complexity scaling
		let complexityScore = 0;
		for (const patterns of Object.values(this.complexQueryPatterns)) {
			patterns.forEach((pattern) => {
				if (pattern.test(query)) {
					complexityScore += 0.2; // Increase score for each matching pattern
				}
			});
		}

		// Cap complexity score at 1.0
		complexityScore = Math.min(1.0, complexityScore);

		// Intent-based scaling
		let intentFactor = 0.5; // Default medium priority

		if (intentData) {
			// Map intents to priority factors
			const intentPriorities: Record<string, number> = {
				investment_analysis: 1.0,
				market_analysis: 0.9,
				property_evaluation: 0.8,
				transaction_guidance: 0.7,
				financing_advice: 0.6,
				renovation_assessment: 0.6,
				property_search: 0.4,
				legal_compliance: 0.5,
				client_communication: 0.3,
				general: 0.5,
			};

			intentFactor = intentPriorities[intentData.primaryIntent] || 0.5;
		}

		// Calculate total factor (weighted combination of all factors)
		const totalFactor =
			0.3 * lengthFactor + 0.4 * complexityScore + 0.3 * intentFactor;

		// Scale budget based on total factor (between baseBudget and maxBudget)
		const budget = Math.round(
			baseBudget + totalFactor * (maxBudget - baseBudget),
		);

		logger.info(
			`Calculated thinking budget: ${budget} tokens (complexity: ${complexityScore.toFixed(2)}, intent: ${intentFactor.toFixed(2)}, length: ${lengthFactor.toFixed(2)})`,
		);

		return budget;
	}

	/**
	 * Stream a message from the Claude API with enhanced support for extended thinking
	 *
	 * @param params - API call parameters
	 * @param options - Streaming options with callbacks
	 * @returns Promise with Claude response
	 */
	async streamMessage(
		params: {
			model: string;
			max_tokens: number;
			messages: any[];
			system?: string;
			temperature?: number;
			tools?: any[];
			thinking?: {
				type: 'enabled';
				budget_tokens: number;
			};
			[key: string]: any;
		},
		options: StreamingOptions = {},
	): Promise<ClaudeResponse> {
		const {
			onStart = () => {},
			onChunk = () => {},
			onToolCall = () => {},
			onToolCallUpdate = () => {},
			onToolCallComplete = () => {},
			onComplete = () => {},
			onError = () => {},
			onThinkingProgress = () => {}, // New callback for thinking progress
			onThinkingChunk = () => {}, // New callback for thinking content chunks
			messageId = '',
			enableExtendedThinking = false,
			thinkingBudget: initialThinkingBudget = 16000,
		} = options;

		// Reset content blocks map for this request
		this.contentBlocksMap = new Map();

		let actualThinkingBudget = initialThinkingBudget;

		let retries = 0;
		let lastError: Error | null = null;

		// Generate a unique request ID for tracking
		const requestId = uuidv4().substring(0, 8);

		logger.info(
			`Starting Claude request ${requestId} ${enableExtendedThinking ? 'with extended thinking' : 'standard mode'}`,
		);

		// Prepare system message
		let systemContent = params.system || LIORA_SYSTEM_PROMPT;
		params.messages = params.messages.filter((msg) => {
			if (msg.role === 'system') {
				if (typeof msg.content === 'string' && msg.content.trim()) {
					systemContent = systemContent
						? `${systemContent}\n\n${msg.content}`
						: msg.content;
				}
				return false;
			}
			return true;
		});

		// Set the combined system content
		if (systemContent) {
			params.system = systemContent;
		}

		// Setup extended thinking if enabled
		if (enableExtendedThinking) {
			logger.info(
				`Enabling extended thinking for request ${requestId} with budget ${actualThinkingBudget} tokens`,
			);

			// Validate thinkingBudget is at least 1024 tokens (Anthropic's minimum requirement)
			if (actualThinkingBudget < 1024) {
				actualThinkingBudget = 1024;
				logger.warn(
					`Adjusting thinking budget to minimum required: 1024 tokens`,
				);
			}

			// Ensure thinking budget is less than max_tokens
			if (actualThinkingBudget >= params.max_tokens) {
				logger.warn(
					`Thinking budget (${actualThinkingBudget}) must be less than max_tokens (${params.max_tokens}). Adjusting thinking budget.`,
				);
				actualThinkingBudget = Math.floor(params.max_tokens * 0.8); // Set to 80% of max_tokens as a fallback
			}

			// Use the correct structure for the thinking parameter
			params.thinking = {
				type: 'enabled',
				budget_tokens: actualThinkingBudget,
			};

			params.temperature = 1.0; // Set temperature to 1.0 for extended thinking

			// Create or update database entry to track thinking phase
			if (messageId) {
				try {
					await this.updateThinkingStatus(
						messageId,
						'thinking_started',
						0,
					);
				} catch (error) {
					logger.warn(
						`Failed to update thinking status in database: ${error}`,
					);
				}
			}
		} else {
			// Ensure thinking is not passed when not enabled
			delete params.thinking;
		}

		// Set beta headers for additional features
		const betaHeaders: Record<string, string> = {};

		// Enable long output capability if needed for extended tokens
		if (params.max_tokens > 8192) {
			betaHeaders['anthropic-beta'] = 'output-128k-2025-02-19';
			logger.info(
				`Enabling extended output capability for response tokens > 8192`,
			);
		}

		while (retries <= this.maxRetries) {
			try {
				// Validate required parameters
				if (!this.anthropic.apiKey) {
					throw new Error('Claude API key is missing');
				}

				if (!params.model || !params.max_tokens || !params.messages) {
					throw new Error(
						'Required parameters missing: model, max_tokens, or messages',
					);
				}

				// Ensure streaming is enabled and all parameters are properly formatted
				const streamParams = {
					...params,
					stream: true,
				};

				// Call onStart callback
				onStart();

				logger.info(
					`Starting Claude API stream for request ${requestId}`,
				);

				// Set adjusted timeout based on thinking budget and max tokens
				const calculatedTimeout = enableExtendedThinking
					? Math.max(600000, actualThinkingBudget * 20) // 20ms per token for extended thinking
					: this.streamTimeout; // default for standard

				// Initialize the stream with appropriate timeout and headers
				const stream = (await this.anthropic.messages.create(
					streamParams as any,
					{
						timeout: calculatedTimeout,
						headers: betaHeaders, // Ensure headers are passed here
					},
				)) as unknown as AsyncIterable<any>;

				// Track response content
				const fullMessage: ClaudeResponse = {
					id: '',
					content: [],
					model: this.model,
					role: 'assistant',
					type: 'message',
					usage: { input_tokens: 0, output_tokens: 0 },
				};

				// Track thinking content for database storage
				const thinkingContent: string[] = [];
				let thinkingProgress = 0;
				let totalThinkingChars = 0;
				let activeThinkingBlock = '';
				let hasSafetyRedactions = false;

				// Set timeout protection
				const streamTimeout = setTimeout(() => {
					logger.warn(
						`Claude API stream timeout reached for request ${requestId}`,
					);
					onError(
						new Error(
							`Stream timeout reached for request ${requestId}`,
						),
					);
				}, calculatedTimeout);

				let heartbeatInterval: NodeJS.Timeout | null = null;

				try {
					// Process stream events
					let eventCount = 0;
					let lastProgressUpdate = Date.now();

					// Setup heartbeat for long-running extended thinking operations
					if (enableExtendedThinking) {
						heartbeatInterval = setInterval(() => {
							logger.debug(
								`Heartbeat for request ${requestId}, thinking in progress`,
							);
							// Send thinking progress update every 5 seconds
							if (messageId) {
								this.updateThinkingStatus(
									messageId,
									'thinking_in_progress',
									thinkingProgress,
								).catch((err) => {
									logger.warn(
										`Failed to update thinking heartbeat: ${err}`,
									);
								});
							}
						}, 5000);
					}

					for await (const event of stream) {
						eventCount++;

						// Process events based on type
						switch (event.type) {
							case 'message_start':
								fullMessage.id = event.message.id;
								logger.info(
									`Message started: ${event.message.id} for request ${requestId}`,
								);
								break;

							case 'content_block_start':
								// Track the content block
								this.contentBlocksMap.set(
									event.content_block.id,
									{
										type: event.content_block.type,
										index:
											event.index ||
											this.contentBlocksMap.size,
										id: event.content_block.id,
										// Additional properties depend on block type
										...(event.content_block.type ===
										'tool_use'
											? {
													name: event.content_block
														.name,
													input: {},
													status: 'starting',
												}
											: {}),
										...(event.content_block.type ===
										'thinking'
											? {
													thinking: '',
													signature: '',
												}
											: {}),
										...(event.content_block.type ===
										'redacted_thinking'
											? {
													redacted_thinking: '',
													signature: '',
												}
											: {}),
										...(event.content_block.type === 'text'
											? {
													text: '',
												}
											: {}),
									},
								);

								if (event.content_block.type === 'thinking') {
									logger.info(
										`Thinking block started for request ${requestId}`,
									);
									activeThinkingBlock = '';

									// Update database with thinking start if we have a message ID
									if (messageId && enableExtendedThinking) {
										thinkingProgress = 5; // Just started
										await this.updateThinkingStatus(
											messageId,
											'thinking_in_progress',
											thinkingProgress,
										);

										// Call thinking progress callback
										onThinkingProgress({
											progress: thinkingProgress,
											status: 'thinking_in_progress',
											totalChars: totalThinkingChars,
										});
									}
								} else if (
									event.content_block.type ===
									'redacted_thinking'
								) {
									logger.info(
										`Redacted thinking block detected for request ${requestId}`,
									);
									hasSafetyRedactions = true;
								} else if (
									event.content_block.type === 'tool_use'
								) {
									logger.info(
										`Tool use block started: ${event.content_block.name} for request ${requestId}`,
									);
									onToolCall({
										id: event.content_block.id,
										name: event.content_block.name,
										input: {},
										type: 'tool_use',
										status: 'starting',
									});
								}
								break;

							case 'content_block_delta':
								const delta = event.delta as Record<
									string,
									any
								>;

								if (delta.type === 'thinking_delta') {
									// Process thinking delta for extended thinking mode
									const thinkingText = delta.thinking || '';
									activeThinkingBlock += thinkingText;
									totalThinkingChars += thinkingText.length;

									console.log(
										`CLAUDE THINKING: ${thinkingText}`,
									);

									// Call thinking chunk callback with new content
									onThinkingChunk(
										thinkingText,
										activeThinkingBlock,
									);

									// Log thinking content as it arrives
									if (thinkingText.length > 0) {
										logger.debug(
											`Thinking content received: ${thinkingText.substring(0, 50)}${thinkingText.length > 50 ? '...' : ''}`,
										);
									}

									// Update thinking progress in database periodically
									const now = Date.now();
									if (
										now - lastProgressUpdate > 1000 &&
										messageId &&
										enableExtendedThinking
									) {
										thinkingProgress = Math.min(
											95,
											5 +
												Math.floor(
													totalThinkingChars / 100,
												),
										);
										await this.updateThinkingStatus(
											messageId,
											'thinking_in_progress',
											thinkingProgress,
										);

										// Call thinking progress callback
										onThinkingProgress({
											progress: thinkingProgress,
											status: 'thinking_in_progress',
											totalChars: totalThinkingChars,
										});

										lastProgressUpdate = now;
									}
								} else if (delta.type === 'signature_delta') {
									// Store signature for thinking blocks (needed for multi-turn conversations)
									if (
										event.content_block &&
										event.content_block.id
									) {
										const blockId = event.content_block.id;
										const block =
											this.contentBlocksMap.get(blockId);
										if (block) {
											block.signature =
												(block.signature || '') +
												(delta.signature || '');
											this.contentBlocksMap.set(
												blockId,
												block,
											);
											logger.debug(
												`Received signature for block ${blockId}`,
											);
										}
									}
								} else if (delta.type === 'text_delta') {
									// Update accumulated text
									let accumulatedText = ''; // Properly declare the variable
									const textContent = delta.text || '';
									accumulatedText += textContent;

									// Process text delta for response
									onChunk(textContent, accumulatedText);

									// Update the corresponding text block in contentBlocksMap
									if (
										event.content_block &&
										event.content_block.id
									) {
										// Preferred approach: Update by content_block.id
										const blockId = event.content_block.id;
										const block =
											this.contentBlocksMap.get(blockId);
										if (block && block.type === 'text') {
											block.text =
												(block.text || '') +
												textContent;
											this.contentBlocksMap.set(
												blockId,
												block,
											);
											logger.debug(
												`Updated text block ${blockId} with ${textContent.length} chars, now at ${block.text.length} total`,
											);
										}
									} else if (event.index !== undefined) {
										// Fallback: Find block by index
										for (const [
											blockId,
											block,
										] of this.contentBlocksMap.entries()) {
											if (
												block.index === event.index &&
												block.type === 'text'
											) {
												block.text =
													(block.text || '') +
													textContent;
												this.contentBlocksMap.set(
													blockId,
													block,
												);
												logger.debug(
													`Updated text block by index ${event.index} with ${textContent.length} chars`,
												);
												break;
											}
										}
									} else {
										// Last resort: If no ID or index, try to find any text block
										let textBlockFound = false;
										for (const [
											blockId,
											block,
										] of this.contentBlocksMap.entries()) {
											if (block.type === 'text') {
												block.text =
													(block.text || '') +
													textContent;
												this.contentBlocksMap.set(
													blockId,
													block,
												);
												textBlockFound = true;
												logger.debug(
													`Updated first available text block with ${textContent.length} chars`,
												);
												break;
											}
										}

										// If no text block exists yet, create one
										if (!textBlockFound && textContent) {
											const newBlockId = `generated-text-${Date.now()}`;
											this.contentBlocksMap.set(
												newBlockId,
												{
													type: 'text',
													index: this.contentBlocksMap
														.size,
													id: newBlockId,
													text: textContent,
												},
											);
											logger.debug(
												`Created new text block ${newBlockId} with ${textContent.length} chars`,
											);
										}
									}
								} else if (event.index && delta.input) {
									// Process tool call input updates
									const toolCall: ClaudeToolCall = {
										id: String(event.index),
										name: '', // Will be filled from previous context
										input: delta.input,
										// Explicitly cast as a valid literal type to satisfy TypeScript
										type: 'tool_use' as const,
										status: 'in_progress',
									};

									onToolCallUpdate(toolCall);
								}
								break;

							case 'content_block_stop':
								const blockIndex = String(event.index);

								// Check if this is a thinking block that's completed
								if (
									activeThinkingBlock &&
									messageId &&
									enableExtendedThinking
								) {
									thinkingContent.push(activeThinkingBlock);

									console.log(
										`COMPLETE THINKING BLOCK:\n${activeThinkingBlock}\n${'='.repeat(80)}`,
									);

									// Store the thinking block in the database
									thinkingProgress = Math.min(
										98,
										thinkingProgress + 3,
									);
									await this.updateThinkingContent(
										messageId,
										thinkingContent.join('\n\n'),
										thinkingProgress,
									);

									// Call thinking progress callback
									onThinkingProgress({
										progress: thinkingProgress,
										status: 'thinking_block_complete',
										totalChars: totalThinkingChars,
										completedBlocks: thinkingContent.length,
									});

									// Reset active thinking block
									activeThinkingBlock = '';
								}
								break;

							case 'message_delta':
								// Update usage stats
								const usageDelta = event.delta as {
									usage?: {
										input_tokens: number;
										output_tokens: number;
									};
								};
								if (usageDelta?.usage) {
									fullMessage.usage = usageDelta.usage;
								}
								break;

							case 'message_stop':
								logger.info(
									`Message stop event received for request ${requestId}`,
								);

								// Complete thinking storage if enabled
								if (messageId && enableExtendedThinking) {
									const finalThinkingContent =
										thinkingContent.join('\n\n');
									await this.updateThinkingContent(
										messageId,
										finalThinkingContent,
										100,
									);

									// Store token usage statistics if available
									if (
										fullMessage.usage &&
										fullMessage.usage.output_tokens
									) {
										await MessageModel.update(
											{
												thinkingTokens:
													fullMessage.usage
														.output_tokens,
												hasSafetyRedactions:
													hasSafetyRedactions,
												thinkingCompletedAt: new Date(),
												thinkingStatus:
													'thinking_complete',
											},
											{ where: { id: messageId } },
										);
									}

									// Call final thinking progress callback
									onThinkingProgress({
										progress: 100,
										status: 'thinking_complete',
										totalChars: totalThinkingChars,
										completedBlocks: thinkingContent.length,
									});

									logger.info(
										`Stored ${finalThinkingContent.length} chars of thinking content for message ${messageId}${hasSafetyRedactions ? ' (includes redacted content)' : ''}`,
									);
								}
								break;
						}
					}

					// Clear timeout as stream completed successfully
					clearTimeout(streamTimeout);

					// Clear heartbeat interval if set
					if (heartbeatInterval) {
						clearInterval(heartbeatInterval);
					}

					// Extract full response content for return
					fullMessage.content = await this.extractResponseContent();

					logger.info(
						`Claude API usage for request ${requestId}: ${fullMessage.usage.input_tokens} input tokens, ${fullMessage.usage.output_tokens} output tokens`,
					);

					// Call onComplete callback
					onComplete(fullMessage);

					logger.info(
						`Claude stream completed successfully for request ${requestId}`,
					);

					return fullMessage;
				} finally {
					clearTimeout(streamTimeout);
					if (heartbeatInterval) {
						clearInterval(heartbeatInterval);
					}
				}
			} catch (error: any) {
				lastError = error;

				// Enhance error with context
				const enhancedError = new Error(
					`Claude API error for request ${requestId}: ${error.message || 'Unknown error'}`,
				);
				(enhancedError as any).cause = error;

				// Log detailed error
				logger.error(
					`Error in Claude API call for request ${requestId}:`,
					{
						message: error.message,
						status: error.status,
						type: error.error?.error?.type,
						retry: retries + 1,
						model: this.model,
					},
				);

				// Call error callback
				onError(enhancedError);

				// Update database with error status if we have a message ID
				if (messageId && enableExtendedThinking) {
					await this.updateThinkingStatus(messageId, 'error', -1);

					// Call thinking progress callback with error
					onThinkingProgress({
						progress: -1,
						status: 'error',
						error: error.message,
					});
				}

				// Check if retryable
				const isRetryable =
					error?.status === 529 ||
					error?.error?.error?.type === 'overloaded_error' ||
					error?.headers?.['x-should-retry'] === 'true';

				if (isRetryable && retries < this.maxRetries) {
					// Calculate delay with exponential backoff and jitter
					const delay =
						this.initialRetryDelay *
						Math.pow(2, retries) *
						(0.5 + Math.random() * 0.5);

					logger.warn(
						`Claude API overloaded for request ${requestId}. Retrying after ${Math.round(delay)}ms (attempt ${retries + 1}/${this.maxRetries})`,
					);

					await new Promise((resolve) => setTimeout(resolve, delay));
					retries++;
					continue;
				}

				throw enhancedError;
			}
		}

		throw (
			lastError ||
			new Error(`Maximum retries exceeded for request ${requestId}`)
		);
	}

	/**
	 * Extract the complete response content from Claude's message stream
	 * Aggregates all content blocks (text, tool calls, thinking) into their final format
	 *
	 * @returns Properly structured content blocks for Claude response
	 */
	private async extractResponseContent(): Promise<any[]> {
		// Check contentBlocksMap is initialized
		if (!this.contentBlocksMap || this.contentBlocksMap.size === 0) {
			logger.warn(
				'Content blocks map not initialized, returning empty content',
			);
			return [];
		}

		const contentBlocks: any[] = [];

		// Convert the map of blocks to an array and sort by index to maintain correct order
		const sortedBlockIds = [...this.contentBlocksMap.keys()].sort(
			(a, b) => {
				const indexA = this.contentBlocksMap.get(a)?.index || 0;
				const indexB = this.contentBlocksMap.get(b)?.index || 0;
				return indexA - indexB;
			},
		);

		// Process each content block and format it correctly for the response
		for (const blockId of sortedBlockIds) {
			const block = this.contentBlocksMap.get(blockId);
			if (!block) continue;

			switch (block.type) {
				case 'text':
					contentBlocks.push({
						type: 'text',
						text: block.text,
						id: blockId,
						index: block.index,
					});
					break;

				case 'tool_use':
					contentBlocks.push({
						type: 'tool_use',
						id: blockId,
						name: block.name,
						input: block.input || {},
						status: block.status || 'ready',
						index: block.index,
					});
					break;

				case 'thinking':
					contentBlocks.push({
						type: 'thinking',
						thinking: block.thinking,
						signature: block.signature,
						id: blockId,
						index: block.index,
					});
					break;

				case 'redacted_thinking':
					contentBlocks.push({
						type: 'redacted_thinking',
						redacted_thinking: block.redacted_thinking,
						signature: block.signature,
						id: blockId,
						index: block.index,
					});
					break;
			}
		}

		logger.info(
			`Extracted ${contentBlocks.length} content blocks from stream response`,
		);

		// Log block type distribution for analytics
		const blockTypes = contentBlocks.reduce(
			(acc, block) => {
				acc[block.type] = (acc[block.type] || 0) + 1;
				return acc;
			},
			{} as Record<string, number>,
		);

		logger.debug(
			`Content block distribution: ${JSON.stringify(blockTypes)}`,
		);

		return contentBlocks;
	}

	/**
	 * Update thinking status in the database
	 */
	private async updateThinkingStatus(
		messageId: string,
		status: string,
		progress: number,
	): Promise<void> {
		try {
			await MessageModel.update(
				{
					thinkingStatus: status,
					thinkingProgress: progress,
					hasThinking: true,
					thinkingUpdatedAt: new Date(),
				},
				{ where: { id: messageId } },
			);
		} catch (error) {
			logger.error(
				`Failed to update thinking status for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Update thinking content in the database
	 */
	private async updateThinkingContent(
		messageId: string,
		content: string,
		progress: number,
	): Promise<void> {
		try {
			// Log the thinking content being saved
			logger.info(
				`Saving ${content.length} chars of thinking content to message ${messageId}`,
			);

			// Log a sample of the thinking content
			if (content.length > 0) {
				const preview = content.substring(0, 100);
				logger.debug(
					`Thinking content preview: ${preview}${content.length > 100 ? '...' : ''}`,
				);
			}

			await MessageModel.update(
				{
					thinkingContent: content,
					thinkingProgress: progress,
					hasThinking: true,
					thinkingUpdatedAt: new Date(),
				},
				{ where: { id: messageId } },
			);

			logger.info(
				`Successfully updated thinking content for message ${messageId} with progress ${progress}%`,
			);
		} catch (error) {
			logger.error(
				`Failed to update thinking content for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Extract tool calls from Claude response content
	 * @param content Response content array
	 * @returns Array of tool calls
	 */
	extractToolCalls(content: ClaudeResponse['content']): ClaudeToolCall[] {
		if (!content || content.length === 0) {
			return [];
		}

		try {
			// Extract tool calls from content array
			const toolCalls = content
				.filter(
					(block): block is ClaudeToolCall =>
						block !== null &&
						typeof block === 'object' &&
						block.type === 'tool_use' &&
						!!block.id &&
						!!block.name,
				)
				.map((block) => ({
					id: block.id,
					name: block.name,
					input: block.input || {},
					type: block.type,
					status: block.status || 'ready',
				}));

			return toolCalls;
		} catch (error) {
			logger.error('Error extracting tool calls:', error);
			return [];
		}
	}

	/**
	 * Extract thinking content from Claude response
	 */
	extractThinkingContent(content: ClaudeResponse['content']): string {
		if (!content || !Array.isArray(content) || content.length === 0) {
			return '';
		}

		try {
			// Extract thinking blocks from the content
			const thinkingContent: string[] = [];

			content.forEach((block) => {
				if (
					block !== null &&
					typeof block === 'object' &&
					'type' in block &&
					block.type === 'thinking' &&
					'thinking' in block &&
					typeof block.thinking === 'string'
				) {
					thinkingContent.push(block.thinking);
				}
			});

			if (thinkingContent.length === 0) {
				return '';
			}

			// Join all thinking blocks
			return thinkingContent.join('\n\n');
		} catch (error) {
			logger.error('Error extracting thinking content:', error);
			return '';
		}
	}

	/**
	 * Process response content to ensure proper citation formatting
	 * This ensures that antml:cite tags are properly structured
	 */
	processCitationsInResponse(content: string): string {
		if (!content || content.length === 0) {
			return content;
		}

		try {
			// Ensure all cite tags are properly formed
			const processedContent = content.replace(
				/([\s\S]*?)<\/antml:cite>/g,
				(match, index, text) => {
					// Validate index format
					const indexPattern =
						/^(\d+-\d+(?::\d+)?(?:,\d+-\d+(?::\d+)?)*)$/;
					if (!indexPattern.test(index)) {
						// Fix malformed indices
						const fixedIndex = index
							.split(',')
							.map((part: any) => part.trim())
							.filter((part: any) => /^\d+-\d+(?::\d+)?$/.test(part))
							.join(',');

						if (fixedIndex) {
							return `${text}`;
						}

						// If can't fix, return text without citation
						return text;
					}

					// Return properly formatted citation
					return `${text}`;
				},
			);

			return processedContent;
		} catch (error) {
			logger.error('Error processing citations in response:', error);
			return content; // Return original content if processing fails
		}
	}

	/**
	 * Extract text content from Claude response
	 */
	extractTextContent(content: ClaudeResponse['content']): string {
		if (!content || content.length === 0) {
			return '';
		}

		try {
			// Type-safe extraction of text blocks
			const textParts = content
				.filter(
					(
						block,
					): block is { type: 'text'; text: string; id: string } =>
						block !== null &&
						typeof block === 'object' &&
						block.type === 'text' &&
						typeof block.text === 'string',
				)
				.map((block) => block.text);

			return textParts.join('\n');
		} catch (error) {
			logger.error('Error extracting text content:', error);
			return '';
		}
	}

	/**
	 * Convert tools to Claude format with enhanced descriptions
	 */
	convertToolsToClaudeFormat(tools: any[], toolType?: string): any[] {
		try {
			if (!Array.isArray(tools) || tools.length === 0) {
				return [];
			}

			// Filter by tool type if specified
			let filteredTools = tools;
			if (toolType) {
				filteredTools = tools.filter(
					(tool) => tool.toolType === toolType,
				);
			}

			// Convert filtered tools to Claude format
			const claudeTools = filteredTools
				.filter(
					(tool) =>
						tool?.function?.name && tool?.function?.parameters,
				)
				.map((tool) => {
					const { name, description, parameters } = tool.function;

					return {
						name,
						description: description || `Tool for ${name}`,
						input_schema: {
							...parameters,
							type: parameters.type || 'object', // Required by Claude
						},
					};
				});

			return claudeTools;
		} catch (error) {
			logger.error('Error converting tools to Claude format:', error);
			return [];
		}
	}
}

// Create singleton instance
export const claudeService = new ClaudeService();
