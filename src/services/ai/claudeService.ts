/**
 * @file claudeService.ts
 * Enterprise-grade Claude integration service with enhanced extended thinking capabilities
 * and parallel tool use support for Claude 3.7 Sonnet
 */

import Anthropic from '@anthropic-ai/sdk';
import logger from '../../lib/logger';
import { ClaudeToolCall, ClaudeResponse, StreamingOptions } from './types';
import { LIORA_SYSTEM_PROMPT } from './prompts/systemPrompt';
import { Message as MessageModel } from '../../models/message.model';
import { v4 as uuidv4 } from 'uuid';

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
 * with enterprise-grade support for extended thinking, stream processing, and parallel tool calls.
 */
export class ClaudeService {
	private anthropic: Anthropic;
	private model: string;
	private maxTokens: number;
	private maxRetries: number;
	private initialRetryDelay: number;
	private streamTimeout: number;
	private contentBlocksMap = new Map<string, any>();
	private toolCallsMap = new Map<string, any>(); // Map to track all tool calls in the current request
    private latestThinkingSignature?: string;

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
			this.model = process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514'; // Updated model name
			this.maxTokens = this.parseEnvInt('CLAUDE_MAX_TOKENS', 64000); // Increased max tokens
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

	getLatestThinkingSignature(): string | undefined {
        return this.latestThinkingSignature;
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
		maxBudget = 64000, // Increased from 32000 for Claude 4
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
	 * Stream a message from the Claude API with enhanced support for parallel tool calls
	 * and extended thinking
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
			onContentBlock = (contentBlock: any) => {
				// Track positions for tool use blocks
				if (contentBlock.type === 'tool_use') {
					// Store the block index as the position
					const toolCallWithPosition = {
						...contentBlock,
						position: contentBlock.index, // Use index from Claude as position
					};

					// Keep track of tool calls and their positions
					this.toolCallsMap.set(
						contentBlock.id,
						toolCallWithPosition,
					);

					// Notify via callback
					if (options.onContentBlock) {
						options.onContentBlock(toolCallWithPosition);
					}
				} else if (options.onContentBlock) {
					// For non-tool blocks, just pass through
					options.onContentBlock(contentBlock);
				}
			},

			// Then update the onToolCall callback:
			onToolCall = (toolCall: any) => {
				// Add position information from content blocks if available
				const storedToolCall = this.toolCallsMap.get(toolCall.id);
				if (storedToolCall && storedToolCall.position !== undefined) {
					toolCall.position = storedToolCall.position;
				}

				if (options.onToolCall) {
					options.onToolCall(toolCall);
				}
			},

			onToolCallUpdate = () => {},
			onToolCallComplete = () => {},
			onComplete = () => {},
			onError = () => {},
			onThinkingProgress = () => {}, // Callback for thinking progress
			onThinkingChunk = (chunk, fullThinking, signature) => {
				logger.debug(`[${requestId}] Received thinking chunk${signature ? ' with signature' : ''}. Chunk length: ${chunk.length}`);
				let thinkingContentBuffer = fullThinking; // Keep track of full thinking content
			
				// CRITICAL: Store the signature if provided
				if (typeof signature === 'string' && signature.trim().length > 0) {
					let thinkingSignatureBuffer = signature;
					logger.debug(`[${requestId}] Updated thinkingSignatureBuffer with value: ${signature.substring(0, 20)}...`);
				} else if (signature !== undefined) {
					logger.warn(`[${requestId}] Received non-string signature: ${typeof signature}`);
				}
			
				// Call original callback PASSING THE SIGNATURE
				if (options.onThinkingChunk) {
					options.onThinkingChunk(chunk, fullThinking, signature);
				}
			},
						messageId = '',
			enableExtendedThinking = false,
			thinkingBudget: initialThinkingBudget = 16000,
		} = options;

		// Reset tracking maps for this request
		this.contentBlocksMap = new Map();
		this.toolCallsMap = new Map();

		let actualThinkingBudget = initialThinkingBudget;

		let retries = 0;
		let lastError: Error | null = null;

		// Generate a unique request ID for tracking
		const requestId = uuidv4().substring(0, 8);

		logger.info(
			`Starting Claude request ${requestId} ${enableExtendedThinking ? 'with extended thinking' : 'standard mode'}`,
		);

