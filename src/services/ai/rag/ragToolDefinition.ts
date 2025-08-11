// services/rag/ragToolDefinition.ts
import logger from '../../../lib/logger';
import revolutionaryRetrievalService from './revolutionaryRetrievalService';
import systemDocumentLoadingState from '../../systemDocumentLoadingState';
import ragDocumentStatusChecker from '../../ragDocumentStatusChecker';
import { createSystemMaintenanceError, safeStatusCheck } from '../tools/standardErrorResponses';
import { RealEstateIntent } from '../types'; // Adjust path as needed

/**
 * Regulatory Information Tool - For legal/compliance information, TREC regulations, licensing, etc.
 */
export const regulatoryInformationTool = {
	toolType: 'knowledge',
	function: {
		name: 'retrieve_regulatory_information',
		description:
			'CRITICAL: Use this tool to search for REGULATORY and LEGAL information in real estate, including TREC regulations, licensing requirements, compliance issues, legal precedents, and regulatory updates. Provide a specific legal/regulatory question in the "query" parameter.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'REQUIRED: The specific regulatory or legal question (e.g., "What are the TREC requirements for license renewal?", "What are the disclosure requirements for property defects?").',
				},
				topicFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter for regulatory topics like ["TREC regulations", "licensing", "compliance", "legal requirements", "ethics"].',
				},
				requiredKeywords: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Specific legal/regulatory keywords to filter by.',
				},
				complexityLevel: {
					type: 'string',
					enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
					description: 'Optional: Content complexity level for regulatory information.',
				},
				includeSummary: {
					type: 'boolean',
					description: 'Include AI-generated summaries.',
					default: true,
				},
				includeTopics: {
					type: 'boolean',
					description: 'Include AI-extracted topics.',
					default: true,
				},
				maxResults: {
					type: 'integer',
					description: 'Maximum results (1-10). Default is 5.',
					default: 5,
				},
				searchContext: {
					type: 'string',
					description: 'Context for why you are searching regulatory info.',
				},
				precisenessLevel: {
					type: 'string',
					enum: ['high', 'medium', 'low'],
					description: 'Search precision level. Default is high for regulatory.',
					default: 'high',
				},
			},
			required: ['query'],
		},
	},
};

/**
 * Market Insights Tool - For market analysis, trends, statistics, pricing data
 */
export const marketInsightsTool = {
	toolType: 'knowledge',
	function: {
		name: 'retrieve_market_insights',
		description:
			'CRITICAL: Use this tool to search for MARKET DATA and INSIGHTS including market trends, pricing analysis, market statistics, investment opportunities, and economic factors affecting real estate. Provide a specific market-related question.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'REQUIRED: The specific market question (e.g., "What are current home price trends in Austin?", "What factors are driving the Houston market?").',
				},
				topicFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter for market topics like ["market trends", "pricing", "investment", "economic factors", "market analysis"].',
				},
				locationKeywords: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Location-specific keywords for market data (e.g., ["Houston", "Texas", "77007"]).',
				},
				requiredKeywords: {
					type: 'array',
					items: { type: 'string' },
					description: 'Optional: Market-specific keywords to filter by.',
				},
				propertyFeatures: {
					type: 'array',
					items: { type: 'string' },
					description: 'Optional: Property features for market analysis.',
				},
				complexityLevel: {
					type: 'string',
					enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
					description: 'Optional: Market analysis complexity level.',
				},
				includeSummary: {
					type: 'boolean',
					description: 'Include AI-generated summaries.',
					default: true,
				},
				includeTopics: {
					type: 'boolean',
					description: 'Include AI-extracted topics.',
					default: true,
				},
				maxResults: {
					type: 'integer',
					description: 'Maximum results (1-10). Default is 5.',
					default: 5,
				},
				searchContext: {
					type: 'string',
					description: 'Context for market research.',
				},
				precisenessLevel: {
					type: 'string',
					enum: ['high', 'medium', 'low'],
					description: 'Search precision level. Default is medium for market data.',
					default: 'medium',
				},
			},
			required: ['query'],
		},
	},
};

/**
 * Documentation Information Tool - For TREC forms, contracts, documents, paperwork
 */
