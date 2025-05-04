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

/**
 * Rate-limited Axios instance for Tavily API with preconfigured settings
 */
const tavilyAxios = axios.create({
	timeout: 30000, // 30 seconds timeout
	headers: {
		'Content-Type': 'application/json',
		Accept: 'application/json',
		'User-Agent': 'YourAppName/1.0', // Customize with your app name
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
	options: Omit<TavilySearchParams, 'query'> = {},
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
	const sanitizedQuery = sanitizeInput(query);
	if (!sanitizedQuery || sanitizedQuery.trim().length < 2) {
		throw new Error(
			'Search query is too short or contains only invalid characters',
		);
	}

	// Prepare request parameters
	const searchParams: TavilySearchParams = {
		query: sanitizedQuery,
		search_depth: options.search_depth || 'basic',
		max_results: Math.min(Math.max(options.max_results || 5, 1), 10), // Ensure between 1-10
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
			const response = await rateLimit_2(
				() => {
					return tavilyAxios.post<TavilySearchResponse>(
						TAVILY_SEARCH_ENDPOINT,
						searchParams,
					);
				},
				'tavily_search',
				10,
			); // Limit to 10 requests per minute

			const searchResults = response.data;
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
        const urls = searchResult.results?.map(result => result.url) || [];
        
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
                const response = await rateLimit_2(
                    () => {
                        return tavilyAxios.post<TavilyExtractResponse>(
                            TAVILY_EXTRACT_ENDPOINT,
                            extractParams,
                        );
                    },
                    'tavily_extract',
                    5,
                ); // More restrictive limit for extractions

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
        logger.error(`[TAVILY HANDLER:${requestId}] Extraction process failed:`, error);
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
	attachments: any[] = [],
	text: string = '',
): Promise<string> {
	const handlerId = `TAVILY-${toolCallId.substring(0, 6)}`;
	logger.info(
		`[TAVILY HANDLER:${handlerId}] Processing tool call with input: ${JSON.stringify(input)}`,
	);

	try {
		// Extract required parameters
		const {
			query,
			search_type = 'search',
			search_depth,
			max_results,
			include_domains,
			exclude_domains,
			include_answer,
			include_raw_content,
			extract_properties,
		} = input;

		// Validate query presence
		if (!query || typeof query !== 'string') {
			return JSON.stringify({
				success: false,
				error_type: 'VALIDATION_ERROR',
				error: 'Missing or invalid search query',
				error_details:
					'The "query" parameter must be a non-empty string.',
			});
		}

		let result: any;

		// Dispatch to appropriate handler based on search_type
		if (search_type === 'extract') {
			// Validate extract_properties presence for extraction
			if (!extract_properties || typeof extract_properties !== 'object') {
				return JSON.stringify({
					success: false,
					error_type: 'VALIDATION_ERROR',
					error: 'Missing or invalid extract_properties',
					error_details:
						'When search_type is "extract", the "extract_properties" parameter must be provided as an object.',
				});
			}

			try {
				// Perform extraction
				const extractionResult = await performTavilyExtraction(
					query,
					extract_properties,
					{ search_depth, include_domains, exclude_domains },
				);

				// Format successful extraction result
				result = {
					success: true,
					search_id: extractionResult.search_id,
					extracted_data: extractionResult.results || {},
					query: query,
					search_type: 'extract',
					timestamp: new Date().toISOString(),
				};

				if (
					extractionResult.source_urls &&
					extractionResult.source_urls.length > 0
				) {
					result.sources = extractionResult.source_urls.map(
						(url) => ({
							url,
							title: url.split('/').pop() || url, // Simple title extraction
						}),
					);
				}
			} catch (error: any) {
				throw error; // Propagate to outer catch block
			}
		} else if (search_type === 'structured_extract') {
			// Validate extract_properties presence for structured extraction
			if (!extract_properties || typeof extract_properties !== 'object') {
				return JSON.stringify({
					success: false,
					error_type: 'VALIDATION_ERROR',
					error: 'Missing or invalid extract_properties',
					error_details:
						'When search_type is "structured_extract", the "extract_properties" parameter must be provided as an object.',
				});
			}

			// Use the dedicated structured extraction handler
			return await handleTavilyStructuredExtraction({
				query,
				extract_properties,
				search_depth,
				include_domains,
				exclude_domains,
			});
		} else {
			// Perform regular search
			try {
				const searchResult = await performTavilySearch(query, {
					search_depth,
					max_results,
					include_domains,
					exclude_domains,
					include_answer,
					include_raw_content,
				});

				// Format successful search result
				result = {
					success: true,
					search_id: searchResult.search_id,
					query: query,
					search_type: 'search',
					results:
						searchResult.results?.map((item) => ({
							title: item.title,
							url: item.url,
							content: item.content,
							score: item.score,
							...(item.raw_content && {
								raw_content: item.raw_content,
							}),
						})) || [],
					timestamp: new Date().toISOString(),
				};

				if (searchResult.answer) {
					result.ai_answer = searchResult.answer;
				}
			} catch (error: any) {
				throw error; // Propagate to outer catch block
			}
		}

		logger.info(
			`[TAVILY HANDLER:${handlerId}] Successfully processed ${search_type} request`,
		);
		return JSON.stringify(result);
	} catch (error: any) {
		// Standard error handling for all errors
		logger.error(`[TAVILY HANDLER:${handlerId}] Error:`, error);

		// Determine error type and format appropriately
		let errorType = 'GENERAL_ERROR';
		let errorMessage =
			'An error occurred while processing the Tavily search.';
		let errorDetails = error.message || 'Unknown error';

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
		}

		return JSON.stringify({
			success: false,
			error_type: errorType,
			error: errorMessage,
			error_details: errorDetails,
		});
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
		const response = await axios.post(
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
