// services/ai/tools/handlers.ts

import logger from '../../../lib/logger';
import handlePropertyDataToolCall from './propertyToolHandler';
import handleDocumentToolCall from './documentToolHandler';
import handleUIControlToolCall from './uiControlToolHandler';
import handleClientInfoToolCall from './clientToolHandler';
import { handleRetrieveRealEstateKnowledgeTool } from '../rag/ragToolDefinition';
import retrievalService from '../rag/retrievalService';

import {
	ClaudeToolCall,
	StreamingOptions,
	MessageAttachment,
	ToolResult,
} from '../types';

// Retrieve tool definitions to check requirements (assuming they are accessible here or passed)
// If not directly accessible, this logic might need adjustment or be based on known requirements.
import {
	retrieveRealEstateKnowledgeTool,
	PROPERTY_DATA_TOOL,
	CLIENT_INFO_TOOL,
	DOCUMENT_TOOL,
	UI_CONTROL_TOOL,
} from './definitions'; // Assuming definitions are in definitions.ts

const toolDefinitionsMap: Record<string, any> = {
	[retrieveRealEstateKnowledgeTool.function.name]: retrieveRealEstateKnowledgeTool,
	[PROPERTY_DATA_TOOL.function.name]: PROPERTY_DATA_TOOL,
	[CLIENT_INFO_TOOL.function.name]: CLIENT_INFO_TOOL,
	[DOCUMENT_TOOL.function.name]: DOCUMENT_TOOL,
	[UI_CONTROL_TOOL.function.name]: UI_CONTROL_TOOL,
};


export interface ExtendedToolResult extends ToolResult {
	ui_controls?: any[] | null;
}

/**
 * Generates a structured error message for Claude when a tool call fails validation.
 *
 * @param toolCall - The original tool call request.
 * @param missingParams - Array of missing required parameter names.
 * @param invalidParams - Object mapping invalid parameter names to their issues.
 * @returns JSON string representing the error output for Claude.
 */
function createValidationErrorOutput(
	toolCall: ClaudeToolCall,
	missingParams: string[],
	invalidParams: Record<string, string>,
): string {
	const toolName = toolCall.name;
	const toolDefinition = toolDefinitionsMap[toolName]?.function;
	const requiredParams = toolDefinition?.parameters?.required || [];

	let errorMessage = `Tool call validation failed for '${toolName}'.`;
	const errorDetails: string[] = [];

	if (missingParams.length > 0) {
		errorDetails.push(`Missing required parameters: [${missingParams.join(', ')}].`);
	}
	Object.entries(invalidParams).forEach(([param, issue]) => {
		errorDetails.push(`Invalid parameter '${param}': ${issue}.`);
	});

	errorMessage += ' ' + errorDetails.join(' ');

	const errorPayload: any = {
		success: false,
		error: 'Tool call validation failed due to missing or invalid parameters.',
		errorDetails: errorMessage,
		tool: toolName,
		requiredParameters: requiredParams,
		providedInput: toolCall.input || {},
	};

	// Add specific usage examples if available in the definition
	if (toolDefinition?.examples) {
		errorPayload.correct_usage_examples = toolDefinition.examples.map(
			(ex: any) => ex.input || ex // Adapt based on definition structure
		);
	} else if (toolName === 'retrieve_real_estate_knowledge') {
		// Fallback example for the common problematic tool
		errorPayload.correct_usage_examples = [{
			query: "What are the current mortgage rates for investment properties?", // REQUIRED
			documentType: "financing",
			precisenessLevel: "high"
		}];
	}


	return JSON.stringify(errorPayload);
}


