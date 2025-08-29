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
    TAVILY_SEARCH_BATCH_TOOL,
    CLIENT_INFO_BATCH_TOOL,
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
import redisClient from '../../../lib/redisClient';
import { AIMonitoringIntegration, MonitoringEventType } from '../../ai/aiMonitoringIntegration';
import { Location, PropertyDetail } from '../../property';
import { WebSearchBatchResult } from '../../../models/message.model';
import { Message } from '../../../models/message.model'; // Added for global cap enforcement
import websocketService from '../../websocketService';

// --- Type Definitions ---

// Map tool names to their definition objects for validation
const toolDefinitionsMap: Record<string, any> = {
	[PROPERTY_DATA_TOOL.function.name]: PROPERTY_DATA_TOOL,
	[CLIENT_INFO_TOOL.function.name]: CLIENT_INFO_TOOL,
	[DOCUMENT_TOOL.function.name]: DOCUMENT_TOOL,
	[UI_CONTROL_TOOL.function.name]: UI_CONTROL_TOOL,
    [TAVILY_SEARCH_TOOL.function.name]: TAVILY_SEARCH_TOOL,
    [TAVILY_SEARCH_BATCH_TOOL.function.name]: TAVILY_SEARCH_BATCH_TOOL,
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
    [CLIENT_INFO_BATCH_TOOL.function.name]: CLIENT_INFO_BATCH_TOOL,
	// Add other tools here if needed
};

// --- Aliases so the model can call alternate names that map to our handlers ---
const TOOL_NAME_ALIASES: Record<string, string> = {
    openai_web_search: TAVILY_SEARCH_TOOL.function.name,
    web_search: TAVILY_SEARCH_TOOL.function.name,
};

function canonicalizeToolName(name: string): string {
    if (!name) return name;
    const lower = String(name).toLowerCase();
    const alias = TOOL_NAME_ALIASES[lower];
    return alias || name;
}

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

// Enterprise-grade tool output preparation: sanitize and cap size/snippet
const MAX_TOOL_OUTPUT_CHARS = parseInt(process.env.TOOL_OUTPUT_MAX_CHARS || '64000');
function prepareToolOutputForDb(output: string): string {
    try {
        const safe = sanitizeForDb(output || '');
        if (!safe) return '';
        // If JSON, try to truncate large fields conservatively
        try {
            const obj = JSON.parse(safe);
            const truncateString = (s: string, cap: number) => (s.length > cap ? `${s.slice(0, cap)}\n...[truncated ${s.length - cap} chars]` : s);
            const capField = (container: any, key: string, cap = 8000) => {
                if (typeof container?.[key] === 'string') container[key] = truncateString(container[key], cap);
            };
            const capArrayOfStrings = (arr: any[], perItemCap = 2000, maxItems = 25) => {
                const out = (arr || []).slice(0, maxItems).map((v) => (typeof v === 'string' ? truncateString(v, perItemCap) : v));
                if (arr.length > maxItems) out.push(`...[${arr.length - maxItems} more items omitted]` as any);
                return out;
            };
            // Heuristics for common shapes
            if (Array.isArray(obj?.results)) {
                obj.results = obj.results.slice(0, 25).map((item: any) => {
                    if (item && typeof item === 'object') {
                        ['content', 'raw_content', 'text', 'html', 'snippet'].forEach((k) => capField(item, k, 4000));
                    }
                    return item;
                });
            }
            ['ai_answer', 'answer', 'content', 'text', 'html', 'markdown'].forEach((k) => capField(obj, k, 8000));
            let stringified = JSON.stringify(obj);
            if (stringified.length > MAX_TOOL_OUTPUT_CHARS) {
                stringified = `${stringified.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[tool output truncated: ${stringified.length - MAX_TOOL_OUTPUT_CHARS} chars omitted]`;
            }
            return stringified;
        } catch {
            // Plain string path: cap directly
            if (safe.length > MAX_TOOL_OUTPUT_CHARS) {
                return `${safe.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[tool output truncated: ${safe.length - MAX_TOOL_OUTPUT_CHARS} chars omitted]`;
            }
            return safe;
        }
    } catch {
        return (typeof output === 'string' ? output.slice(0, MAX_TOOL_OUTPUT_CHARS) : '') || '';
    }
}