		if (enableExtendedThinking) {
			params.temperature = 1;
		}

		// Prepare system message
		logger.info(`System message: ${params.system}`);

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

		// If tools are provided and we're using a complex query, add instructions to generate multiple tool calls
		// This encourages Claude to generate parallel tool calls when appropriate
		// Add this section to your streamMessage method where you prepare API parameters
		if (params.tools && params.tools.length > 0) {
			// Check if the last message hints at a complex query needing multiple tools
			const lastMessage = params.messages[params.messages.length - 1];
			const lastMessageContent =
				typeof lastMessage?.content === 'string'
					? lastMessage.content
					: Array.isArray(lastMessage?.content)
						? lastMessage.content
								.map((c: any) =>
									typeof c === 'string' ? c : '',
								)
								.join(' ')
						: '';

			// Add parallel tool use instructions to system message if query is complex
			if (this.isComplexQueryNeedingMultipleTools(lastMessageContent)) {
				const parallelToolInstructions = `
  # PARALLEL TOOL USE INSTRUCTIONS
  When appropriate, you should make multiple tool calls at once to gather information efficiently. Specifically:
  
  1. If a user query requires data from multiple sources, make all necessary tool calls simultaneously in your first response.
  2. Do not wait for the result of one tool call before deciding to make another related call.
  3. Generate all the tool calls you need in a single response when they address different aspects of the query.
  4. If using retrieve_real_estate_knowledge, create multiple specialized calls rather than one general call.
  5. When analyzing data with multiple components, call tools for each component in parallel.
  
  Think carefully about what combination of tool calls would most efficiently address the user's needs.`;

				params.system = `${params.system}\n\n${parallelToolInstructions}`;

				logger.info(
					`Added parallel tool use instructions to system message for request ${requestId}`,
				);
			}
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

			// Extended thinking tends to work better with higher temperature
			if (params.temperature !== undefined && params.temperature < 0.5) {
				params.temperature = Math.min(0.7, params.temperature + 0.2); // Increase temperature for extended thinking
				logger.info(
					`Adjusted temperature to ${params.temperature} for extended thinking`,
				);
			}

			// Create or update database entry to track thinking phase
			if (messageId && enableExtendedThinking) {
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

		    // Enable interleaved thinking (tools + thinking together)
			if (enableExtendedThinking && params.tools && params.tools.length > 0) {
				betaHeaders['anthropic-beta'] = 'interleaved-thinking-2025-05-14';
				logger.info(`Enabling interleaved thinking for Claude 4 with tools`);
			}
			
			// Enable long output for Claude 4 (64K tokens)
			if (params.max_tokens > 8192) {
				// Note: Claude 4 natively supports up to 64K, no special header needed
				logger.info(`Claude 4 supports up to 64K output tokens natively`);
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

								// notify streamingService of every new block
								onContentBlock({
									...event.content_block,
									index: event.index,
								});

								// For tool use blocks, add to the tool calls map for parallel tracking
								if (event.content_block.type === 'tool_use') {
									this.toolCallsMap.set(
										event.content_block.id,
										{
											id: event.content_block.id,
											name: event.content_block.name,
											input: {},
											status: 'starting',
											type: 'tool_use',
											startTime: Date.now(),
										},
									);

									logger.info(
										`Tool use block started: ${event.content_block.name} for request ${requestId}`,
									);

									// Trigger the onToolCall callback with the starting state
									onToolCall({
										id: event.content_block.id,
										name: event.content_block.name,
										input: {},
										type: 'tool_use',
										status: 'starting',
									});
								} else if (
									event.content_block.type === 'thinking'
								) {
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
								}
								break;

							case 'content_block_delta':
								const delta = event.delta as Record<
									string,
									any
								>;
								const blockId = event.content_block?.id; // Prefer ID if available
								const blockIndex = event.index; // Use index as fallback

								// --- Text Delta Handling ---
								if (delta.type === 'text_delta') {
									const textContent = delta.text || '';
									if (textContent) {
										// --- Update internal contentBlocksMap ---
										let blockUpdated = false;
										let targetBlockId: string | undefined =
											undefined;

										// 1. Try finding block by ID
										if (blockId) {
											const block =
												this.contentBlocksMap.get(
													blockId,
												);
											if (
												block &&
												block.type === 'text'
											) {
												block.text =
													(block.text || '') +
													textContent;
												this.contentBlocksMap.set(
													blockId,
													block,
												);
												blockUpdated = true;
												targetBlockId = blockId;
											}
										}

										// 2. Try finding block by Index if ID didn't work or wasn't present
										if (
											!blockUpdated &&
											blockIndex !== undefined
										) {
											// Iterate to find the block with the matching index and type
											for (const [
												id,
												block,
											] of this.contentBlocksMap.entries()) {
												if (
													block.index ===
														blockIndex &&
													block.type === 'text'
												) {
													block.text =
														(block.text || '') +
														textContent;
													this.contentBlocksMap.set(
														id,
														block,
													);
													blockUpdated = true;
													targetBlockId = id;
													break; // Found and updated
												}
											}
										}

										// 3. Log if block couldn't be reliably identified
										if (!blockUpdated) {
											logger.warn(
												`Could not find target text block for delta. ID: ${blockId}, Index: ${blockIndex}. Text delta might be orphaned. Content: "${textContent.substring(0, 50)}..."`,
											);
										} else if (targetBlockId) {
											// Log successful update for debugging
											const currentLength =
												this.contentBlocksMap.get(
													targetBlockId,
												)?.text?.length || 0;
											logger.debug(
												`Updated text block ${targetBlockId} (Index: ${blockIndex ?? 'N/A'}) with ${textContent.length} chars, now at ${currentLength} total`,
											);
										}

										// --- Trigger onChunk callback ---
										// The caller needs the raw delta stream. We assume the caller handles its own accumulation if needed.
										// Find the most recently added text block to provide context for accumulation if needed,
										// but the primary callback argument is the delta chunk itself.
										let accumulatedTextContext = '';
										const lastTextChunkBlock = targetBlockId
											? this.contentBlocksMap.get(
													targetBlockId,
												)
											: undefined;
										if (
											lastTextChunkBlock?.type === 'text'
										) {
											accumulatedTextContext =
												lastTextChunkBlock.text;
										}
										onChunk(
											textContent,
											accumulatedTextContext,
										); // Pass current chunk and the block's total text so far
									}
								}
								// --- Thinking Delta Handling ---
								else if (delta.type === 'thinking_delta') {
									// Process thinking delta for extended thinking mode
									const thinkingText = delta.thinking || '';

										activeThinkingBlock += thinkingText;
										totalThinkingChars +=
											thinkingText.length;

										logger.debug(
											`CLAUDE THINKING CHUNK: ${thinkingText}`,
										);

										// Retrieve the current signature stored for THIS block ID from the map
										const blockData =
											this.contentBlocksMap.get(blockId);
										let currentBlockSignature:
											| string
											| undefined = blockData?.signature;

										// Check if THIS delta ALSO contains a signature (might be initial or update)
										if (delta.signature) {
											logger.debug(
												`Signature found *within* thinking_delta for ${blockId}: ${delta.signature}`,
											);
											// Update the block map immediately if the delta provides it
											if (blockData) {
												blockData.signature =
													delta.signature;
												this.contentBlocksMap.set(
													blockId,
													blockData,
												);
												currentBlockSignature =
													delta.signature; // Use the latest one received
											}
										}

										logger.debug(
											`Calling onThinkingChunk for block ${blockId} with signature: ${currentBlockSignature}.`,
										);

										// Pass the signature currently known for this block
										if (options.onThinkingChunk) {
											options.onThinkingChunk(
												thinkingText,
												activeThinkingBlock, // Pass accumulated content for THIS block
												currentBlockSignature, // Pass signature associated with the block
											);
										}

										// Additionally, if we got a signature in this delta and onSignatureUpdate exists, call it directly
										if (
											delta.signature &&
											options.onSignatureUpdate
										) {
											options.onSignatureUpdate(
												blockId,
												delta.signature,
											);
										}

										// Update thinking progress (estimate progress based on thinking size)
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
														totalThinkingChars /
															100,
													),
											);
											this.updateThinkingStatus(
												messageId,
												'thinking_in_progress',
												thinkingProgress,
											).catch((err) =>
												logger.warn(
													`Failed background status update: ${err}`,
												),
											);

											onThinkingProgress({
												progress: thinkingProgress,
												status: 'thinking_in_progress',
												totalChars: totalThinkingChars,
											});
											lastProgressUpdate = now;
										}
								}
								// --- Signature Delta Handling ---
								// In claudeService.ts, update the signature_delta handling
								else if (delta.type === 'signature_delta') {
									// This explicitly handles signatures arriving separately.
									if (blockId) {
										const block =
											this.contentBlocksMap.get(blockId);
										if (
											block &&
											(block.type === 'thinking' ||
												block.type ===
													'redacted_thinking')
										) {
											// IMPORTANT: Make sure to properly set (not append) the signature
											// If the API expects a complete signature token, don't append partial ones
											block.signature =
												delta.signature || '';
											this.contentBlocksMap.set(
												blockId,
												block,
											);
											logger.debug(
												`Stored/Updated signature on block ${blockId} via signature_delta: ${block.signature}`,
											);

											// CRITICAL FIX: Check if the callback exists before calling it
											if (options.onSignatureUpdate) {
												options.onSignatureUpdate(
													blockId,
													block.signature,
												);
											} else {
												// Alternative: Pass signature through thinking chunk callback as fallback
												if (
													options.onThinkingChunk &&
													block.thinking
												) {
													// Re-send the full thinking content with the latest signature
													options.onThinkingChunk(
														'',
														block.thinking,
														block.signature,
													);
													logger.debug(
														`No onSignatureUpdate callback available, used onThinkingChunk as fallback for signature`,
													);
												} else {
													logger.warn(
														`Unable to deliver signature update - no appropriate callbacks registered`,
													);
												}
											}
										} else {
											logger.warn(
												`Received signature_delta for non-thinking block or unknown blockId: ${blockId}`,
											);
										}
									} else {
										logger.warn(
											'Received signature_delta without blockId.',
										);
									}
								} // --- Tool Input Delta Handling ---
								else if (delta.type === 'input_json_delta') {
									const inputChunk = delta.partial_json || '';
									if (inputChunk) {
										// --- Update internal contentBlocksMap ---
										let blockUpdated = false;
										let targetBlockId: string | undefined =
											undefined;

										// 1. Try finding block by ID
										if (blockId) {
											const block =
												this.contentBlocksMap.get(
													blockId,
												);
											if (
												block &&
												block.type === 'tool_use'
											) {
												block.partialInputString =
													(block.partialInputString ||
														'') + inputChunk;
												this.contentBlocksMap.set(
													blockId,
													block,
												);
												blockUpdated = true;
												targetBlockId = blockId;
											}
										}

										// 2. Try finding block by Index if ID didn't work or wasn't present
										if (
											!blockUpdated &&
											blockIndex !== undefined
										) {
											for (const [
												id,
												block,
											] of this.contentBlocksMap.entries()) {
												if (
													block.index ===
														blockIndex &&
													block.type === 'tool_use'
												) {
													block.partialInputString =
														(block.partialInputString ||
															'') + inputChunk;
													this.contentBlocksMap.set(
														id,
														block,
													);
													blockUpdated = true;
													targetBlockId = id;
													break; // Found and updated
												}
											}
										}

										// Matching update to the tool calls map
										if (
											targetBlockId &&
											this.toolCallsMap.has(targetBlockId)
										) {
											const toolCall =
												this.toolCallsMap.get(
													targetBlockId,
												);
											toolCall.partialInputString =
												(toolCall.partialInputString ||
													'') + inputChunk;
											toolCall.status = 'in_progress';
											this.toolCallsMap.set(
												targetBlockId,
												toolCall,
											);
										}

										// 3. Log if block couldn't be reliably identified
										if (!blockUpdated) {
											logger.warn(
												`Could not find target tool_use block for input delta. ID: ${blockId}, Index: ${blockIndex}. Input delta might be orphaned. Content: "${inputChunk.substring(0, 50)}..."`,
											);
										} else if (targetBlockId) {
											logger.debug(
												`Updated tool_use block ${targetBlockId} with input chunk: ${inputChunk.length} chars`,
											);
										}

										// --- Trigger onToolCallUpdate callback ---
										// Find the block again to pass context if needed, but the primary argument is the chunk
										const toolBlock = targetBlockId
											? this.contentBlocksMap.get(
													targetBlockId,
												)
											: undefined;
										if (
											toolBlock &&
											toolBlock.type === 'tool_use'
										) {
											const toolCallUpdate: ClaudeToolCall =
												{
													id:
														toolBlock.id ||
														String(toolBlock.index), // Provide ID
													name: toolBlock.name || '', // Name should be known from content_block_start
													input: {}, // Input is partial, pass chunk separately? Or let caller accumulate? Let's pass the chunk.
													type: 'tool_use',
													status: 'in_progress',
													// Add partial input chunk for the callback consumer
													partialInputChunk:
														inputChunk,
													accumulatedInput:
														toolBlock.partialInputString ||
														'',
												};
											onToolCallUpdate(toolCallUpdate);
										}
									}
								}
								break; // End of content_block_delta case

