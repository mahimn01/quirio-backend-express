/**
 * @file TavilySearchHandler.ts - FIXED AUTHENTICATION
 * Handler for Tavily web search and information extraction tool calls.
 * This module makes secure API calls to Tavily's search and extraction endpoints,
 * handling authentication, rate limiting, error handling, and result formatting.
 *
 * --- VERSION: 2025-05-04 ---
 */

import axios, { AxiosError, AxiosRequestConfig, AxiosResponse } from 'axios';
import { v4 as uuidv4 } from 'uuid';
import logger from '../../../lib/logger'; // Adjust path as needed
import { rateLimit_2 } from '../../../middleware/rateLimiter'; // Rate limiter utility
import { circuitBreakerManager, CIRCUIT_BREAKER_CONFIGS } from '../../circuitBreaker';
import { createSecureHTTPSAgent } from '../../../config/ssl';
import {
	sanitizeInput,
	validateExtractProperties,
} from '../../../middleware/inputValidation'; // Input validation utils
import {
	TavilySearchParams,
	TavilyExtractParams,
	TavilySearchResponse,
	TavilyExtractResponse,
} from '../../../types/tavilyTypes';
import config from '../../../config';
import {
    WebSearchBatchResult,
    WebSearchResultItem,
} from '../../../models/message.model'; // Import the interface
import streamingService, { sanitizeForDb } from '../../streamingService';

// Define the structured return type
interface TavilyHandlerResult {
	tool_call_id: string; // Required by the central handler
	output: string; // Stringified JSON for Claude
	structuredData?:
		| {
				type: 'webSearch';
				data: WebSearchBatchResult; // Use the defined interface from message.model
		  }
		| {
				type: 'webExtract'; // Or a different type for extraction if needed
				data: any; // Define a specific type for extraction results if possible
		  };
}

// Constants
const TAVILY_API_BASE_URL = 'https://api.tavily.com';
const TAVILY_SEARCH_ENDPOINT = `${TAVILY_API_BASE_URL}/search`;
const TAVILY_EXTRACT_ENDPOINT = `${TAVILY_API_BASE_URL}/extract`;
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;

// Load API key from environment variables
const TAVILY_API_KEY = process.env.TAVILY_API_KEY;
if (!TAVILY_API_KEY) {
	logger.error(
		'[TAVILY HANDLER] CRITICAL: TAVILY_API_KEY environment variable is not set.',
	);
	// We don't throw here to prevent app crash, but handlers will return errors
}

// Initialize circuit breaker for Tavily API
const tavilyCircuitBreaker = circuitBreakerManager.getBreaker('TAVILY_SEARCH', CIRCUIT_BREAKER_CONFIGS.TAVILY_SEARCH);

// Initialize secure HTTPS agent for Tavily API
const tavilyHTTPSAgent = createSecureHTTPSAgent('TAVILY');

/**
 * Rate-limited Axios instance for Tavily API with preconfigured settings
 */
const tavilyAxios = axios.create({
	timeout: parseInt(process.env.TAVILY_AXIOS_TIMEOUT_MS || '12000', 10), // default 12s
	httpsAgent: tavilyHTTPSAgent,
	headers: {
		'Content-Type': 'application/json',
		Accept: 'application/json',
		'User-Agent': 'Quirio-Backend/1.0',
	},
});

/**
 * Request interceptor to add API key and other security measures
 * FIXED: Now uses Bearer authentication in Authorization header instead of X-Api-Key
 */
tavilyAxios.interceptors.request.use(
	(config) => {
		// Add API key to every request using PROPER Bearer authentication
		if (TAVILY_API_KEY) {
			config.headers['Authorization'] = `Bearer ${TAVILY_API_KEY}`;
		}

		// Add request ID for traceability
		const requestId = uuidv4().substring(0, 8);
		config.headers['X-Request-ID'] = requestId;

		// Set maximum content size
		config.maxContentLength = 10 * 1024 * 1024; // 10MB

		return config;
	},
	(error) => {
		logger.error('[TAVILY HANDLER] Request interceptor error:', error);
		return Promise.reject(error);
	},
);

