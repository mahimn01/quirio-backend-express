// services/rag/ragToolDefinition.ts

import logger from '../../../lib/logger';
import retrievalService from './retrievalService';
import { RealEstateIntent } from '../types'; // Adjust path as needed

/**
 * Define the enhanced retrieve_real_estate_knowledge tool for Claude
 * With improved guidance, contextual awareness, and more precise parameters
 */
export const retrieveRealEstateKnowledgeTool = {
	toolType: 'knowledge', // Specifies this is for background knowledge gathering
	function: {
		name: 'retrieve_real_estate_knowledge',
		description:
			'Search for specific real estate information from the knowledge base to answer detailed questions accurately. Use this tool when you need precise information about properties, market data, regulations, or other real estate specifics that require factual support. MUST provide a specific question in the "query" parameter.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'REQUIRED. The specific question you need answered or information you need to retrieve. Be precise and detailed. Example: "What were the average closing costs for single-family homes in Austin, TX in Q4 2023?" DO NOT leave this empty or generic.',
				},
				documentType: {
					type: 'string',
					enum: [
						'listing',
						'market_report',
						'legal',
						'renovation',
						'neighborhood',
						'financing',
						'general',
					],
					description:
						'Filter results by the type of document or information category (e.g., "market_report", "legal"). Defaults to "general" if unsure.',
					default: 'general',
				},
				topicFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional. Filter by specific topics derived from metadata (e.g., ["mortgage rates", "property taxes"]). Use primary keywords.',
				},
				keywordFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional. Filter by specific keywords expected in the content.',
				},
				complexityLevel: {
					// Added based on definition file
					type: 'string',
					enum: [
						'basic',
						'intermediate',
						'advanced',
						'technical',
						'expert',
					],
					description:
						'Optional. Filter content by complexity level if known.',
				},
				propertyFeatures: {
					// Added based on definition file
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional. Filter for content mentioning specific property features (e.g., ["pool", "solar panels"]).',
				},
				location: {
					type: 'object',
					description:
						'Optional. Geographic location parameters to narrow the search.',
					properties: {
						city: { type: 'string', description: 'City name' },
						state: {
							type: 'string',
							description: 'State name or abbreviation',
						},
						zipCode: { type: 'string', description: 'ZIP code' },
					},
				},
				propertyParameters: {
					// Added based on definition file
					type: 'object',
					description:
						'Optional. Property-specific parameters for filtering if searching listings or similar.',
					properties: {
						minBedrooms: {
							type: 'integer',
							description: 'Minimum number of bedrooms',
						},
						minBathrooms: {
							type: 'number',
							description: 'Minimum number of bathrooms',
						},
						minPrice: {
							type: 'integer',
							description: 'Minimum price',
						},
						maxPrice: {
							type: 'integer',
							description: 'Maximum price',
						},
					},
				},
				includeSummary: {
					// Added based on definition file
					type: 'boolean',
					description:
						'Whether to include document summaries in the result metadata.',
					default: true,
				},
				includeTopics: {
					// Added based on definition file
					type: 'boolean',
					description:
						'Whether to include document topics in the result metadata.',
					default: true,
				},
				maxResults: {
					type: 'integer',
					description:
						'Maximum number of relevant results to return (1-10).',
					default: 5, // Reduced default for knowledge gathering phases
				},
				searchContext: {
					// Added based on definition file
					type: 'string',
					description:
						'Optional. Provide context on *why* you are searching for this information to improve relevance.',
				},
				precisenessLevel: {
					type: 'string',
					enum: ['high', 'medium', 'low'],
					description:
						'Controls search strictness. "high" requires strong keyword/concept match (fewer results, more precise). "medium" balances precision and recall. "low" allows broader semantic matches (more results, potentially less precise).',
					default: 'medium',
				},
			},
			required: ['query'], // Ensure 'query' is marked as required
		},
	},
};

/**
 * Handle the enhanced retrieve_real_estate_knowledge tool call
 * Improved with search context awareness and better error handling
 */