// Idempotency cache to avoid double-executing the same tool call (per message/iteration)
interface CacheValue { tool_call_id: string; output: string; ui_controls?: any[] | null; structuredData?: any }
const TOOL_IDEMPOTENCY_MAX = 1000;
const toolIdempotencyCache = new Map<string, { value: CacheValue; ts: number }>();
function makeToolCacheKey(messageId: string | undefined, toolCallId: string): string {
    return `${messageId || 'no-msg'}:${toolCallId}`;
}
function cacheToolResult(key: string, value: CacheValue) {
    toolIdempotencyCache.set(key, { value, ts: Date.now() });
    if (toolIdempotencyCache.size > TOOL_IDEMPOTENCY_MAX) {
        // Simple prune of oldest ~10%
        const entries = Array.from(toolIdempotencyCache.entries()).sort((a, b) => a[1].ts - b[1].ts);
        const prune = Math.ceil(entries.length * 0.1);
        for (let i = 0; i < prune; i++) toolIdempotencyCache.delete(entries[i][0]);
    }
}

// Wait for a set of promises with a global timeout; fabricate timeouts for unfinished
async function settleWithTimeout<T>(promises: Promise<T>[], timeoutMs: number, onTimeout: (index: number) => T): Promise<PromiseSettledResult<T>[]> {
    const settled: PromiseSettledResult<T>[] = [];
    const markers = new Array(promises.length).fill(false);
    promises.forEach((p, i) => {
        p.then((v) => {
            settled[i] = { status: 'fulfilled', value: v } as PromiseFulfilledResult<T>;
            markers[i] = true;
        }).catch((e) => {
            settled[i] = { status: 'rejected', reason: e } as PromiseRejectedResult;
            markers[i] = true;
        });
    });
    await Promise.race([
        Promise.allSettled(promises),
        new Promise((resolve) => setTimeout(resolve, timeoutMs))
    ]);
    if (settled.length === 0 || markers.some((m) => !m)) {
        // Fill in missing entries as timeouts
        for (let i = 0; i < promises.length; i++) {
            if (!markers[i]) {
                try {
                    const fabricated = onTimeout(i);
                    settled[i] = { status: 'fulfilled', value: fabricated } as PromiseFulfilledResult<T>;
                } catch (e) {
                    settled[i] = { status: 'rejected', reason: e } as PromiseRejectedResult;
                }
            }
        }
    }
    return settled;
}

/**
 * Run an array of async task factories with a maximum concurrency and optional per-batch timeout.
 * Returns an array of PromiseSettledResult in the original order.
 */
async function runWithConcurrencyLimit<T>(
	taskFactories: (() => Promise<T>)[],
	maxConcurrency: number,
	perBatchTimeoutMs: number,
	onTimeout: (overallIndex: number) => T,
): Promise<PromiseSettledResult<T>[]> {
	const total = taskFactories.length;
	const results: PromiseSettledResult<T>[] = new Array(total);
	if (total === 0) return results;
	const limit = Math.max(1, maxConcurrency | 0);
	for (let start = 0; start < total; start += limit) {
		const end = Math.min(total, start + limit);
		const batchFactories = taskFactories.slice(start, end);
		const batchPromises = batchFactories.map((fn) => fn());
		const settled = await settleWithTimeout(batchPromises, perBatchTimeoutMs, (idx) => onTimeout(start + idx));
		for (let i = 0; i < settled.length; i++) {
			results[start + i] = settled[i];
		}
	}
	return results;
}