/**
 * Response interceptor for logging and error handling
 */
tavilyAxios.interceptors.response.use(
	(response) => {
		return response;
	},
	async (error: AxiosError) => {
		const requestId = error.config?.headers?.['X-Request-ID'] || 'unknown';

		if (error.response) {
			// Server responded with error status
			logger.error(
				`[TAVILY HANDLER:${requestId}] API Error: ${error.response.status} - ${JSON.stringify(error.response.data)}`,
			);
		} else if (error.request) {
			// Request was made but no response received
			logger.error(
				`[TAVILY HANDLER:${requestId}] No response received:`,
				error.request,
			);
		} else {
			// Error in setting up the request
			logger.error(
				`[TAVILY HANDLER:${requestId}] Request setup error:`,
				error.message,
			);
		}

		return Promise.reject(error);
	},
);

/**
 * Performs a web search using Tavily's Search API
 *
 * @param query - The search query string
 * @param options - Additional search options (depth, max results, etc.)
 * @returns Promise resolving to formatted search results
 */
async function performTavilySearch(
	query: string,
	options: Omit<TavilySearchParams, 'query'> & { __batch?: boolean } = {},
): Promise<TavilySearchResponse> {
	const requestId = uuidv4().substring(0, 8);
	logger.info(
		`[TAVILY HANDLER:${requestId}] Starting search with query: "${query.substring(0, 50)}${query.length > 50 ? '...' : ''}"`,
	);

	if (!TAVILY_API_KEY) {
		throw new Error(
			'Tavily API key is not configured. Please set the TAVILY_API_KEY environment variable.',
		);
	}

	// Clean and validate the query
	const sanitizedQuery = sanitizeForDb(sanitizeInput(query));
	if (!sanitizedQuery || sanitizedQuery.trim().length < 2) {
		throw new Error(
			'Search query is too short or contains only invalid characters',
		);
	}

	// Prepare request parameters
	const searchParams: TavilySearchParams = {
		query: sanitizedQuery,
		search_depth: options.search_depth || 'basic',
		max_results: Math.min(Math.max(options.max_results || 10, 1), 20), // Ensure between 1-20
		include_domains: options.include_domains || [],
		exclude_domains: options.exclude_domains || [],
		include_answer:
			options.include_answer !== undefined
				? options.include_answer
				: true,
		include_raw_content: options.include_raw_content || false,
	};

	// Execute the search with retry logic
	let attempts = 0;
	let lastError: Error | null = null;

	while (attempts <= MAX_RETRIES) {
		try {
			// Global RPM + concurrency gates (fail-open)
			try {
				// Use stricter gates for batches
				const rpm = parseInt(process.env.TAVILY_RPM || (options.__batch ? '80' : '90'), 10);
				const conc = parseInt(process.env.TAVILY_GLOBAL_CONCURRENCY || (options.__batch ? '6' : '8'), 10);
				if (rpm > 0 && (global as any).redisClient) {
					const minuteKey = `rate:tavily:${Math.floor(Date.now() / 60000)}`;
					await ((global as any).redisClient.incr(minuteKey) as any).catch(() => {});
					await ((global as any).redisClient.pexpire(minuteKey, 70000) as any).catch(() => {});
				}
				if (conc > 0 && (global as any).redisClient) {
					// simple semaphore: best-effort
					const key = 'sem:tavily:concurrent';
					let acquired = false;
					for (let i = 0; i < 120 && !acquired; i++) {
						const v = await ((global as any).redisClient.incr(key) as any).catch(() => 0);
						if (v === 1) await ((global as any).redisClient.pexpire(key, 60000) as any).catch(() => {});
						if (v <= conc) {
							acquired = true;
							break;
						}
						await ((global as any).redisClient.decr(key) as any).catch(() => {});
						await new Promise((r) => setTimeout(r, 75));
					}
				}
			} catch { /* noop */ }

			const response = await tavilyCircuitBreaker.execute(async () => {
				// In batch mode, avoid extra local queueing which can extend beyond circuit timeout
				if (options.__batch === true) {
					return await tavilyAxios.post<TavilySearchResponse>(
						TAVILY_SEARCH_ENDPOINT,
						searchParams,
					);
				}
				return await rateLimit_2(
					() => tavilyAxios.post<TavilySearchResponse>(
						TAVILY_SEARCH_ENDPOINT,
						searchParams,
					),
					'tavily_search',
					10,
				);
			});

			// Sanitize any problematic characters in Tavily response
			const searchResults = sanitizeForDb(response.data);
			const resultCount = searchResults.results?.length || 0;

			logger.info(
				`[TAVILY HANDLER:${requestId}] Search completed successfully. Retrieved ${resultCount} results.`,
			);

			return searchResults;
		} catch (error: any) {
			attempts++;
			lastError = error;

			// Check if we should retry
			const status = error.response?.status;
			const isRetryable =
				status === 429 || status === 503 || status >= 500;

			if (attempts <= MAX_RETRIES && isRetryable) {
				const delay = RETRY_DELAY_MS * attempts;
				logger.warn(
					`[TAVILY HANDLER:${requestId}] Search attempt ${attempts} failed. Retrying in ${delay}ms...`,
				);
				await new Promise((resolve) => setTimeout(resolve, delay));
			} else {
				logger.error(
					`[TAVILY HANDLER:${requestId}] Search failed after ${attempts} attempts.`,
					error,
				);
				throw error;
			}
		}
	}

	// This should not be reached because the last error would be thrown in the loop
	throw lastError || new Error('Maximum retry attempts reached');
}

