/**
 * @file handlers.ts
 * Central dispatcher for executing tool calls from Claude in parallel.
 * Handles validation, routing, execution, error handling, and result aggregation.
 * --- VERSION: 2025-05-04 - Perfected Version ---
 */

import logger from '../../../lib/logger'; // Adjust path as needed
import { v4 as uuidv4 } from 'uuid'; // For potential unique logging within instances

// Import Tool Handlers
import handlePropertyDataToolCall from './propertyToolHandler';
import handleDocumentToolCall from './documentToolHandler';
import handleUIControlToolCall from './uiControlToolHandler';
import handleClientInfoToolCall from './clientToolHandler';
import { handleBatchRetrieveRealEstateKnowledgeTool, handleRetrieveRealEstateKnowledgeTool } from '../rag/ragToolDefinition'; // Adjust path

// Import Types and Definitions
import { ClaudeToolCall, StreamingOptions, MessageAttachment, ToolResult } from '../types'; // Adjust path
import { PROPERTY_DATA_TOOL, CLIENT_INFO_TOOL, DOCUMENT_TOOL, UI_CONTROL_TOOL, TAVILY_SEARCH_TOOL } from './definitions'; // Adjust path
import { retrieveRealEstateKnowledgeTool, batchRetrieveRealEstateKnowledgeTool } from '../rag/ragToolDefinition'; // Adjust path
import handleTavilySearchToolCall from './tavilySearchHandler';

// --- Type Definitions ---

// Map tool names to their definition objects for validation
const toolDefinitionsMap: Record<string, any> = {
	[PROPERTY_DATA_TOOL.function.name]: PROPERTY_DATA_TOOL,
	[CLIENT_INFO_TOOL.function.name]: CLIENT_INFO_TOOL,
	[DOCUMENT_TOOL.function.name]: DOCUMENT_TOOL,
	[UI_CONTROL_TOOL.function.name]: UI_CONTROL_TOOL,
	[TAVILY_SEARCH_TOOL.function.name]: TAVILY_SEARCH_TOOL,
	[retrieveRealEstateKnowledgeTool.function.name]: retrieveRealEstateKnowledgeTool,
    [batchRetrieveRealEstateKnowledgeTool.function.name]: batchRetrieveRealEstateKnowledgeTool,
    // Add other tools here if needed
};

// Extended result type used internally to carry UI controls
interface ExtendedToolResult extends ToolResult {
	ui_controls?: any[] | null; // Array of UI command objects or null
}

// --- Helper Functions ---

/**
 * Generates a structured JSON string error message for validation failures.
 */
function createValidationErrorOutput(
	toolCall: ClaudeToolCall,
	missingParams: string[],
	invalidParams: Record<string, string>,
): string {
	const toolName = toolCall.name;
	const toolDefinition = toolDefinitionsMap[toolName]?.function;
	const requiredParamsList = toolDefinition?.parameters?.required || [];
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
		success: false, // Explicitly indicate failure
		error_type: 'VALIDATION_ERROR', // Categorize the error
		error: 'Tool call validation failed due to missing or invalid parameters.',
		error_details: errorMessage,
		tool_name: toolName,
		required_parameters: requiredParamsList,
		provided_input: toolCall.input || {},
	};

    // Add usage examples if available
	if (toolDefinition?.examples) {
		errorPayload.correct_usage_examples = toolDefinition.examples.map(
			(ex: any) => ex.input || ex
		);
	}

	return JSON.stringify(errorPayload);
}

/**
 * Generates a structured JSON string error message for tool execution failures.
 */
function createExecutionErrorOutput(
    toolCall: ClaudeToolCall,
    executionError: Error | any,
): string {
    const errorMessage = executionError instanceof Error ? executionError.message : String(executionError);
    logger.error(`[TOOL HANDLER EXECUTION ERROR] Tool: ${toolCall.name}, ID: ${toolCall.id}, Error: ${errorMessage}`, executionError);

    return JSON.stringify({
        success: false, // Explicitly indicate failure
        error_type: 'EXECUTION_ERROR', // Categorize the error
        error: `An error occurred while executing tool '${toolCall.name}'.`,
        error_details: errorMessage,
        tool_name: toolCall.name,
        provided_input: toolCall.input || {},
    });
}