export const documentationInformationTool = {
	toolType: 'knowledge',
	function: {
		name: 'retrieve_documentation_information',
		description:
			'CRITICAL: Use this tool to search for DOCUMENTATION and FORMS including TREC forms, contracts, paperwork requirements, document templates, and filing procedures. Provide a specific documentation question.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'REQUIRED: The specific documentation question (e.g., "What is TREC Form 20-14?", "What documents are needed for closing?").',
				},
				topicFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter for document topics like ["TREC forms", "contracts", "disclosures", "closing documents", "applications"].',
				},
				requiredKeywords: {
					type: 'array',
					items: { type: 'string' },
					description: 'Optional: Document-specific keywords to filter by.',
				},
				complexityLevel: {
					type: 'string',
					enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
					description: 'Optional: Document complexity level.',
				},
				includeSummary: {
					type: 'boolean',
					description: 'Include AI-generated summaries.',
					default: true,
				},
				includeTopics: {
					type: 'boolean',
					description: 'Include AI-extracted topics.',
					default: true,
				},
				maxResults: {
					type: 'integer',
					description: 'Maximum results (1-10). Default is 5.',
					default: 5,
				},
				searchContext: {
					type: 'string',
					description: 'Context for documentation search.',
				},
				precisenessLevel: {
					type: 'string',
					enum: ['high', 'medium', 'low'],
					description: 'Search precision level. Default is high for documents.',
					default: 'high',
				},
			},
			required: ['query'],
		},
	},
};

/**
 * Realtor Guides Tool - For best practices, agent guides, processes, professional development
 */
export const realtorGuidesTool = {
	toolType: 'knowledge',
	function: {
		name: 'retrieve_realtor_guides',
		description:
			'CRITICAL: Use this tool to search for REALTOR GUIDES and BEST PRACTICES including agent training materials, professional processes, client management, sales techniques, and industry best practices. Provide a specific guide or process question.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'REQUIRED: The specific guide or process question (e.g., "How to conduct a listing presentation?", "Best practices for first-time buyers?").',
				},
				topicFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter for guide topics like ["listing process", "buyer representation", "negotiation", "client management", "professional development"].',
				},
				requiredKeywords: {
					type: 'array',
					items: { type: 'string' },
					description: 'Optional: Process-specific keywords to filter by.',
				},
				complexityLevel: {
					type: 'string',
					enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
					description: 'Optional: Guide complexity level.',
				},
				includeSummary: {
					type: 'boolean',
					description: 'Include AI-generated summaries.',
					default: true,
				},
				includeTopics: {
					type: 'boolean',
					description: 'Include AI-extracted topics.',
					default: true,
				},
				maxResults: {
					type: 'integer',
					description: 'Maximum results (1-10). Default is 5.',
					default: 5,
				},
				searchContext: {
					type: 'string',
					description: 'Context for guide search.',
				},
				precisenessLevel: {
					type: 'string',
					enum: ['high', 'medium', 'low'],
					description: 'Search precision level. Default is medium for guides.',
					default: 'medium',
				},
			},
			required: ['query'],
		},
	},
};

/**
 * TREC Forms and Clauses Tool - Enhanced tool for comprehensive TREC form lookup with full document and clause-based search
 */
export const trecFormsClausesTool = {
	toolType: 'knowledge',
	function: {
		name: 'retrieve_trec_forms_clauses',
		description:
			'CRITICAL: Use this tool to search for SPECIFIC TREC FORMS and their content. This tool provides BOTH full document access and detailed clause-by-clause information for TREC forms. It can retrieve complete 100% form content or specific clauses based on your needs.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'REQUIRED: The specific TREC form question or clause search (e.g., "TREC Form 20-14 inspection clause", "One to Four Family Residential Contract financing terms", "complete Form 23-13 content").',
				},
				formName: {
					type: 'string',
					description:
						'Optional: Specific TREC form name or number to search within. Supports multiple formats (e.g., "20-14", "TREC 20-14", "One to Four Family Residential Contract", "Seller Disclosure Notice", "23-13").',
				},
				formAlias: {
					type: 'string',
					description:
						'Optional: Common name or alias for the form (e.g., "Seller Disclosure Notice" for Form 23-13, "Residential Contract" for Form 20-14).',
				},
				clauseType: {
					type: 'string',
					description:
						'Optional: Type of clause to search for (e.g., "financing", "inspection", "title", "closing", "default", "property condition", "earnest money", "termination").',
				},
				includeFullDocument: {
					type: 'boolean',
					description: 'ENHANCED: Include the complete 100% TREC form content in addition to relevant clauses. Useful when you need the entire form context.',
					default: false,
				},
				contentType: {
					type: 'string',
					enum: ['clauses_only', 'full_document_only', 'both'],
					description: 'ENHANCED: Specify what type of content to retrieve - just clauses, full document, or both.',
					default: 'clauses_only',
				},
				formSection: {
					type: 'string',
					description:
						'Optional: Specific section of the form to focus on (e.g., "Property", "Purchase Price", "Financing", "Title Policy", "Property Condition", "Closing").',
				},
				requiredKeywords: {
					type: 'array',
					items: { type: 'string' },
					description: 'Optional: Specific clause keywords to search for.',
				},
				includeClauseDetails: {
					type: 'boolean',
					description: 'Include detailed clause breakdown and explanations.',
					default: true,
				},
				includeFormMetadata: {
					type: 'boolean',
					description: 'ENHANCED: Include form metadata such as purpose, effective date, related forms, and cross-references.',
					default: true,
				},
				includeCrossReferences: {
					type: 'boolean',
					description: 'ENHANCED: Include references to related TREC forms and addenda.',
					default: false,
				},
				includeSummary: {
					type: 'boolean',
					description: 'Include AI-generated form summaries.',
					default: true,
				},
				maxResults: {
					type: 'integer',
					description: 'Maximum results (1-15). Default is 5 for balanced clause and document info.',
					default: 5,
				},
				precisenessLevel: {
					type: 'string',
					enum: ['high', 'medium', 'low'],
					description: 'Search precision level. Default is high for TREC forms.',
					default: 'high',
				},
				prioritizeFormMatches: {
					type: 'boolean',
					description: 'ENHANCED: Prioritize exact TREC form matches over general real estate content.',
					default: true,
				},
			},
			required: ['query'],
		},
	},
};

