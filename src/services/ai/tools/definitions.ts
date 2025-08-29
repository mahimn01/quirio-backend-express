import {
	retrieveRealEstateKnowledgeTool,
	batchRetrieveRealEstateKnowledgeTool,
	regulatoryInformationTool,
	marketInsightsTool,
	documentationInformationTool,
	realtorGuidesTool,
	trecFormsClausesTool,
} from '../rag/ragToolDefinition';
import {
	userDocumentsTool,
	userDocumentsSearchTool,
} from './userDocumentsToolDefinition';
import {
	TrecFormLookupInput,
	TrecFormLookupOutput,
	ComplianceCheckerInput,
	ComplianceCheckerOutput,
	LegalRequirementInput,
	LegalRequirementOutput,
	PropertyDisclosureInput,
	PropertyDisclosureOutput,
} from '../../real-estate-tools/types';

/**
 * @file Tool definitions for Claude API
 * Define all tool structures and converters for Claude API
 */

export const UI_CONTROL_TOOL = {
	type: 'function' as const,
	toolType: 'action', // User-visible action tool
	function: {
		name: 'generate_ui_controls',
		description:
			'Generate UI controls to manipulate the interface based on user requests. ' +
			'Use this when the user asks to open the sidebar, view a specific file, change tabs, etc. ' +
			'Common use cases include: showing files in the sidebar, opening documents, toggling UI panels, ',
		parameters: {
			type: 'object',
			properties: {
				commands: {
					type: 'array',
					description:
						'Array of UI control commands to execute in sequence. Each command performs a specific UI action.',
					items: {
						type: 'object',
						properties: {
							type: {
								type: 'string',
								enum: [
									'TOGGLE_SIDEBAR',
									'OPEN_TAB',
									'SELECT_TOOL',
									'SELECT_FILE',
									'SELECT_HOME',
									'EXPAND_SIDEBAR',
									'TOGGLE_FILE_VIEWER_MODAL',
									'BATCH_COMMANDS',
								],
								description:
									'The type of UI control action to perform',
							},
							// TOGGLE_SIDEBAR parameters
							state: {
								type: 'boolean',
								description:
									'For TOGGLE_SIDEBAR: true to open the sidebar, false to close it. For EXPAND_SIDEBAR: true to expand, false to collapse.',
							},

							// OPEN_TAB parameters
							tab: {
								type: 'string',
								description:
									"For OPEN_TAB: The tab name to select. Valid values are: 'files', 'tools', 'homes', 'settings', 'help'.",
								enum: [
									'files',
									'tools',
									'homes',
									'settings',
									'help',
								],
							},

							// SELECT_HOME parameters
							homeId: {
								type: 'string',
								description:
									'For SELECT_HOME: The ID of the home to select.',
							},

							// SELECT_FILE parameters
							fileId: {
								type: 'string',
								description:
									"For SELECT_FILE: The ID of the file to select. This is typically a UUID like '8e7f1dc4-1b3a-4e3c-9d56-ddc4cbb2731f'.",
							},
							isPdf: {
								type: 'boolean',
								description:
									'For SELECT_FILE: Whether the file is a PDF. If true, the sidebar will automatically expand to show PDF viewer.',
							},
							autoExpand: {
								type: 'boolean',
								description:
									'For SELECT_FILE: Whether to automatically expand the sidebar when selecting this file.',
							},
							mimeType: {
								type: 'string',
								description:
									"For SELECT_FILE: The MIME type of the file, e.g., 'application/pdf', 'image/jpeg'.",
							},
							fileName: {
								type: 'string',
								description:
									'For SELECT_FILE: Optional name of the file to display in the UI.',
							},

							// SELECT_TOOL parameters
							toolId: {
								type: 'string',
								description:
									'For SELECT_TOOL: The ID of the tool to select.',
							},

							// TOGGLE_FILE_VIEWER_MODAL parameters
							isOpen: {
								type: 'boolean',
								description:
									'For TOGGLE_FILE_VIEWER_MODAL: true to open the modal, false to close it.',
							},

							// BATCH_COMMANDS parameters
							commands: {
								type: 'array',
								description:
									'For BATCH_COMMANDS: A nested array of UI commands to execute as a batch.',
								items: {
									type: 'object',
									description:
										'A UI command object with the same structure as the parent.',
								},
							},
						},
						required: ['type'],
					},
				},
			},
			required: ['commands'],
		},
	},
};

/**
 * Tool definition for Tavily web search functionality
 * Enables the assistant to perform web searches and extract specific information
 */