/**
 * Performs an information extraction using Tavily's Extract API
 *
 * @param query - The extraction query
 * @param extractProperties - Properties to extract with descriptions
 * @param options - Additional extraction options
 * @returns Promise resolving to extracted information
 */
async function performTavilyExtraction(
	query: string,
	extractProperties: Record<string, { description: string }>,
	options: Omit<TavilyExtractParams, 'query' | 'extract_properties'> = {},
): Promise<TavilyExtractResponse> {
	const requestId = uuidv4().substring(0, 8);
	logger.info(
		`[TAVILY HANDLER:${requestId}] Starting extraction with query: "${query.substring(0, 50)}${query.length > 50 ? '...' : ''}"`,
	);

	if (!TAVILY_API_KEY) {
		throw new Error(
			'Tavily API key is not configured. Please set the TAVILY_API_KEY environment variable.',
		);
	}

	// Validate the extraction properties
	if (!validateExtractProperties(extractProperties)) {
		throw new Error(
			'Invalid extraction properties format. Each property must have a description.',
		);
	}

	// Clean and validate the query
	const sanitizedQuery = sanitizeInput(query);
	if (!sanitizedQuery || sanitizedQuery.trim().length < 2) {
		throw new Error(
			'Extraction query is too short or contains only invalid characters',
		);
	}

	// STEP 1: First perform a regular search to get relevant URLs
	try {
		// Perform a search first to get URLs
		const searchResult = await performTavilySearch(query, {
			search_depth: options.search_depth || 'advanced',
			max_results: 10, // Get enough URLs for extraction
			include_domains: options.include_domains || [],
			exclude_domains: options.exclude_domains || [],
		});

		// Get URLs from search results
		const urls = searchResult.results?.map((result) => result.url) || [];

		if (urls.length === 0) {
			throw new Error('No search results found to perform extraction.');
		}

		// STEP 2: Now perform the extraction with the URLs
		// Prepare extraction parameters
		const extractParams = {
			query: sanitizedQuery,
			urls: urls, // Add the required urls parameter
			extract_properties: extractProperties,
		};

		// Execute extraction with retry logic
		let attempts = 0;
		let lastError: Error | null = null;

		while (attempts <= MAX_RETRIES) {
			try {
				const response = await tavilyCircuitBreaker.execute(async () => {
					return await rateLimit_2(
						() => {
							return tavilyAxios.post<TavilyExtractResponse>(
								TAVILY_EXTRACT_ENDPOINT,
								extractParams,
							);
						},
						'tavily_extract',
						5,
					); // More restrictive limit for extractions
				});

				const extractionResults = response.data;
				const propertyCount = Object.keys(
					extractionResults.results || {},
				).length;

				logger.info(
					`[TAVILY HANDLER:${requestId}] Extraction completed successfully. Retrieved ${propertyCount} properties.`,
				);

				return extractionResults;
			} catch (error: any) {
				attempts++;
				lastError = error;

				// Check if we should retry
				const status = error.response?.status;
				const isRetryable =
					status === 429 || status === 503 || status >= 500;

				if (attempts <= MAX_RETRIES && isRetryable) {
					const delay = RETRY_DELAY_MS * attempts;
					logger.warn(
						`[TAVILY HANDLER:${requestId}] Extraction attempt ${attempts} failed. Retrying in ${delay}ms...`,
					);
					await new Promise((resolve) => setTimeout(resolve, delay));
				} else {
					logger.error(
						`[TAVILY HANDLER:${requestId}] Extraction failed after ${attempts} attempts.`,
						error,
					);
					throw error;
				}
			}
		}

		// This should not be reached because the last error would be thrown in the loop
		throw lastError || new Error('Maximum retry attempts reached');
	} catch (error) {
		logger.error(
			`[TAVILY HANDLER:${requestId}] Extraction process failed:`,
			error,
		);
		throw error;
	}
}
/**
 * Main handler function for Tavily tool calls.
 * Processes both search and extraction requests.
 *
 * @param toolCallId - The ID of the tool call
 * @param input - Input parameters from Claude
 * @param attachments - Optional message attachments for context
 * @param text - Original user text for context
 * @returns JSON string with the search or extraction results
 */
