/**
 * @file ClaudeService.ts
 * Elegant, production-grade service for Anthropic Claude API integration
 *
 * This service provides a robust interface to interact with Claude,
 * handling streaming, tool calls, error management, and content extraction.
 */

import Anthropic from '@anthropic-ai/sdk';
import { MessageStreamEvent } from '@anthropic-ai/sdk/resources';
import logger from '../../lib/logger';
import { EventEmitter } from 'events';
import {
	ClaudeToolCall,
	ClaudeResponse,
	StreamingOptions,
	MessageAttachment,
} from './types';
import { JsonAccumulator } from './jsonAccumulator';

import { ToolResult } from './types';

export interface ExtendedToolResult extends ToolResult {
	ui_controls?: any[] | null;
}

// Type for text blocks in Claude response
interface TextBlock {
	type: 'text';
	text: string;
	id: string;
}

// Type for Claude tool definitions
export interface ClaudeToolDefinition {
	name: string;
	description: string;
	input_schema: Record<string, any>;
}

/**
 * Safely stringify objects for logging with size limits
 */
function safeJsonStringify(obj: any, maxLength = 2000): string {
	try {
		const stringified = JSON.stringify(obj, null, 2);
		if (stringified.length <= maxLength) {
			return stringified;
		}
		// Truncate and indicate truncation
		return (
			stringified.substring(0, maxLength) +
			`... [truncated, total length: ${stringified.length}]`
		);
	} catch (error) {
		return `[Error stringifying object: ${error}]`;
	}
}

/**
 * ClaudeService
 *
 * Elegantly interfaces with Anthropic's Claude API providing
 * streaming, tool handling, error management, and content extraction.
 */
export class ClaudeService {
	private anthropic: Anthropic;
	private model: string;
	private maxTokens: number;
	private maxRetries: number;
	private initialRetryDelay: number;
	private streamTimeout: number;
	private jsonAccumulators = new Map<string, JsonAccumulator>();

