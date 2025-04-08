// services/rag/ragToolDefinition.ts

import logger from '../../../lib/logger';
import retrievalService from './retrievalService';
import { RealEstateIntent } from '../types';

/**
 * Define the enhanced retrieve_real_estate_knowledge tool for Claude
 * With improved guidance, contextual awareness, and more precise parameters
 */
export const retrieveRealEstateKnowledgeTool = {
  toolType: "knowledge", // Background knowledge tool
  function: {
    name: 'retrieve_real_estate_knowledge',
    description: 'Search for specific real estate information from the knowledge base to answer detailed questions accurately. Use this tool when you need precise information about properties, market data, regulations, or other real estate specifics that require factual support.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The specific information you need to retrieve. Be precise and detailed for best results. Focus on the exact information gap in your current knowledge that you need to fill.',
        },
        documentType: {
          type: 'string',
          enum: ['listing', 'market_report', 'legal', 'renovation', 'neighborhood', 'financing', 'general'],
          description: 'The type of document or information you need.',
        },
        topicFilters: {
          type: 'array',
          items: {
            type: 'string'
          },
          description: 'Filter by specific topics from the enhanced metadata (e.g., ["mortgage rates", "property taxes"])',
        },
        keywordFilters: {
          type: 'array',
          items: {
            type: 'string'
          },
          description: 'Filter by specific keywords from the enhanced metadata',
        },
        complexityLevel: {
          type: 'string',
          enum: ['basic', 'intermediate', 'advanced', 'technical', 'expert'],
          description: 'Filter content by complexity level for appropriate detail',
        },
        propertyFeatures: {
          type: 'array',
          items: {
            type: 'string'
          },
          description: 'Filter for content mentioning specific property features (e.g., ["pool", "hardwood floors"])',
        },
        location: {
          type: 'object',
          description: 'Geographic location parameters for the information.',
          properties: {
            city: {
              type: 'string',
              description: 'City name',
            },
            state: {
              type: 'string',
              description: 'State name or abbreviation',
            },
            zipCode: {
              type: 'string',
              description: 'ZIP code',
            },
          },
        },
        propertyParameters: {
          type: 'object',
          description: 'Property-specific parameters for filtering',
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
          type: 'boolean',
          description: 'Include document summaries in the response',
          default: true,
        },
        includeTopics: {
          type: 'boolean',
          description: 'Include document topics in the response',
          default: true,
        },
        maxResults: {
          type: 'integer',
          description: 'Maximum number of results to return (1-10)',
          default: 10,
        },
        searchContext: {
          type: 'string',
          description: 'Additional context about why you are making this search to help improve results',
        },
        precisenessLevel: {
          type: 'string',
          enum: ['high', 'medium', 'low'],
          description: 'How precise the search should be. Use "high" for exact information, "medium" for balanced results, "low" for broader context.',
          default: 'medium'
        }
      },
      required: ['query'],
    },
  },
};

/**
 * Handle the enhanced retrieve_real_estate_knowledge tool call
 * Improved with search context awareness and better error handling
 */