export const TAVILY_SEARCH_TOOL = {
	type: 'function' as const,
	toolType: 'knowledge', // Background knowledge tool for retrieving information
	function: {
		name: 'tavily_web_search',
		description:
			"Advanced web search tool powered by Tavily's AI-enhanced search API for finding current, accurate information across the internet. This tool excels at retrieving up-to-date information, market data, news, research, and specific facts that may not be in the AI's training data. USAGE GUIDELINES: 1) Use for current events, recent data, market trends, news, and factual information that requires web verification. 2) Choose 'basic' search_depth for quick factual queries, 'advanced' for comprehensive research requiring multiple sources. 3) Use 'search' type for general information gathering, 'extract' for structured data extraction, 'structured_extract' for complex multi-field data extraction. 4) Include domain filters when targeting specific authoritative sources or excluding unreliable domains. The tool returns AI-generated summaries plus source links for verification, making it ideal for research, fact-checking, and gathering current information to supplement responses.",
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						"The search query to execute on the web. QUERY OPTIMIZATION TIPS: 1) Use specific, focused keywords rather than natural language questions (e.g., 'Austin Texas home prices 2024' rather than 'What are home prices like in Austin?'). 2) Include relevant modifiers like year, location, or category for more precise results (e.g., 'Tesla Model 3 safety rating 2024', 'remote work statistics 2024'). 3) For technical topics, include industry-specific terms. 4) For news queries, include recent time indicators. EXAMPLES: 'Bitcoin price today', 'climate change research 2024', 'best restaurants downtown Seattle', 'mortgage rates January 2024'. The query will be processed by Tavily's AI to find the most relevant and current information across indexed web sources.",
				},
				search_depth: {
					type: 'string',
					enum: ['basic', 'advanced'],
					description:
						"Search comprehensiveness level that determines quality vs speed tradeoff. BASIC SEARCH: Fast results (2-3 seconds), fewer sources crawled (~5-10 pages), good for simple factual queries, current events, quick lookups, price checks, or basic information verification. Best for: 'What is...', news headlines, stock prices, weather, simple definitions. ADVANCED SEARCH: Comprehensive results (5-8 seconds), more sources crawled (~15-25 pages), better analysis and cross-referencing, ideal for research topics, complex comparisons, market analysis, or when accuracy is critical. Best for: market research, competitor analysis, detailed product reviews, academic information, legal/regulatory topics, comprehensive overviews. Default is 'basic' for most queries unless depth and accuracy are more important than speed.",
					default: 'basic',
				},
				max_results: {
					type: 'integer',
					description:
						'Maximum number of search result sources to return (1-20). RESULT OPTIMIZATION: Use fewer results (3-5) for focused queries needing quick answers, specific facts, or current events. Use more results (10-20) for comprehensive research, market analysis, comparison shopping, or when multiple perspectives are valuable. Note that Tavily processes all available sources but returns only the most relevant ones up to this limit. Default 10 provides good balance of comprehensiveness and processing speed. Higher values increase response time but provide broader coverage.',
					default: 10,
					minimum: 1,
					maximum: 20,
				},
				include_domains: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional list of specific domains to prioritize and include in search results. Use when seeking information from authoritative or trusted sources. DOMAIN EXAMPLES: ["cnn.com", "reuters.com"] for news, ["pubmed.ncbi.nlm.nih.gov"] for medical research, ["sec.gov"] for financial filings, ["census.gov"] for demographic data, ["realtor.com", "zillow.com"] for real estate, ["github.com"] for code/technical info. Provide domain names without protocol (no https://). When specified, search will prioritize these domains but may still include other relevant sources if insufficient content is found.',
					default: [],
				},
				exclude_domains: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional list of domains to exclude from search results. Useful for filtering out unreliable sources, competitors, or irrelevant content types. COMMON EXCLUSIONS: ["reddit.com"] to avoid forum discussions, ["pinterest.com"] to skip image galleries, ["quora.com"] to avoid Q&A sites, ["facebook.com", "twitter.com"] to skip social media, specific competitor domains for market research. Provide domain names without protocol. Use sparingly as over-filtering may limit result quality.',
					default: [],
				},
				include_answer: {
					type: 'boolean',
					description:
						"Whether to include Tavily's AI-generated summary answer synthesized from all search sources. RECOMMENDED: Set to true (default) for most use cases as this provides a coherent, fact-checked summary combining information from multiple sources. The AI answer is optimized for accuracy and relevance, citing key sources and providing structured information. Set to false only when you want raw source materials without interpretation, or when you need to perform your own analysis of individual sources. The AI answer significantly improves response quality by consolidating scattered information into actionable insights.",
					default: true,
				},
				include_raw_content: {
					type: 'boolean',
					description:
						'Whether to include raw HTML/text content from each search source in addition to summaries. USAGE: Set to false (default) for most queries to get clean, processed summaries. Set to true when you need full source content for detailed analysis, content extraction, quote verification, or when processing specific document formats. Raw content includes full page text but significantly increases response size and processing time. Best used with lower max_results (3-5) to avoid overwhelming response length.',
					default: false,
				},
				search_type: {
					type: 'string',
					enum: ['search', 'extract', 'structured_extract'],
					description:
						"Search mode that determines how results are processed and returned. SEARCH: General web search mode for open-ended information gathering, news, research, comparisons, and broad topic exploration. Returns diverse sources with AI summary. Best for: 'What is...', 'How to...', news queries, general research, market overviews. EXTRACT: Targeted data extraction mode for specific facts, statistics, or structured information from websites. Focuses on finding and extracting particular data points defined in extract_properties. Best for: prices, dates, statistics, contact info, specific product details, numerical data. STRUCTURED_EXTRACT: Advanced extraction mode for complex, multi-field data extraction with detailed property definitions. Ideal for comprehensive data collection requiring multiple specific data points with validation. Best for: detailed product comparisons, complete business profiles, comprehensive market data, complex research datasets. Use 'search' for most queries unless you need specific data points extracted.",
					default: 'search',
				},
				extract_properties: {
					type: 'object',
					description:
						"Data extraction schema used only when search_type is 'extract' or 'structured_extract'. Define specific data fields to extract from web sources. Each property key becomes an extraction target with a detailed description of what to find. SCHEMA FORMAT: {property_name: {description: 'detailed extraction instruction'}}. EXAMPLE: {price: {description: 'Current price in USD'}, availability: {description: 'Whether item is in stock'}, rating: {description: 'Average customer rating out of 5 stars'}}. EXTRACTION TIPS: 1) Use clear, specific property names. 2) Provide detailed descriptions including units, formats, or expected value types. 3) Be specific about data source preferences (e.g., 'official company price, not reseller'). 4) Include validation criteria (e.g., 'numeric value only', 'date in YYYY-MM-DD format'). Only required when using extract modes, ignored for 'search' type.",
					additionalProperties: {
						type: 'object',
						properties: {
							description: {
								type: 'string',
								description:
									'Detailed instruction describing exactly what data to extract for this property, including expected format, units, sources, or validation criteria. Be specific about what constitutes a valid result.'
							},
							type: {
								type: 'string',
								description: 'Expected data type: string, number, boolean, date, array. Optional but helps with extraction accuracy.',
								enum: ['string', 'number', 'boolean', 'date', 'array']
							},
							required: {
								type: 'boolean',
								description: 'Whether this field is required to be found. If true, search will prioritize sources containing this information.',
								default: false
							}
						},
						required: ['description'],
					},
				},
			},
			required: ['query'],
		},
	},
	// Usage examples demonstrating different search patterns and configurations
	examples: [
		{
			description: "Basic news/current events search",
			parameters: {
				query: "Bitcoin price today current USD",
				search_depth: "basic",
				max_results: 3,
				include_answer: true,
				search_type: "search"
			}
		},
		{
			description: "Comprehensive market research with domain filtering",
			parameters: {
				query: "AI software market trends 2024 revenue growth",
				search_depth: "advanced", 
				max_results: 15,
				include_answer: true,
				include_domains: ["gartner.com", "forrester.com", "mckinsey.com"],
				search_type: "search"
			}
		},
		{
			description: "Structured data extraction for specific metrics",
			parameters: {
				query: "Tesla Model 3 pricing and specifications 2024",
				search_type: "extract",
				search_depth: "basic",
				max_results: 5,
				extract_properties: {
					base_price: {
						description: "Starting MSRP price in USD for base Model 3",
						type: "number",
						required: true
					},
					range_miles: {
						description: "EPA estimated driving range in miles",
						type: "number"
					},
					acceleration: {
						description: "0-60 mph acceleration time in seconds",
						type: "number"
					}
				}
			}
		},
		{
			description: "Complex multi-field extraction with validation",
			parameters: {
				query: "top startups in Austin Texas funding 2024",
				search_type: "structured_extract",
				search_depth: "advanced",
				max_results: 10,
				exclude_domains: ["reddit.com", "twitter.com"],
				extract_properties: {
					company_names: {
						description: "List of startup company names that received funding in 2024",
						type: "array",
						required: true
					},
					funding_amounts: {
						description: "Funding amounts in USD millions for each company",
						type: "array"
					},
					funding_stages: {
						description: "Investment stage (seed, series A, series B, etc.) for each company",
						type: "array"
					},
					investors: {
						description: "Names of lead investors or venture capital firms",
						type: "array"
					}
				}
			}
		}
	]
};

/**
 * Batch version of Tavily web search tool
 * Allows running multiple web searches concurrently within a single tool call
 */
