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
import handleThinkToolCall from './thinkToolHandler';
import {
	handleUserDocuments,
	handleUserDocumentsSearch,
} from './userDocumentsToolDefinition';
import {
	handleBatchRetrieveRealEstateKnowledgeTool,
	handleRetrieveRealEstateKnowledgeTool,
	handleRegulatoryInformationTool,
	handleMarketInsightsTool,
	handleDocumentationInformationTool,
	handleRealtorGuidesTool,
	handleTrecFormsClausesTool,
} from '../rag/ragToolDefinition'; // Adjust path
import {
	handleTrecFormLookupTool,
	handleComplianceCheckerTool,
	handleLegalRequirementTool,
	handlePropertyDisclosureTool,
} from './lightningFastRealEstateHandlers';

// Import Types and Definitions
import {
	ClaudeToolCall,
	StreamingOptions,
	MessageAttachment,
	ToolResult,
} from '../types'; // Adjust path
import {
	PROPERTY_DATA_TOOL,
	CLIENT_INFO_TOOL,
	DOCUMENT_TOOL,
	UI_CONTROL_TOOL,
	TAVILY_SEARCH_TOOL,
	THINK_TOOL,
	USER_DOCUMENTS_TOOL,
	USER_DOCUMENTS_SEARCH_TOOL,
	TREC_FORM_LOOKUP_TOOL,
	COMPLIANCE_CHECKER_TOOL,
	LEGAL_REQUIREMENT_TOOL,
	PROPERTY_DISCLOSURE_TOOL,
} from './definitions'; // Adjust path
import {
	retrieveRealEstateKnowledgeTool,
	batchRetrieveRealEstateKnowledgeTool,
	regulatoryInformationTool,
	marketInsightsTool,
	documentationInformationTool,
	realtorGuidesTool,
	trecFormsClausesTool,
} from '../rag/ragToolDefinition'; // Adjust path
import handleTavilySearchToolCall from './tavilySearchHandler';
import streamingService, { sanitizeForDb } from '../../streamingService';
import { Location, PropertyDetail } from '../../property';
import { WebSearchBatchResult } from '../../../models/message.model';

// --- Type Definitions ---

// Map tool names to their definition objects for validation
const toolDefinitionsMap: Record<string, any> = {
	[PROPERTY_DATA_TOOL.function.name]: PROPERTY_DATA_TOOL,
	[CLIENT_INFO_TOOL.function.name]: CLIENT_INFO_TOOL,
	[DOCUMENT_TOOL.function.name]: DOCUMENT_TOOL,
	[UI_CONTROL_TOOL.function.name]: UI_CONTROL_TOOL,
	[TAVILY_SEARCH_TOOL.function.name]: TAVILY_SEARCH_TOOL,
	// Beyond Enterprise User Documents Tools
	[USER_DOCUMENTS_TOOL.function.name]: USER_DOCUMENTS_TOOL,
	[USER_DOCUMENTS_SEARCH_TOOL.function.name]: USER_DOCUMENTS_SEARCH_TOOL,
	[retrieveRealEstateKnowledgeTool.function.name]: retrieveRealEstateKnowledgeTool,
	[batchRetrieveRealEstateKnowledgeTool.function.name]: batchRetrieveRealEstateKnowledgeTool,
	// New specialized RAG tools
	[regulatoryInformationTool.function.name]: regulatoryInformationTool,
	[marketInsightsTool.function.name]: marketInsightsTool,
	[documentationInformationTool.function.name]: documentationInformationTool,
	[realtorGuidesTool.function.name]: realtorGuidesTool,
	[trecFormsClausesTool.function.name]: trecFormsClausesTool,
	// Lightning-fast real estate tools
	[TREC_FORM_LOOKUP_TOOL.function.name]: TREC_FORM_LOOKUP_TOOL,
	[COMPLIANCE_CHECKER_TOOL.function.name]: COMPLIANCE_CHECKER_TOOL,
	[LEGAL_REQUIREMENT_TOOL.function.name]: LEGAL_REQUIREMENT_TOOL,
	[PROPERTY_DISCLOSURE_TOOL.function.name]: PROPERTY_DISCLOSURE_TOOL,
	[THINK_TOOL.function.name]: THINK_TOOL,
	// Add other tools here if needed
};