export async function handleRetrieveRealEstateKnowledgeTool(
	params: any, // Input parameters from Claude
	userId?: string, // Optional user context
): Promise<string> {
	// Returns a JSON string result
	try {
		// *** Input Validation ***
		if (!params || typeof params !== 'object') {
			logger.error(
				'Invalid params object received for retrieve_real_estate_knowledge',
			);
			return JSON.stringify({
				success: false,
				error: 'Invalid input parameters provided to tool handler.',
			});
		}

		const {
			query, // REQUIRED
			documentType = 'general',
			topicFilters = [],
			keywordFilters = [],
			complexityLevel,
			propertyFeatures = [],
			location = {},
			propertyParameters = {},
			includeSummary = true,
			includeTopics = true,
			maxResults = 5, // Use the default from the definition
			searchContext = '',
			precisenessLevel = 'medium',
		} = params;

		// **Crucial Validation:** Ensure the 'query' parameter exists and is a non-empty string
		if (!query || typeof query !== 'string' || query.trim().length === 0) {
			logger.error(
				'Missing or empty "query" parameter in retrieve_real_estate_knowledge tool call.',
			);
			// Return an error specifically indicating the missing query
			return JSON.stringify({
				success: false,
				error: 'The "query" parameter is required and cannot be empty. Please provide a specific question or information request.',
				message:
					"Tool call failed due to missing 'query'. Please retry with a specific query.",
			});
		}

		logger.info(
			`Handling retrieve_real_estate_knowledge call for query: "${query}"`,
		);
		logger.debug(
			`Tool call details: ${JSON.stringify({ documentType, precisenessLevel, maxResults, searchContext, topicFilters, keywordFilters, location })}`,
		);

		// Map document type to intent (keep this logic)
		let intent: RealEstateIntent;
		switch (documentType) {
			// ... (intent mapping remains the same) ...
			case 'listing':
				intent = 'property_search';
				break;
			case 'market_report':
				intent = 'market_analysis';
				break;
			case 'legal':
				intent = 'legal_compliance';
				break;
			case 'renovation':
				intent = 'renovation_assessment';
				break;
			case 'financing':
				intent = 'financing_advice';
				break;
			case 'neighborhood':
				intent = 'market_analysis';
				break;
			default:
				intent = 'general';
		}

		// Set minimum score based on preciseness level (keep this logic)
		let minScore = 0.7;
		switch (precisenessLevel) {
			case 'high':
				minScore = 0.85;
				break;
			case 'medium':
				minScore = 0.75;
				break;
			case 'low':
				minScore = 0.65;
				break;
		}

		// Prepare filter parameters (keep this logic)
		const filterParams = {
			...location,
			...propertyParameters,
			keywords: keywordFilters,
			topics: topicFilters,
			complexityLevel: complexityLevel,
			propertyFeatures: propertyFeatures,
		};

		// Retrieve information using the retrievalService
		const results = await retrievalService.hybridSearch(query, intent, {
			limit: Math.min(10, Math.max(1, maxResults)), // Ensure limit is within bounds
			filterParams,
			rerank: true, // Enable reranking for better relevance
			minScore,
			userId,
			// searchContext: searchContext // Pass context if service supports it
		});

		logger.info(
			`Retrieved ${results.length} results via hybridSearch for query: "${query}" (minScore: ${minScore})`,
		);

		// Format results (keep formatting logic)
		if (results.length === 0) {
			return JSON.stringify({
				success: true,
				results: [],
				message: `No relevant information found matching your query criteria (Query: "${query}", Type: ${documentType}, Precision: ${precisenessLevel}).`,
				suggestions: [
					'Try rephrasing your query with different keywords.',
					"Broaden your search by removing filters (like location or topics) or lowering the 'precisenessLevel'.",
					'Verify the spelling and terminology used in your query.',
					'Try searching for a related but more general topic.',
				],
			});
		}

		const formattedResults = results.map((result) => {
			const formatted: any = {
				content: result.content,
				relevanceScore: Math.round(result.score * 100) / 100,
				metadata: {
					source: result.metadata.source || 'Knowledge Base', // Add source if available
					documentType: result.metadata.documentType,
					location:
						[result.metadata.city, result.metadata.state]
							.filter(Boolean)
							.join(', ') || undefined,
					lastUpdated: result.metadata.lastUpdated,
					// Include optional fields based on flags and availability
					...(includeSummary &&
						result.metadata.summary && {
							summary: result.metadata.summary,
						}),
					...(includeTopics &&
						result.metadata.topics &&
						result.metadata.topics.length > 0 && {
							topics: result.metadata.topics,
						}),
					...(result.metadata.propertyFeatures &&
						result.metadata.propertyFeatures.length > 0 && {
							propertyFeatures: result.metadata.propertyFeatures,
						}),
					...(result.metadata.sentimentAndTone && {
						sentiment: result.metadata.sentimentAndTone,
					}),
				},
			};
			return formatted;
		});

		// Return successful results
		return JSON.stringify({
			success: true,
			results: formattedResults,
			message: `Successfully retrieved ${results.length} relevant item(s).`,
			searchMetadata: {
				// Include search parameters for context
				query: query,
				documentType: documentType,
				precisenessLevel: precisenessLevel,
				minScoreUsed: minScore,
				resultsReturned: results.length,
			},
		});
	} catch (error) {
		logger.error(
			`Error handling retrieve_real_estate_knowledge tool call (Query: "${params?.query || 'N/A'}"):`,
			error,
		);

		// Provide a structured error response back to Claude
		return JSON.stringify({
			success: false,
			error: 'An internal error occurred while retrieving information.',
			errorDetails:
				error instanceof Error ? error.message : 'Unknown error',
			message:
				'The requested information could not be retrieved due to an error. Please try again later or rephrase your query.',
		});
	}
}