export const TAVILY_SEARCH_BATCH_TOOL = {
    type: 'function' as const,
    toolType: 'knowledge',
    function: {
        name: 'tavily_web_search_batch',
        description:
            'Batch web search using Tavily. Run multiple searches concurrently in one call to reduce overhead and improve latency. Provide an array of queries or query objects. Each item may specify search_depth, max_results, include/exclude domains, search_type, and extract_properties. Results are returned per-item with summary counts.',
        parameters: {
            type: 'object',
            properties: {
                queries: {
                    type: 'array',
                    description: 'Array of queries or detailed query configs to execute in parallel (max 20).',
                    items: {
                        anyOf: [
                            { type: 'string', description: 'Plain search query string' },
                            {
                                type: 'object',
                                properties: {
                                    query: { type: 'string' },
                                    search_depth: { type: 'string', enum: ['basic', 'advanced'] },
                                    max_results: { type: 'integer', minimum: 1, maximum: 20 },
                                    include_domains: { type: 'array', items: { type: 'string' } },
                                    exclude_domains: { type: 'array', items: { type: 'string' } },
                                    include_answer: { type: 'boolean' },
                                    include_raw_content: { type: 'boolean' },
                                    search_type: { type: 'string', enum: ['search', 'extract', 'structured_extract'] },
                                    extract_properties: {
                                        type: 'object',
                                        additionalProperties: {
                                            type: 'object',
                                            properties: {
                                                description: { type: 'string' },
                                                type: { type: 'string', enum: ['string', 'number', 'boolean', 'date', 'array'] },
                                                required: { type: 'boolean' }
                                            },
                                            required: ['description']
                                        }
                                    }
                                },
                                required: ['query']
                            }
                        ]
                    },
                    minItems: 1,
                    maxItems: 20
                },
                default_options: {
                    type: 'object',
                    description: 'Default options applied to all items that do not specify their own values',
                    properties: {
                        search_depth: { type: 'string', enum: ['basic', 'advanced'], default: 'basic' },
                        max_results: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
                        include_domains: { type: 'array', items: { type: 'string' }, default: [] },
                        exclude_domains: { type: 'array', items: { type: 'string' }, default: [] },
                        include_answer: { type: 'boolean', default: true },
                        include_raw_content: { type: 'boolean', default: false },
                        search_type: { type: 'string', enum: ['search', 'extract', 'structured_extract'], default: 'search' }
                    }
                }
            },
            required: ['queries']
        }
    }
};

/**
 * Tool definition for document retrieval
 * Enables the assistant to access and analyze document contents
 */
export const DOCUMENT_TOOL = {
	type: 'function' as const,
	toolType: 'knowledge', // Background knowledge tool
	function: {
		name: 'retrieve_document_content',
		description: 'Retrieve the content of a document by its ID',
		parameters: {
			type: 'object',
			properties: {
				documentId: {
					type: 'string',
					description: 'ID of the document to retrieve',
				},
			},
			required: ['documentId'],
		},
	},
};

/**
 * Tool definition for property data lookup
 * Comprehensive property search capabilities
 */