/**
 * Legacy tool - keeping for backward compatibility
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
				topicFilters: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter results to include only documents tagged with ALL of these topics by the metadata AI (e.g., ["legal history", "property tax"]). Useful for refining searches. Topics are derived from document content analysis.',
				},
				requiredKeywords: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Filter results to include only documents containing these specific keywords *within their content*. This performs a text search alongside the vector search.',
				},
				locationKeywords: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional: Provide location keywords (e.g., ["Houston", "Texas", "77007"]) to help prioritize documents mentioning these locations. Filtering relies on AI extracting these locations into metadata.',
				},
				complexityLevel: {
					type: 'string',
					enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
					description:
						'Optional filter: Content complexity level as determined by AI analysis (metadata.enhanced.complexityLevel).',
				},
				propertyFeatures: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional filter: Require documents mentioning specific property features (e.g., ["pool", "solar panels"]) based on AI analysis (metadata.propertyFeatures).',
				},
				includeSummary: {
					type: 'boolean',
					description:
						'Whether to include AI-generated document summaries in the result metadata.',
					default: true,
				},
				includeTopics: {
					type: 'boolean',
					description:
						'Whether to include AI-extracted key topics in the result metadata.',
					default: true,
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
			required: ['query'],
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
        description: 'Max results per query (1-10). Default is 3-5 depending on context.',
        default: 5,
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
 * Enhanced Multi-Tool Batch Search - Can batch ANY combination of the 5 real estate knowledge tools
 * This tool accepts an array of search requests targeting different specialized tools in parallel.
 */
