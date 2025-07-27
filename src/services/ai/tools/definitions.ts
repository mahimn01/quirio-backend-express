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
			"Search the web using Tavily's API to find information relevant to user queries. This tool can perform both general searches and targeted information extraction.",
		parameters: {
			type: 'object',
			properties: {
				query: {
					type: 'string',
					description:
						"The search query to be executed. Should be clear, concise, and relevant to the user's request.",
				},
				search_depth: {
					type: 'string',
					enum: ['basic', 'advanced'],
					description:
						"The depth of the search to perform. 'basic' for faster, less detailed results, 'advanced' for more thorough but slower searches.",
					default: 'basic',
				},
				max_results: {
					type: 'integer',
					description:
						'Maximum number of search results to return (1-20).',
					default: 10,
					minimum: 1,
					maximum: 20,
				},
				include_domains: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional list of domains to specifically include in the search results.',
					default: [],
				},
				exclude_domains: {
					type: 'array',
					items: { type: 'string' },
					description:
						'Optional list of domains to exclude from search results.',
					default: [],
				},
				include_answer: {
					type: 'boolean',
					description:
						"Whether to include Tavily's AI-generated answer in the response.",
					default: true,
				},
				include_raw_content: {
					type: 'boolean',
					description:
						'Whether to include the raw content/text from the search results.',
					default: false,
				},
				search_type: {
					type: 'string',
					enum: ['search', 'extract', 'structured_extract'], // UPDATED
					description:
						"Type of search to perform. 'search' for general web search, 'extract' for targeted information extraction.",
					default: 'search',
				},
				extract_properties: {
					type: 'object',
					description:
						"Properties to extract when search_type is 'extract'. Each property should have a name and description.",
					additionalProperties: {
						type: 'object',
						properties: {
							description: {
								type: 'string',
								description:
									'Description of what to extract for this property.',
							},
						},
						required: ['description'],
					},
				},
			},
			required: ['query'],
		},
	},
	Examples: [
		{
			query: 'average home prices in San Francisco 2024',
			search_depth: 'advanced',
			max_results: 5,
			include_answer: true,
			include_raw_content: false,
			search_type: 'search',
			extract_properties: null,
		},
		{
			query: 'recent home sales in Miami',
			search_type: 'extract',
			extract_properties: {
				average_sale_price: {
					description:
						'The average sale price of homes recently sold in Miami.',
				},
				number_of_sales: {
					description:
						'The number of homes sold in Miami in the past month.',
				},
				median_days_on_market: {
					description:
						'The median number of days homes spent on the market before being sold.',
				},
			},
		},
		{
			query: 'best neighborhoods in Austin for families',
			search_depth: 'advanced',
			max_results: 5,
			include_answer: true,
			include_raw_content: false,
			search_type: 'search',
			extract_properties: null,
		},
		{
			query: 'First-time homebuyer programs and assistance options',
			search_type: 'structured_extract', // Change from "extract" to "structured_extract"
			extract_properties: {
				program_types: {
					description:
						'Different types of first-time homebuyer programs available',
				},
				eligibility_requirements: {
					description:
						'Common eligibility requirements for first-time homebuyer programs',
				},
				down_payment_assistance: {
					description:
						'Types of down payment assistance available to first-time homebuyers',
				},
			},
			search_depth: 'advanced',
			max_results: 5,
		},
	],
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
			"Look up data for properties with comprehensive search capabilities. Use hyphens instead of underscores in all quicklist names (e.g., 'not-vacant' not 'not_vacant'). Make sure to choose an option (REQUIRED)",
		parameters: {
			type: 'object',
			properties: {
				action: {
					type: 'string',
					description:
						'Type of property data operation to perform (REQUIRED)',
					enum: [
						// Basic property lookups
						'lookup_by_address',
						'get_comparable_properties',
						'get_market_statistics',
						'get_recently_sold',
						'get_active_listings',
						'analyze_attached_property',

						// Enhanced search capabilities
						'search_by_quicklist',
						'search_by_multiple_quicklists',
						'search_by_radius',
						'search_by_owner_property_count',
						'search_by_mls',
						'get_recent_listings',
						'get_pre_foreclosures',
						'get_notice_of_default_properties',
						'get_properties_with_auction_dates',
						'get_vacant_properties',
						'get_not_vacant_not_owner_occupied',
						'get_residential_vacant_land',
						'get_properties_with_loan_types',
						'get_off_market_properties_with_loan_types',
						'get_single_family_properties',
						'get_multi_family_properties',
						'get_off_market_subject_to_properties',
						'get_on_market_long_listing_properties',
						'get_vacant_pre_foreclosures',
						'get_older_pre_foreclosures',
						'get_small_vacant_properties',
						'get_mid_range_vacant_properties',
						'get_cash_buyer_properties',
						'build_complex_search',
					],
				},

				// Common parameters - keeping the same as the OpenAI version
				street: {
					type: 'string',
					description:
						'Street address for property lookup (required for lookup_by_address)',
				},
				city: {
					type: 'string',
					description:
						'City for property lookup (required for lookup_by_address)',
				},
				state: {
					type: 'string',
					description:
						'State code (2 letters) for property lookup (required for lookup_by_address)',
				},
				zip: {
					type: 'string',
					description: 'ZIP code for property lookup',
				},
				county: {
					type: 'string',
					description: 'County for property lookup',
				},
				attachmentIndex: {
					type: 'number',
					description:
						'Index of property attachment to analyze (starting from 0)',
				},

				// Remaining parameters kept the same as in the OpenAI version
				quicklist: {
					type: 'string',
					description:
						"Name of the quicklist to search for. IMPORTANT: Use hyphens not underscores (e.g., 'not-vacant' not 'not_vacant'). Must be one of: absentee-owner, in-state-absentee-owner, out-of-state-absentee-owner, for-sale-by-owner, active-auction, active-listing, canceled-listing, cash-buyer, corporate-owned, expired-listing, failed-listing, fix-and-flip, free-and-clear, has-hoa, has-hoa-fees, high-equity, inherited, listed-below-market-price, low-equity, mailing-address-vacant, notice-of-default, notice-of-lis-pendens, notice-of-sale, on-market, out-of-state-owner, owner-occupied, pending-listing, preforeclosure, recently-sold, same-property-and-mailing-address, tax-default, tired-landlord, unknown-equity, vacant, vacant-lot, senior-owner, not-vacant, not-owner-occupied, not-on-market",
				},
				quicklists: {
					type: 'array',
					description:
						'Array of quicklist names to search for (AND logic - properties matching ALL quicklists). Must be one of: absentee-owner, in-state-absentee-owner, out-of-state-absentee-owner, for-sale-by-owner, active-auction, active-listing, canceled-listing, cash-buyer, corporate-owned, expired-listing, failed-listing, fix-and-flip, free-and-clear, has-hoa, has-hoa-fees, high-equity, inherited, listed-below-market-price, low-equity, mailing-address-vacant, notice-of-default, notice-of-lis-pendens, notice-of-sale, on-market, out-of-state-owner, owner-occupied, pending-listing, preforeclosure, recently-sold, same-property-and-mailing-address, tax-default, tired-landlord, unknown-equity, vacant, vacant-lot, senior-owner, not-vacant, not-owner-occupied, not-on-market',
					items: { type: 'string' },
				},
				orQuicklists: {
					type: 'array',
					description:
						'Array of quicklist names to search for (OR logic - properties matching ANY quicklist). Must be one of: absentee-owner, in-state-absentee-owner, out-of-state-absentee-owner, for-sale-by-owner, active-auction, active-listing, canceled-listing, cash-buyer, corporate-owned, expired-listing, failed-listing, fix-and-flip, free-and-clear, has-hoa, has-hoa-fees, high-equity, inherited, listed-below-market-price, low-equity, mailing-address-vacant, notice-of-default, notice-of-lis-pendens, notice-of-sale, on-market, out-of-state-owner, owner-occupied, pending-listing, preforeclosure, recently-sold, same-property-and-mailing-address, tax-default, tired-landlord, unknown-equity, vacant, vacant-lot, senior-owner, not-vacant, not-owner-occupied, not-on-market',
					items: { type: 'string' },
				},

				// Additional parameters kept the same
				latitude: {
					type: 'number',
					description: 'Latitude coordinate for radius search',
				},
				longitude: {
					type: 'number',
					description: 'Longitude coordinate for radius search',
				},
				radiusMiles: {
					type: 'number',
					description: 'Radius in miles for geographic search',
					default: 1,
				},

				// Remaining parameters
				minPropertyCount: {
					type: 'number',
					description: 'Minimum number of properties owned',
				},
				maxPropertyCount: {
					type: 'number',
					description: 'Maximum number of properties owned',
				},
				ownerType: {
					type: 'string',
					description:
						"Type of owner (e.g., 'Individual' or 'Company Owned')",
					enum: ['Individual', 'Company Owned'],
				},
				startDate: {
					type: 'string',
					format: 'date',
					description:
						'Start date for date range searches (ISO format: YYYY-MM-DD)',
				},
				endDate: {
					type: 'string',
					format: 'date',
					description:
						'End date for date range searches (ISO format: YYYY-MM-DD)',
				},
				maxDaysOnMarket: {
					type: 'number',
					description: 'Maximum days on market for MLS listings',
				},
				minDaysOnMarket: {
					type: 'number',
					description: 'Minimum days on market for MLS listings',
				},
				mlsStatus: {
					type: 'string',
					description:
						"MLS status to filter by (e.g., 'Active', 'Pending', 'Closed')",
				},
				loanTypes: {
					type: 'array',
					description:
						"Array of loan types to search for (e.g., ['VA', 'USDA', 'FHA'])",
					items: { type: 'string' },
				},
				maxInterestRate: {
					type: 'number',
					description: 'Maximum loan interest rate',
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

				// Complex search components - keeping the same
				buildingCriteria: {
					type: 'object',
					description:
						'Building characteristics criteria for complex search',
				},
				saleCriteria: {
					type: 'object',
					description: 'Sale history criteria for complex search',
				},
				ownerCriteria: {
					type: 'object',
					description:
						'Owner information criteria for complex search',
				},
				foreclosureCriteria: {
					type: 'object',
					description: 'Foreclosure criteria for complex search',
				},
				mlsCriteria: {
					type: 'object',
					description: 'MLS criteria for complex search',
				},
				openLienCriteria: {
					type: 'object',
					description: 'Open lien criteria for complex search',
				},
				valuationCriteria: {
					type: 'object',
					description: 'Valuation criteria for complex search',
				},
				lotCriteria: {
					type: 'object',
					description: 'Lot criteria for complex search',
				},

				// Options
				options: {
					type: 'object',
					description: 'Additional options for the property lookup',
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
 * Get client-related tools only
 * @returns Array of client-related tool definitions
 */
export const getClientTools = () => [CLIENT_INFO_TOOL];

/**
 * Get Tavily search tool only
 * @returns Array of Tavily search tool definitions
 */
export const getTavilySearchTools = () => [TAVILY_SEARCH_TOOL];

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