export const PROPERTY_DATA_TOOL = {
	type: 'function' as const,
	toolType: 'knowledge', // Background knowledge tool
	function: {
		name: 'lookup_property_data',
		description:
			"Comprehensive property data lookup tool for real estate analysis and investment opportunities. This tool provides access to property information, market statistics, comparable sales, and specialized searches for investment properties. IMPORTANT USAGE GUIDELINES: 1) Location is required for most actions - provide city/state parameters, reference attachments with attachmentIndex, or include location in user query. 2) Use hyphens (not underscores) in quicklist names (e.g., 'not-vacant' not 'not_vacant'). 3) Choose the most specific action for the user's needs - basic property lookups for general information, market analysis actions for statistics, or specialized searches for investment opportunities. 4) For complex searches requiring multiple criteria, use build_complex_search. The tool integrates with BatchData API and returns structured property data including address, ownership, valuation, and market information.",
		parameters: {
			type: 'object',
			properties: {
				action: {
					type: 'string',
					description:
						'Specific property data operation to perform. BASIC PROPERTY LOOKUPS: lookup_by_address (find specific property by address), analyze_attached_property (analyze property from attachment), get_comparable_properties (find similar properties for valuation). MARKET ANALYSIS: get_market_statistics (area market trends), get_recently_sold (recent sales in area), get_active_listings (current listings), get_recent_listings (newly listed properties). INVESTMENT SEARCHES: get_vacant_properties (vacant properties), get_pre_foreclosures (pre-foreclosure opportunities), search_by_quicklist (properties matching specific criteria), search_by_multiple_quicklists (properties matching multiple criteria). SPECIALIZED SEARCHES: get_properties_with_loan_types (properties with specific loan types), get_cash_buyer_properties (cash-purchased properties), search_by_radius (properties within geographic radius), build_complex_search (custom multi-criteria search).',
					enum: [
						// Basic property lookups - require specific address or attachment
						'lookup_by_address',
						'get_comparable_properties', 
						'analyze_attached_property',

						// Market analysis - require location (city/state)
						'get_market_statistics',
						'get_recently_sold',
						'get_active_listings', 
						'get_recent_listings',

						// Investment property searches - require location
						'get_vacant_properties',
						'get_pre_foreclosures',
						'get_notice_of_default_properties',
						'get_properties_with_auction_dates',
						'get_not_vacant_not_owner_occupied',
						'get_residential_vacant_land',
						'get_single_family_properties',
						'get_multi_family_properties',
						'get_vacant_pre_foreclosures',
						'get_older_pre_foreclosures',
						'get_small_vacant_properties',
						'get_mid_range_vacant_properties',
						'get_cash_buyer_properties',

						// Loan and financing searches - require location and loan criteria
						'get_properties_with_loan_types',
						'get_off_market_properties_with_loan_types',
						'get_off_market_subject_to_properties',
						'get_on_market_long_listing_properties',

						// Quicklist-based searches - require location and quicklist criteria
						'search_by_quicklist',
						'search_by_multiple_quicklists',

						// Geographic and custom searches
						'search_by_radius',
						'search_by_owner_property_count',
						'search_by_mls',
						'build_complex_search',
					],
				},

				// Location parameters - at least city and state required for most actions
				street: {
					type: 'string',
					description:
						'Street address including house number and street name (e.g., "123 Main St"). Required for lookup_by_address and get_comparable_properties actions. Provide complete address without city/state for best results.',
				},
				city: {
					type: 'string',
					description:
						'City name for property search location (e.g., "Austin", "Los Angeles"). Required for most actions unless using attachmentIndex. Must be provided with state parameter for location-based searches.',
				},
				state: {
					type: 'string',
					description:
						'Two-letter state code (e.g., "TX", "CA", "NY"). Required for most actions unless using attachmentIndex. Must be provided with city parameter for location-based searches.',
				},
				zip: {
					type: 'string',
					description: 'ZIP code for more precise location filtering (e.g., "78701", "90210"). Optional but helps narrow search results when provided.',
				},
				county: {
					type: 'string',
					description: 'County name for regional property searches (e.g., "Travis County", "Los Angeles County"). Optional but useful for large metropolitan areas.',
				},
				attachmentIndex: {
					type: 'number',
					description:
						'Zero-based index of property attachment to analyze (0 for first attachment, 1 for second, etc.). Use this when user has uploaded property documents or MLS listings. Required for analyze_attached_property action.',
				},

				// Investment criteria parameters - for filtering properties by specific characteristics
				quicklist: {
					type: 'string',
					description:
						"Single property characteristic to search for. CRITICAL: Always use hyphens, never underscores (e.g., 'not-vacant' not 'not_vacant'). Required for search_by_quicklist action. INVESTMENT QUICKLISTS: vacant (properties with no occupant), absentee-owner (owner doesn't live there), high-equity (properties with significant equity), cash-buyer (purchased with cash), preforeclosure (facing foreclosure), expired-listing (failed to sell), fix-and-flip (renovation opportunities). MARKET STATUS: active-listing (currently for sale), pending-listing (sale pending), recently-sold (sold recently), on-market (actively listed). OWNERSHIP: owner-occupied (owner lives there), out-of-state-owner (owner in different state), corporate-owned (owned by company). Complete list: absentee-owner, in-state-absentee-owner, out-of-state-absentee-owner, for-sale-by-owner, active-auction, active-listing, canceled-listing, cash-buyer, corporate-owned, expired-listing, failed-listing, fix-and-flip, free-and-clear, has-hoa, has-hoa-fees, high-equity, inherited, listed-below-market-price, low-equity, mailing-address-vacant, notice-of-default, notice-of-lis-pendens, notice-of-sale, on-market, out-of-state-owner, owner-occupied, pending-listing, preforeclosure, recently-sold, same-property-and-mailing-address, tax-default, tired-landlord, unknown-equity, vacant, vacant-lot, senior-owner, not-vacant, not-owner-occupied, not-on-market",
					enum: [
						"absentee-owner", "in-state-absentee-owner", "out-of-state-absentee-owner", 
						"for-sale-by-owner", "active-auction", "active-listing", "canceled-listing", 
						"cash-buyer", "corporate-owned", "expired-listing", "failed-listing", 
						"fix-and-flip", "free-and-clear", "has-hoa", "has-hoa-fees", "high-equity", 
						"inherited", "listed-below-market-price", "low-equity", "mailing-address-vacant", 
						"notice-of-default", "notice-of-lis-pendens", "notice-of-sale", "on-market", 
						"out-of-state-owner", "owner-occupied", "pending-listing", "preforeclosure", 
						"recently-sold", "same-property-and-mailing-address", "tax-default", 
						"tired-landlord", "unknown-equity", "vacant", "vacant-lot", "senior-owner", 
						"not-vacant", "not-owner-occupied", "not-on-market"
					],
				},
				quicklists: {
					type: 'array',
					description:
						'Array of quicklist names for properties matching ALL criteria (AND logic). Use for narrow, specific searches (e.g., ["vacant", "high-equity"] finds properties that are both vacant AND have high equity). Required for search_by_multiple_quicklists action. Each item must use hyphens not underscores.',
					items: { 
						type: 'string',
						enum: [
							"absentee-owner", "in-state-absentee-owner", "out-of-state-absentee-owner", 
							"for-sale-by-owner", "active-auction", "active-listing", "canceled-listing", 
							"cash-buyer", "corporate-owned", "expired-listing", "failed-listing", 
							"fix-and-flip", "free-and-clear", "has-hoa", "has-hoa-fees", "high-equity", 
							"inherited", "listed-below-market-price", "low-equity", "mailing-address-vacant", 
							"notice-of-default", "notice-of-lis-pendens", "notice-of-sale", "on-market", 
							"out-of-state-owner", "owner-occupied", "pending-listing", "preforeclosure", 
							"recently-sold", "same-property-and-mailing-address", "tax-default", 
							"tired-landlord", "unknown-equity", "vacant", "vacant-lot", "senior-owner", 
							"not-vacant", "not-owner-occupied", "not-on-market"
						]
					},
				},
				orQuicklists: {
					type: 'array',
					description:
						'Array of quicklist names for properties matching ANY criteria (OR logic). Use for broader searches (e.g., ["vacant", "preforeclosure"] finds properties that are either vacant OR facing foreclosure). Each item must use hyphens not underscores.',
					items: { 
						type: 'string',
						enum: [
							"absentee-owner", "in-state-absentee-owner", "out-of-state-absentee-owner", 
							"for-sale-by-owner", "active-auction", "active-listing", "canceled-listing", 
							"cash-buyer", "corporate-owned", "expired-listing", "failed-listing", 
							"fix-and-flip", "free-and-clear", "has-hoa", "has-hoa-fees", "high-equity", 
							"inherited", "listed-below-market-price", "low-equity", "mailing-address-vacant", 
							"notice-of-default", "notice-of-lis-pendens", "notice-of-sale", "on-market", 
							"out-of-state-owner", "owner-occupied", "pending-listing", "preforeclosure", 
							"recently-sold", "same-property-and-mailing-address", "tax-default", 
							"tired-landlord", "unknown-equity", "vacant", "vacant-lot", "senior-owner", 
							"not-vacant", "not-owner-occupied", "not-on-market"
						]
					},
				},

				// Geographic search parameters - for search_by_radius action
				latitude: {
					type: 'number',
					description: 'Latitude coordinate for center point of radius search (e.g., 30.2672 for Austin, TX). Required for search_by_radius action. Use decimal degrees format, not degrees/minutes/seconds.',
				},
				longitude: {
					type: 'number',
					description: 'Longitude coordinate for center point of radius search (e.g., -97.7431 for Austin, TX). Required for search_by_radius action. Use decimal degrees format, negative values for western longitude.',
				},
				radiusMiles: {
					type: 'number',
					description: 'Search radius distance in miles from the center point (e.g., 1 for 1-mile radius, 5 for 5-mile radius). Used with search_by_radius action. Default is 1 mile if not specified.',
					default: 1,
				},

				// Owner portfolio filtering parameters - for search_by_owner_property_count action
				minPropertyCount: {
					type: 'number',
					description: 'Minimum number of properties owned by the same owner (e.g., 2 for owners with at least 2 properties, 10 for large landlords). Used to find properties owned by investors with multiple holdings.',
				},
				maxPropertyCount: {
					type: 'number',
					description: 'Maximum number of properties owned by the same owner (e.g., 5 to exclude large portfolio owners). Used to focus on smaller investors or limit to specific owner size.',
				},
				ownerType: {
					type: 'string',
					description:
						"Type of property ownership to filter by. 'Individual' for personal ownership, 'Company Owned' for corporate/business ownership. Useful for targeting different investor types or avoiding corporate-owned properties.",
					enum: ['Individual', 'Company Owned'],
				},

				// Date range parameters - for time-based searches  
				startDate: {
					type: 'string',
					format: 'date',
					description:
						'Start date for date range searches in ISO format YYYY-MM-DD (e.g., "2023-01-01"). Required for get_notice_of_default_properties and get_properties_with_auction_dates actions. Use to find properties with events after this date.',
				},
				endDate: {
					type: 'string',
					format: 'date',
					description:
						'End date for date range searches in ISO format YYYY-MM-DD (e.g., "2023-12-31"). Required for get_notice_of_default_properties and get_properties_with_auction_dates actions. Use to find properties with events before this date.',
				},

				// Market timing parameters - for MLS and listing analysis
				maxDaysOnMarket: {
					type: 'number',
					description: 'Maximum number of days property has been listed (e.g., 30 for recently listed, 7 for very new listings). Used with get_recent_listings action to find newly listed properties.',
				},
				minDaysOnMarket: {
					type: 'number',
					description: 'Minimum number of days property has been listed (e.g., 90 for stale listings, 180 for very stale). Used with get_on_market_long_listing_properties to find properties having difficulty selling.',
				},
				mlsStatus: {
					type: 'string',
					description:
						"MLS listing status to filter properties by current market state. 'Active' for currently for sale, 'Pending' for sale pending/under contract, 'Closed' for recently sold, 'Expired' for listings that expired without selling. Used with search_by_mls action.",
					enum: ['Active', 'Pending', 'Closed', 'Expired', 'Withdrawn'],
				},

				// Financing and loan parameters - for loan-based searches
				loanTypes: {
					type: 'array',
					description:
						"Array of loan types to search for financing-based opportunities. Required for get_properties_with_loan_types and get_off_market_properties_with_loan_types actions. Common types: 'VA' (Veterans Affairs loans), 'FHA' (Federal Housing Administration), 'USDA' (rural development), 'Conventional' (traditional mortgages). Example: ['VA', 'FHA'] finds properties with either VA or FHA loans.",
					items: { 
						type: 'string',
						enum: ['VA', 'FHA', 'USDA', 'Conventional', 'Cash', 'Other']
					},
				},
				maxInterestRate: {
					type: 'number',
					description: 'Maximum loan interest rate percentage for financing searches (e.g., 3.5 for rates up to 3.5%, 6.0 for rates up to 6%). Used with loan-type searches and subject-to opportunities to find favorable financing terms.',
				},
				propertyTypeCategory: {
					type: 'string',
					description: 'Property type category',
					enum: [
						'Residential',
						'Commercial',
						'Industrial',
						'Land',
						'Multi-Family',
					],
				},
				propertyTypeDetails: {
					type: 'array',
					description: 'Array of property type details',
					items: { type: 'string' },
				},
				maxYearBuilt: {
					type: 'number',
					description: 'Maximum year the property was built',
				},
				minYearBuilt: {
					type: 'number',
					description: 'Minimum year the property was built',
				},
				maxSquareFeet: {
					type: 'number',
					description: 'Maximum square footage of the property',
				},
				minSquareFeet: {
					type: 'number',
					description: 'Minimum square footage of the property',
				},
				minEquityPercent: {
					type: 'number',
					description: 'Minimum equity percentage',
				},
				maxPrice: {
					type: 'number',
					description: 'Maximum property price or value',
				},
				minPrice: {
					type: 'number',
					description: 'Minimum property price or value',
				},
				minOwnershipYears: {
					type: 'number',
					description:
						'Minimum years the property has been owned by current owner',
				},
				minBedrooms: {
					type: 'number',
					description: 'Minimum number of bedrooms',
				},
				maxBedrooms: {
					type: 'number',
					description: 'Maximum number of bedrooms',
				},
				minBathrooms: {
					type: 'number',
					description: 'Minimum number of bathrooms',
				},
				maxBathrooms: {
					type: 'number',
					description: 'Maximum number of bathrooms',
				},

				// Complex search criteria objects - for build_complex_search action only
				buildingCriteria: {
					type: 'object',
					description:
						'Building characteristics for advanced filtering in build_complex_search action. Include property-specific attributes like square footage ranges, year built, property type, bed/bath counts. Not used with other actions.',
					additionalProperties: true,
				},
				saleCriteria: {
					type: 'object',
					description: 'Sale history and transaction criteria for build_complex_search action. Include price ranges, sale dates, days on market, previous sales information. Not used with other actions.',
					additionalProperties: true,
				},
				ownerCriteria: {
					type: 'object',
					description:
						'Property ownership criteria for build_complex_search action. Include owner type, ownership duration, absentee status, number of properties owned. Not used with other actions.',
					additionalProperties: true,
				},
				foreclosureCriteria: {
					type: 'object',
					description: 'Foreclosure and distressed property criteria for build_complex_search action. Include foreclosure stages, notice dates, auction information. Not used with other actions.',
					additionalProperties: true,
				},
				mlsCriteria: {
					type: 'object',
					description: 'MLS listing criteria for build_complex_search action. Include listing status, days on market, price changes, listing agent information. Not used with other actions.',
					additionalProperties: true,
				},
				openLienCriteria: {
					type: 'object',
					description: 'Outstanding lien and debt criteria for build_complex_search action. Include tax liens, HOA liens, mechanic liens, judgment amounts. Not used with other actions.',
					additionalProperties: true,
				},
				valuationCriteria: {
					type: 'object',
					description: 'Property valuation and equity criteria for build_complex_search action. Include assessed values, market values, equity percentages, value ranges. Not used with other actions.',
					additionalProperties: true,
				},
				lotCriteria: {
					type: 'object',
					description: 'Land and lot characteristics for build_complex_search action. Include lot size, acreage, zoning, lot type, frontage. Not used with other actions.',
					additionalProperties: true,
				},

				// Data Intensity Control - Enterprise Token Management System
				data_intensity: {
					type: 'integer',
					minimum: 1,
					maximum: 10,
					default: 3,
					description: 'ENTERPRISE DATA INTENSITY CONTROL: Controls response size and detail level to manage token consumption and context limits. CRITICAL for preventing "Context limit hit" errors when processing multiple properties. TOKEN ESTIMATES: Level 1 (~50 tokens/property): Basic address, price, beds/baths only. Level 2 (~100 tokens): + building details, listing status. Level 3 (~200 tokens): + condition, taxes, schools - RECOMMENDED DEFAULT. Level 4 (~400 tokens): + investment basics, ownership flags. Level 5 (~500 tokens): + market analysis, equity data. Level 6 (~750 tokens): + demographics, features. Level 7 (~1000 tokens): + due diligence data, legal details. Level 8 (~1500 tokens): + professional analysis, foreclosure data. Level 9 (~2000 tokens): + comprehensive historical data. Level 10 (~2500+ tokens): Complete dataset with all 400+ fields. USAGE: Use Level 1-3 for bulk property searches (10+ homes), Level 4-6 for detailed analysis (3-5 homes), Level 7-10 for individual property deep dives. Higher levels include ALL data from lower levels plus additional fields.'
				},

				// Search options and configurations
				options: {
					type: 'object',
					description: 'Additional search configuration options. May include result limits (e.g., {limit: 50}), sorting preferences (e.g., {sortBy: "price"}), or time ranges (e.g., {recentMonths: 6}). Most actions have sensible defaults if not specified.',
					properties: {
						limit: {
							type: 'number',
							description: 'Maximum number of results to return (default varies by action, typically 50-100)'
						},
						recentMonths: {
							type: 'number', 
							description: 'Number of recent months for time-based searches (default 6)'
						},
						minPrice: {
							type: 'number',
							description: 'Minimum property price filter'
						},
						maxPrice: {
							type: 'number', 
							description: 'Maximum property price filter'
						}
					},
					additionalProperties: true,
				},
			},
			required: ['action'],
		},
	},
};