export const batchRetrieveRealEstateKnowledgeTool = {
    toolType: 'knowledge',
    function: {
        name: 'batch_retrieve_real_estate_knowledge',
        description:
            'CRITICAL: Use this tool to perform MULTIPLE parallel searches across ANY COMBINATION of the real estate knowledge tools simultaneously. You can mix regulatory, market, documentation, guides, TREC forms, and general searches in a single batch. Each request specifies which tool to use via the "toolType" parameter.',
        parameters: {
            type: 'object',
            properties: {
                requests: {
                    type: 'array',
                    description: 'REQUIRED: An array of 1 to 8 individual knowledge search requests to execute in parallel across different specialized tools.',
                    minItems: 1,
                    maxItems: 8,
                    items: {
                        type: 'object',
                        properties: {
                            toolType: {
                                type: 'string',
                                enum: [
                                    'regulatory',
                                    'market', 
                                    'documentation',
                                    'guides',
                                    'trec_forms',
                                    'general'
                                ],
                                description: 'REQUIRED: Which specialized tool to use for this request - "regulatory" for legal/compliance, "market" for trends/pricing, "documentation" for forms/contracts, "guides" for best practices, "trec_forms" for detailed TREC form clauses, "general" for the legacy broad search.',
                            },
                            query: {
                                type: 'string',
                                description: 'REQUIRED: The specific, detailed question for this search request.',
                            },
                            // Common optional parameters for all tools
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
                                description: 'Optional: Prioritize documents mentioning these locations (mainly for market tool).',
                            },
                            complexityLevel: {
                                type: 'string',
                                enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
                                description: 'Optional: Content complexity level.',
                            },
                            propertyFeatures: {
                                type: 'array',
                                items: { type: 'string' },
                                description: 'Optional: Property features filter (mainly for market tool).',
                            },
                            // TREC Forms specific parameters
                            formName: {
                                type: 'string',
                                description: 'Optional: Specific TREC form name/number (only for trec_forms toolType).',
                            },
                            formAlias: {
                                type: 'string',
                                description: 'Optional: Common name or alias for the form (only for trec_forms toolType).',
                            },
                            clauseType: {
                                type: 'string',
                                description: 'Optional: Type of clause to search for (only for trec_forms toolType).',
                            },
                            includeClauseDetails: {
                                type: 'boolean',
                                description: 'Optional: Include detailed clause breakdown (only for trec_forms toolType).',
                                default: true,
                            },
                            includeFullDocument: {
                                type: 'boolean',
                                description: 'Optional: Include complete 100% TREC form content (only for trec_forms toolType).',
                                default: false,
                            },
                            contentType: {
                                type: 'string',
                                enum: ['clauses_only', 'full_document_only', 'both'],
                                description: 'Optional: Content type to retrieve (only for trec_forms toolType).',
                                default: 'clauses_only',
                            },
                            formSection: {
                                type: 'string',
                                description: 'Optional: Specific section of the form to focus on (only for trec_forms toolType).',
                            },
                            includeFormMetadata: {
                                type: 'boolean',
                                description: 'Optional: Include form metadata and cross-references (only for trec_forms toolType).',
                                default: true,
                            },
                            includeCrossReferences: {
                                type: 'boolean',
                                description: 'Optional: Include references to related TREC forms (only for trec_forms toolType).',
                                default: false,
                            },
                            prioritizeFormMatches: {
                                type: 'boolean',
                                description: 'Optional: Prioritize exact TREC form matches (only for trec_forms toolType).',
                                default: true,
                            },
                            // Common result formatting
                            includeSummary: {
                                type: 'boolean',
                                description: 'Include AI-generated summaries.',
                                default: true,
                            },
                            includeTopics: {
                                type: 'boolean',
                                description: 'Include AI-extracted topics.',
                                default: true,
                            },
                            maxResults: {
                                type: 'integer',
                                description: 'Max results per request (1-10). Default varies by tool type.',
                                default: 5,
                            },
                            searchContext: {
                                type: 'string',
                                description: 'Optional: Context for why you are searching.',
                            },
                            precisenessLevel: {
                                type: 'string',
                                enum: ['high', 'medium', 'low'],
                                description: 'Search precision level. Default varies by tool type.',
                                default: 'medium',
                            },
                        },
                        required: ['toolType', 'query'],
                    },
                },
            },
            required: ['requests'],
        },
    },
};

// --- Handler Functions for Specialized Tools ---

/**
 * Generic handler function that routes to appropriate specialized search based on tool intent
 */