async function handleTavilySearchToolCall(
	toolCallId: string,
	input: any,
	attachments: any[] = [], // Keep signature, even if unused
	text: string = '', // Keep signature, even if unused
): Promise<TavilyHandlerResult> {
	const handlerId = `TAVILY-${toolCallId.substring(0, 6)}`;
	logger.info(
		`[TAVILY HANDLER:${handlerId}] Processing tool call with input: ${JSON.stringify(input)}`,
	);

	try {
		const {
			query,
			search_type = 'search',
			extract_properties,
			...options
		} = input; // Capture remaining options

		// --- Query Validation ---
		if (!query || typeof query !== 'string') {
			const errorPayload = {
				success: false,
				error_type: 'VALIDATION_ERROR',
				error: 'Missing or invalid search query',
				error_details:
					'The "query" parameter must be a non-empty string.',
			};
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify(errorPayload),
			};
		}

		let resultPayload: any;
		let structuredPayload:
			| TavilyHandlerResult['structuredData']
			| undefined = undefined;
		let success = false;

		// --- Dispatch based on search_type ---
		if (search_type === 'extract' || search_type === 'structured_extract') {
			if (!extract_properties || typeof extract_properties !== 'object') {
				const errorPayload = {
					success: false,
					error_type: 'VALIDATION_ERROR',
					error: 'Missing or invalid extract_properties',
					error_details:
						'When search_type is "extract" or "structured_extract", the "extract_properties" parameter must be provided as an object.',
				};
				return {
					tool_call_id: toolCallId,
					output: JSON.stringify(errorPayload),
				};
			}
			try {
				const extractionResultData =
					search_type === 'extract'
						? await performTavilyExtraction(
								query,
								extract_properties,
								options,
							)
						: await performTavilyStructuredExtraction(
								query,
								extract_properties,
								options,
							); // Assuming this needs the full input

				const extractedData =
					extractionResultData.results ||
					extractionResultData.structured_extract ||
					{};
				const sources =
					extractionResultData.results?.map((item: any) => ({
						title: item.title,
						url: item.url,
					})) ||
					extractionResultData.source_urls?.map((url: string) => ({
						url: url,
						title: url.split('/').pop() || url,
					})) ||
					[];

				resultPayload = {
					success: true,
					query: query,
					search_type: search_type,
					extracted_data: extractedData,
					sources: sources,
					search_id: extractionResultData.search_id,
					timestamp: new Date().toISOString(),
				};
				// Create structured payload for extraction if desired
				structuredPayload = { type: 'webExtract', data: extractedData }; // Example
				success = true;
			} catch (error: any) {
				throw error;
			} // Let outer catch handle formatting
		} else {
			// Default to 'search'
			try {
				const searchResult = await performTavilySearch(query, options);

				const searchResultItems: WebSearchResultItem[] =
					searchResult.results?.map((item) => ({
						title: item.title,
						url: item.url,
						content: item.content,
						score: item.score,
						...(item.raw_content && {
							raw_content: item.raw_content,
						}),
					})) || [];

				resultPayload = {
					success: true,
					query: query,
					search_type: 'search',
					...(searchResult.answer && {
						ai_answer: searchResult.answer,
					}),
					results: searchResultItems,
					search_id: searchResult.search_id,
					timestamp: new Date().toISOString(),
				};

				// *** Create structured data for web search ***
				structuredPayload = {
					type: 'webSearch',
					data: {
						queryUsed: query,
						...(searchResult.answer && {
							answer: searchResult.answer,
						}),
						results: searchResultItems,
						search_id: searchResult.search_id,
						timestamp: resultPayload.timestamp,
					},
				};
				success = true;
			} catch (error: any) {
				throw error;
			} // Let outer catch handle formatting
		}

		// This section should ideally only be reached if success is true
		if (success) {
			logger.info(
				`[TAVILY HANDLER:${handlerId}] Successfully processed ${search_type} request`,
			);
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify(resultPayload),
				structuredData: structuredPayload,
			};
		} else {
			// Fallback if logic somehow bypasses throw on error
			logger.warn(
				`[TAVILY HANDLER:${handlerId}] Reached end without definitive success.`,
			);
			const errorPayload = {
				success: false,
				error_type: 'UNKNOWN_HANDLER_STATE',
				error: 'Processing completed without known success or error.',
			};
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify(errorPayload),
			};
		}
	} catch (error: any) {
		logger.error(`[TAVILY HANDLER:${handlerId}] Error:`, error);
		// Standard error formatting
		let errorType = 'GENERAL_ERROR';
		let errorMessage =
			'An error occurred while processing the Tavily search.';
		let errorDetails = error.message || 'Unknown error';
		// ... (determine errorType based on error.response?.status etc.) ...
		if (error.response?.status === 401 || error.response?.status === 403) {
			errorType = 'AUTHENTICATION_ERROR';
			errorMessage = 'Failed to authenticate with Tavily API.';
			errorDetails = 'Please check your API key configuration.';
		} else if (error.response?.status === 429) {
			errorType = 'RATE_LIMIT_ERROR';
			errorMessage = 'Tavily API rate limit exceeded.';
			errorDetails = 'Please try again later.';
		} else if (error.message.includes('timeout')) {
			errorType = 'TIMEOUT_ERROR';
			errorMessage = 'The request to Tavily API timed out.';
		} else if (error.message.includes('Network Error')) {
			errorType = 'NETWORK_ERROR';
			errorMessage = 'Network error while connecting to Tavily API.';
		} else {
			errorType = 'GENERAL_ERROR';
			errorMessage =
				'An error occurred while processing the Tavily search.';
			errorDetails = error.message || 'Unknown error';
		}
		const errorPayload = {
			success: false,
			error_type: errorType,
			error: errorMessage,
			error_details: errorDetails,
		};
		return {
			tool_call_id: toolCallId,
			output: JSON.stringify(errorPayload),
			// No structuredData on error
		};
	}
}

