/**
 * @file Tool definitions for OpenAI Assistant API
 * Define all tool structures for the OpenAI API to use in assistant interactions
 */

/**
 * Tool definition for UI controls
 * Enables the assistant to manipulate UI elements in the frontend
 */
export const UI_CONTROL_TOOL = {
    type: "function" as const,
    function: {
      name: "generate_ui_controls",
      description: "Generate UI controls for the frontend based on the conversation context",
      parameters: {
        type: "object",
        properties: {
          commands: {
            type: "array",
            description: "Array of UI control commands to execute",
            items: {
              type: "object",
              properties: {
                type: {
                  type: "string",
                  enum: [
                    "TOGGLE_SIDEBAR",
                    "OPEN_TAB",
                    "SELECT_HOME",
                    "SELECT_FILE",
                    "EXPAND_SIDEBAR",
                    "SELECT_TOOL",
                    "BATCH_COMMANDS"
                  ],
                  description: "Type of UI control action to perform"
                },
                state: { type: "boolean", description: "State for toggle actions" },
                tab: { type: "string", description: "Tab name to open" },
                homeId: { type: "string", description: "ID of home to select" },
                fileId: { type: "string", description: "ID of file to select" },
                isPdf: { type: "boolean", description: "Whether the file is a PDF" },
                autoExpand: { type: "boolean", description: "Whether to auto-expand the file" },
                toolId: { type: "string", description: "ID of tool to select" },
                commands: {
                  type: "array",
                  description: "Nested commands for BATCH_COMMANDS",
                  items: { type: "object" }
                }
              },
              required: ["type"]
            }
          }
        },
        required: ["commands"]
      }
    }
  };
  
  /**
   * Tool definition for document retrieval
   * Enables the assistant to access and analyze document contents
   */
  export const DOCUMENT_TOOL = {
    type: "function" as const,
    function: {
      name: "retrieve_document_content",
      description: "Retrieve the content of a document by its ID",
      parameters: {
        type: "object",
        properties: {
          documentId: {
            type: "string",
            description: "ID of the document to retrieve"
          }
        },
        required: ["documentId"]
      }
    }
  };
  
  /**
   * Enhanced Tool definition for property data lookup
   * Comprehensive property search capabilities powered by BatchData API
   */
/**
 * Enhanced Tool definition for property data lookup
 * Comprehensive property search capabilities powered by BatchData API
 */