/**
 * Processes tool calls from Claude and executes them in parallel.
 * This is the central dispatcher for all tool executions with enhanced error handling and validation.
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
	text: string,
	streamingCallbacks: StreamingOptions = {},
	userId?: string,
): Promise<{ toolResults: ToolResult[]; uiControlCommands: any[] | null }> {
	if (!toolCalls || toolCalls.length === 0) {
		logger.info('[TOOL HANDLER] Received no tool calls.');
		return { toolResults: [], uiControlCommands: null };
	}

	// Deduplicate tool calls by ID
	const uniqueToolCalls: ClaudeToolCall[] = [];
	const processedToolIds = new Set<string>();

	for (const toolCall of toolCalls) {
		if (!processedToolIds.has(toolCall.id)) {
			uniqueToolCalls.push(toolCall);
			processedToolIds.add(toolCall.id);
		} else {
			logger.info(`[TOOL HANDLER] Skipping duplicate tool call with ID: ${toolCall.id}`);
		}
	}

	logger.info(`[TOOL HANDLER] Processing ${uniqueToolCalls.length} unique tool calls in parallel.`);

	// Continue with processing only the unique tool calls
	let finalUiCommands: any[] | null = null;

	// Map to track promises for parallel execution with enhanced error handling
	const toolPromises = toolCalls.map(
		async (toolCall): Promise<ExtendedToolResult> => {
			const toolStartTime = Date.now();
			logger.info(
				`[TOOL HANDLER] Preparing to execute tool: ${toolCall.name} (ID: ${toolCall.id})`,
			);
			logger.debug(`[TOOL HANDLER] Input for ${toolCall.id}: ${JSON.stringify(toolCall.input)}`);


			// *** PRE-EXECUTION VALIDATION ***
			const toolDefinition = toolDefinitionsMap[toolCall.name]?.function;
			const requiredParams = toolDefinition?.parameters?.required || [];
			const input = toolCall.input || {};
			const missingParams: string[] = [];
			const invalidParams: Record<string, string> = {};

			// Check for missing required parameters
			requiredParams.forEach((param: string) => {
				if (!(param in input) || input[param] === null || input[param] === undefined || (typeof input[param] === 'string' && !input[param].trim())) {
					missingParams.push(param);
				}
				// Add more specific type checks if needed (e.g., array, object)
				else if (param === 'commands' && toolCall.name === 'generate_ui_controls' && !Array.isArray(input[param])) {
					invalidParams[param] = `Expected an array for commands, but received ${typeof input[param]}`;
				}
			});

			// Specific check for retrieve_real_estate_knowledge query validity
			if (toolCall.name === 'retrieve_real_estate_knowledge' && input.query && typeof input.query !== 'string') {
				invalidParams['query'] = `Expected a string for query, but received ${typeof input.query}`;
			}


			// If validation fails, return error immediately without executing the tool handler
			if (missingParams.length > 0 || Object.keys(invalidParams).length > 0) {
				const validationErrorOutput = createValidationErrorOutput(
					toolCall,
					missingParams,
					invalidParams,
				);
				logger.warn(
					`[TOOL HANDLER] Validation failed for tool ${toolCall.name} (ID: ${toolCall.id}). Error: ${validationErrorOutput}`,
				);

				// Notify via callback if provided
				if (streamingCallbacks.onToolCallComplete) {
					streamingCallbacks.onToolCallComplete({
						...toolCall,
						output: validationErrorOutput,
						status: 'error',
					});
				}

				return {
					tool_call_id: toolCall.id,
					output: validationErrorOutput,
					ui_controls: null,
				};
			}

			// *** EXECUTION (if validation passed) ***
			logger.info(
				`[TOOL HANDLER] Validation passed. Executing tool: ${toolCall.name} (ID: ${toolCall.id})`,
			);
			// Notify via callback if provided (Tool call starting)
			if (streamingCallbacks.onToolCall) {
				streamingCallbacks.onToolCall(toolCall);
			}

			try {
				let resultOutput: string;
				let uiCommands: any[] | null = null;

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
						resultOutput = JSON.stringify(uiControlResult.response);
						uiCommands = uiControlResult.commands;
						break;
					}

					case 'manage_client_information': {
						const clientInfoResult = await handleClientInfoToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						resultOutput = clientInfoResult.output;
						break;
					}

					case 'retrieve_real_estate_knowledge':
						// Handler already validates query inside, but pre-validation caught structural issues
						resultOutput = await handleRetrieveRealEstateKnowledgeTool(
							input,
							userId,
						);
						break;

					default:
						logger.error(
							`[TOOL HANDLER] Unknown tool called (should not happen after validation): ${toolCall.name}`,
						);
						throw new Error(`Unknown tool: ${toolCall.name}`);
				}

				const duration = Date.now() - toolStartTime;
				logger.info(
					`[TOOL HANDLER] Tool ${toolCall.name} (ID: ${toolCall.id}) completed successfully in ${duration}ms.`,
				);

				// Notify of tool call completion via callback
				if (streamingCallbacks.onToolCallComplete) {
					streamingCallbacks.onToolCallComplete({
						...toolCall,
						output: resultOutput,
						status: 'complete',
					});
				}

				// Return the structured result
				return {
					tool_call_id: toolCall.id,
					output: resultOutput,
					ui_controls: uiCommands,
				};
			} catch (error) { // Catch errors *during* execution (after validation)
				const duration = Date.now() - toolStartTime;
				logger.error(
					`[TOOL HANDLER] Error *during* execution of tool ${toolCall.name} (ID: ${toolCall.id}) after ${duration}ms:`,
					error,
				);

				const errorMessage = error instanceof Error
					? error.message
					: 'Unknown tool execution error';

				// Create a specific error response for execution failures
				const executionErrorOutput = JSON.stringify({
					success: false,
					error: `An error occurred while executing tool '${toolCall.name}'.`,
					errorDetails: errorMessage,
					tool: toolCall.name,
					providedInput: input // Include input for context
				});

				// Notify of tool call error via callback
				if (streamingCallbacks.onToolCallComplete) {
					streamingCallbacks.onToolCallComplete({
						...toolCall,
						output: executionErrorOutput,
						status: 'error',
					});
				}

				// Return error result with consistent format
				return {
					tool_call_id: toolCall.id,
					output: executionErrorOutput,
					ui_controls: null,
				};
			}
		},
	);

	// Wait for all tool calls to complete in parallel (using allSettled)
	const results = await Promise.allSettled(toolPromises);

	// Process results (both fulfilled and rejected)
	const processedResults: ExtendedToolResult[] = results.map((result, index) => {
		if (result.status === 'fulfilled') {
			return result.value; // Contains validation or execution result/error
		} else {
			// Handle unexpected promise rejections (should be rare now)
			logger.error(`[TOOL HANDLER] Unexpected promise rejection for tool call ${toolCalls[index]?.id}:`, result.reason);
			const unexpectedErrorOutput = JSON.stringify({
				success: false,
				error: 'Tool execution failed unexpectedly due to an internal error.',
				errorDetails: result.reason?.message || 'Unknown rejection reason',
				tool: toolCalls[index]?.name || 'unknown',
			});
			return {
				tool_call_id: toolCalls[index]?.id || `unknown-${index}`,
				output: unexpectedErrorOutput,
				ui_controls: null,
			};
		}
	});

	// Aggregate UI commands
	processedResults.forEach((r) => {
		// Check if ui_controls exists and is an array
		if (r.ui_controls && Array.isArray(r.ui_controls)) {
			if (!finalUiCommands) {
				finalUiCommands = [];
			}
			finalUiCommands.push(...r.ui_controls);
		}
	});

	// Log summary
	const successCount = processedResults.filter(r => {
		try {
			// Check if the output *doesn't* represent an error payload we generated
			const output = JSON.parse(r.output);
			return output.success !== false && output.error === undefined;
		} catch {
			// If output isn't valid JSON, assume success (might be raw content)
			// OR consider non-JSON output as error? Let's treat parse failure as potential error context.
			logger.warn(`[TOOL HANDLER] Tool call ${r.tool_call_id} produced non-JSON output: ${r.output.substring(0, 100)}...`);
			return false; // Treat non-JSON or unparseable output as failed for counting purposes
		}
	}).length;
	const failureCount = processedResults.length - successCount;

	logger.info(
		`[TOOL HANDLER] Completed processing ${processedResults.length} tool calls in parallel. Success: ${successCount}, Failed: ${failureCount}. UI Commands generated: ${!!finalUiCommands}`,
	);
	if (failureCount > 0) {
		logger.warn(`[TOOL HANDLER] ${failureCount} tool calls failed. Check preceding logs for details. Error details are being returned to the AI.`);
	}

	// Return results in the standard format for the next step
	return {
		toolResults: processedResults.map(({ tool_call_id, output }) => ({
			tool_call_id,
			output, // This output contains the success/error JSON string
		})),
		uiControlCommands: finalUiCommands,
	};
}

export default handleToolCalls;