/**
 * ENHANCED ENTERPRISE Tool definition for client information management
 * PRINCIPLE: Single Source of Truth - Only works with existing database home IDs
 * NEW: Supports batch operations for efficient multi-home suggestions
 */
export const CLIENT_INFO_TOOL = {
	type: 'function' as const,
	toolType: 'action', // User-visible action tool
	function: {
		name: 'manage_client_information',
		description:
			'Update client information and manage relationships with homes. IMPORTANT: This tool only works with existing database home IDs. Ensure property search tools have been executed first to save homes to the database before using home-related actions. Always specify both the clientId and action. Supports batch operations for efficient multi-home management.',
		parameters: {
			type: 'object',
			required: ['action', 'clientId'],
			properties: {
				action: {
					type: 'string',
					description:
						'Type of client information operation to perform (REQUIRED)',
					enum: [
						'get_client_details',
						'update_client_details',
						'add_client_note',
						'add_suggested_home', // Single home
						'remove_suggested_home', // Single home
						'batch_add_suggested_homes', // NEW: Multiple homes
						'batch_remove_suggested_homes', // NEW: Multiple homes
						'set_final_picked_home',
						'update_buyer_preferences',
					],
				},
				clientId: {
					type: 'string',
					description: 'ID of the client to update (REQUIRED)',
				},
				clientData: {
					type: 'object',
					description:
						'Client data to update (for update_client_details action)',
					properties: {
						fullName: {
							type: 'string',
							description: 'Full name of the client',
						},
						email: {
							type: 'string',
							description: 'Email address of the client',
						},
						phoneNumber: {
							type: 'string',
							description: 'Phone number of the client',
						},
						annualIncome: {
							type: 'number',
							description: 'Annual income of the client',
						},
						creditScore: {
							type: 'integer',
							description: 'Credit score of the client',
						},
						employmentStatus: {
							type: 'string',
							description: 'Employment status of the client',
						},
						desiredPropertyType: {
							type: 'string',
							description:
								'Type of property the client is interested in',
						},
						budgetMin: {
							type: 'number',
							description: 'Minimum budget for the client',
						},
						budgetMax: {
							type: 'number',
							description: 'Maximum budget for the client',
						},
						preferredLocations: {
							type: 'array',
							items: { type: 'string' },
							description:
								'List of preferred locations for the client',
						},
						desiredBedrooms: {
							type: 'integer',
							description:
								'Number of bedrooms desired by the client',
						},
						desiredBathrooms: {
							type: 'integer',
							description:
								'Number of bathrooms desired by the client',
						},
						clientType: {
							type: 'string',
							enum: [
								'Current Buyer',
								'Current Seller',
								'Unactive',
								'Past Client',
							],
							description: 'Type of client',
						},
						currentStage: {
							type: 'string',
							description:
								'Current stage in the buying/selling process',
						},
					},
				},
				noteData: {
					type: 'object',
					description:
						'Note data to add to the client (for add_client_note action)',
					properties: {
						content: {
							type: 'string',
							description: 'Content of the note',
						},
						author: {
							type: 'string',
							description: 'Author of the note',
						},
						category: {
							type: 'string',
							description: 'Category of the note (optional)',
						},
					},
					required: ['content', 'author'],
				},
				homeId: {
					type: 'string',
					description:
						'Database ID of the home to associate with the client (for single home actions). MUST be an existing home ID from the database (either the primary UUID or apiId of a saved home). Use property search tools first to ensure homes exist in the database.',
				},
				homeIds: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Array of database home IDs for batch operations (for batch_add_suggested_homes, batch_remove_suggested_homes). Each ID MUST be an existing home ID from the database. Use property search tools first to ensure homes exist in the database.',
					minItems: 1,
					maxItems: 50, // Reasonable limit for batch operations
				},
				buyerPreferences: {
					type: 'object',
					description:
						'Detailed buyer preferences as a JSON object (for update_buyer_preferences action)',
				},
			},
		},

		// **ENHANCED USAGE PATTERNS**
		usage_patterns: {
			workflow:
				'1. Execute property search tools (lookup_property_data) → 2. Properties get saved to database during iteration → 3. Use saved database IDs in client operations',
			batch_workflow:
				'For multiple homes: 1. Search for properties → 2. Extract all database IDs from results → 3. Use batch_add_suggested_homes with array of IDs',
			data_integrity:
				'This tool maintains single source of truth by only working with existing database homes',
			error_prevention:
				'Always check property search results contain database_save_info before using home IDs',
		},

		Examples: [
			{
				description:
					"BATCH: Add multiple homes to client's suggested homes (PREFERRED for efficiency)",
				action: 'batch_add_suggested_homes',
				clientId: '123e4567-e89b-12d3-a456-426614174000',
				homeIds: [
					'456e7890-e89b-12d3-a456-426614174001', // Database UUID from saved property
					'456e7890-e89b-12d3-a456-426614174002', // Database UUID from saved property
					'456e7890-e89b-12d3-a456-426614174003', // Database UUID from saved property
				],
				note: 'homeIds should be from property search results that include database_save_info',
			},
			{
				description:
					"BATCH: Remove multiple homes from client's suggested homes",
				action: 'batch_remove_suggested_homes',
				clientId: '123e4567-e89b-12d3-a456-426614174000',
				homeIds: [
					'456e7890-e89b-12d3-a456-426614174001',
					'456e7890-e89b-12d3-a456-426614174002',
				],
			},
			{
				description:
					"SINGLE: Add single home to client's suggested homes (use batch when possible)",
				action: 'add_suggested_home',
				clientId: '123e4567-e89b-12d3-a456-426614174000',
				homeId: '456e7890-e89b-12d3-a456-426614174001',
				note: 'Use batch operations when adding multiple homes for better efficiency',
			},
			{
				description: 'Update client details',
				action: 'update_client_details',
				clientId: '123e4567-e89b-12d3-a456-426614174000',
				clientData: {
					budgetMax: 900000,
					desiredBedrooms: 3,
					preferredLocations: ['San Francisco', 'Oakland'],
					currentStage: 'Actively Searching',
				},
			},
			{
				description: 'Add client note',
				action: 'add_client_note',
				clientId: '123e4567-e89b-12d3-a456-426614174000',
				noteData: {
					content:
						'Client showed strong interest in properties with modern kitchens and good school districts.',
					author: 'AI Assistant',
					category: 'Preference Update',
				},
			},
		],

		// **ENHANCED ERROR HANDLING**
		error_scenarios: {
			HOME_NOT_FOUND: {
				description: 'Home ID(s) not found in database',
				solution:
					'Execute property search tools first to save homes to database',
				retry_pattern:
					'property_search → wait_for_save → client_operation',
			},
			INVALID_CLIENT_ID: {
				description: 'Client ID not found',
				solution: 'Verify client exists or create client first',
			},
			BATCH_PARTIAL_FAILURE: {
				description: 'Some homes in batch operation failed',
				solution:
					'Check response for individual home results and retry failed items',
			},
		},

		// **PERFORMANCE RECOMMENDATIONS**
		performance_tips: {
			prefer_batch:
				'Use batch operations (batch_add_suggested_homes, batch_remove_suggested_homes) when working with multiple homes to reduce tool call iterations and improve performance',
			max_batch_size:
				'Maximum 50 homes per batch operation for optimal performance',
			error_handling:
				'Batch operations return detailed results for each home, allowing partial success handling',
		},
	},
};