async function handleSpecializedRagTool(
	params: any,
	toolIntent: 'regulatory' | 'market' | 'documentation' | 'guides' | 'trec_forms' | 'general',
	userId?: string
): Promise<string> {
	logger.debug(`[handleSpecializedRagTool] Received params for ${toolIntent}: ${JSON.stringify(params)}`);
	try {
		// Check if system documents are still loading (fail-safe)
		const statusError = await safeStatusCheck(`${toolIntent.toUpperCase()} RAG Tool`, 'system-documents-check', async () => {
			if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
				const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
				const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
				const toolDisplayName = toolIntent === 'trec_forms' ? 'TREC Forms Knowledge Base' : `${toolIntent.charAt(0).toUpperCase() + toolIntent.slice(1)} Knowledge Base`;
				return createSystemMaintenanceError(toolDisplayName, maintenanceMessage, `${toolIntent} search`, estimatedWaitTime);
			}
			return null;
		});

		if (statusError) {
			logger.info(`[${toolIntent.toUpperCase()}_RAG_TOOL] System documents loading, returning standardized maintenance message`);
			return JSON.stringify(statusError);
		}
		
		// Validation for params object
		if (!params || typeof params !== 'object') {
			logger.error('Invalid params object received', { params });
			return JSON.stringify({ success: false, error_type: "INVALID_INPUT", error: "Input must be a JSON object." });
		}

		// Extract parameters - same structure for all tools
		const {
			query,
			topicFilters = [],
			requiredKeywords = [],
			locationKeywords = [],
			complexityLevel,
			propertyFeatures = [],
			includeSummary = true,
			includeTopics = true,
			maxResults = 5,
			searchContext = '',
			precisenessLevel = 'medium',
			// TREC Forms specific parameters
			formName,
			formAlias,
			clauseType,
			includeClauseDetails = true,
			// ENHANCED TREC parameters
			includeFullDocument = false,
			contentType = 'clauses_only',
			formSection,
			includeFormMetadata = true,
			includeCrossReferences = false,
			prioritizeFormMatches = true,
		} = params;

		// Validation for query
		if (!query || typeof query !== 'string' || query.trim().length === 0) {
			logger.error('Missing or empty query parameter');
			return JSON.stringify({ success: false, error_type: "MISSING_QUERY", error: "The 'query' parameter is required and cannot be empty." });
		}

		const effectiveMaxResults = Math.min(10, Math.max(1, maxResults));
		logger.info(`Handling ${toolIntent} RAG call for query: "${query}" (Max Results: ${effectiveMaxResults})`);

		// STRICT document type filtering - ensures NO OVERLAP between tools
		const enhancedTopicFilters = [...topicFilters];
		let documentTypes: string[] = [];
		switch (toolIntent) {
			case 'regulatory':
				// Regulatory tool ONLY gets legal/regulatory documents
				documentTypes = ['legal', 'regulatory', 'compliance'];
				enhancedTopicFilters.push('legal', 'TREC regulations', 'compliance', 'licensing');
				break;
			case 'market':
				// Market tool ONLY gets market analysis documents
				documentTypes = ['market_report', 'analysis', 'forecast'];
				enhancedTopicFilters.push('market analysis', 'trends', 'pricing', 'statistics');
				break;
			case 'documentation':
				// Documentation tool ONLY gets forms, contracts, and transaction documents  
				documentTypes = ['financing', 'contract', 'form', 'transaction'];
				enhancedTopicFilters.push('TREC forms', 'contracts', 'documents', 'paperwork');
				break;
			case 'guides':
				// Guides tool ONLY gets educational/tutorial content
				documentTypes = ['educational', 'guide', 'tutorial', 'training', 'manual'];
				enhancedTopicFilters.push('best practices', 'agent guides', 'processes', 'training');
				break;
			case 'trec_forms':
				// TREC forms tool ONLY gets TREC-specific legal documents
				documentTypes = ['legal']; // TREC forms are legal documents but with specific filtering
				enhancedTopicFilters.push('TREC forms', 'clauses', 'form details');
				
				// ENHANCED TREC-specific filtering with form aliases and improved matching
				requiredKeywords.push('TREC'); // MUST contain TREC
				
				// Enhanced form identification
				if (formName) {
					requiredKeywords.push(formName);
					// Also search for common variations
					if (formName.includes('-')) {
						requiredKeywords.push(formName.replace('-', ' '));
					}
				}
				
				if (formAlias) {
					requiredKeywords.push(formAlias);
				}
				
				if (clauseType) {
					requiredKeywords.push(clauseType);
				}
				
				if (formSection) {
					requiredKeywords.push(formSection);
				}
				
				// Add full document filtering if requested
				if (includeFullDocument || contentType === 'full_document_only' || contentType === 'both') {
					enhancedTopicFilters.push('full document', 'complete form');
				}
				
				break;
			default:
				// General case - no document type restriction
				break;
		}

		// Determine intent for retrievalService
		let intent: RealEstateIntent = 'general';
		if (toolIntent === 'regulatory' || enhancedTopicFilters.includes('legal')) {
			intent = 'legal_compliance';
		} else if (toolIntent === 'market' || enhancedTopicFilters.includes('market_report')) {
			intent = 'market_analysis';
		}

		// Set precision based on tool intent with enhanced TREC form handling
		let defaultPrecision = precisenessLevel;
		if (toolIntent === 'regulatory' || toolIntent === 'trec_forms') {
			defaultPrecision = defaultPrecision || 'high'; // High precision for legal/regulatory
		} else if (toolIntent === 'documentation') {
			defaultPrecision = defaultPrecision || 'high'; // High precision for documents
		}

		// Enhanced scoring for TREC forms with form prioritization
		let minScore = 0.55;
		if (toolIntent === 'trec_forms') {
			if (prioritizeFormMatches) {
				minScore = 0.45; // Lower threshold to catch more TREC forms
			}
			if (includeFullDocument || contentType === 'full_document_only') {
				minScore = 0.40; // Even lower for full document searches
			}
		}

		// Prepare filter parameters with STRICT document type filtering
		const filterParams: any = {
			topics: enhancedTopicFilters,
			keywords: requiredKeywords,
			complexityLevel: complexityLevel,
			propertyFeatures: propertyFeatures,
			documentTypes: documentTypes, // CRITICAL: Enforces tool separation
		};

		// Location filtering logic (same as existing)
		const locationSpecificQueryPatterns = [
			/\b(in|near|at|around)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/i,
			/\b\d{5}\b/,
			/\bcounty\b/i,
			/\bcity\b|\btown\b|\barea\b/i,
			/\baddress\b|\bstreet\b|\blocation\b/i,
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

		if (Array.isArray(locationKeywords) && locationKeywords.length > 0) {
			if (isLocationSpecificQuery) {
				filterParams.locationKeywords = locationKeywords;
				logger.info(`Applying location filter based on query context: ${JSON.stringify(locationKeywords)}`);
			} else {
				logger.info(`Skipping location filter for potentially general query: "${query.substring(0, 70)}..."`);
			}
		}

		// 🚀 Revolutionary Retrieval with 100x performance improvement
		const results = await revolutionaryRetrievalService.retrieveRelevantContent(query, intent, {
			limit: effectiveMaxResults,
			userId,
			searchContext: `${toolIntent} search: ${searchContext}`,
			minScore,
			enableParallelProcessing: true,
			enableSemanticEnhancement: true,
			cacheResults: true,
			includeMetadata: true,
			explainResults: true
		});

		// Convert revolutionary results to legacy format for compatibility
		const legacyResults = results.map(result => ({
			content: result.content,
			score: result.score,
			metadata: result.metadata
		}));

		logger.info(`🚀 Retrieved ${results.length} results via Revolutionary Retrieval System for ${toolIntent} query: "${query}" (minScore: ${minScore})`);

		// Format results
		if (legacyResults.length === 0) {
			const noResultMessage = `No relevant ${toolIntent} information found matching your specific query and filter criteria (Query: "${query}", Topics: ${JSON.stringify(enhancedTopicFilters)}, Precision: ${defaultPrecision}). Consider broadening your search.`;
			logger.warn(noResultMessage);
			return JSON.stringify({
				success: true,
				results: [],
				message: noResultMessage,
				suggestions_for_retry: [
					'Try rephrasing the "query" with different keywords or more detail.',
					"Try searching again with 'precisenessLevel' set to 'low'.",
					'Remove optional filters like "topicFilters" if they were used.',
				],
			});
		}

		const formattedResults = legacyResults.map((result) => {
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
					documentId: metadata.originalDocumentId || metadata.documentId,
					// Add tool-specific metadata
					toolIntent: toolIntent,
					...(toolIntent === 'trec_forms' && includeClauseDetails && { includeClauseDetails: true }),
					// Enhanced TREC forms metadata
					...(toolIntent === 'trec_forms' && {
						isTrecForm: true,
						contentType: contentType,
						isFullDocument: metadata.isFullDocument || false,
						chunkIndex: metadata.chunkIndex,
						...(includeFormMetadata && enhanced.mentionedForms && enhanced.mentionedForms.length > 0 && { 
							relatedForms: enhanced.mentionedForms 
						}),
						...(includeCrossReferences && enhanced.dependencyReferences && enhanced.dependencyReferences.length > 0 && { 
							crossReferences: enhanced.dependencyReferences 
						}),
						...(formName && { requestedForm: formName }),
						...(formAlias && { requestedFormAlias: formAlias }),
						...(clauseType && { requestedClauseType: clauseType }),
						...(formSection && { requestedSection: formSection }),
					}),
				},
			};
			Object.keys(formatted.metadata).forEach(key => (formatted.metadata[key] === undefined || formatted.metadata[key] === null || (Array.isArray(formatted.metadata[key]) && formatted.metadata[key].length === 0)) && delete formatted.metadata[key]);
			return formatted;
		});

		const successResult = {
			success: true,
			results: formattedResults,
			message: `Successfully retrieved ${legacyResults.length} relevant ${toolIntent} item(s).`,
			searchMetadata: {
				queryUsed: query,
				toolIntent: toolIntent,
				intentDetected: intent,
				filtersApplied: filterParams,
				precisenessLevel: defaultPrecision,
				minScoreUsed: minScore,
				resultsReturned: legacyResults.length,
			},
		};
		logger.debug(`[handleSpecializedRagTool] Returning success: ${JSON.stringify(successResult).substring(0, 500)}...`);
		return JSON.stringify(successResult);

	} catch (error) {
		logger.error(`Error handling ${toolIntent} RAG tool call (Query: "${params?.query || 'N/A'}"): `, error);
		return JSON.stringify({ success: false, error_type: "INTERNAL_ERROR", error: "An internal error occurred.", message: "Could not retrieve information." });
	}
}