/**
 * Generates a structured JSON string error message for unexpected promise rejections.
 */
function createRejectionErrorOutput(
    toolCall: ClaudeToolCall | undefined, // Tool call might be undefined if mapping fails
    index: number,
    reason: any,
): string {
     logger.error(`[TOOL HANDLER UNEXPECTED REJECTION] Tool: ${toolCall?.name || 'Unknown'}, ID: ${toolCall?.id || `index-${index}`}, Reason:`, reason);

    return JSON.stringify({
        success: false,
        error_type: 'INTERNAL_ERROR',
        error: 'Tool execution failed unexpectedly due to an internal system error.',
        error_details: reason?.message || 'Unknown rejection reason',
        tool_name: toolCall?.name || 'unknown',
    });
}


/**
 * Processes tool calls from Claude, validates them, executes valid calls in parallel,
 * and aggregates the results (including errors and UI commands).
 *
 * @param toolCalls - Array of tool calls from Claude.
 * @param attachments - Message attachments for context.
 * @param text - Original user text for context.
 * @param streamingCallbacks - Optional callbacks for streaming updates.
 * @param userId - Optional User ID for permission checks.
 * @returns A Promise resolving to an object containing tool results and UI commands.
 */
async function handleToolCalls(
	toolCalls: ClaudeToolCall[],
	attachments: MessageAttachment[] = [],
	text: string,
	streamingCallbacks: StreamingOptions = {},
	userId?: string,
): Promise<{ toolResults: ToolResult[]; uiControlCommands: any[] | null }> {
	const mainRequestId = uuidv4().substring(0, 8); // ID for this specific handleToolCalls invocation
	logger.info(`[TOOL HANDLER:${mainRequestId}] Starting processing for ${toolCalls?.length || 0} incoming tool calls.`);

	if (!toolCalls || toolCalls.length === 0) {
		logger.info(`[TOOL HANDLER:${mainRequestId}] No tool calls received. Returning empty results.`);
		return { toolResults: [], uiControlCommands: null };
	}

	// 1. Deduplicate tool calls by ID to avoid redundant execution
	const uniqueToolCalls: ClaudeToolCall[] = [];
	const processedToolIds = new Set<string>();
	for (const toolCall of toolCalls) {
        // Basic check for validity of the tool call structure itself
        if (!toolCall || !toolCall.id || !toolCall.name) {
            logger.warn(`[TOOL HANDLER:${mainRequestId}] Received invalid tool call structure, skipping: ${JSON.stringify(toolCall)}`);
            continue;
        }
		if (!processedToolIds.has(toolCall.id)) {
			uniqueToolCalls.push(toolCall);
			processedToolIds.add(toolCall.id);
		} else {
			logger.warn(`[TOOL HANDLER:${mainRequestId}] Skipping duplicate tool call ID: ${toolCall.id}`);
		}
	}

	if (uniqueToolCalls.length === 0) {
         logger.info(`[TOOL HANDLER:${mainRequestId}] No valid, unique tool calls found after deduplication. Returning empty results.`);
         return { toolResults: [], uiControlCommands: null };
     }

	logger.info(`[TOOL HANDLER:${mainRequestId}] Processing ${uniqueToolCalls.length} unique tool calls in parallel.`);

	// 2. Map unique tool calls to execution promises
	const toolPromises = uniqueToolCalls.map(
		async (toolCall): Promise<ExtendedToolResult> => {
			const toolStartTime = Date.now();
			const toolRequestId = `${mainRequestId}-${toolCall.id.substring(0, 6)}`; // Unique ID for this specific tool execution
			logger.info(`[TOOL HANDLER:${toolRequestId}] Preparing: ${toolCall.name}`);
			const input = toolCall.input || {};

			// --- 2a. Pre-Execution Validation ---
			const toolDefinition = toolDefinitionsMap[toolCall.name]?.function;
            if (!toolDefinition) {
                 logger.error(`[TOOL HANDLER:${toolRequestId}] Validation failed: Tool definition not found for '${toolCall.name}'.`);
                 const toolNotFoundErrorOutput = JSON.stringify({
                    success: false, error_type: 'VALIDATION_ERROR', error: `Tool '${toolCall.name}' is not defined or recognized.`,
                 });
                 return { tool_call_id: toolCall.id, output: toolNotFoundErrorOutput, ui_controls: null };
            }

			const requiredParams = toolDefinition.parameters?.required || [];
			const missingParams: string[] = [];
			const invalidParams: Record<string, string> = {};

			requiredParams.forEach((param: string) => {
				if (!(param in input) || input[param] === null || input[param] === undefined || (typeof input[param] === 'string' && input[param].trim() === '')) {
					missingParams.push(param);
				}
                // Add specific type validations if necessary
                else if (param === 'commands' && toolCall.name === 'generate_ui_controls' && !Array.isArray(input[param])) {
                    invalidParams[param] = `Expected an array, but received ${typeof input[param]}`;
                }
                else if (toolCall.name === 'retrieve_real_estate_knowledge' && param === 'query' && typeof input[param] !== 'string') {
                    invalidParams[param] = `Expected a string, but received ${typeof input[param]}`;
                }
			});

			if (missingParams.length > 0 || Object.keys(invalidParams).length > 0) {
				const validationErrorOutput = createValidationErrorOutput(toolCall, missingParams, invalidParams);
				logger.warn(`[TOOL HANDLER:${toolRequestId}] Validation failed: ${validationErrorOutput}`);
				streamingCallbacks.onToolCallComplete?.({ ...toolCall, output: validationErrorOutput, status: 'error' });
				return { tool_call_id: toolCall.id, output: validationErrorOutput, ui_controls: null };
			}

			// --- 2b. Execution ---
			logger.info(`[TOOL HANDLER:${toolRequestId}] Validation passed. Executing: ${toolCall.name}`);
			streamingCallbacks.onToolCall?.(toolCall); // Notify start

			try {
				let handlerOutputString: string;
				let uiCommands: any[] | null = null;

				// Route to specific handler - Ensure handlers return stringified JSON payload
				switch (toolCall.name) {
					case PROPERTY_DATA_TOOL.function.name:
						handlerOutputString = await handlePropertyDataToolCall(toolCall.id, input, attachments, text);
						break;
					case DOCUMENT_TOOL.function.name:
                        // Assuming it returns stringified JSON
						handlerOutputString = await handleDocumentToolCall(toolCall.id, input);
						break;
					case UI_CONTROL_TOOL.function.name: {
						const uiResult = await handleUIControlToolCall(toolCall.id, input, attachments, text);
						handlerOutputString = JSON.stringify(uiResult.response); // Stringify the success/error part
						uiCommands = uiResult.commands; // Keep commands separate
						break;
                    }
					case CLIENT_INFO_TOOL.function.name: {
                         // Assuming it returns { output: string }
						const clientResult = await handleClientInfoToolCall(toolCall.id, input, attachments, text);
						handlerOutputString = clientResult.output;
						break;
                    }
					case TAVILY_SEARCH_TOOL.function.name: {
                        // Call the Tavily search handler - returns stringified JSON
                        handlerOutputString = await handleTavilySearchToolCall(toolCall.id, input, attachments, text);
                        break;
                    }
					case retrieveRealEstateKnowledgeTool.function.name:
						handlerOutputString = await handleRetrieveRealEstateKnowledgeTool(input, userId);
						break;
					case batchRetrieveRealEstateKnowledgeTool.function.name:
						handlerOutputString = await handleBatchRetrieveRealEstateKnowledgeTool(input, userId);
						break;
					default:
						// This case should theoretically not be reached due to earlier definition check
						throw new Error(`Handler not implemented for tool: ${toolCall.name}`);
				}

                // Defensive check: Ensure handler returned a string
                if (typeof handlerOutputString !== 'string') {
                    logger.error(`[TOOL HANDLER:${toolRequestId}] CRITICAL: Handler for ${toolCall.name} returned non-string type: ${typeof handlerOutputString}. Attempting to stringify.`);
                    handlerOutputString = JSON.stringify({ success: false, error: 'Internal handler error: Invalid output type.', output_type: typeof handlerOutputString });
                }

				const duration = Date.now() - toolStartTime;
				logger.info(`[TOOL HANDLER:${toolRequestId}] Execution Success (${duration}ms): ${toolCall.name}`);
				streamingCallbacks.onToolCallComplete?.({ ...toolCall, output: handlerOutputString, status: 'complete' });

				return { tool_call_id: toolCall.id, output: handlerOutputString, ui_controls: uiCommands };

			} catch (error: any) { // Catch errors DURING execution
				const duration = Date.now() - toolStartTime;
                const executionErrorOutput = createExecutionErrorOutput(toolCall, error);
				logger.error(`[TOOL HANDLER:${toolRequestId}] Execution Failed (${duration}ms): ${toolCall.name}. Error: ${error.message}`);
				streamingCallbacks.onToolCallComplete?.({ ...toolCall, output: executionErrorOutput, status: 'error' });
				return { tool_call_id: toolCall.id, output: executionErrorOutput, ui_controls: null };
			}
		},
	);

	// 3. Await all promises concurrently
	const results = await Promise.allSettled(toolPromises);

	// 4. Process settled results
	const processedResults: ExtendedToolResult[] = results.map((result, index) => {
		const correspondingCall = uniqueToolCalls[index]; // Get call associated with this result
		if (result.status === 'fulfilled') {
            // Ensure output is definitely a string (should be, but belt-and-suspenders)
            if (typeof result.value.output !== 'string') {
                 logger.warn(`[TOOL HANDLER:${mainRequestId}] Post-settled: Output for tool ${result.value.tool_call_id} was not string. Stringifying.`);
                 result.value.output = JSON.stringify(result.value.output);
            }
			return result.value; // Contains validation error, execution error, or success string
		} else {
			// Handle unexpected promise rejections (errors in the async map function itself)
            const rejectionErrorOutput = createRejectionErrorOutput(correspondingCall, index, result.reason);
			return {
                tool_call_id: correspondingCall?.id || `unknown-rejection-${index}`, // Use ID if available
                output: rejectionErrorOutput,
                ui_controls: null,
            };
		}
	});

	// 5. Aggregate UI commands
	let finalUiCommands: any[] | null = null;
	finalUiCommands = processedResults.reduce((acc, r) => {
        if (r.ui_controls && Array.isArray(r.ui_controls)) {
            return [...(acc || []), ...r.ui_controls];
        }
        return acc;
    }, null as any[] | null);

	// 6. Calculate final success/failure counts
	let successCount = 0;
	let failureCount = 0;
	processedResults.forEach(r => {
		if (typeof r.output !== 'string') {
			logger.error(`[TOOL HANDLER:${mainRequestId}] Final count: Tool call ${r.tool_call_id} has non-string output type (${typeof r.output}). Counting as failure.`);
			failureCount++;
            return;
		}
		try {
			const outputData = JSON.parse(r.output);
			// Count as success ONLY if success is not explicitly false AND no error field exists
			if (outputData.success !== false && outputData.error === undefined) {
				successCount++;
			} else {
				failureCount++;
			}
		} catch (parseError) {
			logger.warn(`[TOOL HANDLER:${mainRequestId}] Final count: Tool call ${r.tool_call_id} output parse failed. Counting as failure. Output: ${r.output.substring(0, 100)}...`);
			failureCount++;
		}
	});

	// 7. Final Logging
	logger.info(
		`[TOOL HANDLER:${mainRequestId}] Completed processing. Total unique calls: ${processedResults.length}. Success: ${successCount}, Failed: ${failureCount}. UI Commands: ${finalUiCommands?.length || 0}.`,
	);
	if (failureCount > 0) {
		logger.warn(`[TOOL HANDLER:${mainRequestId}] ${failureCount} tool calls resulted in an error state. Details are in individual result outputs.`);
	}

	// 8. Return structured results
	return {
		// Map back to the standard ToolResult structure expected by callers
		toolResults: processedResults.map(({ tool_call_id, output }) => ({
			tool_call_id,
			output, // Stringified JSON payload (success or error)
		})),
		uiControlCommands: finalUiCommands,
	};
}

export default handleToolCalls;