export const PROPERTY_DATA_TOOL = {
    type: "function" as const,
    function: {
      name: "lookup_property_data",
      description: "Look up data for properties with comprehensive search capabilities powered by BatchData API. Use hyphens instead of underscores in all quicklist names (e.g., 'not-vacant' not 'not_vacant').",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            description: "Type of property data operation to perform",
            enum: [
              // Basic property lookups
              "lookup_by_address",
              "get_comparable_properties",
              "get_market_statistics",
              "get_recently_sold",
              "get_active_listings",
              "analyze_attached_property",
              
              // Enhanced search capabilities
              "search_by_quicklist",
              "search_by_multiple_quicklists",
              "search_by_radius",
              "search_by_owner_property_count",
              "search_by_mls",
              "get_recent_listings",
              "get_pre_foreclosures",
              "get_notice_of_default_properties",
              "get_properties_with_auction_dates",
              "get_vacant_properties",
              "get_not_vacant_not_owner_occupied",
              "get_residential_vacant_land",
              "get_properties_with_loan_types",
              "get_off_market_properties_with_loan_types",
              "get_single_family_properties",
              "get_multi_family_properties",
              "get_off_market_subject_to_properties",
              "get_on_market_long_listing_properties",
              "get_vacant_pre_foreclosures",
              "get_older_pre_foreclosures",
              "get_small_vacant_properties",
              "get_mid_range_vacant_properties",
              "get_cash_buyer_properties",
              "build_complex_search"
            ],
            default: "lookup_by_address"
          },
          
          // Common parameters
          street: {
            type: "string",
            description: "Street address for property lookup (required for lookup_by_address)"
          },
          city: {
            type: "string",
            description: "City for property lookup (required for lookup_by_address)"
          },
          state: {
            type: "string",
            description: "State code (2 letters) for property lookup (required for lookup_by_address)"
          },
          zip: {
            type: "string",
            description: "ZIP code for property lookup"
          },
          county: {
            type: "string",
            description: "County for property lookup"
          },
          attachmentIndex: {
            type: "number",
            description: "Index of property attachment to analyze (starting from 0)"
          },
          
          // Quick list search parameters
          quicklist: {
            type: "string",
            description: "Name of the quicklist to search for. IMPORTANT: Use hyphens not underscores (e.g., 'not-vacant' not 'not_vacant'). Valid values: 'absentee-owner', 'in-state-absentee-owner', 'out-of-state-absentee-owner', 'for-sale-by-owner', 'active-auction', 'active-listing', 'canceled-listing', 'cash-buyer', 'corporate-owned', 'expired-listing', 'failed-listing', 'fix-and-flip', 'free-and-clear', 'has-hoa', 'has-hoa-fees', 'high-equity', 'inherited', 'listed-below-market-price', 'low-equity', 'mailing-address-vacant', 'notice-of-default', 'notice-of-lis-pendens', 'notice-of-sale', 'on-market', 'out-of-state-owner', 'owner-occupied', 'pending-listing', 'preforeclosure', 'recently-sold', 'same-property-and-mailing-address', 'tax-default', 'tired-landlord', 'unknown-equity', 'vacant', 'vacant-lot', 'senior-owner', 'not-vacant', 'not-owner-occupied', 'not-on-market'"
          },
          quicklists: {
            type: "array",
            description: "Array of quicklist names to search for (AND logic - properties matching ALL quicklists). IMPORTANT: Use hyphens not underscores. See quicklist parameter for valid values.",
            items: { type: "string" }
          },
          orQuicklists: {
            type: "array",
            description: "Array of quicklist names to search for (OR logic - properties matching ANY quicklist). IMPORTANT: Use hyphens not underscores. See quicklist parameter for valid values.",
            items: { type: "string" }
          },
          
          // Radius search parameters
          latitude: {
            type: "number",
            description: "Latitude coordinate for radius search"
          },
          longitude: {
            type: "number",
            description: "Longitude coordinate for radius search"
          },
          radiusMiles: {
            type: "number",
            description: "Radius in miles for geographic search",
            default: 1
          },
          
          // Property owner search parameters
          minPropertyCount: {
            type: "number",
            description: "Minimum number of properties owned"
          },
          maxPropertyCount: {
            type: "number",
            description: "Maximum number of properties owned"
          },
          ownerType: {
            type: "string",
            description: "Type of owner (e.g., 'Individual' or 'Company Owned') - required for get_cash_buyer_properties",
            enum: ["Individual", "Company Owned"]
          },
          
          // Date parameters for foreclosure and auction search
          startDate: {
            type: "string",
            format: "date",
            description: "Start date for date range searches (ISO format: YYYY-MM-DD)"
          },
          endDate: {
            type: "string",
            format: "date",
            description: "End date for date range searches (ISO format: YYYY-MM-DD)"
          },
          
          // MLS search parameters
          maxDaysOnMarket: {
            type: "number",
            description: "Maximum days on market for MLS listings"
          },
          minDaysOnMarket: {
            type: "number",
            description: "Minimum days on market for MLS listings"
          },
          mlsStatus: {
            type: "string",
            description: "MLS status to filter by (e.g., 'Active', 'Pending', 'Closed')"
          },
          
          // Loan parameters
          loanTypes: {
            type: "array",
            description: "Array of loan types to search for (e.g., ['VA', 'USDA', 'FHA'])",
            items: { type: "string" }
          },
          maxInterestRate: {
            type: "number",
            description: "Maximum loan interest rate"
          },
          
          // Property characteristics for various searches
          propertyTypeCategory: {
            type: "string",
            description: "Property type category. Common values: 'Residential', 'Commercial', 'Industrial', 'Land', 'Multi-Family'",
            enum: ["Residential", "Commercial", "Industrial", "Land", "Multi-Family"]
          },
          propertyTypeDetails: {
            type: "array",
            description: "Array of property type details. Common values for Residential: 'Single Family', 'Condo', 'Townhouse', 'Duplex', 'Triplex', 'Quadruplex', 'Apartment', 'Mobile Home', 'Vacant Land'",
            items: { type: "string" }
          },
          maxYearBuilt: {
            type: "number",
            description: "Maximum year the property was built"
          },
          minYearBuilt: {
            type: "number",
            description: "Minimum year the property was built"
          },
          maxSquareFeet: {
            type: "number",
            description: "Maximum square footage of the property"
          },
          minSquareFeet: {
            type: "number",
            description: "Minimum square footage of the property"
          },
          minEquityPercent: {
            type: "number",
            description: "Minimum equity percentage"
          },
          maxPrice: {
            type: "number",
            description: "Maximum property price or value"
          },
          minPrice: {
            type: "number", 
            description: "Minimum property price or value"
          },
          minOwnershipYears: {
            type: "number",
            description: "Minimum years the property has been owned by current owner"
          },
          minBedrooms: {
            type: "number",
            description: "Minimum number of bedrooms"
          },
          maxBedrooms: {
            type: "number",
            description: "Maximum number of bedrooms"
          },
          minBathrooms: {
            type: "number",
            description: "Minimum number of bathrooms" 
          },
          maxBathrooms: {
            type: "number",
            description: "Maximum number of bathrooms"
          },
          
          // Complex search components - you can use either these structured objects OR the individual parameters above
          buildingCriteria: {
            type: "object",
            description: "Building characteristics criteria for complex search",
            properties: {
              yearBuilt: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              bedroomCount: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              bathroomCount: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              livingAreaSquareFeet: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              totalBuildingAreaSquareFeet: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              }
            }
          },
          
          saleCriteria: {
            type: "object",
            description: "Sale history criteria for complex search",
            properties: {
              lastSalePrice: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              lastSaleDate: {
                type: "object",
                properties: {
                  minDate: { type: "string", format: "date" },
                  maxDate: { type: "string", format: "date" }
                }
              }
            }
          },
          
          ownerCriteria: {
            type: "object",
            description: "Owner information criteria for complex search",
            properties: {
              ownerStatusType: {
                type: "object",
                properties: {
                  equals: { 
                    type: "string",
                    enum: ["Individual", "Company Owned"]
                  }
                }
              },
              lengthOfResidenceYears: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              }
            }
          },
          
          foreclosureCriteria: {
            type: "object",
            description: "Foreclosure criteria for complex search",
            properties: {
              recordingDate: {
                type: "object",
                properties: {
                  minDate: { type: "string", format: "date" },
                  maxDate: { type: "string", format: "date" }
                }
              },
              auctionDate: {
                type: "object",
                properties: {
                  minDate: { type: "string", format: "date" },
                  maxDate: { type: "string", format: "date" }
                }
              }
            }
          },
          
          mlsCriteria: {
            type: "object",
            description: "MLS criteria for complex search",
            properties: {
              daysOnMarket: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              listingPrice: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              status: {
                type: "object",
                properties: {
                  inList: { 
                    type: "array",
                    items: { type: "string" }
                  },
                  equals: { type: "string" }
                }
              }
            }
          },
          
          openLienCriteria: {
            type: "object",
            description: "Open lien criteria for complex search",
            properties: {
              firstLoanType: {
                type: "object",
                properties: {
                  inList: { 
                    type: "array",
                    items: { type: "string" }
                  },
                  equals: { type: "string" }
                }
              },
              firstLoanInterestRate: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              }
            }
          },
          
          valuationCriteria: {
            type: "object",
            description: "Valuation criteria for complex search",
            properties: {
              equityPercent: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              }
            }
          },
          
          lotCriteria: {
            type: "object",
            description: "Lot criteria for complex search",
            properties: {
              lotSizeAcres: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              },
              lotSizeSquareFeet: {
                type: "object",
                properties: {
                  min: { type: "number" },
                  max: { type: "number" }
                }
              }
            }
          },
          
          // Common search options
          options: {
            type: "object",
            description: "Additional options for the property lookup",
            properties: {
              recentMonths: {
                type: "number",
                description: "Number of months to look back for recently sold properties"
              },
              radius: {
                type: "number",
                description: "Radius in miles for property search"
              },
              minPrice: {
                type: "number",
                description: "Minimum price for property search"
              },
              maxPrice: {
                type: "number",
                description: "Maximum price for property search"
              },
              minBedrooms: {
                type: "number",
                description: "Minimum number of bedrooms"
              },
              maxBedrooms: {
                type: "number",
                description: "Maximum number of bedrooms"
              },
              minBathrooms: {
                type: "number",
                description: "Minimum number of bathrooms"
              },
              maxBathrooms: {
                type: "number",
                description: "Maximum number of bathrooms"
              },
              propertyType: {
                type: "string",
                description: "Type of property (e.g., 'Single Family', 'Condo')"
              },
              skip: {
                type: "number",
                description: "Number of results to skip (for pagination)",
                default: 0
              },
              take: {
                type: "number",
                description: "Number of results to return (page size)",
                default: 10
              },
              sort: {
                type: "object",
                description: "Sorting options",
                properties: {
                  field: { 
                    type: "string",
                    description: "Field to sort by (e.g., 'price', 'yearBuilt')"
                  },
                  order: { 
                    type: "string", 
                    enum: ["asc", "desc"],
                    description: "Sort order (ascending or descending)"
                  }
                }
              }
            }
          }
        },
        required: ["action"]
      }
    }
  };
  
  /**
   * Get all available tools
   * @returns Array of all tool definitions
   */
  export const getAllTools = () => [
    UI_CONTROL_TOOL,
    DOCUMENT_TOOL,
    PROPERTY_DATA_TOOL
  ];
  
  /**
   * Get property-related tools only
   * @returns Array of property-related tool definitions
   */
  export const getPropertyTools = () => [
    PROPERTY_DATA_TOOL
  ];
  
  /**
   * Get UI-related tools only
   * @returns Array of UI-related tool definitions 
   */
  export const getUITools = () => [
    UI_CONTROL_TOOL
  ];
  
  /**
   * Get document-related tools only
   * @returns Array of document-related tool definitions
   */
  export const getDocumentTools = () => [
    DOCUMENT_TOOL
  ];