							case 'content_block_stop':
								// No changes needed here specifically for text delta, but ensure thinking block logic is correct
								const stoppedBlockId = event.content_block?.id;
								const stoppedBlockIndex = event.index;
								const stoppedBlock = stoppedBlockId
									? this.contentBlocksMap.get(stoppedBlockId)
									: undefined;

								// Check if this is a thinking block that's completed
								if (
									stoppedBlock &&
									stoppedBlock.type === 'thinking' &&
									messageId &&
									enableExtendedThinking
								) {
									if (activeThinkingBlock) {
										// Ensure we have active content for this block
										thinkingContent.push(
											activeThinkingBlock,
										);
										logger.debug(
											`COMPLETE THINKING BLOCK:\n${activeThinkingBlock}\n${'='.repeat(80)}`,
										);

										// Store the thinking block (existing logic seems okay, ensure await)
										thinkingProgress = Math.min(
											98,
											thinkingProgress + 3,
										);
										await this.updateThinkingContent(
											messageId,
											thinkingContent.join('\n\n'), // Store all completed blocks so far
											thinkingProgress,
										);

										onThinkingProgress({
											progress: thinkingProgress,
											status: 'thinking_block_complete',
											totalChars: totalThinkingChars,
											completedBlocks:
												thinkingContent.length,
										});

										// Reset active thinking block for the next potential one
										activeThinkingBlock = '';
									}
								}
								// Check if this is a tool use block that's completed (final input parsing happens later in extractResponseContent)
								else if (
									stoppedBlock &&
									stoppedBlock.type === 'tool_use'
								) {
									logger.info(
										`Tool use block ${stoppedBlockId || stoppedBlockIndex} stopped.`,
									);
									// Mark status as potentially ready for execution?
									stoppedBlock.status = 'input_complete'; // Custom status to indicate stream end
									if (stoppedBlockId) {
										this.contentBlocksMap.set(
											stoppedBlockId,
											stoppedBlock,
										);

										// Update the tool calls map as well
										if (
											this.toolCallsMap.has(
												stoppedBlockId,
											)
										) {
											const toolCall =
												this.toolCallsMap.get(
													stoppedBlockId,
												);
											toolCall.status = 'input_complete';

											// Try to parse the complete input if possible
											if (toolCall.partialInputString) {
												try {
													toolCall.input = JSON.parse(
														toolCall.partialInputString,
													);
													logger.debug(
														`Successfully parsed complete input for tool ${toolCall.name}`,
													);
												} catch (error) {
													logger.error(
														`Failed to parse input for tool ${toolCall.name}: ${error}`,
													);
													toolCall.input = {}; // Reset to empty if parse fails
												}
											}

											this.toolCallsMap.set(
												stoppedBlockId,
												toolCall,
											);

											// fire onToolCallComplete so StreamingService can record final tool call
											const finalToolCall =
												this.toolCallsMap.get(
													stoppedBlockId,
												)!;
											onToolCallComplete(finalToolCall);
										}
									}
								}
								break; // End of content_block_stop case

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
									// *** START OF FIX ***
									// Check if there's pending content in the active block when the message stops
									if (activeThinkingBlock) {
										logger.debug(
											`Pushing final activeThinkingBlock content to thinkingContent array before saving.`,
										);
										thinkingContent.push(
											activeThinkingBlock,
										);
										// Optionally clear it, though it's about to go out of scope anyway
										// activeThinkingBlock = '';
									}
									// *** END OF FIX ***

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
									} else {
										// Handle case where usage might be missing (less likely but good practice)
										logger.warn(
											`[${requestId}] Output token usage missing in message_stop event.`,
										);
										await MessageModel.update(
											// Add await here
											{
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

					// Additional logging for parallel tool calls if any
					if (this.toolCallsMap.size > 0) {
						logger.info(
							`Generated ${this.toolCallsMap.size} parallel tool calls in this response`,
						);
					}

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
	 * Determine if a query likely needs multiple tool calls
	 * This helps decide when to add parallel tool instructions to the system message
	 */
	/**
	 * Determine if a query likely needs multiple tool calls
	 * This helps decide when to add parallel tool instructions to the system message
	 */
	private isComplexQueryNeedingMultipleTools(query: string): boolean {
		if (!query) return false;

		// Queries with explicit multiple questions
		if (query.includes('?') && query.split('?').length > 2) {
			return true;
		}

		// Queries with multiple distinct requests
		const multiRequestPatterns = [
			/and also/i,
			/additionally/i,
			/as well as/i,
			/furthermore/i,
			/moreover/i,
			/in addition/i,
			/multiple|several|various|different/i,
			/compare|comparison|versus|vs\./i,
			/step[s]? by step/i,
			/first.*then.*finally/i,
		];

		for (const pattern of multiRequestPatterns) {
			if (pattern.test(query)) {
				return true;
			}
		}

		// Queries asking for comprehensive analysis
		const comprehensivePatterns = [
			/comprehensive|thorough|detailed|complete|full|in-depth/i,
			/analyze all|full analysis|detailed analysis/i,
			/multi-?faceted|multi-?dimensional/i,
		];

		let comprehensiveMatches = 0;
		for (const pattern of comprehensivePatterns) {
			if (pattern.test(query)) {
				comprehensiveMatches++;
			}
		}

		if (comprehensiveMatches >= 2) {
			return true;
		}

		// Long queries are likely to have multiple components
		if (query.length > 400) {
			return true;
		}

		return false;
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
				'Content blocks map is empty or not initialized, returning empty content',
			);
			return [];
		}

		const contentBlocks: any[] = [];

		// Convert the map of blocks to an array and sort by index to maintain correct order
		const sortedBlockEntries = [...this.contentBlocksMap.entries()].sort(
			(a, b) => {
				const indexA = a[1]?.index || 0;
				const indexB = b[1]?.index || 0;
				return indexA - indexB;
			},
		);

		// Track all text blocks for proper reconstruction
		const textBlocks: { index: number; text: string; id: string }[] = [];
		const toolBlocks: { index: number; tool: any; id: string }[] = [];

		// First pass - separate text and tool blocks while preserving order
		for (const [blockId, block] of sortedBlockEntries) {
			if (!block) continue;

			if (block.type === 'text') {
				textBlocks.push({
					index: block.index || 0,
					text: block.text || '',
					id: blockId,
				});
			} else if (block.type === 'tool_use') {
				let parsedInput = {};
				// Try parsing the accumulated partial input string
				if (block.partialInputString) {
					try {
						parsedInput = JSON.parse(block.partialInputString);
					} catch (error) {
						logger.error(
							`Failed to parse tool input for block ${blockId}. Error: ${error}`,
						);
						parsedInput = {
							_parsing_error: `Failed to parse input: ${error}`,
							_raw_input: block.partialInputString,
						};
					}
				}

				toolBlocks.push({
					index: block.index || 0,
					tool: {
						type: 'tool_use',
						id: blockId,
						name: block.name,
						input: parsedInput,
						status: block.status,
					},
					id: blockId,
				});
			}
		}

		// Second pass - reconstruction in order
		const allBlocks = [...textBlocks, ...toolBlocks].sort(
			(a, b) => a.index - b.index,
		);

		for (const block of allBlocks) {
			if ('text' in block) {
				contentBlocks.push({
					type: 'text',
					text: block.text,
					id: block.id,
				});
			} else if ('tool' in block) {
				contentBlocks.push(block.tool);
			}
		}

		logger.info(
			`Extracted ${contentBlocks.length} content blocks from stream response for final output.`,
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
		// Ensure this function is async
		messageId: string,
		content: string,
		progress: number,
	): Promise<void> {
		// Add return type Promise<void>
		try {
			logger.info(
				`Saving ${content.length} chars of thinking content to message ${messageId}`,
			);
			if (content.length > 0) {
				const preview = content.substring(0, 100);
				logger.debug(
					`Thinking content preview: ${preview}${content.length > 100 ? '...' : ''}`,
				);
			} else {
				logger.warn(
					`Attempting to save 0 chars of thinking content for message ${messageId}.`,
				);
			}

			await MessageModel.update(
				// Ensure await is used
				{
					thinkingContent: content,
					thinkingProgress: progress,
					hasThinking: true, // Ensure this is set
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
			// Optionally re-throw or handle more gracefully
			// throw error;
		}
	}

	/**
	 * Extract tool calls from Claude response content
	 * Enhanced to better handle multiple parallel tool calls
	 *
	 * @param content Response content array
	 * @returns Array of tool calls
	 */
	extractToolCalls(content: ClaudeResponse['content']): ClaudeToolCall[] {
		if (!content || content.length === 0) {
			return [];
		}

		try {
			// Extract tool calls using custom type guard
			const toolCalls = content
				.filter(
					(
						block,
					): block is ClaudeToolCall => // Use custom type guard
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
					type: block.type, // Keep 'tool_use'
					status: block.status, // Include the status property
				}));

			// Log details about parallel tool calls for analytics
			if (toolCalls.length > 1) {
				logger.info(
					`Extracted ${toolCalls.length} parallel tool calls from Claude response`,
				);

				// Group tools by type for better understanding of parallel call patterns
				const toolsByName = toolCalls.reduce(
					(acc, tool) => {
						acc[tool.name] = (acc[tool.name] || 0) + 1;
						return acc;
					},
					{} as Record<string, number>,
				);

				logger.debug(
					`Tool call distribution: ${JSON.stringify(toolsByName)}`,
				);
			}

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
			let thinkingSignature: string | undefined;
	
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
					
					// CRITICAL: Capture the signature from the thinking block
					if ('signature' in block && typeof block.signature === 'string') {
						thinkingSignature = block.signature;
						logger.debug(`Extracted thinking signature: ${thinkingSignature.substring(0, 20)}...`);
						
						// Store the signature where it can be retrieved later
						// This could be in a class property or in the message DB record
						this.latestThinkingSignature = thinkingSignature;
					}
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
	 * Extract text content from Claude response
	 */
	extractTextContent(content: ClaudeResponse['content']): string {
		if (!content || !Array.isArray(content) || content.length === 0) {
			return '';
		}

		const textParts: string[] = [];
		try {
			for (const block of content) {
				// Explicitly check if the block is of type 'text' and has a 'text' property
				if (
					block !== null &&
					typeof block === 'object' &&
					block.type === 'text' && // Check the type discriminant
					typeof block.text === 'string' // Ensure the text property exists and is a string
					// No check for 'id' here
				) {
					// If it meets the criteria, add its text to our list
					textParts.push(block.text);
				}
				// Silently ignore other block types (tool_use, thinking, etc.) for this function
			}

			// Join the collected text parts
			return textParts.join('\n');
		} catch (error) {
			logger.error('Error during text content extraction:', error);
			return ''; // Return empty on error
		}
	}

	/**
	 * Process response content to ensure proper citation formatting.
	 * This version validates the index attribute of <cite> tags
	 * and removes the tags (keeping inner content) if the index is malformed.
	 *
	 * @param content The text content potentially containing citations.
	 * @returns Processed text content.
	 */
	processCitationsInResponse(content: string): string {
		if (
			!content ||
			typeof content !== 'string' ||
			!content.includes('<cite')
		) {
			return content;
		}

		try {
			// Regex to find <cite index="...">...</cite> tags
			// It captures:
			// 1: The value of the index attribute (non-greedy)
			// 2: The inner content between the tags (non-greedy)
			const citationRegex =
				/<cite\s+index="([^"]*?)"\s*>(.*?)<\/antml:cite>/gs;

			// Pattern to validate the index format (e.g., "1-10", "1-10:5", "1-10,12-20")
			const validIndexPattern =
				/^\d+-\d+(?::\d+)?(?:,\s*\d+-\d+(?::\d+)?)*$/;

			const processedContent = content.replace(
				citationRegex,
				(match, indexValue, innerText) => {
					// Validate the captured index attribute value
					if (
						indexValue &&
						validIndexPattern.test(indexValue.trim())
					) {
						// Index looks valid, keep the original tag unchanged
						// logger.debug(`Valid citation found: ${match}`);
						return match;
					} else {
						// Index is missing, empty, or invalid format
						logger.warn(
							`Found malformed or invalid citation index: "${indexValue}". Removing tags, keeping content: "${innerText.substring(0, 50)}..."`,
						);
						// Return only the inner text, effectively removing the invalid tags
						return innerText;
					}
				},
			);

			// Optional: Add checks for stray opening/closing tags if needed

			return processedContent;
		} catch (error) {
			logger.error('Error processing citations in response:', error);
			return content; // Return original content if regex processing fails
		}
	}

	/**
	 * Convert tools to Claude format with enhanced support for parallel tool execution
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

			// Convert filtered tools to Claude format with improved schema handling
			const claudeTools = filteredTools
				.filter(
					(tool) =>
						tool?.function?.name && tool?.function?.parameters,
				)
				.map((tool) => {
					const { name, description, parameters, examples } =
						tool.function;
					const schema = { ...parameters };
					if (!schema.type) schema.type = 'object';

					// Ensure required field is preserved (this might already be handled by spread)
					if (!schema.required && tool.function.required) {
						schema.required = tool.function.required;
					}

					// Enhance property descriptions for required params
					if (
						schema.properties &&
						schema.required &&
						Array.isArray(schema.required)
					) {
						schema.required.forEach((requiredParam: string) => {
							// Added type :string
							if (
								schema.properties[requiredParam] &&
								typeof schema.properties[requiredParam]
									.description === 'string'
							) {
								// Prefix description only if not already prefixed
								if (
									!schema.properties[
										requiredParam
									].description.startsWith('REQUIRED:')
								) {
									schema.properties[
										requiredParam
									].description =
										`REQUIRED: ${schema.properties[requiredParam].description}`;
								}
							} else if (schema.properties[requiredParam]) {
								// If description is missing, add a basic one noting requirement
								schema.properties[requiredParam].description =
									`REQUIRED. (No description provided)`;
							}
						});
					}

					// Add parallel guidance to tool description for knowledge tools
					let enhancedDescription = description;
					if (name === 'retrieve_real_estate_knowledge') {
						enhancedDescription = `${description} For complex queries, multiple calls to this tool with different specific parameters may be needed to gather comprehensive information.`;
					}

					// Build the tool definition
					const toolDefinition: any = {
						name,
						// Use the enhanced description function
						description: this.enhanceToolDescription(
							enhancedDescription,
							schema.required,
						),
						input_schema: schema,
					};

					// Add examples if available
					if (
						examples &&
						Array.isArray(examples) &&
						examples.length > 0
					) {
						// Ensure examples are correctly formatted for Claude (usually just the input part)
						toolDefinition.examples = examples.map((ex) => ({
							input: ex.input || ex,
						})); // Adjust if needed
					}

					logger.debug(
						`Converted tool ${name} to Claude format: ${JSON.stringify(toolDefinition.input_schema.required)}`,
					);
					return toolDefinition;
				});

			logger.debug(
				`Converted ${claudeTools.length} tools to Claude format`,
			);
			return claudeTools;
		} catch (error) {
			logger.error('Error converting tools to Claude format:', error);
			return [];
		}
	}

	/**
	 * Enhance tool description to highlight required parameters
	 */
	private enhanceToolDescription(
		description: string,
		requiredParams?: string[],
	): string {
		if (
			!requiredParams ||
			!Array.isArray(requiredParams) ||
			requiredParams.length === 0
		) {
			return description;
		}
		// Add required parameters to description for clarity only if not already present
		const requiredListString = `Required parameters: [${requiredParams.join(', ')}]`;
		if (
			!description.includes(requiredListString) &&
			!description.includes('Required parameters:')
		) {
			return `${description} ${requiredListString}.`;
		}
		return description;
	}
}

// Create singleton instance
export const claudeService = new ClaudeService();