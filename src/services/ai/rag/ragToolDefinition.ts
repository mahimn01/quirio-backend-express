// services/rag/ragToolDefinition.ts
import logger from '../../../lib/logger';
import retrievalService from './retrievalService';
import { RealEstateIntent } from '../types'; // Adjust path as needed

/**
 * Define the enhanced retrieve_real_estate_knowledge tool for Claude
 * Aligned with available metadata fields in Qdrant.
 */
export const retrieveRealEstateKnowledgeTool = {
	toolType: 'knowledge',
	function: {
		name: 'retrieve_real_estate_knowledge',
		description:
			'CRITICAL: Use this tool to search the real estate knowledge base for SPECIFIC, FACTUAL information using a detailed query. You MUST provide a specific question in the "query" parameter. Use optional filters like "topicFilters" or "requiredKeywords" to narrow results based on AI-extracted metadata. For complex questions, make MULTIPLE parallel calls, each targeting one piece of information.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'REQUIRED & CRITICAL: The specific, detailed question you need answered or information to retrieve (e.g., "What are the typical property tax rates for single-family homes in zip code 90210?"). THIS PARAMETER CANNOT BE EMPTY OR GENERIC. Semantic search on this query is primary; filters refine results.',
				},
				// **REPLACED documentType with topicFilters**
				topicFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter results to include only documents tagged with ALL of these topics by the metadata AI (e.g., ["legal history", "property tax"]). Useful for refining searches. Topics are derived from document content analysis.',
				},
				// **RENAMED keywordFilters to requiredKeywords for clarity**
				requiredKeywords: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter results to include only documents containing these specific keywords *within their content*. This performs a text search alongside the vector search.', // Description adjusted - VectorDB might handle this differently, but guides AI intent.
				},
				// **REMOVED direct location properties, ADDED locationKeywords**
				locationKeywords: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Provide location keywords (e.g., ["Houston", "Texas", "77007"]) to help prioritize documents mentioning these locations. Filtering relies on AI extracting these locations into metadata.',
				},
				complexityLevel: {
					type: 'string',
					enum: [
						'basic',
						'intermediate',
						'advanced',
						'technical',
						'expert',
					],
					description:
						'Optional filter: Content complexity level as determined by AI analysis (metadata.enhanced.complexityLevel).',
				},
				propertyFeatures: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional filter: Require documents mentioning specific property features (e.g., ["pool", "solar panels"]) based on AI analysis (metadata.propertyFeatures).',
				},
				// **REMOVED propertyParameters (minBed/Bath/Price) as they aren't reliably in top-level metadata**
				// These would need to be part of the main 'query' for semantic search or require different metadata processing.

				// **Kept includeSummary, includeTopics**
				includeSummary: {
					type: 'boolean',
					description:
						'Whether to include AI-generated document summaries in the result metadata.',
					default: true, // Keep default true
				},
				includeTopics: {
					type: 'boolean',
					description:
						'Whether to include AI-extracted key topics in the result metadata.',
					default: true, // Keep default true
				},
				maxResults: {
					type: 'integer',
					description:
						'Maximum relevant results to return (1-10). Default is 5.',
					default: 5,
				},
				searchContext: {
					type: 'string',
					description:
						'Optional: Provide context on *why* you are searching (e.g., "Comparing investment properties") to aid relevance.',
				},
				precisenessLevel: {
					type: 'string',
					enum: ['high', 'medium', 'low'],
					description:
						'Search strictness for vector similarity: "high" requires strong conceptual match, "medium" balances, "low" allows broader semantic matches. Default is medium.',
					default: 'medium',
				},
			},
			required: ['query'], // Query remains the only strictly required parameter
		},
	},
};

const singleRagRequestProperties = {
    query: {
        type: 'string',
        description: 'REQUIRED & CRITICAL: The specific, detailed question for this individual search.',
    },
    topicFilters: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional: Filter results to documents tagged with ALL these topics.',
    },
    requiredKeywords: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional: Filter results to documents containing these specific keywords.',
    },
    locationKeywords: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional: Prioritize documents mentioning these locations.',
    },
    complexityLevel: {
        type: 'string',
        enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
        description: 'Optional filter: Content complexity level.',
    },
    propertyFeatures: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional filter: Require documents mentioning specific property features.',
    },
    includeSummary: {
        type: 'boolean',
        description: 'Include AI-generated summaries in results.',
        default: true,
    },
    includeTopics: {
        type: 'boolean',
        description: 'Include AI-extracted topics in results.',
        default: true,
    },
    maxResults: {
        type: 'integer',
        description: 'Max results per query (1-10). Default is 3-5 depending on context.', // Adjust default maybe
        default: 5, // Keep default 5 for now
    },
    searchContext: {
        type: 'string',
        description: 'Optional: Context on why you are searching.',
    },
    precisenessLevel: {
        type: 'string',
        enum: ['high', 'medium', 'low'],
        description: 'Search strictness. Default is medium.',
        default: 'medium',
    },
};


