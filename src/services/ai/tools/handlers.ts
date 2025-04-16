// services/ai/tools/handlers.ts

import logger from '../../../lib/logger';
import handlePropertyDataToolCall from './propertyToolHandler';
import handleDocumentToolCall from './documentToolHandler';
import handleUIControlToolCall from './uiControlToolHandler';
import handleClientInfoToolCall from './clientToolHandler';
// *** IMPORT the CORRECT knowledge handler ***
import { handleRetrieveRealEstateKnowledgeTool } from '../rag/ragToolDefinition';
import retrievalService from '../rag/retrievalService'; // Likely needed by knowledge handler indirectly

import {
	ClaudeToolCall,
	StreamingOptions,
	MessageAttachment,
	ToolResult,
} from '../types';

export interface ExtendedToolResult extends ToolResult {
	ui_controls?: any[] | null;
}

/**
 * Processes tool calls from Claude and executes them.
 * This is the central dispatcher for all tool executions.
 *
 * @param toolCalls - Array of tool calls from Claude
 * @param attachments - Message attachments if any
 * @param text - Original user text (for context if needed by handlers)
 * @param streamingCallbacks - Callbacks for streaming updates (passed down if needed)
 * @param userId - Optional User ID for permission checks in handlers
 * @returns Object containing tool results and UI control commands
 */
async function handleToolCalls(
	toolCalls: ClaudeToolCall[],
	attachments: MessageAttachment[] = [],
	text: string, // Keep text for context
	streamingCallbacks: StreamingOptions = {},
	userId?: string, // Pass userId if available and needed for tools
): Promise<{ toolResults: ToolResult[]; uiControlCommands: any[] | null }> {
	if (!toolCalls || toolCalls.length === 0) {
		logger.info('handleToolCalls received no tool calls.');
		return { toolResults: [], uiControlCommands: null };
	}

	logger.info(`[TOOL HANDLER] Processing ${toolCalls.length} tool calls.`);
	// Log details only if needed for deep debugging to avoid excessive logging
	// logger.debug('[TOOL HANDLER] Tool call arguments:', { numToolCalls: toolCalls.length, hasAttachments: attachments.length > 0 });

	let finalUiCommands: any[] | null = null;

	// Map to track promises for parallel execution
	const toolPromises = toolCalls.map(
		async (toolCall): Promise<ExtendedToolResult> => {
			const toolStartTime = Date.now();
			logger.info(
				`[TOOL HANDLER] Executing tool: ${toolCall.name} (ID: ${toolCall.id})`,
			);

			// Notify via callback if provided
			if (streamingCallbacks.onToolCall) {
				streamingCallbacks.onToolCall(toolCall);
			}

			try {
				let resultOutput: string;
				let uiCommands: any[] | null = null;

				// Ensure input is never null or undefined, default to empty object
				const input = toolCall.input || {};
				logger.debug(
					`[TOOL HANDLER] Input for ${toolCall.name}:`,
					input,
				);

				// --- Tool Routing ---
				switch (toolCall.name) {
					case 'lookup_property_data':
						resultOutput = await handlePropertyDataToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						break;

					case 'retrieve_document_content':
						resultOutput = await handleDocumentToolCall(
							toolCall.id,
							input,
						);
						break;

					case 'generate_ui_controls': {
						const uiControlResult = await handleUIControlToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						resultOutput = JSON.stringify(uiControlResult.response); // The textual response part
						uiCommands = uiControlResult.commands; // Capture the commands separately
						break;
					}

					case 'manage_client_information': {
						const clientInfoResult = await handleClientInfoToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						resultOutput = clientInfoResult.output; // Extract just the string output
						break;
					}

					case 'retrieve_real_estate_knowledge':
						// Use the imported handler function directly
						resultOutput =
							await handleRetrieveRealEstateKnowledgeTool(
								input,
								userId,
							); // Pass userId if available
						break;

					default:
						logger.error(
							`[TOOL HANDLER] Unknown tool called: ${toolCall.name}`,
						);
						throw new Error(`Unknown tool: ${toolCall.name}`);
				}

				const duration = Date.now() - toolStartTime;
				logger.info(
					`[TOOL HANDLER] Tool ${toolCall.name} (ID: ${toolCall.id}) completed successfully in ${duration}ms.`,
				);

				// Notify of tool call completion via callback
				if (streamingCallbacks.onToolCallComplete) {
					// Pass the actual output if the callback needs it
					streamingCallbacks.onToolCallComplete({
						...toolCall,
						output: resultOutput,
						status: 'complete',
					});
				}

				// Return the structured result
				return {
					tool_call_id: toolCall.id,
					output: resultOutput, // Should always be a string (JSON stringified if object)
					ui_controls: uiCommands, // Will be null for most tools
				};
			} catch (error) {
				const duration = Date.now() - toolStartTime;
				logger.error(
					`[TOOL HANDLER] Error executing tool ${toolCall.name} (ID: ${toolCall.id}) after ${duration}ms:`,
					error,
				);

				const errorMessage =
					error instanceof Error
						? error.message
						: 'Unknown tool execution error';
				const errorOutput = JSON.stringify({
					success: false,
					error: errorMessage,
				});

				// Notify of tool call error via callback
				if (streamingCallbacks.onToolCallComplete) {
					streamingCallbacks.onToolCallComplete({
						...toolCall,
						output: errorOutput,
						status: 'error',
					});
				}

				// Return error result
				return {
					tool_call_id: toolCall.id,
					output: errorOutput,
					ui_controls: null, // No UI commands on error
				};
			}
		},
	);

	// Wait for all tool calls to complete
	const results = await Promise.all(toolPromises);

	// Aggregate UI commands (usually only one tool call will generate them)
	results.forEach((r) => {
		if (r.ui_controls) {
			if (finalUiCommands) {
				// Append if multiple tools somehow generate UI commands (unlikely but possible)
				finalUiCommands.push(...r.ui_controls);
			} else {
				finalUiCommands = r.ui_controls;
			}
		}
	});

	logger.info(
		`[TOOL HANDLER] Completed processing ${results.length} tool calls. UI Commands generated: ${!!finalUiCommands}`,
	);

	// Return results in the standard format
	return {
		toolResults: results.map(({ tool_call_id, output }) => ({
			tool_call_id,
			output,
		})),
		uiControlCommands: finalUiCommands,
	};
}

export default handleToolCalls; // Ensure it's the default export if used that way
