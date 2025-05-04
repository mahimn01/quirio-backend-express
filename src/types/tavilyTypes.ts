/**
 * @file tavilyTypes.ts
 * TypeScript type definitions for Tavily API integration.
 * Defines interfaces for request parameters, response structures,
 * and internal handling of Tavily Search and Extract APIs.
 * 
 * --- VERSION: 2025-05-04 ---
 */

// ---------- Request Parameter Types ----------

/**
 * Parameters for Tavily Search API requests
 */
export interface TavilySearchParams {
    /** The search query string */
    query: string;
    
    /** Search depth level (basic: faster, less detailed; advanced: more thorough, slower) */
    search_depth?: 'basic' | 'advanced';
    
    /** Maximum number of search results to return (1-10) */
    max_results?: number;
    
    /** List of domains to specifically include in the search results */
    include_domains?: string[];
    
    /** List of domains to exclude from search results */
    exclude_domains?: string[];
    
    /** Whether to include Tavily's AI-generated answer in the response */
    include_answer?: boolean;
    
    /** Whether to include the raw content/text from the search results */
    include_raw_content?: boolean;
  }
  
  /**
   * Parameters for Tavily Extract API requests
   */
  export interface TavilyExtractParams {
    /** The extraction query string */
    query: string;
    
    /** Properties to extract with descriptions */
    extract_properties: Record<string, { description: string }>;
    
    /** Search depth level (basic: faster, less detailed; advanced: more thorough, slower) */
    search_depth?: 'basic' | 'advanced';
    
    /** List of domains to specifically include in the search results */
    include_domains?: string[];
    
    /** List of domains to exclude from search results */
    exclude_domains?: string[];
  }
  
  /**
   * Combined parameters for the tavily_web_search tool in Claude
   */
  export interface TavilyToolParams extends TavilySearchParams {
    /** Type of search to perform */
    search_type?: 'search' | 'extract';
    
    /** Properties to extract when search_type is 'extract' */
    extract_properties?: Record<string, { description: string }>;
  }
  
  // ---------- Response Structure Types ----------
  
  /**
   * Individual search result item from Tavily Search API
   */
  export interface TavilySearchResultItem {
    /** Title of the search result */
    title: string;
    
    /** URL of the search result */
    url: string;
    
    /** Snippet of content from the search result */
    content: string;
    
    /** Relevance score (0-1) */
    score: number;
    
    /** Optional full raw content of the search result */
    raw_content?: string;
    
    /** Optional published date of the content */
    published_date?: string;
    
    /** Optional author of the content */
    author?: string;
  }
  
  /**
   * Full response from Tavily Search API
   */
  export interface TavilySearchResponse {
    /** Unique ID for this search request */
    search_id: string;
    
    /** Array of search result items */
    results?: TavilySearchResultItem[];
    
    /** Optional AI-generated answer based on the search results */
    answer?: string;
    
    /** Metadata about the search request and response */
    metadata?: {
      /** Time taken to process the request in milliseconds */
      process_time_ms?: number;
      
      /** Total number of results found */
      total_results?: number;
    };
  }
  
  /**
   * Full response from Tavily Extract API
   */
  export interface TavilyExtractResponse {
    /** Unique ID for this extraction request */
    search_id: string;
    
    /** Extracted data mapped to the requested properties */
    results?: Record<string, any>;
    
    /** Source URLs used for the extraction */
    source_urls?: string[];
    
    /** Metadata about the extraction request and response */
    metadata?: {
      /** Time taken to process the request in milliseconds */
      process_time_ms?: number;
    };
  }
  
  // ---------- Error Types ----------
  
  /**
   * Structured error response for Tavily API errors
   */
  export interface TavilyErrorResponse {
    /** Error code */
    code?: string;
    
    /** Error message */
    message: string;
    
    /** HTTP status code */
    status?: number;
    
    /** Additional error details */
    details?: any;
  }
  
  // ---------- Internal Handler Types ----------
  
  /**
   * Successful search result structure for Claude
   */
  export interface TavilySearchSuccess {
    /** Indicates successful completion */
    success: true;
    
    /** Unique ID for this search request */
    search_id: string;
    
    /** The original search query */
    query: string;
    
    /** Type of search performed */
    search_type: 'search';
    
    /** Array of formatted search results */
    results: Array<{
      title: string;
      url: string;
      content: string;
      score: number;
      raw_content?: string;
    }>;
    
    /** Optional AI-generated answer */
    ai_answer?: string;
    
    /** ISO timestamp of when the search was performed */
    timestamp: string;
  }
  
  /**
   * Successful extraction result structure for Claude
   */
  export interface TavilyExtractSuccess {
    /** Indicates successful completion */
    success: true;
    
    /** Unique ID for this extraction request */
    search_id: string;
    
    /** The original extraction query */
    query: string;
    
    /** Type of search performed */
    search_type: 'extract';
    
    /** Extracted data mapped to the requested properties */
    extracted_data: Record<string, any>;
    
    /** Source information used for extraction */
    sources?: Array<{
      url: string;
      title: string;
    }>;
    
    /** ISO timestamp of when the extraction was performed */
    timestamp: string;
  }
  
  /**
   * Error result structure for Claude
   */
  export interface TavilyErrorResult {
    /** Indicates failure */
    success: false;
    
    /** Type of error that occurred */
    error_type: 'VALIDATION_ERROR' | 'AUTHENTICATION_ERROR' | 'RATE_LIMIT_ERROR' | 
                'TIMEOUT_ERROR' | 'NETWORK_ERROR' | 'GENERAL_ERROR';
    
    /** Brief error message */
    error: string;
    
    /** Detailed error information */
    error_details: string;
  }