/**
 * Performs a structured extraction search using Tavily API
 *
 * @param query - The search query string
 * @param extractProperties - Properties to extract with descriptions
 * @param options - Additional search options
 * @returns Promise resolving to extraction results
 */
async function performTavilyStructuredExtraction(
	query: string,
	extractProperties: Record<string, { description: string }>,
	options: any = {},
): Promise<any> {
	const requestId = uuidv4().substring(0, 8);
	logger.info(
		`[TAVILY HANDLER:${requestId}] Starting structured extraction with query: "${query.substring(0, 50)}${query.length > 50 ? '...' : ''}"`,
	);

	const TAVILY_API_KEY = process.env.TAVILY_API_KEY || '';
	if (!TAVILY_API_KEY) {
		throw new Error(
			'Tavily API key is not configured. Please set the TAVILY_API_KEY environment variable.',
		);
	}

	try {
		// Fixed: Use the correct search endpoint with structured_extract parameter
		// Instead of using search_type: "extract"
		const searchParams = {
			query: query,
			search_depth: options.search_depth || 'advanced', // Usually needs advanced for extraction
			include_domains: options.include_domains || [],
			exclude_domains: options.exclude_domains || [],
			structured_extract: extractProperties, // The correct parameter name
		};

		// Set proper headers with Bearer token authentication
		const response = await tavilyCircuitBreaker.execute(async () => {
			return await axios.post(
				TAVILY_SEARCH_ENDPOINT,
				searchParams,
				{
					headers: {
						'Content-Type': 'application/json',
						Authorization: `Bearer ${TAVILY_API_KEY}`,
						'X-Request-ID': requestId,
					},
					timeout: 30000,
				},
			);
		});

		logger.info(
			`[TAVILY HANDLER:${requestId}] Structured extraction completed successfully.`,
		);
		return response.data;
	} catch (error: any) {
		logger.error(
			`[TAVILY HANDLER:${requestId}] Structured extraction failed:`,
			error,
		);

		// Enhanced error response with more details
		const status = error.response?.status;
		const errorData = error.response?.data;

		let errorType = 'GENERAL_ERROR';
		let errorMessage =
			'An error occurred while processing the Tavily structured extraction.';
		let errorDetails = error.message || 'Unknown error';

		if (status === 401 || status === 403) {
			errorType = 'AUTHENTICATION_ERROR';
			errorMessage = 'Failed to authenticate with Tavily API.';
			errorDetails = 'Please check your API key configuration.';
		} else if (status === 422) {
			errorType = 'VALIDATION_ERROR';
			errorMessage = 'Invalid parameters for structured extraction.';
			errorDetails =
				'Check your extract_properties format and ensure they follow the required schema.';
		} else if (status === 429) {
			errorType = 'RATE_LIMIT_ERROR';
			errorMessage = 'Tavily API rate limit exceeded.';
		}

		if (errorData?.detail) {
			errorDetails = `API Error: ${JSON.stringify(errorData.detail)}`;
		}

		throw {
			success: false,
			error_type: errorType,
			error: errorMessage,
			error_details: errorDetails,
			status: status,
		};
	}
}