// *** NEW: Define shape for structured results passed upwards ***
interface StructuredResults {
	properties?: PropertyDetail[];
	webSearches?: WebSearchBatchResult[];
	marketStats?: { location: Location; stats: any }[];
	savedHomeIds?: string[]; // Added for direct property saving
	databaseSaveComplete?: boolean; // Added to track save status
	savedCount?: number; // Added to track number of saved properties
	// Add other structured types here if needed in the future
}

// *** MODIFIED: Extended result type used internally by this handler ***
interface ExtendedToolResult extends ToolResult {
	ui_controls?: any[] | null;
	structuredData?: {
		// Make optional
		type:
			| 'propertyList'
			| 'marketStats'
			| 'propertyAnalysis'
			| 'webSearch'
			| 'webExtract'
			| string; // Known types + string fallback
		// Include potential data fields from specific handlers
		properties?: PropertyDetail[];
		stats?: any;
		location?: Location;
		property?: PropertyDetail; // from propertyAnalysis
		data?: any; // Generic holder, e.g., for webExtract or future types
	} | null; // Allow null or undefined explicitly
}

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
		errorDetails.push(
			`Missing required parameters: [${missingParams.join(', ')}].`,
		);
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
			(ex: any) => ex.input || ex,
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
	const errorMessage =
		executionError instanceof Error
			? executionError.message
			: String(executionError);
	logger.error(
		`[TOOL HANDLER EXECUTION ERROR] Tool: ${toolCall.name}, ID: ${toolCall.id}, Error: ${errorMessage}`,
		executionError,
	);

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
	logger.error(
		`[TOOL HANDLER UNEXPECTED REJECTION] Tool: ${toolCall?.name || 'Unknown'}, ID: ${toolCall?.id || `index-${index}`}, Reason:`,
		reason,
	);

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
	messageId?: string, // Added for property saving
	chatId?: string, // Added for property saving
): Promise<{
	toolResults: ToolResult[];
	uiControlCommands: any[] | null;
	structuredResults: StructuredResults; // <-- ADDED STRUCTURED RESULTS
}> {
	const mainRequestId = uuidv4().substring(0, 8); // ID for this specific handleToolCalls invocation
	logger.info(
		`[TOOL HANDLER:${mainRequestId}] Starting processing for ${toolCalls?.length || 0} incoming tool calls.`,
	);

	if (!toolCalls || toolCalls.length === 0) {
		logger.info(
			`[TOOL HANDLER:${mainRequestId}] No tool calls received. Returning empty results.`,
		);
		return {
			toolResults: [],
			uiControlCommands: null,
			structuredResults: {},
		}; // Return empty structured results
	}

	// 1. Deduplicate tool calls by ID to avoid redundant execution
	const uniqueToolCalls: ClaudeToolCall[] = [];
	const processedToolIds = new Set<string>();
	for (const toolCall of toolCalls) {
		// Basic check for validity of the tool call structure itself
		if (!toolCall || !toolCall.id || !toolCall.name) {
			logger.warn(
				`[TOOL HANDLER:${mainRequestId}] Received invalid tool call structure, skipping: ${JSON.stringify(toolCall)}`,
			);
			continue;
		}
		if (!processedToolIds.has(toolCall.id)) {
			uniqueToolCalls.push(toolCall);
			processedToolIds.add(toolCall.id);
		} else {
			logger.warn(
				`[TOOL HANDLER:${mainRequestId}] Skipping duplicate tool call ID: ${toolCall.id}`,
			);
		}
	}

	if (uniqueToolCalls.length === 0) {
		logger.info(
			`[TOOL HANDLER:${mainRequestId}] No valid, unique tool calls found after deduplication. Returning empty results.`,
		);
		return {
			toolResults: [],
			uiControlCommands: null,
			structuredResults: {},
		}; // Return empty structured results
	}

	logger.info(
		`[TOOL HANDLER:${mainRequestId}] Processing ${uniqueToolCalls.length} unique tool calls in parallel.`,
	);

	// 2. Map unique tool calls to execution promises
	const toolPromises = uniqueToolCalls.map(
		async (toolCall): Promise<ExtendedToolResult> => {
			const toolStartTime = Date.now();
			const toolRequestId = `${mainRequestId}-${toolCall.id.substring(0, 6)}`; // Unique ID for this specific tool execution
			logger.info(
				`[TOOL HANDLER:${toolRequestId}] Preparing: ${toolCall.name}`,
			);
			const input = toolCall.input || {};

			// --- 2a. Pre-Execution Validation ---
			const toolDefinition = toolDefinitionsMap[toolCall.name]?.function;
			if (!toolDefinition) {
				logger.error(
					`[TOOL HANDLER:${toolRequestId}] Validation failed: Tool definition not found for '${toolCall.name}'.`,
				);
				const toolNotFoundErrorOutput = JSON.stringify({
					success: false,
					error_type: 'VALIDATION_ERROR',
					error: `Tool '${toolCall.name}' is not defined.`,
				});
				return {
					tool_call_id: toolCall.id,
					output: toolNotFoundErrorOutput,
				}; // Return error structure
			}

			const requiredParams = toolDefinition.parameters?.required || [];
			const missingParams: string[] = [];
			const invalidParams: Record<string, string> = {};

			requiredParams.forEach((param: string) => {
				if (
					!(param in input) ||
					input[param] === null ||
					input[param] === undefined ||
					(typeof input[param] === 'string' &&
						input[param].trim() === '')
				) {
					missingParams.push(param);
				}
				// Add specific type validations if necessary
				else if (
					param === 'commands' &&
					toolCall.name === 'generate_ui_controls' &&
					!Array.isArray(input[param])
				) {
					invalidParams[param] =
						`Expected an array, but received ${typeof input[param]}`;
				} else if (
					toolCall.name === 'retrieve_real_estate_knowledge' &&
					param === 'query' &&
					typeof input[param] !== 'string'
				) {
					invalidParams[param] =
						`Expected a string, but received ${typeof input[param]}`;
				}
			});

            if (
				missingParams.length > 0 ||
				Object.keys(invalidParams).length > 0
			) {
				const validationErrorOutput = createValidationErrorOutput(
					toolCall,
					missingParams,
					invalidParams,
				);
				logger.warn(
					`[TOOL HANDLER:${toolRequestId}] Validation failed: ${validationErrorOutput}`,
				);
                const safeValidationErrorOutput = sanitizeForDb(validationErrorOutput);
                const safeToolCall = sanitizeForDb(toolCall as any);
                streamingCallbacks.onToolCallComplete?.({
                    ...safeToolCall,
                    output: safeValidationErrorOutput,
                    status: 'error',
                });
				return {
					tool_call_id: toolCall.id,
                    output: safeValidationErrorOutput,
					ui_controls: null,
				};
			}

			// --- 2b. Execution ---
			logger.info(
				`[TOOL HANDLER:${toolRequestId}] Validation passed. Executing: ${toolCall.name}`,
			);
            // Sanitize tool call before emitting to streaming callbacks (prevents illegal chars in DB)
            try {
                const sanitizedToolCall = sanitizeForDb(toolCall as any);
                streamingCallbacks.onToolCall?.(sanitizedToolCall as any);
            } catch {
                streamingCallbacks.onToolCall?.(toolCall);
            }

			try {
				let handlerResult: ExtendedToolResult = {
					tool_call_id: toolCall.id,
					output: '',
				}; // Initialize

				switch (toolCall.name) {
					case PROPERTY_DATA_TOOL.function.name:
						handlerResult = await handlePropertyDataToolCall(
							toolCall.id,
							input,
							attachments,
							text,
							messageId, // Pass messageId for database saving
							chatId, // Pass chatId for database saving
							userId, // Pass userId for database saving
						);
						break;
					case DOCUMENT_TOOL.function.name:
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleDocumentToolCall(
								toolCall.id,
								input,
							),
						};
						break;
					// Beyond Enterprise User Documents Tools
					case USER_DOCUMENTS_TOOL.function.name: {
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleUserDocuments(
								input,
								userId!,
							),
						};
						break;
					}
					case USER_DOCUMENTS_SEARCH_TOOL.function.name: {
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleUserDocumentsSearch(
								input,
								userId!,
							),
						};
						break;
					}
					case UI_CONTROL_TOOL.function.name: {
						const uiResult = await handleUIControlToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						handlerResult = {
							tool_call_id: toolCall.id,
							output: JSON.stringify(uiResult.response),
							ui_controls: uiResult.commands,
						};
						break;
					}
					case CLIENT_INFO_TOOL.function.name: {
						const clientResult = await handleClientInfoToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						handlerResult = {
							tool_call_id: toolCall.id,
							output: clientResult.output,
						};
						break;
					}
					case TAVILY_SEARCH_TOOL.function.name: {
						handlerResult = await handleTavilySearchToolCall(
							toolCall.id,
							input,
							attachments,
							text,
						);
						break;
					}
					// Legacy RAG tools
					case retrieveRealEstateKnowledgeTool.function.name:
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleRetrieveRealEstateKnowledgeTool(
								input,
								userId,
							),
						};
						break;
					case batchRetrieveRealEstateKnowledgeTool.function.name:
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleBatchRetrieveRealEstateKnowledgeTool(
								input,
								userId,
							),
						};
						break;
					// New specialized RAG tools
					case regulatoryInformationTool.function.name:
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleRegulatoryInformationTool(
								input,
								userId,
							),
						};
						break;
					case marketInsightsTool.function.name:
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleMarketInsightsTool(
								input,
								userId,
							),
						};
						break;
					case documentationInformationTool.function.name:
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleDocumentationInformationTool(
								input,
								userId,
							),
						};
						break;
					case realtorGuidesTool.function.name:
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleRealtorGuidesTool(
								input,
								userId,
							),
						};
						break;
					case trecFormsClausesTool.function.name: {
						// Enhanced TREC forms handling with optimized routing
						logger.info(`Enhanced TREC forms processing for tool call: ${toolCall.id}`);
						const trecResult = await handleTrecFormsClausesTool(
							input,
							userId,
						);
						handlerResult = {
							tool_call_id: toolCall.id,
							output: trecResult,
						};
						break;
					}
					case THINK_TOOL.function.name: {
						handlerResult = {
							tool_call_id: toolCall.id,
							output: (await handleThinkToolCall(
								toolCall.id,
								input,
							)).output,
						};
						break;
					}
					// Lightning-fast real estate tools
					case TREC_FORM_LOOKUP_TOOL.function.name: {
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleTrecFormLookupTool(
								toolCall.id,
								input,
							),
						};
						break;
					}
					case COMPLIANCE_CHECKER_TOOL.function.name: {
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleComplianceCheckerTool(
								toolCall.id,
								input,
							),
						};
						break;
					}
					case LEGAL_REQUIREMENT_TOOL.function.name: {
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handleLegalRequirementTool(
								toolCall.id,
								input,
							),
						};
						break;
					}
					case PROPERTY_DISCLOSURE_TOOL.function.name: {
						handlerResult = {
							tool_call_id: toolCall.id,
							output: await handlePropertyDisclosureTool(
								toolCall.id,
								input,
							),
						};
						break;
					}

					default:
						throw new Error(
							`Handler not implemented for tool: ${toolCall.name}`,
						);
				}

				// Ensure output is stringified if handler didn't do it (defensive)
				if (typeof handlerResult.output !== 'string') {
					logger.warn(
						`[TOOL HANDLER:${toolRequestId}] Handler for ${toolCall.name} returned non-string output. Stringifying.`,
					);
					handlerResult.output = JSON.stringify(handlerResult.output);
				}

				const duration = Date.now() - toolStartTime;
				logger.info(
					`[TOOL HANDLER:${toolRequestId}] Execution Success (${duration}ms): ${toolCall.name}`,
				);
                const safeOutput = sanitizeForDb(handlerResult.output);
                const safeToolCall = sanitizeForDb(toolCall as any);
				streamingCallbacks.onToolCallComplete?.({
					...safeToolCall,
					output: safeOutput,
					status: 'complete',
				});

				return handlerResult; // Return the full result including potential structuredData/ui_controls
			} catch (error: any) {
				const duration = Date.now() - toolStartTime;
				const executionErrorOutput = createExecutionErrorOutput(
					toolCall,
					error,
				);
				logger.error(
					`[TOOL HANDLER:${toolRequestId}] Execution Failed (${duration}ms): ${toolCall.name}. Error: ${error.message}`,
				);
                const safeErrorOutput = sanitizeForDb(executionErrorOutput);
                const safeToolCallOnError = sanitizeForDb(toolCall as any);
				streamingCallbacks.onToolCallComplete?.({
					...safeToolCallOnError,
					output: safeErrorOutput,
					status: 'error',
				});
				return {
					tool_call_id: toolCall.id,
					output: safeErrorOutput,
				}; // Return error structure
			}
		},
	);

	// 3. Await all promises
	const results = await Promise.allSettled(toolPromises);

	// 4. Process settled results and AGGREGATE structured data & UI commands
	const processedResults: ToolResult[] = []; // Standard results for return
	// *** NEW: Initialize aggregation object ***
	const aggregatedStructuredResults: StructuredResults = {
		properties: [],
		webSearches: [],
		marketStats: [],
	};
	let finalUiCommands: any[] | null = null;

	results.forEach((result, index) => {
		const correspondingCall = uniqueToolCalls[index];
		let toolResultOutput: string; // Stringified output
		let uiControlsFromResult: any[] | null = null;
		let structuredDataFromResult:
			| ExtendedToolResult['structuredData']
			| undefined
			| null = null;

		if (result.status === 'fulfilled') {
			// Result is of type ExtendedToolResult
			toolResultOutput = result.value.output; // Already stringified JSON
			uiControlsFromResult = result.value.ui_controls || null;
			structuredDataFromResult = result.value.structuredData; // Extract structured data
		} else {
			// Handle rejection
			toolResultOutput = createRejectionErrorOutput(
				correspondingCall,
				index,
				result.reason,
			);
		}

		// Add standard result
		processedResults.push({
			tool_call_id: correspondingCall?.id || `unknown-${index}`,
			output: toolResultOutput,
		});

		// Aggregate UI Controls
		if (uiControlsFromResult) {
			finalUiCommands = [
				...(finalUiCommands || []),
				...uiControlsFromResult,
			];
		}

		// *** Aggregate Structured Data ***
		if (structuredDataFromResult) {
			try {
				// Add try-catch for robustness during aggregation
				switch (structuredDataFromResult.type) {
					case 'propertyList':
						if (
							Array.isArray(structuredDataFromResult.properties)
						) {
							aggregatedStructuredResults.properties = [
								...(aggregatedStructuredResults.properties ||
									[]),
								...structuredDataFromResult.properties,
							];
							logger.debug(
								`[TOOL HANDLER:${mainRequestId}] Aggregated ${structuredDataFromResult.properties.length} properties.`,
							);
						}
						break;
					case 'propertyAnalysis':
						if (structuredDataFromResult.property) {
							// Store the main analyzed property (or potentially comps/enriched too if needed)
							aggregatedStructuredResults.properties = [
								...(aggregatedStructuredResults.properties ||
									[]),
								structuredDataFromResult.property, // Add the primary property
							];
							logger.debug(
								`[TOOL HANDLER:${mainRequestId}] Aggregated analyzed property.`,
							);
						}
						// Optionally aggregate comps/marketStats if needed elsewhere
						// if (Array.isArray(structuredDataFromResult.comparableProperties)) { ... }
						// if (structuredDataFromResult.marketStatistics) { ... }
						break;
					case 'webSearch':
						if (structuredDataFromResult.data) {
							aggregatedStructuredResults.webSearches = [
								...(aggregatedStructuredResults.webSearches ||
									[]),
								structuredDataFromResult.data, // Assuming data is WebSearchBatchResult
							];
							logger.debug(
								`[TOOL HANDLER:${mainRequestId}] Aggregated web search result.`,
							);
						}
						break;
					case 'marketStats':
						if (
							structuredDataFromResult.stats &&
							structuredDataFromResult.location
						) {
							aggregatedStructuredResults.marketStats = [
								...(aggregatedStructuredResults.marketStats ||
									[]),
								{
									location: structuredDataFromResult.location,
									stats: structuredDataFromResult.stats,
								},
							];
							logger.debug(
								`[TOOL HANDLER:${mainRequestId}] Aggregated market stats.`,
							);
						}
						break;
					case 'webExtract': // Example if you add structured extract data
						if (structuredDataFromResult.data) {
							// Decide how/where to store extracted data, maybe a new field?
							// For now, log it
							logger.debug(
								`[TOOL HANDLER:${mainRequestId}] Received structured extract data: ${JSON.stringify(structuredDataFromResult.data).substring(0, 100)}...`,
							);
						}
						break;
					default:
						logger.warn(
							`[TOOL HANDLER:${mainRequestId}] Unhandled structured data type: ${structuredDataFromResult.type}`,
						);
				}
			} catch (aggregationError) {
				logger.error(
					`[TOOL HANDLER:${mainRequestId}] Error aggregating structured data for tool ${correspondingCall?.id}:`,
					aggregationError,
				);
			}
		}
	});

	// 5. Calculate final success/failure counts
	let successCount = 0;
	let failureCount = 0;
	processedResults.forEach((r) => {
		if (typeof r.output !== 'string') {
			logger.error(
				`[TOOL HANDLER:${mainRequestId}] Final count: Tool call ${r.tool_call_id} has non-string output type (${typeof r.output}). Counting as failure.`,
			);
			failureCount++;
			return;
		}
		try {
			const outputData = JSON.parse(r.output);
			// Count as success ONLY if success is not explicitly false AND no error field exists
			if (
				outputData.success !== false &&
				outputData.error === undefined
			) {
				successCount++;
			} else {
				failureCount++;
			}
		} catch (parseError) {
			logger.warn(
				`[TOOL HANDLER:${mainRequestId}] Final count: Tool call ${r.tool_call_id} output parse failed. Counting as failure. Output: ${r.output.substring(0, 100)}...`,
			);
			failureCount++;
		}
	});

	if (!finalUiCommands) {
		finalUiCommands = [];
	}
	// 6. Final Logging
	logger.info(
		`[TOOL HANDLER:${mainRequestId}] Completed processing. Total unique calls: ${processedResults.length}. Success: ${successCount}, Failed: ${failureCount}. UI Commands: ${finalUiCommands?.length || 0}.`,
	);
	// Log aggregated counts
	logger.info(
		`[TOOL HANDLER:${mainRequestId}] Aggregated Structured Data: Properties=${aggregatedStructuredResults.properties?.length || 0}, WebSearches=${aggregatedStructuredResults.webSearches?.length || 0}, MarketStats=${aggregatedStructuredResults.marketStats?.length || 0}`,
	);

	if (failureCount > 0) {
		logger.warn(
			`[TOOL HANDLER:${mainRequestId}] ${failureCount} tool calls resulted in an error state.`,
		);
	}

	// 7. Return structured results INCLUDING aggregated structured data
	return {
		toolResults: processedResults, // Standard results (stringified output)
		uiControlCommands: finalUiCommands,
		structuredResults: aggregatedStructuredResults, // The aggregated structured data
	};
}

export default handleToolCalls;