/**
 * Define the BATCH retrieve_real_estate_knowledge tool for Claude.
 * This tool accepts an array of search requests to be executed in parallel.
 */
export const batchRetrieveRealEstateKnowledgeTool = {
    toolType: 'knowledge', // Still a knowledge tool
    function: {
        name: 'batch_retrieve_real_estate_knowledge', // New name
        description:
            'CRITICAL: Use this tool to perform MULTIPLE parallel searches against the real estate knowledge base simultaneously. Provide an array of distinct search requests, each with a specific query and optional filters, in the "requests" parameter. Use this when the user query requires gathering several different pieces of information efficiently.',
        parameters: {
            type: 'object',
            properties: {
                requests: {
                    type: 'array',
                    description: 'REQUIRED: An array of 1 to 5 individual knowledge search requests to execute in parallel.',
                    minItems: 1, // Enforce at least one request
                    maxItems: 5, // Limit batch size for performance/cost control
                    items: {
                        type: 'object',
                        properties: singleRagRequestProperties, // Reuse the single request properties
                        required: ['query'], // Each individual request requires a query
                    },
                },
            },
            required: ['requests'],
        },
    },
};

// --- Handler function remains largely the same, but needs to use the NEW parameter names ---

/**
 * Handle the enhanced retrieve_real_estate_knowledge tool call
 * Aligned with available metadata and new parameter names.
 */