/**
 * Batch client management tool
 * Execute multiple client information operations in a single tool call
 */
export const CLIENT_INFO_BATCH_TOOL = {
    type: 'function' as const,
    toolType: 'action',
    function: {
        name: 'batch_manage_client_information',
        description:
            'Batch client operations. Execute multiple client actions in parallel (e.g., update details, add notes, add/remove suggested homes). Each operation mirrors manage_client_information with its own action, clientId, and parameters.',
        parameters: {
            type: 'object',
            properties: {
                operations: {
                    type: 'array',
                    minItems: 1,
                    maxItems: 50,
                    description: 'List of client operations to execute (max 50).',
                    items: {
                        type: 'object',
                        required: ['action', 'clientId'],
                        properties: {
                            action: CLIENT_INFO_TOOL.function.parameters.properties.action,
                            clientId: { type: 'string' },
                            clientData: CLIENT_INFO_TOOL.function.parameters.properties.clientData,
                            noteData: CLIENT_INFO_TOOL.function.parameters.properties.noteData,
                            homeId: CLIENT_INFO_TOOL.function.parameters.properties.homeId,
                            homeIds: CLIENT_INFO_TOOL.function.parameters.properties.homeIds,
                            buyerPreferences: CLIENT_INFO_TOOL.function.parameters.properties.buyerPreferences,
                        }
                    }
                }
            },
            required: ['operations']
        }
    }
};