// Simple per-key rate limiter (sliding window approximation)
class SimpleRateLimiter {
    private buckets = new Map<string, number[]>();
    allow(key: string, limit: number, windowMs: number): boolean {
        const now = Date.now();
        const arr = this.buckets.get(key) || [];
        // Drop old
        const fresh = arr.filter((t) => now - t < windowMs);
        if (fresh.length >= limit) {
            this.buckets.set(key, fresh);
            return false;
        }
        fresh.push(now);
        this.buckets.set(key, fresh);
        return true;
    }
}
const toolRateLimiter = new SimpleRateLimiter();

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
export async function handleToolCalls(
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
	let uniqueToolCalls: ClaudeToolCall[] = [];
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

	// Normalize and enforce caps early
	const MAX_TOTAL_TOOL_CALLS = Number(process.env.TOTAL_TOOL_CALLS_CAP || '30');
	const CALLS_PER_ITER_LIMIT = Number(process.env.TOOL_CALLS_PER_ITER_LIMIT || '5');
	let planned = Array.isArray(uniqueToolCalls) ? [...uniqueToolCalls] : [];
	if (planned.length > CALLS_PER_ITER_LIMIT) {
		logger.warn(`[TOOL HANDLER:${mainRequestId}] Trimming per-iteration tool calls from ${planned.length} to ${CALLS_PER_ITER_LIMIT}.`);
		planned = planned.slice(0, CALLS_PER_ITER_LIMIT);
	}
	// If caller provided messageId, try to read already executed count from DB cached toolCalls length to estimate remaining allowance
	try {
		if (messageId) {
			const msg = await Message.findByPk(messageId, { attributes: ['toolCalls'] as any });
			const existingCount = Array.isArray((msg as any)?.toolCalls) ? (msg as any).toolCalls.length : 0;
			const remaining = Math.max(0, MAX_TOTAL_TOOL_CALLS - existingCount);
			if (planned.length > remaining) {
				logger.warn(`[TOOL HANDLER:${mainRequestId}] Global cap in effect. Trimming planned tool calls to remaining allowance ${remaining}/${MAX_TOTAL_TOOL_CALLS}.`);
				planned = planned.slice(0, remaining);
			}
		}
	} catch { /* noop */ }

	// Proceed with trimmed list only
	uniqueToolCalls = planned;

	// Enforce explicit web search hard cap and simple dedupe to reduce cost
	const WEB_SEARCH_HARD_CAP = Number(process.env.WEB_SEARCH_HARD_CAP || '5');
	const nameOf = (n: string) => canonicalizeToolName(n);
	// Dedupe identical web_search queries (case/space-insensitive) within the same iteration
	const seenQueries = new Set<string>();
	uniqueToolCalls = uniqueToolCalls.filter((t) => {
		if (nameOf(t.name) !== TAVILY_SEARCH_TOOL.function.name) return true;
		const q = typeof t.input?.query === 'string' ? t.input.query.trim().toLowerCase().replace(/\s+/g, ' ') : '';
		if (q && seenQueries.has(q)) {
			logger.warn(`[TOOL HANDLER:${mainRequestId}] Dropping duplicate web_search query in same iteration: "${q}"`);
			return false;
		}
		if (q) seenQueries.add(q);
		return true;
	});
	const webCalls = uniqueToolCalls.filter((t) => nameOf(t.name) === TAVILY_SEARCH_TOOL.function.name);
	if (webCalls.length > WEB_SEARCH_HARD_CAP) {
		logger.warn(`[TOOL HANDLER:${mainRequestId}] Trimming web_search calls from ${webCalls.length} to hard cap ${WEB_SEARCH_HARD_CAP}.`);
		let kept = 0;
		uniqueToolCalls = uniqueToolCalls.filter((t) => {
			if (nameOf(t.name) !== TAVILY_SEARCH_TOOL.function.name) return true;
			kept += 1;
			return kept <= WEB_SEARCH_HARD_CAP;
		});
	}

	// 2. Map unique tool calls to execution promises
	const userKey = userId || 'anonymous';
	const perIterLimitEnv = process.env.TOOL_CALLS_PER_ITER_LIMIT;
	const perIterLimit = perIterLimitEnv ? parseInt(perIterLimitEnv) : Infinity;
	const perMinLimit = parseInt(process.env.TOOL_CALLS_PER_MINUTE_LIMIT || '30');
	const iterTimeoutMs = parseInt(process.env.TOOL_ITERATION_TIMEOUT_MS || '10000');
    const toolPromises = uniqueToolCalls.map(
		async (toolCall): Promise<ExtendedToolResult> => {
			const toolStartTime = Date.now();
			const toolRequestId = `${mainRequestId}-${toolCall.id.substring(0, 6)}`; // Unique ID for this specific tool execution
            logger.info(
				`[TOOL HANDLER:${toolRequestId}] Preparing: ${toolCall.name}`,
			);
			const input = toolCall.input || {};
			const resolvedName = canonicalizeToolName(toolCall.name);

            // --- 2a. Pre-Execution Validation ---
            // Rate limits (per iteration and per minute per user)
            if (!toolRateLimiter.allow(`${userKey}:perIter:${mainRequestId}`, perIterLimit, 60_000)) {
                try {
                    const mon = AIMonitoringIntegration.getInstance();
                    (mon as any).queueEvent?.({
                        type: MonitoringEventType.RATE_LIMIT_HIT,
                        timestamp: new Date(),
                        userId: userKey,
                        data: { scope: 'per_iteration', limit: perIterLimit }
                    });
                } catch { /* noop */ }
                const tooMany = JSON.stringify({ success: false, error_type: 'RATE_LIMIT', error: 'Per-iteration tool call limit reached' });
                return { tool_call_id: toolCall.id, output: tooMany };
            }
            if (!toolRateLimiter.allow(`${userKey}:perMin`, perMinLimit, 60_000)) {
                try {
                    const mon = AIMonitoringIntegration.getInstance();
                    (mon as any).queueEvent?.({
                        type: MonitoringEventType.RATE_LIMIT_HIT,
                        timestamp: new Date(),
                        userId: userKey,
                        data: { scope: 'per_minute', limit: perMinLimit }
                    });
                } catch { /* noop */ }
                const tooMany = JSON.stringify({ success: false, error_type: 'RATE_LIMIT', error: 'Per-minute tool call limit reached' });
                return { tool_call_id: toolCall.id, output: tooMany };
            }
            // Idempotency check: if we've already completed this tool call for this message, reuse
            try {
                const cacheKey = makeToolCacheKey(messageId, toolCall.id);
                // Prefer Redis idempotency if available
                const redisHit = await redisClient.get(`idemp:tool:${cacheKey}`);
                if (redisHit) {
                    const parsed = JSON.parse(redisHit);
                    logger.info(`[TOOL HANDLER:${toolRequestId}] Redis idempotency cache hit for ${toolCall.id}`);
                    return parsed;
                }
                const cached = toolIdempotencyCache.get(cacheKey);
                if (cached) {
                    logger.info(`[TOOL HANDLER:${toolRequestId}] Idempotency cache hit for tool call ${toolCall.id}`);
                    return cached.value;
                }
            } catch { /* noop */ }
			const toolDefinition = toolDefinitionsMap[resolvedName]?.function;
			if (!toolDefinition) {
				logger.error(
					`[TOOL HANDLER:${toolRequestId}] Validation failed: Tool definition not found for '${resolvedName}'.`,
				);
				const toolNotFoundErrorOutput = JSON.stringify({
					success: false,
					error_type: 'VALIDATION_ERROR',
					error: `Tool '${resolvedName}' is not defined.`,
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
					resolvedName === 'generate_ui_controls' &&
					!Array.isArray(input[param])
				) {
					invalidParams[param] =
						`Expected an array, but received ${typeof input[param]}`;
				} else if (
					resolvedName === 'retrieve_real_estate_knowledge' &&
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
				`[TOOL HANDLER:${toolRequestId}] Validation passed. Executing: ${resolvedName}`,
			);
            // Coalesce: send WS update, throttle DB writes for intermediate updates
            try {
                websocketService.emitToolCallUpdate(chatId!, messageId!, {
                    toolCall: { ...toolCall, status: toolCall.status || 'in_progress' },
                    status: 'in_progress',
                    timestamp: Date.now(),
                });
            } catch { /* noop */ }
            // Skip DB write here; DB will be updated on 'starting' and 'complete/ready'

			try {
				let handlerResult: ExtendedToolResult = {
					tool_call_id: toolCall.id,
					output: '',
				}; // Initialize

				switch (resolvedName) {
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
					case TAVILY_SEARCH_BATCH_TOOL.function.name: {
						// Batch web search with strict caps and controlled concurrency
						const ops: any[] = Array.isArray(input?.queries) ? input.queries : [];
						if (ops.length === 0) {
							handlerResult = {
								tool_call_id: toolCall.id,
								output: JSON.stringify({ success: false, error_type: 'VALIDATION_ERROR', error: 'queries array is required and cannot be empty' }),
							};
							break;
						}

						const MAX_BATCH_ITEMS = 20; // hard cap per request
						const CONCURRENCY = parseInt(process.env.WEBSEARCH_BATCH_CONCURRENCY || '5');
						const ITEM_TIMEOUT_MS = parseInt(process.env.WEBSEARCH_ITEM_TIMEOUT_MS || '12000');

						const defaults = input?.default_options || {};
						// Build task factories so we can run them with a concurrency pool
						const factories = ops.slice(0, MAX_BATCH_ITEMS).map((q, idx) => {
							return async () => {
								// Lightweight stagger to reduce burstiness across pods
								try {
									await redisClient.incr('rate:tavily:batch:tick');
									await redisClient.pexpire('rate:tavily:batch:tick', 70000);
									await new Promise((r) => setTimeout(r, 25 + Math.floor(Math.random() * 50)));
								} catch { /* noop */ }
								const id = `${toolCall.id}-item-${idx + 1}`;
								const asObj = typeof q === 'string' ? { query: q } : (q || {});
								const merged = {
									query: asObj.query,
									search_depth: asObj.search_depth ?? defaults.search_depth ?? 'basic',
									max_results: asObj.max_results ?? defaults.max_results ?? 8,
									include_domains: asObj.include_domains ?? defaults.include_domains ?? [],
									exclude_domains: asObj.exclude_domains ?? defaults.exclude_domains ?? [],
									include_answer: asObj.include_answer ?? defaults.include_answer ?? true,
									include_raw_content: asObj.include_raw_content ?? defaults.include_raw_content ?? false,
									search_type: asObj.search_type ?? defaults.search_type ?? 'search',
									extract_properties: asObj.extract_properties,
									__batch: true,
								};
								return handleTavilySearchToolCall(id, merged, attachments, text)
									.then((r) => ({ index: idx, ok: true, r }))
									.catch((e) => ({ index: idx, ok: false, e }));
							};
						});

						const settled = await runWithConcurrencyLimit(factories, CONCURRENCY, ITEM_TIMEOUT_MS, (overallIndex) => ({ index: overallIndex, ok: false, e: new Error('TIMEOUT') } as any));
						const items: any[] = [];
						for (const res of settled as any[]) {
							if (res?.status === 'fulfilled') {
								const v = (res as any).value;
								if (v && v.ok) {
									items[v.index] = { success: true, output: v.r.output, structuredData: v.r.structuredData };
								} else {
									items[v?.index ?? 0] = { success: false, error: (v?.e?.message || 'Unknown error') };
								}
							} else {
								const v = (res as any)?.value;
								items[v?.index ?? 0] = { success: false, error: 'Internal failure' };
							}
						}

						// Compute summary counts after assembling items
						let successCount = 0;
						for (const it of items) {
							if (it && it.success === true) successCount++;
						}

						const outputPayload = {
							success: true,
							total: Math.min(ops.length, MAX_BATCH_ITEMS),
							succeeded: successCount,
							failed: Math.min(ops.length, MAX_BATCH_ITEMS) - successCount,
							items: items.map((it, i) => (it && it.success === true ? { index: i, success: true, output: it.output } : { index: i, success: false, error: it?.error || 'FAILED' })),
						};

						handlerResult = {
							tool_call_id: toolCall.id,
							output: JSON.stringify(outputPayload),
						};
						break;
					}

					case CLIENT_INFO_BATCH_TOOL.function.name: {
						const ops: any[] = Array.isArray(input?.operations) ? input.operations : [];
						if (ops.length === 0) {
							handlerResult = {
								tool_call_id: toolCall.id,
								output: JSON.stringify({ success: false, error_type: 'VALIDATION_ERROR', error: 'operations array is required and cannot be empty' }),
							};
							break;
						}
						const perItem = ops.slice(0, 50).map((op, idx) => {
							const id = `${toolCall.id}-client-${idx + 1}`;
							return handleClientInfoToolCall(id, op, attachments, text)
								.then((r) => ({ index: idx, ok: true, r }))
								.catch((e) => ({ index: idx, ok: false, e }));
						});
						const settled = await settleWithTimeout(perItem, 10000, (i) => ({ index: i, ok: false, e: new Error('TIMEOUT') } as any));
						const items: any[] = [];
						let successCount = 0;
						for (const res of settled as any[]) {
							if (res.status === 'fulfilled') {
								const v = res.value;
								if (v.ok) {
									successCount++;
									items[v.index] = { success: true, output: v.r.output };
								} else {
									items[v.index] = { success: false, error: (v.e?.message || 'Unknown error') };
								}
							} else {
								items[(res as any).value?.index ?? 0] = { success: false, error: 'Internal failure' };
							}
						}
						const outputPayload = {
							success: true,
							total: ops.length,
							succeeded: successCount,
							failed: ops.length - successCount,
							items: items.map((it, i) => it && it.success === true ? { index: i, success: true, output: it.output } : { index: i, success: false, error: it?.error || 'FAILED' })
						};
						handlerResult = {
							tool_call_id: toolCall.id,
							output: JSON.stringify(outputPayload),
						};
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
							`Handler not implemented for tool: ${resolvedName}`,
						);
				}

                // Ensure output is stringified and capped/sanitized before persistence and callbacks
                if (typeof handlerResult.output !== 'string') {
                    try { handlerResult.output = JSON.stringify(handlerResult.output); } catch { handlerResult.output = String(handlerResult.output ?? ''); }
                }
                handlerResult.output = prepareToolOutputForDb(handlerResult.output);

                // Idempotency: cache completed tool result for this message/toolCall
                const cacheKey = makeToolCacheKey(messageId, toolCall.id);
                cacheToolResult(cacheKey, handlerResult);
                try { await redisClient.set(`idemp:tool:${cacheKey}`, JSON.stringify(handlerResult), 600); } catch { /* noop */ }

				const duration = Date.now() - toolStartTime;
				logger.info(
					`[TOOL HANDLER:${toolRequestId}] Execution Success (${duration}ms): ${resolvedName}`,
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
                const preparedError = prepareToolOutputForDb(executionErrorOutput);
				logger.error(
					`[TOOL HANDLER:${toolRequestId}] Execution Failed (${duration}ms): ${resolvedName}. Error: ${error.message}`,
				);
                const safeErrorOutput = sanitizeForDb(preparedError);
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
    const results = await settleWithTimeout(
        toolPromises,
        iterTimeoutMs,
        (index) => ({
            tool_call_id: uniqueToolCalls[index]?.id || `timeout-${index}`,
            output: JSON.stringify({ success: false, error_type: 'TIMEOUT', error: `Tool execution exceeded ${iterTimeoutMs}ms` })
        } as any)
    );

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