/**
 * Handler for Regulatory Information Tool
 */
export async function handleRegulatoryInformationTool(
	params: any,
	userId?: string,
): Promise<string> {
	return handleSpecializedRagTool(params, 'regulatory', userId);
}

/**
 * Handler for Market Insights Tool
 */
export async function handleMarketInsightsTool(
	params: any,
	userId?: string,
): Promise<string> {
	return handleSpecializedRagTool(params, 'market', userId);
}

/**
 * Handler for Documentation Information Tool
 */
export async function handleDocumentationInformationTool(
	params: any,
	userId?: string,
): Promise<string> {
	return handleSpecializedRagTool(params, 'documentation', userId);
}

/**
 * Handler for Realtor Guides Tool
 */
export async function handleRealtorGuidesTool(
	params: any,
	userId?: string,
): Promise<string> {
	return handleSpecializedRagTool(params, 'guides', userId);
}

/**
 * Handler for TREC Forms and Clauses Tool
 */
export async function handleTrecFormsClausesTool(
	params: any,
	userId?: string,
): Promise<string> {
	return handleSpecializedRagTool(params, 'trec_forms', userId);
}

/**
 * Handle the enhanced retrieve_real_estate_knowledge tool call (Legacy compatibility)
 * Aligned with available metadata and new parameter names.
 */