/**
 * Tool definition for the "think" tool
 * Allows Claude to externalize its reasoning process during complex tasks
 */
export const THINK_TOOL = {
	type: 'function' as const,
	toolType: 'reasoning', // New category: internal process tool
	function: {
		name: 'think',
		description:
			'Use this tool to think about complex problems, formulate plans, or work through reasoning steps. This tool does not retrieve external information or make any changes - it only helps you organize your thoughts and reasoning process. Use it when faced with multi-step problems, ambiguous scenarios, or when you need to plan a sequence of tool calls.',
		parameters: {
			type: 'object',
			properties: {
				thought: {
					type: 'string',
					description:
						'Your detailed thinking process about the current problem or task. Be thorough and methodical in your reasoning.',
				},
			},
			required: ['thought'],
		},
	},
	Examples: [
		{
			thought:
				'To properly analyze this property investment opportunity, I need to consider multiple factors: 1) Current market conditions in the area, 2) Comparable property values, 3) Potential rental income, 4) Estimated expenses including taxes and maintenance, and 5) Projected appreciation. Let me think through each of these systematically...',
		},
		{
			thought:
				'To help the client find the right mortgage option, I should first determine their financial situation (income, credit score, debt-to-income ratio), then identify their preferences (fixed vs. adjustable rate, loan term), and finally calculate what they can afford based on current interest rates and their down payment amount.',
		},
	],
};

/**
 * BEYOND ENTERPRISE USER DOCUMENTS TOOLS
 * Complete document management system with full content access and navigation
 */
export const USER_DOCUMENTS_TOOL = {
	type: 'function' as const,
	toolType: 'user_knowledge',
	function: userDocumentsTool.function,
};

export const USER_DOCUMENTS_SEARCH_TOOL = {
	type: 'function' as const,
	toolType: 'user_knowledge',
	function: userDocumentsSearchTool.function,
};

/**
 * Lightning-Fast TREC Form Lookup Tool
 * Provides sub-50ms form lookups with exact matching and related form suggestions
 */
export const TREC_FORM_LOOKUP_TOOL = {
	type: 'function' as const,
	toolType: 'knowledge', // Background knowledge tool
	function: {
		name: 'trec_form_lookup',
		description:
			'Instantly lookup TREC forms by number or description with sub-50ms response times. Provides exact form content, 2025 updates, and related form suggestions. Use "list all" to see all available TREC forms in the system.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'Form number (e.g., "TXR 1401", "TREC 20-18"), description (e.g., "residential contract", "seller disclosure"), or "list all" to see all available TREC forms',
				},
				includeChanges: {
					type: 'boolean',
					description: 'Include 2025 form updates and changes',
					default: true,
				},
				includeRelated: {
					type: 'boolean',
					description: 'Include related forms based on usage patterns',
					default: true,
				},
			},
			required: ['query'],
		},
	},
	Examples: [
		{
			query: 'TXR 1401',
			includeChanges: true,
			includeRelated: true,
		},
		{
			query: 'residential contract',
			includeChanges: false,
			includeRelated: true,
		},
		{
			query: 'TREC 20-18',
			includeChanges: true,
			includeRelated: false,
		},
	],
};

/**
 * Lightning-Fast Compliance Checker Tool
 * Provides sub-100ms regulatory compliance verification for transaction scenarios
 */
export const COMPLIANCE_CHECKER_TOOL = {
	type: 'function' as const,
	toolType: 'knowledge', // Background knowledge tool
	function: {
		name: 'compliance_checker',
		description:
			'Quickly verify regulatory compliance requirements for specific transaction scenarios with sub-100ms response times. Covers federal regulations (NAR Code, Fair Housing, Lead Paint) and Texas-specific rules (TREC Rules, Commission regulations).',
		parameters: {
			type: 'object',
			properties: {
				scenario: {
					type: 'string',
					description:
						'Transaction scenario description (e.g., "residential sale", "property management", "seller financing")',
				},
				propertyType: {
					type: 'string',
					description: 'Type of property involved in the transaction',
					enum: ['residential', 'commercial', 'land', 'multi-family'],
				},
				jurisdiction: {
					type: 'string',
					description: 'Jurisdiction for compliance check',
					enum: ['federal', 'texas', 'both'],
					default: 'both',
				},
				agentRole: {
					type: 'string',
					description: 'Role of the agent in the transaction',
					enum: ['buyer_agent', 'seller_agent', 'dual_agent', 'property_manager'],
				},
			},
			required: ['scenario'],
		},
	},
	Examples: [
		{
			scenario: 'residential sale with pre-1978 property',
			propertyType: 'residential',
			jurisdiction: 'both',
			agentRole: 'buyer_agent',
		},
		{
			scenario: 'property management agreement',
			propertyType: 'residential',
			jurisdiction: 'texas',
			agentRole: 'property_manager',
		},
		{
			scenario: 'seller financing transaction',
			propertyType: 'residential',
			jurisdiction: 'texas',
		},
	],
};