export async function handleRetrieveRealEstateKnowledgeTool(
  params: any,
  userId?: string
): Promise<string> {
  try {
    logger.info(`Handling enhanced retrieve_real_estate_knowledge tool call: ${JSON.stringify(params)}`);
    
    // Extract parameters
    const {
      query,
      documentType = 'general',
      topicFilters = [],
      keywordFilters = [],
      complexityLevel,
      propertyFeatures = [],
      location = {},
      propertyParameters = {},
      includeSummary = true,
      includeTopics = true,
      maxResults = 10,
      searchContext = '',
      precisenessLevel = 'medium'
    } = params;
    
    // Validate query
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return JSON.stringify({
        success: false,
        error: 'Query is required and must be a non-empty string',
      });
    }

    // Log detailed information about the tool call
    logger.info(`Real estate knowledge query: "${query}"`);
    logger.info(`Document type: ${documentType}`);
    logger.info(`Search context: ${searchContext || '[none provided]'}`);
    logger.info(`Requested preciseness: ${precisenessLevel}`);
    
    // Map document type to intent
    let intent: RealEstateIntent;
    switch (documentType) {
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
    
    // Set minimum score based on preciseness level
    let minScore = 0.7; // Default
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
    
    // Prepare enhanced filter parameters
    const filterParams = {
      ...location,
      ...propertyParameters,
      keywords: keywordFilters,
      topics: topicFilters,
      complexityLevel: complexityLevel,
      propertyFeatures: propertyFeatures,
    };
    
    logger.debug(`Using filter parameters: ${JSON.stringify(filterParams)}`);
    
    // Retrieve information with enhanced metadata filtering
    const results = await retrievalService.hybridSearch(query, intent, {
      limit: Math.min(10, Math.max(1, maxResults)),
      filterParams,
      rerank: true,
      minScore,
      userId,
      // searchContext
    });
    
    logger.info(`Retrieved ${results.length} results for query: "${query}"`);
    
    // Format results with enhanced metadata
    if (results.length === 0) {
      // No results found - provide helpful response
      return JSON.stringify({
        success: true,
        results: [],
        message: `No relevant information found for your query about ${documentType.replace('_', ' ')}`,
        suggestions: [
          "Try broadening your search by using fewer specific terms",
          "Try a related topic that might contain the information you need",
          "Consider using more general real estate terminology"
        ]
      });
    }
    
    const formattedResults = results.map((result) => {
      // Base result object with enhanced structure
      const formattedResult: any = {
        content: result.content,
        relevance: Math.round(result.score * 100) / 100,
        metadata: {
          documentType: result.metadata.documentType,
          location: [result.metadata.city, result.metadata.state].filter(Boolean).join(', ') || undefined,
          lastUpdated: result.metadata.lastUpdated,
        }
      };
      
      // Add enhanced metadata if available
      if (includeSummary && result.metadata.summary) {
        formattedResult.metadata.summary = result.metadata.summary;
      }
      
      if (includeTopics && result.metadata.topics && result.metadata.topics.length > 0) {
        formattedResult.metadata.topics = result.metadata.topics;
      }
      
      if (result.metadata.propertyFeatures && result.metadata.propertyFeatures.length > 0) {
        formattedResult.metadata.propertyFeatures = result.metadata.propertyFeatures;
      }
      
      if (result.metadata.sentimentAndTone) {
        formattedResult.metadata.sentiment = result.metadata.sentimentAndTone;
      }
      
      return formattedResult;
    });
    
    return JSON.stringify({
      success: true,
      results: formattedResults,
      message: `Found ${results.length} relevant information items with enhanced metadata`,
      searchMetadata: {
        query: query,
        documentType: documentType,
        precisenessLevel: precisenessLevel,
        totalMatches: results.length
      }
    });
  } catch (error) {
    logger.error('Error handling retrieve_real_estate_knowledge tool call:', error);
    
    // Detailed error handling with user-friendly message
    let errorMessage = 'An error occurred while retrieving information';
    let errorDetails = '';
    
    if (error instanceof Error) {
      errorDetails = error.message;
      
      // Check for specific error types
      if (error.message.includes('rate limit') || error.message.includes('timeout')) {
        errorMessage = 'The search service is currently experiencing high demand';
      } else if (error.message.includes('format') || error.message.includes('parse')) {
        errorMessage = 'There was an issue processing your search query format';
      } else if (error.message.includes('permission') || error.message.includes('access')) {
        errorMessage = 'There may be an issue with access permissions for this content';
      }
    }
    
    return JSON.stringify({
      success: false,
      error: errorMessage,
      errorDetails: errorDetails,
      message: 'Please try a different query or contact support if the issue persists',
    });
  }
}