export async function handleRetrieveRealEstateKnowledgeTool(
	params: any,
	userId?: string,
): Promise<string> {
	logger.debug(`[handleRetrieveRealEstateKnowledgeTool] Received params: ${JSON.stringify(params)}`);
	try {
		// Validation for params object
		if (!params || typeof params !== 'object') {
			logger.error('Invalid params object received', { params });
			return JSON.stringify({ success: false, error_type: "INVALID_INPUT", error: "Input must be a JSON object." });
		}

		// **Destructure using NEW parameter names**
		const {
			query,
			topicFilters = [], // Replaced documentType
			requiredKeywords = [], // Renamed from keywordFilters
			locationKeywords = [], // Replaced location object
			complexityLevel,
			propertyFeatures = [],
			includeSummary = true,
			includeTopics = true,
			maxResults = 5,
			searchContext = '',
			precisenessLevel = 'medium',
		} = params;

		// Validation for query
		if (!query || typeof query !== 'string' || query.trim().length === 0) {
			logger.error('Missing or empty query parameter');
			return JSON.stringify({ success: false, error_type: "MISSING_QUERY", error: "The 'query' parameter is required and cannot be empty." });
		}

		const effectiveMaxResults = Math.min(10, Math.max(1, maxResults));
		logger.info(`Handling RAG call for query: "${query}" (Max Results: ${effectiveMaxResults})`);
		logger.debug(`Filters received: topics=${JSON.stringify(topicFilters)}, keywords=${JSON.stringify(requiredKeywords)}, locationKeywords=${JSON.stringify(locationKeywords)}, complexity=${complexityLevel}, features=${JSON.stringify(propertyFeatures)}, precision=${precisenessLevel}`);

		// Determine intent (basic example, enhance if needed)
		let intent: RealEstateIntent = 'general';
		if (topicFilters.includes('legal') || query.toLowerCase().includes('trec') || query.toLowerCase().includes('legal')) {
			intent = 'legal_compliance';
		} else if (topicFilters.includes('market_report') || query.toLowerCase().includes('market')) {
			intent = 'market_analysis';
		} // Add more basic intent detection if needed

		// Minimum score based on precisenessLevel
		let minScore = 0.55; // Use the NEW lowered defaults from previous step
		// switch (precisenessLevel) {
		// 	case 'high': minScore = 0.75; break;
		// 	case 'medium': minScore = 0.65; break;
		// 	case 'low': minScore = 0.55; break;
		// }

		// *** START OF CONTEXTUAL LOCATION FILTERING LOGIC ***
		// Prepare filter parameters WITHOUT location initially
		const filterParams: any = {
			topics: topicFilters,
			keywords: requiredKeywords,
			// locationKeywords: locationKeywords, // <-- DO NOT ADD HERE YET
			complexityLevel: complexityLevel,
			propertyFeatures: propertyFeatures,
		};

		// Define patterns to detect if the query is location-specific
		// Be fairly liberal here - better to sometimes filter when not needed than miss filters when needed.
		const locationSpecificQueryPatterns = [
			/\b(in|near|at|around)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/i, // "in Houston", "near Downtown"
			/\b\d{5}\b/, // 5-digit zip code
			/\bcounty\b/i, // Mentions "county"
			/\bcity\b|\btown\b|\barea\b/i, // Mentions city/town/area context
			/\baddress\b|\bstreet\b|\blocation\b/i, // Mentions address/street/location
			// Add specific major city names if desired, but locationKeywords parameter handles this better
			/Houston|Frisco|Austin|Dallas|San Antonio/i,
		];

		let isLocationSpecificQuery = false;
		for (const pattern of locationSpecificQueryPatterns) {
			if (pattern.test(query)) {
				isLocationSpecificQuery = true;
				logger.debug(`Query detected as location-specific by pattern: ${pattern}`);
				break;
			}
		}

		// Add location filter ONLY if keywords are provided AND query seems location-specific
		if (Array.isArray(locationKeywords) && locationKeywords.length > 0) {
			if (isLocationSpecificQuery) {
				filterParams.locationKeywords = locationKeywords;
				logger.info(`Applying location filter based on query context: ${JSON.stringify(locationKeywords)}`);
			} else {
				logger.info(`Skipping location filter for potentially general query: "${query.substring(0, 70)}..."`);
				// Optional: Consider adding a *less restrictive* location filter even for general queries if keywords are present?
				// Example: Use a 'should' clause instead of 'must' in createFilter if this logic is moved there.
				// For now, we just skip it.
			}
		}
		// *** END OF CONTEXTUAL LOCATION FILTERING LOGIC ***


		// Retrieve using hybrid search (passing the potentially modified filterParams)
		const results = await retrievalService.hybridSearch(query, intent, {
			limit: effectiveMaxResults,
			filterParams, // Pass the potentially modified filter parameters
			rerank: true,
			minScore,
			userId,
			searchContext,
		});

		logger.info(`Retrieved ${results.length} results via hybridSearch for query: "${query}" (minScore: ${minScore})`);


		// Format results
		if (results.length === 0) {
			const noResultMessage = `No relevant information found matching your specific query and filter criteria (Query: "${query}", Topics: ${JSON.stringify(topicFilters)}, Precision: ${precisenessLevel}). Consider broadening your search.`;
			logger.warn(noResultMessage);
			return JSON.stringify({
				success: true,
				results: [],
				message: noResultMessage,
				suggestions_for_retry: [
					'Try rephrasing the "query" with different keywords or more detail.',
					"Try searching again with 'precisenessLevel' set to 'low'.",
					'Remove optional filters like "topicFilters" or "locationKeywords" if they were used.',
				],
			});
		}

		const formattedResults = results.map((result) => {
			const metadata = result.metadata || {};
			const enhanced = (metadata as any).enhanced || {};
			const formatted: any = {
				content: result.content,
				relevanceScore: Math.round(result.score * 100) / 100,
				metadata: {
					source: metadata.source || 'Knowledge Base',
					title: metadata.title,
					documentType: metadata.documentType,
					lastUpdated: metadata.lastUpdated,
					...(includeTopics && metadata.topics && metadata.topics.length > 0 && { topics: metadata.topics }),
					...(includeSummary && metadata.summary && { summary: metadata.summary }),
					...(enhanced.complexityLevel && { complexity: enhanced.complexityLevel }),
					...(metadata.propertyFeatures && metadata.propertyFeatures.length > 0 && { propertyFeatures: metadata.propertyFeatures }),
					...(enhanced.locationsReferenced && enhanced.locationsReferenced.length > 0 && { locationsReferenced: enhanced.locationsReferenced }),
					documentId: metadata.originalDocumentId || metadata.documentId
				},
			};
			Object.keys(formatted.metadata).forEach(key => (formatted.metadata[key] === undefined || formatted.metadata[key] === null || (Array.isArray(formatted.metadata[key]) && formatted.metadata[key].length === 0)) && delete formatted.metadata[key]);
			return formatted;
		});

		const successResult = {
			success: true,
			results: formattedResults,
			message: `Successfully retrieved ${results.length} relevant item(s).`,
			searchMetadata: {
				queryUsed: query,
				intentDetected: intent,
				filtersApplied: filterParams, // Log the filters actually used
				precisenessLevel: precisenessLevel,
				minScoreUsed: minScore,
				resultsReturned: results.length,
			},
		};
		logger.debug(`[handleRetrieveRealEstateKnowledgeTool] Returning success: ${JSON.stringify(successResult).substring(0, 500)}...`);
		return JSON.stringify(successResult);

	} catch (error) {
		logger.error(`Error handling RAG tool call (Query: "${params?.query || 'N/A'}"):`, error);
		return JSON.stringify({ success: false, error_type: "INTERNAL_ERROR", error: "An internal error occurred.", message: "Could not retrieve information." });
	}
}