/**
 * Lightning-Fast Legal Requirement Tool
 * Provides sub-75ms legal obligation lookup with penalty information
 */
export const LEGAL_REQUIREMENT_TOOL = {
	type: 'function' as const,
	toolType: 'knowledge', // Background knowledge tool
	function: {
		name: 'legal_requirement_lookup',
		description:
			'Lookup specific legal obligations and regulatory requirements with sub-75ms response times. Provides detailed compliance steps, penalties, and jurisdiction-specific guidance.',
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						'Legal requirement query (e.g., "fair housing obligations", "seller financing regulations", "property management laws")',
				},
				category: {
					type: 'string',
					description: 'Specific legal category filter',
					enum: [
						'fair_housing',
						'seller_financing',
						'property_management',
						'disclosure_requirements',
						'licensing',
						'advertising',
						'trust_account',
					],
				},
				jurisdiction: {
					type: 'string',
					description: 'Jurisdiction for legal requirements',
					enum: ['federal', 'texas', 'local'],
					default: 'texas',
				},
			},
			required: ['query'],
		},
	},
	Examples: [
		{
			query: 'fair housing advertising requirements',
			category: 'fair_housing',
			jurisdiction: 'federal',
		},
		{
			query: 'Texas seller financing regulations',
			category: 'seller_financing',
			jurisdiction: 'texas',
		},
		{
			query: 'property management licensing requirements',
			category: 'property_management',
			jurisdiction: 'texas',
		},
	],
};

/**
 * Lightning-Fast Property Disclosure Tool
 * Provides sub-100ms property disclosure requirement determination
 */
export const PROPERTY_DISCLOSURE_TOOL = {
	type: 'function' as const,
	toolType: 'knowledge', // Background knowledge tool
	function: {
		name: 'property_disclosure_lookup',
		description:
			'Determine required disclosures based on property characteristics with sub-100ms response times. Includes EPA lead paint requirements, property-specific disclosures, and complete compliance checklists.',
		parameters: {
			type: 'object',
			properties: {
				propertyAge: {
					type: 'number',
					description: 'Age of the property in years (for lead paint disclosure determination)',
				},
				propertyType: {
					type: 'string',
					description: 'Type of property',
					enum: ['residential', 'commercial', 'land', 'multi-family', 'manufactured'],
				},
				propertyLocation: {
					type: 'string',
					description: 'Property location (state, county, or city for location-specific requirements)',
				},
				propertyFeatures: {
					type: 'array',
					items: { type: 'string' },
					description: 'Special property features that may require disclosure',
					enum: [
						'pool',
						'well',
						'septic',
						'flood_zone',
						'historic_district',
						'hoa',
						'solar_panels',
						'oil_gas_rights',
					],
				},
			},
			required: [],
		},
	},
	Examples: [
		{
			propertyAge: 45,
			propertyType: 'residential',
			propertyLocation: 'Texas',
			propertyFeatures: ['pool', 'well'],
		},
		{
			propertyType: 'commercial',
			propertyLocation: 'Harris County, Texas',
			propertyFeatures: ['flood_zone'],
		},
		{
			propertyAge: 15,
			propertyType: 'residential',
			propertyFeatures: ['hoa', 'solar_panels'],
		},
	],
};

/**
 * Get all available tools
 * @returns Array of all tool definitions
 */
// Enhanced tool functions with filtering capability
export const getAllTools = (toolType?: string) => {
	const tools = [
		// UI_CONTROL_TOOL,
		// DOCUMENT_TOOL,
		PROPERTY_DATA_TOOL,
		CLIENT_INFO_TOOL,
        // USER DOCUMENTS TEMPORARILY DISABLED (refactor in progress)
        // USER_DOCUMENTS_TOOL,
        // USER_DOCUMENTS_SEARCH_TOOL,
		// Legacy tool for backward compatibility
		// retrieveRealEstateKnowledgeTool,
		// batchRetrieveRealEstateKnowledgeTool,
		// New specialized tools
		// regulatoryInformationTool,
		// marketInsightsTool,
		// documentationInformationTool,
		// realtorGuidesTool,
		// trecFormsClausesTool,
		// Lightning-fast real estate tools
		TREC_FORM_LOOKUP_TOOL,
		COMPLIANCE_CHECKER_TOOL,
		LEGAL_REQUIREMENT_TOOL,
        PROPERTY_DISCLOSURE_TOOL,
        TAVILY_SEARCH_TOOL,
        TAVILY_SEARCH_BATCH_TOOL,
        CLIENT_INFO_BATCH_TOOL,
		// THINK_TOOL
	];

	if (toolType) {
		return tools.filter((tool) => tool.toolType === toolType);
	}

	return tools;
};

export const getKnowledgeTools = () => getAllTools('knowledge');
export const getActionTools = () => getAllTools('action');
export const getReasoningTools = () => getAllTools('reasoning');

/**
 * Get property-related tools only
 * @returns Array of property-related tool definitions
 */
export const getPropertyTools = () => [PROPERTY_DATA_TOOL];

/**
 * Get UI-related tools only
 * @returns Array of UI-related tool definitions
 */
// export const getUITools = () => [
//   UI_CONTROL_TOOL
// ];

/**
 * Get document-related tools only
 * @returns Array of document-related tool definitions
 */
export const getDocumentTools = () => [DOCUMENT_TOOL];

/**
 * Get user document tools only (AI-enabled user documents)
 * Beyond enterprise level with full document access and navigation
 * @returns Array of user document tool definitions
 */
export const getUserDocumentTools = () => [
    // Disabled during architectural refactor
    // USER_DOCUMENTS_TOOL,
    // USER_DOCUMENTS_SEARCH_TOOL,
];

/**
 * Get client-related tools only
 * @returns Array of client-related tool definitions
 */
export const getClientTools = () => [CLIENT_INFO_TOOL];

/**
 * Get Tavily search tool only
 * @returns Array of Tavily search tool definitions
 */
export const getTavilySearchTools = () => [TAVILY_SEARCH_TOOL, TAVILY_SEARCH_BATCH_TOOL];

/**
 * Get lightning-fast real estate tools only
 * @returns Array of lightning-fast real estate tool definitions
 */
export const getLightningFastRealEstateTools = () => [
	TREC_FORM_LOOKUP_TOOL,
	COMPLIANCE_CHECKER_TOOL,
	LEGAL_REQUIREMENT_TOOL,
	PROPERTY_DISCLOSURE_TOOL,
];

/**
 * Get think tool only
 * @returns Array of reasoning tool definitions
 */
export const getThinkTool = () => [THINK_TOOL];

export {
	retrieveRealEstateKnowledgeTool,
	batchRetrieveRealEstateKnowledgeTool,
	regulatoryInformationTool,
	marketInsightsTool,
	documentationInformationTool,
	realtorGuidesTool,
	trecFormsClausesTool,
};
