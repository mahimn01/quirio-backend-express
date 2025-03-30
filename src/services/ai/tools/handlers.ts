/**
 * @file handlers.ts
 * Elegant handler for tool calls with Claude-specific adaptations
 *
 * This module routes tool calls to their specific handlers and
 * manages the execution flow and error handling.
 */

import logger from '../../../lib/logger';
import handlePropertyDataToolCall from './propertyToolHandler';
import handleDocumentToolCall from './documentToolHandler';
import handleUIControlToolCall from './uiControlToolHandler';
import handleClientInfoToolCall from './clientToolHandler';
import {
	ClaudeToolCall,
	StreamingOptions,
	MessageAttachment,
	ToolResult,
} from '../types';
import retrievalService from '../rag/retrievalService';
import { ExtendedToolResult } from '../claudeService';

/**
 * Processes tool calls from Claude and executes them
 * This is the key integration point for tool-based manipulation
 *
 * @param toolCalls - Array of tool calls from Claude
 * @param attachments - Message attachments if any
 * @param text - Original user text
 * @param streamingCallbacks - Callbacks for streaming updates
 * @returns Object containing tool results and UI control commands
 */
async function handleToolCalls(
	toolCalls: ClaudeToolCall[],
	attachments: MessageAttachment[] = [],
	text: string,
	streamingCallbacks: StreamingOptions = {},
): Promise<{ toolResults: ToolResult[]; uiControlCommands: any[] | null }> {
	try {
		logger.info(`Processing ${toolCalls.length} tool calls`);
		// Log all provided arguments to help with debugging
		logger.info('Tool call arguments ARGS (From /Handlers.ts):', {
			numToolCalls: toolCalls.length,
			hasAttachments: attachments.length > 0,
			userText: text,
			hasStreamingCallbacks: Object.keys(streamingCallbacks).length > 0,
			callbackTypes: Object.keys(streamingCallbacks),
		});

		// Map to track promises for parallel execution
		const toolPromises = toolCalls.map(async (toolCall) => {
			// Notify via callback if provided
			if (streamingCallbacks.onToolCall) {
				streamingCallbacks.onToolCall(toolCall);
			}

			try {
				let result:
					| ToolResult
					| { response: any; commands: any[] | null };

				// Ensure input is never null or undefined
				const input =
					typeof toolCall.input === 'string'
						? JSON.parse(toolCall.input)
						: toolCall.input || {};

				logger.info('Handling tool call CNTRL:', input);

				switch (toolCall.name) {
					case 'lookup_property_data':
						// Validate property data input
						if (!input.action) {
							logger.warn(
								'Property data tool called with missing action, adding default',
							);

							// Check if we can infer action from the input properties
							if (input.quicklist || input.quicklists) {
								input.action = 'search_by_quicklist';
								logger.info(
									'Inferred action: search_by_quicklist',
								);
							} else if (input.latitude && input.longitude) {
								input.action = 'search_by_radius';
								logger.info(
									'Inferred action: search_by_radius',
								);
							} else if (input.street && input.city) {
								input.action = 'lookup_by_address';
								logger.info(
									'Inferred action: lookup_by_address',
								);
							} else {
								// Default to a safe action
								input.action = 'get_active_listings';
								logger.info(
									'Using default action: get_active_listings',
								);
							}
						}

						result = await handlePropertyDataToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						break;

					case 'retrieve_document_content':
						// Validate document input
						if (!input.documentId) {
							logger.warn(
								'Document tool called with missing documentId',
							);

							// Try to infer documentId from attachments
							if (attachments && attachments.length > 0) {
								input.documentId = attachments[0].id;
								logger.info(
									`Inferred documentId from first attachment: ${input.documentId}`,
								);
							}
						}

						result = await handleDocumentToolCall(
							toolCall.id,
							input,
						);
						break;

					case 'generate_ui_controls': {
						// Validate UI controls input
						if (
							!input.commands ||
							!Array.isArray(input.commands) ||
							input.commands.length === 0
						) {
							logger.warn(
								'UI Control tool called with missing or invalid commands',
							);
							input.commands = [
								{
									type: 'TOGGLE_SIDEBAR',
									state: true,
								},
							];
							logger.info('Added default UI command');
						}

						const uiControlResult = await handleUIControlToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);

						// Convert to standard ToolResult with ui_controls as an extended property
						result = {
							tool_call_id: toolCall.id,
							output: JSON.stringify(uiControlResult.response),
							ui_controls: uiControlResult.commands,
						} as ExtendedToolResult;
						break;
					}

					case 'manage_client_information':
						logger.info(
							'Handling client information tool call:',
							input,
						);

						// Validate client info input
						if (!input.clientId) {
							logger.warn(
								'Client info tool called with missing clientId',
							);
							// Unfortunately we can't easily infer clientId, so we'll need to return an error
						}

						result = await handleClientInfoToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						break;

					case 'retrieve_real_estate_knowledge': {
						// Call the retrieveRelevantContent method on the service
						const output =
							await retrievalService.retrieveRelevantContent(
								input.query || '',
								input.intent || 'general',
								{
									limit: input.limit || 10,
									filterByIntent:
										input.filterByIntent !== false,
									filterParams: input.filterParams || {},
									rerank: input.rerank !== false,
								},
							);
						result = {
							tool_call_id: toolCall.id,
							output: JSON.stringify(output),
						};
						break;
					}

					default:
						throw new Error(`Unknown tool: ${toolCall.name}`);
				}
				// Handle result processing for all tools through standard flow
				// Notify of tool call completion
				if (streamingCallbacks.onToolCallComplete) {
					streamingCallbacks.onToolCallComplete(toolCall);
				}

				// Log success
				logger.info(
					`Successfully processed tool call: ${toolCall.name}`,
				);

				return result as ExtendedToolResult;
			} catch (error) {
				// Handle error for this specific tool call
				logger.error(`Error handling tool ${toolCall.name}:`, error);

				// Return error result
				return {
					tool_call_id: toolCall.id,
					output: JSON.stringify({
						success: false,
						error:
							error instanceof Error
								? error.message
								: 'Unknown error',
						details:
							error instanceof Error ? error.stack : undefined,
					}),
				};
			}
		});

		// Wait for all tool calls to complete in parallel
		const toolResults = (await Promise.all(
			toolPromises,
		)) as ExtendedToolResult[];

		// Extract UI controls from results if any
		const uiControlResult = toolResults.find(
			(r) => 'ui_controls' in r && r.ui_controls !== null,
		);

		return {
			toolResults: toolResults.map(({ tool_call_id, output }) => ({
				tool_call_id,
				output,
			})),
			uiControlCommands: uiControlResult?.ui_controls || null,
		};
	} catch (error) {
		// Handle overall processing error
		logger.error('Critical error in handleToolCalls:', error);

		// Return minimal results to allow the conversation to continue
		return {
			toolResults: toolCalls.map((tc) => ({
				tool_call_id: tc.id,
				output: JSON.stringify({
					success: false,
					error: 'Failed to process tool calls due to a system error',
					details:
						error instanceof Error
							? error.message
							: 'Unknown error',
				}),
			})),
			uiControlCommands: null,
		};
	}
}

export default handleToolCalls;