/**
 * Handle the BATCH retrieve_real_estate_knowledge tool call.
 * Executes multiple RAG searches in parallel.
 */
export async function handleBatchRetrieveRealEstateKnowledgeTool(
    params: any,
    userId?: string
): Promise<string> {
    logger.debug(`[handleBatchRetrieveRealEstateKnowledgeTool] Received params: ${JSON.stringify(params)}`);
    try {
        if (!params || typeof params !== 'object' || !Array.isArray(params.requests) || params.requests.length === 0) {
            logger.error('Invalid or empty "requests" array received in batch tool call', { params });
            return JSON.stringify({ success: false, error_type: "INVALID_INPUT", error: "Input must be a JSON object with a non-empty 'requests' array." });
        }

        const requests = params.requests;
        logger.info(`Handling batch RAG call with ${requests.length} parallel requests.`);

        // Execute all requests in parallel
        const promises = requests.map((requestParams: any) => handleRetrieveRealEstateKnowledgeTool(requestParams, userId));
        const results = await Promise.allSettled(promises);

        // Process results, distinguishing success/failure for each sub-request
        const finalOutput = results.map((result, index) => {
            const originalRequest = requests[index];
            if (result.status === 'fulfilled') {
                try {
                    // *** FIX: Parse the JSON string result from the single handler ***
                    const singleResultObject = JSON.parse(result.value);
                    // Ensure the parsed object has a success property before spreading
                    if (typeof singleResultObject !== 'object' || singleResultObject === null) {
                         throw new Error("Parsed result is not a valid object.");
                    }
                    return {
                        originalQuery: originalRequest.query, // Include original query for context
                        ...singleResultObject, // Spread the PARSED object
                    };
                } catch (parseError) {
                    logger.error(`[TOOL HANDLER BATCH] Failed to parse fulfilled result for query "${originalRequest.query}": ${parseError}. Output: ${result.value?.substring(0,200)}...`);
                    return {
                        originalQuery: originalRequest.query,
                        success: false,
                        error_type: "INTERNAL_PARSE_ERROR",
                        error: "Failed to parse the result from the individual knowledge search.",
                        rawOutput: result.value, // Include raw output for debugging
                    };
                }
            } else {
                // Handle unexpected promise rejections during a single search
                logger.error(`Unexpected error processing request #${index} (Query: "${originalRequest.query}"):`, result.reason);
                return {
                    originalQuery: originalRequest.query,
                    success: false,
                    error_type: "UNEXPECTED_HANDLER_ERROR",
                    error: "An unexpected error occurred processing this specific request.",
                    message: `Could not retrieve information for query: "${originalRequest.query}"`
                };
            }
        });

        // *** FIX: Recalculate overallSuccess based on the PARSED results ***
        const overallSuccess = finalOutput.every(output => output && output.success === true);

        const responsePayload = {
            success: overallSuccess, // Now correctly reflects if all sub-requests succeeded
            batchResults: finalOutput, // Array containing individual PARSED results/errors
            message: overallSuccess
                ? `Successfully processed ${finalOutput.length} batch requests.`
                : `Processed ${finalOutput.length} batch requests with ${finalOutput.filter(o => !o || o.success !== true).length} failure(s).`, // More informative message
        };

        logger.info(`Batch RAG call completed. Overall Success: ${overallSuccess}`);
        return JSON.stringify(responsePayload); // Stringify the final batch payload

    } catch (error) {
        // Catch errors in the batch handler setup itself
        logger.error(`Error handling BATCH RAG tool call:`, error);
        return JSON.stringify({ success: false, error_type: "INTERNAL_BATCH_ERROR", error: "An internal error occurred during batch processing.", message: "Could not process batch request." });
    }
}