	/**
	 * Creates a new ClaudeService instance with proper configuration.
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

			// Configuration with sensible defaults
			this.model =
				process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219';
			this.maxTokens = this.parseEnvInt('CLAUDE_MAX_TOKENS', 2048);
			this.maxRetries = this.parseEnvInt('MAX_RETRIES', 3);
			this.initialRetryDelay = this.parseEnvInt(
				'INITIAL_RETRY_DELAY',
				1000,
			);
			this.streamTimeout = this.parseEnvInt('STREAM_TIMEOUT', 300000); // 5 minutes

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

	private getMinimalDefaults(toolName: string): any {
		switch (toolName) {
			case 'lookup_property_data':
				return { action: 'get_active_listings' };

			case 'manage_client_information':
				// For client info, we can't provide a valid default without a clientId
				// The handler will have to reject this operation
				return { action: 'update_client_details' };

			case 'generate_ui_controls':
				return { commands: [{ type: 'TOGGLE_SIDEBAR', state: true }] };

			case 'retrieve_document_content':
				// Without a documentId, this will fail in the handler
				return {};

			default:
				return {};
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
	 * Stream a message from Claude API with robust error handling
	 * and proper tool call management
	 */
	async streamMessage(
		params: {
			model: string;
			max_tokens: number;
			messages: any[];
			system?: string;
			temperature?: number;
			tools?: any[];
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
		} = options;

		let retries = 0;
		let lastError: Error | null = null;

		// Check for empty messages and fix them (prevent API errors)
		// Replace the existing message validation section in streamMessage method
		// with this more comprehensive validation

		// Improved message content validation
		params.messages = params.messages.map((msg) => {
			// Handle string content
			if (typeof msg.content === 'string') {
				if (!msg.content || msg.content.trim() === '') {
					logger.warn(
						`Found empty string message content, replacing with placeholder`,
					);
					return { ...msg, content: 'Processing request...' };
				}
				return msg;
			}

			// Handle array content (structured content blocks)
			if (Array.isArray(msg.content)) {
				// If array is empty, replace with a placeholder text block
				if (msg.content.length === 0) {
					logger.warn(
						`Found message with empty content array, replacing with placeholder`,
					);
					return {
						...msg,
						content: [
							{ type: 'text', text: 'Processing request...' },
						],
					};
				}

				// Fix or remove empty text blocks
				const fixedContent = msg.content.filter((block: any) => {
					// Skip null or undefined blocks
					if (!block) {
						logger.warn(
							`Found null/undefined block in message content, filtering out`,
						);
						return false;
					}

					// Ensure all text blocks have non-empty text
					if (block.type === 'text') {
						if (!block.text || block.text.trim() === '') {
							logger.warn(
								`Found text block with empty text, filtering out`,
							);
							return false;
						}
					}

					// Keep the block
					return true;
				});

				// If we filtered out all blocks, add a placeholder
				if (fixedContent.length === 0) {
					logger.warn(
						`All content blocks were invalid, adding placeholder block`,
					);
					fixedContent.push({
						type: 'text',
						text: 'Processing request...',
					});
				}

				return { ...msg, content: fixedContent };
			}

			// Handle null/undefined content
			if (msg.content === null || msg.content === undefined) {
				logger.warn(
					`Found null/undefined message content, replacing with placeholder`,
				);
				return { ...msg, content: 'Processing request...' };
			}

			// If we get here, content is in an unexpected format
			// Log it and replace with placeholder to be safe
			logger.warn(
				`Found message with unexpected content format: ${typeof msg.content}, replacing with placeholder`,
			);
			return { ...msg, content: 'Processing request...' };
		});

		// Event emitter for tool call coordination
		const toolEvents = new EventEmitter();

		// Enhanced logging of request parameters
		logger.info(
			`Claude API request to ${params.model} with ${params.max_tokens} max tokens`,
		);
		logger.debug(`Message count: ${params.messages.length}`);

		// Check if we're using Claude 3.7 Sonnet, which might have different behavior
		const isClaudeSonnet =
			params.model && params.model.includes('claude-3-7-sonnet');
		logger.info(`Claude 3.7 Sonnet detected: ${isClaudeSonnet}`);

		// Log the system message for context
		if (params.system) {
			logger.debug(
				`System message (first 100 chars): ${params.system.substring(0, 100)}...`,
			);
		}

		// Log if tools are included
		if (params.tools) {
			logger.info(`Request includes ${params.tools.length} tools:`);
			params.tools.forEach((tool, idx) => {
				logger.debug(
					`Tool ${idx + 1}: ${tool.name} - ${tool.description?.substring(0, 50) || '[no description]'}...`,
				);
			});

			// Log detailed tool schemas
			logger.debug(
				`Tool schemas: ${safeJsonStringify(
					params.tools.map((t) => ({
						name: t.name,
						schema_properties: Object.keys(
							t.input_schema?.properties || {},
						),
					})),
				)}`,
			);
		}

		while (retries <= this.maxRetries) {
			try {
				// Validate API key before making request
				if (!this.anthropic.apiKey) {
					throw new Error('Claude API key is missing');
				}

				// Ensure required fields are present
				if (!params.model || !params.max_tokens || !params.messages) {
					throw new Error(
						'Required parameters missing: model, max_tokens, or messages',
					);
				}

				// Use original params and ensure streaming is enabled
				const streamParams = {
					...params,
					stream: true,
				};

				// Call onStart callback
				onStart();

				logger.info(
					`Starting Claude API stream with model ${params.model}`,
				);

				// Final pre-flight check for empty content blocks
				let hasValidationIssues = false;
				streamParams.messages.forEach((msg, idx) => {
					if (Array.isArray(msg.content)) {
						const hasEmptyTextBlock = msg.content.some(
							(block: any) =>
								block?.type === 'text' &&
								(!block.text || block.text.trim() === ''),
						);

						if (hasEmptyTextBlock || msg.content.length === 0) {
							hasValidationIssues = true;
							logger.error(
								`Message ${idx} has empty content blocks or empty array just before API call`,
							);

							// Fix the issue directly
							const validBlocks = msg.content.filter(
								(block: any) =>
									!(
										block?.type === 'text' &&
										(!block.text ||
											block.text.trim() === '')
									),
							);

							if (validBlocks.length === 0) {
								streamParams.messages[idx].content = [
									{
										type: 'text',
										text: 'Processing request...',
									},
								];
								logger.info(
									`Fixed message ${idx} by adding placeholder block`,
								);
							} else {
								streamParams.messages[idx].content =
									validBlocks;
								logger.info(
									`Fixed message ${idx} by filtering invalid blocks`,
								);
							}
						}
					} else if (
						typeof msg.content === 'string' &&
						(!msg.content || msg.content.trim() === '')
					) {
						hasValidationIssues = true;
						logger.error(
							`Message ${idx} has empty string content just before API call`,
						);
						streamParams.messages[idx].content =
							'Processing request...';
						logger.info(
							`Fixed message ${idx} by adding placeholder text`,
						);
					}
				});

				if (hasValidationIssues) {
					logger.warn(
						`Fixed validation issues in messages just before API call`,
					);
				}

				// Initialize the stream
				const stream = (await this.anthropic.messages.create(
					streamParams,
				)) as unknown as AsyncIterable<MessageStreamEvent>;

				// Track the full message as it's built from stream events
				const fullContent: (TextBlock | ClaudeToolCall)[] = [];
				const fullMessage: ClaudeResponse = {
					id: '',
					content: [],
					model: this.model,
					role: 'assistant',
					type: 'message',
					usage: { input_tokens: 0, output_tokens: 0 },
				};

				// Track tool calls with state management
				const activeToolCalls = new Map<string, ClaudeToolCall>();
				const activeTextBlocks = new Map<string, TextBlock>();
				const pendingToolDeltas = new Map<
					string,
					Record<string, unknown>[]
				>();

				// NEW: Track JSON deltas for tool calls
				const pendingJsonDeltas = new Map<string, string>();

				// Process the stream with timeout protection
				const streamTimeout = setTimeout(() => {
					logger.warn('Claude API stream timeout reached');
					onError(new Error('Stream timeout reached'));
				}, this.streamTimeout);

				logger.info(
					`Stream started with ${this.streamTimeout}ms timeout`,
				);

				try {
					// Process stream events
					let eventCount = 0;

					// Log summary of key events
					const eventSummary = {
						message_start: 0,
						content_block_start: 0,
						content_block_delta: 0,
						content_block_stop: 0,
						message_delta: 0,
						message_stop: 0,
						tool_use_events: 0,
						text_events: 0,
						error_events: 0,
						input_json_delta_events: 0,
					};

					logger.info(`Beginning stream event processing`);

					for await (const event of stream) {
						eventCount++;

						// Log stream event for debugging
						const isSignificantEvent =
							eventCount % 50 === 0 ||
							event.type === 'message_start' ||
							event.type === 'message_stop' ||
							(event.type === 'content_block_start' &&
								(event.content_block as any).type ===
									'tool_use');

						if (isSignificantEvent) {
							logger.debug(
								`Stream event ${eventCount}: ${event.type}`,
							);
						}

						// Update event summary
						if (event.type in eventSummary) {
							eventSummary[
								event.type as keyof typeof eventSummary
							]++;
						}

						// Process event based on type
						switch (event.type) {
							case 'message_start':
								fullMessage.id = event.message.id;
								logger.info(
									`Message started: ${event.message.id}`,
								);

								// Log more details about the message
								if (event.message) {
									logger.debug(
										`Message metadata: ${safeJsonStringify({
											id: event.message.id,
											model: event.message.model,
											role: event.message.role,
											type: event.message.type,
											has_content: Array.isArray(
												event.message.content,
											),
											content_length: Array.isArray(
												event.message.content,
											)
												? event.message.content.length
												: 0,
										})}`,
									);
								}
								break;

							case 'content_block_start':
								if (event.content_block.type === 'tool_use') {
									const blockId = event.content_block.id;
									logger.info(
										`Tool use block started: ${event.content_block.name} (${blockId})`,
									);

									// Log detailed information about the tool use block
									logger.debug(
										`Tool block details: ${safeJsonStringify(
											{
												id: blockId,
												name: event.content_block.name,
												type: event.content_block.type,
												index: event.index,
											},
										)}`,
									);

									eventSummary.tool_use_events++;

									// Create new tool call with 'starting' status
									const newToolCall: ClaudeToolCall = {
										id: blockId,
										name: event.content_block.name,
										input: {},
										type: 'tool_use',
										status: 'starting',
									};

									// Track it
									activeToolCalls.set(blockId, newToolCall);
									pendingToolDeltas.set(blockId, []);

									// Initialize JSON delta tracking for this tool call
									pendingJsonDeltas.set(blockId, '');

									logger.info(
										`Tool call created and tracked: ${newToolCall.name} (${blockId})`,
									);

									// Notify listeners
									onToolCall(newToolCall);
								} else if (
									event.content_block.type === 'text'
								) {
									eventSummary.text_events++;

									// Add type assertion for safety
									const blockId = (event.content_block as any)
										.id;
									// Initialize text block
									activeTextBlocks.set(blockId, {
										type: 'text',
										text: '',
										id: blockId,
									});

									logger.debug(
										`Text block started: ${blockId}`,
									);
								}
								break;

							case 'content_block_delta': {
								const indexStr = String(event.index);
								const delta = event.delta as Record<
									string,
									any
								>;

								// Log EVERY delta event for debugging
								logger.info(
									`RAW DELTA EVENT: index=${indexStr}, type=${delta.type || 'unknown'}, data=${JSON.stringify(delta)}`,
								);

								// Update event summary for different delta types
								if (delta.type === 'input_json_delta') {
									eventSummary.input_json_delta_events++;
								}

								if (delta.type === 'text_delta') {
									// Get or create the text block
									let textBlock =
										activeTextBlocks.get(indexStr);
									if (!textBlock) {
										textBlock = {
											type: 'text',
											text: '',
											id: indexStr,
										};
										activeTextBlocks.set(
											indexStr,
											textBlock,
										);
										logger.debug(
											`Created missing text block: ${indexStr}`,
										);
									}

									// Update the text
									textBlock.text += delta.text;

									// Log significant chunks (first chunk, every 100th, or contains special chars)
									const isSignificantChunk =
										textBlock.text.length <=
											delta.text.length || // First chunk
										eventCount % 100 === 0 || // Every 100th event
										/[`{}[\]]/g.test(delta.text); // Contains brackets or braces

									if (isSignificantChunk) {
										logger.debug(
											`Text delta for block ${indexStr}: "${delta.text.substring(0, 50)}${delta.text.length > 50 ? '...' : ''}"`,
										);
									}

									// Call onChunk callback with updates
									onChunk(delta.text, textBlock.text);
								}

								/**
								 * Updated content_block_delta case handler for input_json_delta events
								 * Replace the existing input_json_delta handling block completely
								 */
								// Handle input_json_delta events (specific to Claude 3.7 Sonnet)
								else if (delta.type === 'input_json_delta') {
									try {
										// Get the partial JSON fragment
										const partialJson =
											delta.partial_json || '';
										logger.info(
											`JSON DELTA received: index=${indexStr}, content=${partialJson}`,
										);

										// First, try to find the tool call by index
										let toolCall =
											activeToolCalls.get(indexStr);

										// If not found by index, try to find any active tool call
										if (!toolCall) {
											logger.info(
												`No tool call found with index ${indexStr}, searching active tool calls...`,
											);
											for (const [
												callId,
												call,
											] of activeToolCalls.entries()) {
												logger.info(
													`Checking active tool call: ${callId}, status: ${call.status}`,
												);
												// We want an in-progress tool call
												if (call.status !== 'ready') {
													toolCall = call;
													logger.info(
														`Using tool call ${callId} for JSON delta processing`,
													);
													break;
												}
											}
										}

										if (!toolCall) {
											logger.warn(
												`No active tool call found for JSON delta with index ${indexStr}`,
											);
											continue; // Skip this event but continue processing the stream
										}

										// Use tool call ID as key for accumulator
										const accumulatorKey = toolCall.id;

										// Get or create a JSON accumulator for this tool call
										if (
											!this.jsonAccumulators.has(
												accumulatorKey,
											)
										) {
											const accumulator =
												new JsonAccumulator(
													`${toolCall.name}-${accumulatorKey.substring(0, 6)}`,
												);
											this.jsonAccumulators.set(
												accumulatorKey,
												accumulator,
											);
											logger.info(
												`Created new JSON accumulator for tool call ${accumulatorKey} (${toolCall.name})`,
											);
										}

										// Add the fragment to the accumulator and log the current state
										const accumulator =
											this.jsonAccumulators.get(
												accumulatorKey,
											);
										if (accumulator) {
											logger.info(
												`Adding JSON fragment to accumulator ${accumulatorKey}: '${partialJson}'`,
											);
											accumulator.add(partialJson);
											logger.info(
												`Current accumulated JSON: ${accumulator.getAccumulated()}`,
											);
										} else {
											logger.warn(
												`JSON accumulator for key ${accumulatorKey} not found`,
											);
										}

										// Check if we have a valid JSON object
										const result = accumulator?.getResult();
										if (result) {
											// Update the tool call with the parsed JSON
											toolCall.input = result;
											toolCall.status = 'in_progress';

											logger.info(
												`Updated tool input from JSON accumulator: ${JSON.stringify(toolCall.input)}`,
											);
											onToolCallUpdate(toolCall);
										}
									} catch (deltaError) {
										logger.error(
											'Error processing JSON delta:',
											deltaError,
										);
										logger.error(
											'Error stack:',
											deltaError instanceof Error
												? deltaError.stack
												: 'No stack trace',
										);
									}
								}

								// Handle regular input deltas or other types
								else if (activeToolCalls.has(indexStr)) {
									// This is a delta for an active tool call - process it
									logger.info(
										`TOOL CALL DELTA for ${indexStr}: ${JSON.stringify(delta)}`,
									);

									try {
										// Get the tool call
										const toolCall =
											activeToolCalls.get(indexStr);
										if (toolCall) {
											let didUpdate = false;

											// Try multiple ways to extract input data
											if (delta.input) {
												// Original approach
												toolCall.input = {
													...toolCall.input,
													...delta.input,
												};
												logger.info(
													`FOUND INPUT IN DELTA: ${JSON.stringify(delta.input)}`,
												);
												didUpdate = true;
											} else if (delta.tool_input) {
												// Alternative property name
												toolCall.input = {
													...toolCall.input,
													...delta.tool_input,
												};
												logger.info(
													`FOUND TOOL_INPUT IN DELTA: ${JSON.stringify(delta.tool_input)}`,
												);
												didUpdate = true;
											} else if (delta.content) {
												// Another possible property
												toolCall.input = {
													...toolCall.input,
													...delta.content,
												};
												logger.info(
													`FOUND CONTENT IN DELTA: ${JSON.stringify(delta.content)}`,
												);
												didUpdate = true;
											} else if (
												typeof delta === 'object'
											) {
												// As a last resort, try the whole delta
												// Create a new object instead of modifying the original
												const cleanDelta: Record<
													string,
													any
												> = {};

												// Copy properties except 'type'
												Object.entries(delta).forEach(
													([key, value]) => {
														if (key !== 'type') {
															cleanDelta[key] =
																value;
														}
													},
												);

												if (
													Object.keys(cleanDelta)
														.length > 0
												) {
													toolCall.input = {
														...toolCall.input,
														...cleanDelta,
													};
													logger.info(
														`USING ENTIRE DELTA AS INPUT: ${JSON.stringify(cleanDelta)}`,
													);
													didUpdate = true;
												} else {
													logger.info(
														`EMPTY DELTA FOR TOOL CALL: ${JSON.stringify(delta)}`,
													);
												}
											}

											if (didUpdate) {
												// Updated input after processing
												logger.info(
													`TOOL CALL INPUT AFTER UPDATE: ${JSON.stringify(toolCall.input)}`,
												);

												// Mark as in progress and notify
												toolCall.status = 'in_progress';
												onToolCallUpdate(toolCall);
											}
										}
									} catch (deltaError) {
										logger.error(
											'Error processing possible tool call delta:',
											deltaError,
										);
										logger.error(
											'Problematic delta:',
											JSON.stringify(delta),
										);
									}
								} else {
									// This doesn't look like a text delta or tool call delta we recognize
									logger.info(
										`UNRECOGNIZED DELTA: index=${indexStr}, data=${JSON.stringify(delta)}`,
									);
								}
								break;
							}

							/**
							 * Updated content_block_stop case handler
							 * Replace the entire content_block_stop case
							 */
							case 'content_block_stop': {
								const blockIndexStr = String(event.index);

								if (activeToolCalls.has(blockIndexStr)) {
									const toolCall =
										activeToolCalls.get(blockIndexStr);
									if (toolCall) {
										// Check if we have valid input
										const hasInput =
											toolCall.input &&
											Object.keys(toolCall.input).length >
												0;

										// If we don't have valid input yet, do one final parse
										if (!hasInput) {
											logger.info(
												`Final parsing attempt for tool call ${blockIndexStr}`,
											);

											// Get the accumulator if it exists
											const accumulator =
												this.jsonAccumulators.get(
													blockIndexStr,
												);
											if (accumulator) {
												// Log the current state of the accumulator
												logger.info(
													`Final accumulated JSON: ${accumulator.getAccumulated()}`,
												);

												// Try final parsing with more aggressive cleaning
												const result =
													accumulator.finalParse();
												// Log the result of final parse
												logger.info(
													`Final parse result: ${result ? JSON.stringify(result) : 'null'}`,
												);

												if (
													result &&
													Object.keys(result).length >
														0
												) {
													toolCall.input = result;
													logger.info(
														`Final parse successful: ${JSON.stringify(toolCall.input)}`,
													);
												} else {
													// Use minimal defaults based on tool type
													toolCall.input =
														this.getMinimalDefaults(
															toolCall.name,
														);
													logger.warn(
														`Final parse failed, using minimal defaults for ${toolCall.name}`,
													);
												}
											} else {
												// Check if there's an accumulator with the tool call ID
												const toolAccumulator =
													this.jsonAccumulators.get(
														toolCall.id,
													);
												if (toolAccumulator) {
													logger.info(
														`Found accumulator by tool call ID: ${toolCall.id}`,
													);
													logger.info(
														`Final accumulated JSON: ${toolAccumulator.getAccumulated()}`,
													);

													// Try final parsing with more aggressive cleaning
													const result =
														toolAccumulator.finalParse();
													// Log the result of final parse
													logger.info(
														`Final parse result: ${result ? JSON.stringify(result) : 'null'}`,
													);

													if (
														result &&
														Object.keys(result)
															.length > 0
													) {
														toolCall.input = result;
														logger.info(
															`Final parse successful: ${JSON.stringify(toolCall.input)}`,
														);
													} else {
														// Use minimal defaults based on tool type
														toolCall.input =
															this.getMinimalDefaults(
																toolCall.name,
															);
														logger.warn(
															`Final parse failed, using minimal defaults for ${toolCall.name}`,
														);
													}
												} else {
													// No accumulator, use minimal defaults
													toolCall.input =
														this.getMinimalDefaults(
															toolCall.name,
														);
													logger.warn(
														`No JSON accumulator found for tool call ${blockIndexStr}, using minimal defaults`,
													);
												}
											}
										}

										// Clean up the accumulator
										this.jsonAccumulators.delete(
											blockIndexStr,
										);

										// Set status to 'ready' for processing
										toolCall.status = 'ready';

										// Log the complete tool call data
										logger.info(
											`Tool call completed: ${toolCall.name} (${toolCall.id})`,
										);
										logger.info(
											`COMPLETE TOOL CALL INPUT: ${JSON.stringify(toolCall.input)}`,
										);

										// Add to final message content
										fullContent.push(toolCall);

										// Notify listeners
										onToolCallComplete(toolCall);
										toolEvents.emit(
											'tool_call_complete',
											toolCall,
										);

										logger.info(
											`Tool call ${blockIndexStr} ready for processing`,
										);
									}
								} else if (
									activeTextBlocks.has(blockIndexStr)
								) {
									// Text block is complete - finalize it
									const textBlock =
										activeTextBlocks.get(blockIndexStr);
									if (textBlock) {
										// Log content length and preview
										logger.debug(
											`Text block ${blockIndexStr} completed with ${textBlock.text.length} characters`,
										);
										logger.debug(
											`Text preview: "${textBlock.text.substring(0, 50)}${textBlock.text.length > 50 ? '...' : ''}"`,
										);

										fullContent.push(textBlock);
										activeTextBlocks.delete(blockIndexStr);
									}
								}
								break;
							}

							case 'message_delta': {
								// Update usage stats
								const delta = event.delta as {
									usage?: {
										input_tokens: number;
										output_tokens: number;
									};
								};
								if (delta?.usage) {
									fullMessage.usage = delta.usage;
									logger.debug(
										`Updated usage: ${JSON.stringify(delta.usage)}`,
									);
								}
								break;
							}

							case 'message_stop':
								logger.info('Message stop event received');

								// Clean up all JSON accumulators
								this.jsonAccumulators.clear();

								// Finalize any active tool calls that haven't been completed
								for (const [
									callId,
									toolCall,
								] of activeToolCalls.entries()) {
									if (toolCall.status !== 'ready') {
										logger.info(
											`Finalizing incomplete tool call: ${toolCall.name} (${callId})`,
										);

										// Last attempt to parse any JSON delta
										const jsonDelta =
											pendingJsonDeltas.get(callId);
										if (
											jsonDelta &&
											Object.keys(toolCall.input)
												.length === 0
										) {
											try {
												// Process JSON one more time to ensure we didn't miss anything
												logger.info(
													`Final attempt to parse JSON delta during message_stop: ${jsonDelta}`,
												);

												// Extract the JSON from the accumulated delta
												let potentialJson = jsonDelta;
												const startIdx =
													potentialJson.indexOf('{');
												const endIdx =
													potentialJson.lastIndexOf(
														'}',
													) + 1;

												if (
													startIdx >= 0 &&
													endIdx > startIdx
												) {
													potentialJson =
														potentialJson.substring(
															startIdx,
															endIdx,
														);

													// Thoroughly clean the JSON string
													potentialJson =
														potentialJson
															.replace(
																/\\"/g,
																'"',
															) // Replace \" with "
															.replace(/"{/g, '{') // Replace "{ with {
															.replace(/}"/g, '}') // Replace }" with }
															.replace(
																/\\\\/g,
																'\\',
															) // Replace \\ with \
															.replace(
																/,\s*}/g,
																'}',
															); // Remove trailing commas

													try {
														const parsedJson =
															JSON.parse(
																potentialJson,
															);
														logger.info(
															`Successfully parsed final JSON during message_stop: ${JSON.stringify(parsedJson)}`,
														);
														toolCall.input =
															parsedJson;
													} catch (parseError) {
														logger.warn(
															`Failed to parse JSON during message_stop: ${parseError instanceof Error ? parseError.message : String(parseError)}`,
														);

														// If parsing fails, try regex extraction for property lookups
														if (
															toolCall.name ===
																'lookup_property_data' &&
															jsonDelta.includes(
																'"action"',
															)
														) {
															const actionMatch =
																jsonDelta.match(
																	/"action"\s*:\s*"([^"]+)"/,
																);
															if (
																actionMatch &&
																actionMatch[1]
															) {
																// Create a minimal valid input with at least the action
																const action =
																	actionMatch[1];
																logger.info(
																	`Manually extracted action "${action}" from delta`,
																);

																const manualInput: any =
																	{ action };

																// Extract other common parameters
																const cityMatch =
																	jsonDelta.match(
																		/"city"\s*:\s*"([^"]+)"/,
																	);
																if (cityMatch)
																	manualInput.city =
																		cityMatch[1];

																const stateMatch =
																	jsonDelta.match(
																		/"state"\s*:\s*"([^"]+)"/,
																	);
																if (stateMatch)
																	manualInput.state =
																		stateMatch[1];

																const minPriceMatch =
																	jsonDelta.match(
																		/"minPrice"\s*:\s*(\d+)/,
																	);
																if (
																	minPriceMatch
																)
																	manualInput.minPrice =
																		parseInt(
																			minPriceMatch[1],
																		);

																const maxPriceMatch =
																	jsonDelta.match(
																		/"maxPrice"\s*:\s*(\d+)/,
																	);
																if (
																	maxPriceMatch
																)
																	manualInput.maxPrice =
																		parseInt(
																			maxPriceMatch[1],
																		);

																const minBedroomsMatch =
																	jsonDelta.match(
																		/"minBedrooms"\s*:\s*(\d+)/,
																	);
																if (
																	minBedroomsMatch
																)
																	manualInput.minBedrooms =
																		parseInt(
																			minBedroomsMatch[1],
																		);

																const minBathroomsMatch =
																	jsonDelta.match(
																		/"minBathrooms"\s*:\s*(\d+)/,
																	);
																if (
																	minBathroomsMatch
																)
																	manualInput.minBathrooms =
																		parseInt(
																			minBathroomsMatch[1],
																		);

																logger.info(
																	`Manually extracted property tool input: ${JSON.stringify(manualInput)}`,
																);
																toolCall.input =
																	manualInput;
															} else {
																// If we can't extract action but know it's a property tool, use a safe default
																toolCall.input =
																	{
																		action: 'get_active_listings',
																	};
																logger.info(
																	'Using default action get_active_listings for property tool',
																);
															}
														} else if (
															toolCall.name ===
																'generate_ui_controls' &&
															Object.keys(
																toolCall.input,
															).length === 0
														) {
															// Default UI control handling as before
															toolCall.input = {
																commands: [
																	{
																		type: 'TOGGLE_SIDEBAR',
																		state: true,
																	},
																],
															};
															logger.info(
																`Added default UI command input: ${JSON.stringify(toolCall.input)}`,
															);
														}
													}
												}
											} catch (e) {
												const errorMessage =
													e instanceof Error
														? e.message
														: String(e);
												logger.warn(
													`Failed to process final JSON delta during message_stop: ${errorMessage}`,
												);

												// Last resort for property tool: use a safe default action
												if (
													toolCall.name ===
														'lookup_property_data' &&
													Object.keys(toolCall.input)
														.length === 0
												) {
													toolCall.input = {
														action: 'get_active_listings',
													};
													logger.info(
														'Using default action get_active_listings as last resort',
													);
												}
											}
										}

										toolCall.status = 'ready';

										// Only add if not already in fullContent
										if (
											!fullContent.some(
												(item) =>
													'id' in item &&
													item.id === callId,
											)
										) {
											fullContent.push(toolCall);
											onToolCallComplete(toolCall);
											logger.debug(
												`Added incomplete tool call to final content: ${callId}`,
											);
										}
									}
								}

								// Add any remaining text blocks to the content
								for (const [
									blockId,
									textBlock,
								] of activeTextBlocks.entries()) {
									if (
										!fullContent.some(
											(item) =>
												'id' in item &&
												item.id === blockId,
										)
									) {
										fullContent.push(textBlock);
										logger.debug(
											`Added remaining text block to final content: ${blockId}`,
										);
									}
								}
								break;
						}
					}

					// Log event summary with added JSON delta count
					logger.info(
						`Stream completed with ${eventCount} total events`,
					);
					logger.info(
						`Event summary: ${JSON.stringify(eventSummary)}`,
					);

					// Log tool calls summary
					const toolCallsCount = fullContent.filter(
						(item) => 'type' in item && item.type === 'tool_use',
					).length;
					logger.info(
						`Total tool calls in response: ${toolCallsCount}`,
					);

					if (toolCallsCount > 0) {
						// Log each tool call
						fullContent.forEach((item, idx) => {
							if ('type' in item && item.type === 'tool_use') {
								const toolCall = item as ClaudeToolCall;
								logger.info(
									`Tool call ${idx + 1}/${toolCallsCount}: ${toolCall.name} (${toolCall.id})`,
								);
								logger.debug(
									`Tool call input: ${safeJsonStringify(toolCall.input)}`,
								);
							}
						});
					}
				} finally {
					// Clear timeout if stream processing completed
					clearTimeout(streamTimeout);
				}

				// Update the full message with complete content
				fullMessage.content = fullContent;

				// Log token usage
				logger.info(
					`Claude API usage: ${fullMessage.usage.input_tokens} input tokens, ${fullMessage.usage.output_tokens} output tokens`,
				);

				// Call onComplete callback with the full message
				onComplete(fullMessage);

				logger.info('Claude stream completed successfully');

				return fullMessage;
			} catch (error: any) {
				lastError = error;

				// Enhance error with additional context
				const enhancedError = new Error(
					`Claude API error: ${error.message || 'Unknown error'}`,
				);
				(enhancedError as any).cause = error;

				// Log detailed error information
				logger.error('Error in Claude API call:', {
					message: error.message,
					status: error.status,
					type: error.error?.error?.type,
					retry: retries + 1,
					model: this.model,
				});

				// Call error callback
				onError(enhancedError);

				// Check if it's a retryable error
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
						`Claude API overloaded. Retrying after ${Math.round(delay)}ms (attempt ${
							retries + 1
						}/${this.maxRetries})`,
					);

					await new Promise((resolve) => setTimeout(resolve, delay));
					retries++;
					continue;
				}

				throw enhancedError;
			}
		}

		throw lastError || new Error('Maximum retries exceeded');
	}

	/**
	 * Extract tool calls from Claude response content
	 */
	extractToolCalls(content: ClaudeResponse['content']): ClaudeToolCall[] {
		if (!content || content.length === 0) {
			logger.debug('No content to extract tool calls from');
			return [];
		}

		try {
			logger.info(
				`Extracting tool calls from ${content.length} content blocks`,
			);

			// Log content block types for debugging
			const contentTypes = content.map((block) => {
				if (block === null) return 'null';
				if (typeof block !== 'object') return typeof block;
				return (block as any).type || 'unknown';
			});

			logger.debug(
				`Content block types: ${JSON.stringify(contentTypes)}`,
			);

			// Type-safe extraction of tool calls
			const toolCalls = content
				.filter(
					(block): block is ClaudeToolCall =>
						block !== null &&
						typeof block === 'object' &&
						block.type === 'tool_use' &&
						!!block.id &&
						!!block.name,
				)
				.map((block) => {
					// Make sure we have at least an empty object for input
					const input = block.input || {};

					// For UI controls, ensure there's a valid structure if empty
					if (
						block.name === 'generate_ui_controls' &&
						Object.keys(input).length === 0
					) {
						logger.info(
							`Adding default UI commands structure for extracted tool call ${block.id}`,
						);
						input.commands = [
							{
								type: 'TOGGLE_SIDEBAR',
								state: true,
							},
						];
					}

					return {
						id: block.id,
						name: block.name,
						input: input,
						type: block.type,
						status: block.status || 'ready',
					};
				});

			logger.info(`Extracted ${toolCalls.length} tool calls`);

			// Log each extracted tool call
			toolCalls.forEach((toolCall, idx) => {
				logger.info(
					`Extracted tool call ${idx + 1}/${toolCalls.length}: ${toolCall.name} (${toolCall.id})`,
				);
				logger.debug(
					`EXTRACTED TOOL CALL INPUT: ${safeJsonStringify(toolCall.input)}`,
				);
			});

			return toolCalls;
		} catch (error) {
			logger.error('Error extracting tool calls:', error);
			return [];
		}
	}

	/**
	 * Extract text content from Claude response
	 */
	extractTextContent(content: ClaudeResponse['content']): string {
		if (!content || content.length === 0) {
			logger.debug('No content to extract text from');
			return '';
		}

		try {
			logger.debug(
				`Extracting text from ${content.length} content blocks`,
			);

			// Count text blocks
			const textBlockCount = content.filter(
				(block) =>
					block !== null &&
					typeof block === 'object' &&
					(block as any).type === 'text',
			).length;

			logger.debug(`Found ${textBlockCount} text blocks to extract`);

			// Type-safe extraction of text blocks
			const textParts = content
				.filter(
					(block): block is TextBlock =>
						block !== null &&
						typeof block === 'object' &&
						block.type === 'text' &&
						typeof block.text === 'string',
				)
				.map((block) => {
					logger.debug(
						`Extracting text block ${block.id}: ${block.text.length} characters`,
					);
					return block.text;
				});

			const combinedText = textParts.join('\n');
			logger.debug(
				`Extracted total text: ${combinedText.length} characters`,
			);

			// Log preview of extracted text
			if (combinedText.length > 0) {
				logger.debug(
					`Text preview: "${combinedText.substring(0, 100)}${combinedText.length > 100 ? '...' : ''}"`,
				);
			}

			return combinedText;
		} catch (error) {
			logger.error('Error extracting text content:', error);
			return '';
		}
	}

	/**
	 * Convert standard tool definitions to Claude format
	 */
	convertToolsToClaudeFormat(tools: any[]): ClaudeToolDefinition[] {
		try {
			if (!Array.isArray(tools) || tools.length === 0) {
				logger.debug('No tools to convert to Claude format');
				return [];
			}

			logger.info(`Converting ${tools.length} tools to Claude format`);

			// Log all tool names for debugging
			logger.debug(
				`Tool names: ${JSON.stringify(tools.map((t) => t?.function?.name || '[unnamed]'))}`,
			);

			const claudeTools = tools
				.filter(
					(tool) =>
						tool?.function?.name && tool?.function?.parameters,
				)
				.map((tool) => {
					const { name, description, parameters } = tool.function;

					// Log detailed information about each tool's schema
					logger.debug(
						`Converting tool "${name}": ${description || '[no description]'}`,
					);
					logger.debug(
						`Tool "${name}" parameters: ${safeJsonStringify(parameters)}`,
					);

					// Ensure parameters.type is 'object' as required by Claude
					const input_schema = {
						...parameters,
						type: 'object', // Explicitly required by Claude
					};

					// Log any schema modifications
					if (parameters.type !== 'object') {
						logger.debug(
							`Modified schema type for "${name}" from "${parameters.type}" to "object" as required by Claude`,
						);
					}

					const claudeTool = {
						name,
						description: description || `Tool for ${name}`,
						input_schema,
					};

					logger.debug(`Converted tool "${name}" to Claude format`);

					return claudeTool;
				});

			logger.info(
				`Successfully converted ${claudeTools.length} tools to Claude format`,
			);

			// Log a summary of all converted tools
			logger.debug(
				`Claude tool conversion summary: ${safeJsonStringify(
					claudeTools.map((t) => ({
						name: t.name,
						description_length: t.description.length,
						schema_properties: Object.keys(
							t.input_schema.properties || {},
						),
					})),
				)}`,
			);

			return claudeTools;
		} catch (error) {
			logger.error('Error converting tools to Claude format:', error);
			return [];
		}
	}
}

// Create singleton instance
export const claudeService = new ClaudeService();