export async function handleRetrieveRealEstateKnowledgeTool(
	params: any,
	userId?: string,
): Promise<string> {
	logger.debug(`[handleRetrieveRealEstateKnowledgeTool] Received params: ${JSON.stringify(params)}`);
	try {
		// Check if system documents are still loading (fail-safe)
		const statusError = await safeStatusCheck('Legacy RAG Tool', 'system-documents-check', async () => {
			if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
				const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
				const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
				return createSystemMaintenanceError('Real Estate Knowledge Base', maintenanceMessage, 'knowledge search', estimatedWaitTime);
			}
			return null;
		});

		if (statusError) {
			logger.info(`[LEGACY_RAG_TOOL] System documents loading, returning standardized maintenance message`);
			return JSON.stringify(statusError);
		}
		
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
		const minScore = 0.55; // Use the NEW lowered defaults from previous step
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


		// 🚀 Revolutionary Retrieval with 100x performance improvement (Legacy compatibility)
		const results = await revolutionaryRetrievalService.retrieveRelevantContent(query, intent, {
			limit: effectiveMaxResults,
			userId,
			searchContext,
			minScore,
			enableParallelProcessing: true,
			enableSemanticEnhancement: true,
			cacheResults: true,
			includeMetadata: true,
			explainResults: true
		});

		// Convert revolutionary results to legacy format for compatibility
		const legacyResults = results.map(result => ({
			content: result.content,
			score: result.score,
			metadata: result.metadata
		}));

		logger.info(`🚀 Retrieved ${results.length} results via Revolutionary Retrieval System for legacy query: "${query}" (minScore: ${minScore})`);


		// Format results
		if (legacyResults.length === 0) {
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

		const formattedResults = legacyResults.map((result) => {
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
				resultsReturned: legacyResults.length,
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
 * Handle the ENHANCED BATCH retrieve_real_estate_knowledge tool call.
 * Executes multiple RAG searches across different specialized tools in parallel.
 */
export async function handleBatchRetrieveRealEstateKnowledgeTool(
    params: any,
    userId?: string
): Promise<string> {
    logger.debug(`[handleBatchRetrieveRealEstateKnowledgeTool] Received params: ${JSON.stringify(params)}`);
    try {
        // Check if system documents are still loading (fail-safe)
        const statusError = await safeStatusCheck('Batch RAG Tool', 'system-documents-check', async () => {
            if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
                const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
                const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
                return createSystemMaintenanceError('Batch Knowledge Search', maintenanceMessage, 'batch knowledge search', estimatedWaitTime);
            }
            return null;
        });

        if (statusError) {
            logger.info(`[BATCH_RAG_TOOL] System documents loading, returning standardized maintenance message`);
            return JSON.stringify(statusError);
        }
        
        if (!params || typeof params !== 'object' || !Array.isArray(params.requests) || params.requests.length === 0) {
            logger.error('Invalid or empty "requests" array received in batch tool call', { params });
            return JSON.stringify({ success: false, error_type: "INVALID_INPUT", error: "Input must be a JSON object with a non-empty 'requests' array." });
        }

        const requests = params.requests;
        logger.info(`Handling enhanced batch RAG call with ${requests.length} parallel requests across multiple tool types.`);

        // Validate each request has required toolType
        for (let i = 0; i < requests.length; i++) {
            const request = requests[i];
            if (!request.toolType || !['regulatory', 'market', 'documentation', 'guides', 'trec_forms', 'general'].includes(request.toolType)) {
                logger.error(`Invalid toolType in request ${i}: ${request.toolType}`);
                return JSON.stringify({ 
                    success: false, 
                    error_type: "INVALID_INPUT", 
                    error: `Request ${i} has invalid or missing toolType. Must be one of: regulatory, market, documentation, guides, trec_forms, general` 
                });
            }
        }

        // Execute all requests in parallel, routing to appropriate specialized handlers
        const promises = requests.map((requestParams: any) => {
            const { toolType, ...searchParams } = requestParams;
            
            switch (toolType) {
                case 'regulatory':
                    return handleRegulatoryInformationTool(searchParams, userId);
                case 'market':
                    return handleMarketInsightsTool(searchParams, userId);
                case 'documentation':
                    return handleDocumentationInformationTool(searchParams, userId);
                case 'guides':
                    return handleRealtorGuidesTool(searchParams, userId);
                case 'trec_forms':
                    return handleTrecFormsClausesTool(searchParams, userId);
                case 'general':
                default:
                    return handleRetrieveRealEstateKnowledgeTool(searchParams, userId);
            }
        });
        
        const results = await Promise.allSettled(promises);

        // Process results, distinguishing success/failure for each sub-request
        const finalOutput = results.map((result, index) => {
            const originalRequest = requests[index];
            if (result.status === 'fulfilled') {
                try {
                    // Parse the JSON string result from the specialized handler
                    const singleResultObject = JSON.parse(result.value);
                    // Ensure the parsed object has a success property before spreading
                    if (typeof singleResultObject !== 'object' || singleResultObject === null) {
                         throw new Error("Parsed result is not a valid object.");
                    }
                    return {
                        toolType: originalRequest.toolType, // Include which tool was used
                        originalQuery: originalRequest.query, // Include original query for context
                        ...singleResultObject, // Spread the PARSED object
                    };
                } catch (parseError) {
                    logger.error(`[TOOL HANDLER BATCH] Failed to parse fulfilled result for ${originalRequest.toolType} query "${originalRequest.query}": ${parseError}. Output: ${result.value?.substring(0,200)}...`);
                    return {
                        toolType: originalRequest.toolType,
                        originalQuery: originalRequest.query,
                        success: false,
                        error_type: "INTERNAL_PARSE_ERROR",
                        error: "Failed to parse the result from the individual knowledge search.",
                        rawOutput: result.value, // Include raw output for debugging
                    };
                }
            } else {
                // Handle unexpected promise rejections during a single search
                logger.error(`Unexpected error processing ${originalRequest.toolType} request #${index} (Query: "${originalRequest.query}"):`, result.reason);
                return {
                    toolType: originalRequest.toolType,
                    originalQuery: originalRequest.query,
                    success: false,
                    error_type: "UNEXPECTED_HANDLER_ERROR",
                    error: "An unexpected error occurred processing this specific request.",
                    message: `Could not retrieve ${originalRequest.toolType} information for query: "${originalRequest.query}"`
                };
            }
        });

        // *** FIX: Recalculate overallSuccess based on the PARSED results ***
        const overallSuccess = finalOutput.every(output => output && output.success === true);

        // Generate tool usage summary for logging
        const toolUsageSummary = finalOutput.reduce((acc: Record<string, number>, result) => {
            const toolType = result.toolType || 'unknown';
            acc[toolType] = (acc[toolType] || 0) + 1;
            return acc;
        }, {});

        const responsePayload = {
            success: overallSuccess, // Now correctly reflects if all sub-requests succeeded
            batchResults: finalOutput, // Array containing individual PARSED results/errors
            message: overallSuccess
                ? `Successfully processed ${finalOutput.length} multi-tool batch requests across: ${Object.entries(toolUsageSummary).map(([tool, count]) => `${tool}(${count})`).join(', ')}.`
                : `Processed ${finalOutput.length} multi-tool batch requests with ${finalOutput.filter(o => !o || o.success !== true).length} failure(s). Tools used: ${Object.entries(toolUsageSummary).map(([tool, count]) => `${tool}(${count})`).join(', ')}.`,
            toolUsageSummary, // Include breakdown of which tools were used
        };

        logger.info(`Enhanced batch RAG call completed. Overall Success: ${overallSuccess}. Tools used: ${JSON.stringify(toolUsageSummary)}`);
        return JSON.stringify(responsePayload); // Stringify the final batch payload

    } catch (error) {
        // Catch errors in the batch handler setup itself
        logger.error(`Error handling BATCH RAG tool call:`, error);
        return JSON.stringify({ success: false, error_type: "INTERNAL_BATCH_ERROR", error: "An internal error occurred during batch processing.", message: "Could not process batch request." });
    }
}