/**
 * Main handler function for Tavily structured extraction
 *
 * @param input - Input parameters with query and extract_properties
 * @returns JSON string with the extraction results
 */
async function handleTavilyStructuredExtraction(input: any): Promise<string> {
	const {
		query,
		extract_properties,
		search_depth,
		include_domains,
		exclude_domains,
	} = input;

	try {
		// Validate required parameters
		if (!query || typeof query !== 'string') {
			return JSON.stringify({
				success: false,
				error_type: 'VALIDATION_ERROR',
				error: 'Missing or invalid search query',
				error_details:
					'The "query" parameter must be a non-empty string.',
			});
		}

		if (!extract_properties || typeof extract_properties !== 'object') {
			return JSON.stringify({
				success: false,
				error_type: 'VALIDATION_ERROR',
				error: 'Missing or invalid extract_properties',
				error_details:
					'The "extract_properties" parameter must be provided as an object.',
			});
		}

		// Perform the structured extraction
		const result = await performTavilyStructuredExtraction(
			query,
			extract_properties,
			{ search_depth, include_domains, exclude_domains },
		);

		// Format and return the successful response
		return JSON.stringify({
			success: true,
			query: query,
			extracted_data: result.structured_extract || {},
			search_id: result.search_id,
			sources:
				result.results?.map((item: any) => ({
					title: item.title,
					url: item.url,
				})) || [],
		});
	} catch (error: any) {
		logger.error('Error in handleTavilyStructuredExtraction:', error);
		return JSON.stringify(
			error.success === false
				? error
				: {
						success: false,
						error_type: 'GENERAL_ERROR',
						error: 'An error occurred while processing the Tavily structured extraction.',
						error_details: error.message || 'Unknown error',
					},
		);
	}
}

export default handleTavilySearchToolCall;
