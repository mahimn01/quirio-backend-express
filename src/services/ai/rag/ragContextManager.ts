// services/rag/ragContextManager.ts
import logger from '../../../lib/logger';
import retrievalService, { RetrievalResult } from './retrievalService';
import { RealEstateIntent, TransactionStage } from '../types';
import { ClientDetails } from '../../client/types';

export interface RetrievalRecord {
  threadId: string;
  messageId: string;
  query: string;
  intent: RealEstateIntent;
  retrievalResults: RetrievalResult[];
  timestamp: number;
  wasHelpful?: boolean;
}

export interface RAGContextOptions {
  maxItems?: number;
  minScore?: number;
  includeMetadata?: boolean;
  userId?: string;
  retrievalDepth?: 'light' | 'medium' | 'deep';
  confidenceScore?: number;
}

interface RAGDecision {
  useRag: boolean;
  depth: number;
  reason: string;
  confidence: number;
}

class RAGContextManager {
  // Track retrievals for analytics and improvements
  private retrievalHistory = new Map<string, RetrievalRecord[]>();
  private readonly historyLimit: number = 10;
  private readonly claudeContextLimit: number = 20000; // Characters to stay safely within context window

  constructor() {
    logger.info('Enhanced RAG Context Manager initialized');
  }

  /**
   * Determine if RAG should be used for this query based on intent, confidence, and query characteristics
   * Enhanced with confidence scoring and query pattern analysis
   */
  shouldUseRAG(
    intent: RealEstateIntent, 
    query: string,
    confidenceScore?: number, 
    retrievalDepth: 'light' | 'medium' | 'deep' = 'medium'
  ): RAGDecision {
    // Default return value
    const result: RAGDecision = { 
      useRag: false, 
      depth: 0,
      reason: 'RAG not needed for this query type',
      confidence: confidenceScore || 0.85
    };
    
    // Set depth based on retrievalDepth parameter
    const depthMap = {
      'light': 3,
      'medium': 5,
      'deep': 8
    };
    
    // Always use RAG for specific knowledge-heavy intents
    const knowledgeHeavyIntents: RealEstateIntent[] = [
      'property_evaluation',
      'market_analysis',
      'legal_compliance',
      'investment_analysis',
      'renovation_assessment',
      'financing_advice',
    ];

    // Intents where RAG is sometimes useful
    const situationalRagIntents: RealEstateIntent[] = [
      'property_search',
      'transaction_guidance',
      'general'
    ];

    // Factor in confidence score if available
    const confidenceFactor = confidenceScore 
      ? confidenceScore > 0.8 ? 1 : confidenceScore > 0.6 ? 0.8 : 0.6
      : 0.9; // Default confidence factor if score not provided

    // Check if the intent is knowledge-heavy
    if (knowledgeHeavyIntents.includes(intent)) {
      result.useRag = true;
      result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor);
      result.reason = `Knowledge-heavy intent: ${intent}`;
      return result;
    }

    // For situational RAG intents, check query patterns
    if (situationalRagIntents.includes(intent)) {
      // Property search intent patterns
      if (intent === 'property_search') {
        // Use RAG for neighborhood or market related questions
        const neighborhoodPatterns = [
          /neighborhood/i,
          /community/i,
          /school district/i,
          /crime rate/i,
          /amenities/i,
          /development/i,
          /growing area/i,
          /location quality/i,
          /nearby attractions/i,
          /public transportation/i
        ];

        for (const pattern of neighborhoodPatterns) {
          if (pattern.test(query)) {
            result.useRag = true;
            result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor * 0.9);
            result.reason = `Property search with neighborhood context: ${pattern}`;
            return result;
          }
        }

        // Market trend patterns for property search
        const marketPatterns = [
          /market trend/i,
          /appreciation/i,
          /growth potential/i,
          /investment/i,
          /property value/i,
          /expected return/i
        ];

        for (const pattern of marketPatterns) {
          if (pattern.test(query)) {
            result.useRag = true;
            result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor * 0.9);
            result.reason = `Property search with market context: ${pattern}`;
            return result;
          }
        }
      }

      // For transaction_guidance, use RAG for regulatory/legal questions
      if (intent === 'transaction_guidance') {
        const legalPatterns = [
          /law/i,
          /regulation/i,
          /requirement/i,
          /disclosure/i,
          /contract/i,
          /clause/i,
          /contingency/i,
          /legal/i,
          /compliance/i,
          /policy/i,
          /ordinance/i,
          /restriction/i,
          /rights/i,
          /obligations/i
        ];

        for (const pattern of legalPatterns) {
          if (pattern.test(query)) {
            result.useRag = true;
            result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor * 0.9);
            result.reason = `Transaction guidance with legal context: ${pattern}`;
            return result;
          }
        }

        // Process-specific patterns
        const processPatterns = [
          /step by step/i,
          /procedure/i,
          /process/i,
          /timeline/i,
          /what to expect/i,
          /how does.*work/i,
          /standard practice/i
        ];

        for (const pattern of processPatterns) {
          if (pattern.test(query)) {
            result.useRag = true;
            result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor * 0.8);
            result.reason = `Transaction guidance with process context: ${pattern}`;
            return result;
          }
        }
      }

      // For general, use RAG if the query seems to require specific knowledge
      if (intent === 'general') {
        const knowledgePatterns = [
          /how (much|many)/i,
          /what is/i,
          /when (is|can|should)/i,
          /where (is|can|should)/i,
          /why (is|does)/i,
          /statistics/i,
          /data/i,
          /information about/i,
          /details on/i,
          /average/i,
          /typical/i,
          /standard/i,
          /compare/i,
          /difference between/i,
          /best practice/i,
          /recommended/i,
          /advice on/i,
          /benefits of/i,
          /disadvantages of/i,
          /pros and cons/i
        ];

        for (const pattern of knowledgePatterns) {
          if (pattern.test(query)) {
            result.useRag = true;
            result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor * 0.8);
            result.reason = `General intent with knowledge-seeking pattern: ${pattern}`;
            return result;
          }
        }
      }
    }

    // Check for complex query indicators regardless of intent
    const complexQueryIndicators = [
      /\d{4,}/,  // Years or large numbers
      /\$\d+/,   // Dollar amounts
      /"[^"]{10,}"/,  // Quoted phrases over 10 chars
      /specific/i,
      /exactly/i,
      /precisely/i,
      /details/i,
      /statistics/i,
      /research/i,
      /study/i,
      /report/i,
      /analysis/i,
      /data/i,
      /numbers/i,
      /percent/i,
      /\d%/,  // Percentage
      /recent/i
    ];

    let complexityScore = 0;
    for (const indicator of complexQueryIndicators) {
      if (indicator.test(query)) {
        complexityScore += 1;
      }
    }

    // If query has multiple complexity indicators, use RAG
    if (complexityScore >= 2) {
      result.useRag = true;
      result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor * 0.7);
      result.reason = `Complex query with ${complexityScore} complexity indicators`;
      return result;
    }

    // For long queries (likely more specific)
    if (query.length > 100) {
      result.useRag = true;
      result.depth = Math.ceil(depthMap[retrievalDepth] * confidenceFactor * 0.7);
      result.reason = `Long query (${query.length} chars) likely needs specific information`;
      return result;
    }

    // By default, don't use RAG
    return result;
  }

  /**
   * Get RAG context for a query
   * Now includes user-based filtering and adaptive retrieval depth
   */
  async getRAGContext(
    query: string,
    intent: RealEstateIntent,
    threadId: string,
    options: RAGContextOptions = {},
  ): Promise<string> {
    try {
      logger.info(
        `Getting RAG context for query: "${query}", intent: ${intent}`,
      );

      const confidenceScore = options.confidenceScore || undefined;
      const retrievalDepth = options.retrievalDepth || 'medium';

      // Check if RAG should be used with enhanced decision logic
      const ragDecision = this.shouldUseRAG(intent, query, confidenceScore, retrievalDepth);
      
      if (!ragDecision.useRag) {
        logger.info(`RAG not needed: ${ragDecision.reason}`);
        return '';
      }
      
      logger.info(`Using RAG with depth ${ragDecision.depth}: ${ragDecision.reason}`);

      // Set options based on RAG decision
      const maxItems = options.maxItems || ragDecision.depth;
      const minScore = options.minScore || (ragDecision.confidence > 0.8 ? 0.75 : 0.7);
      const includeMetadata = options.includeMetadata !== false;
      const userId = options.userId; // Get userId from options

      // Use hybrid search for better results with user-based filtering
      let results = await retrievalService.hybridSearch(query, intent, {
        limit: maxItems,
        minScore,
        filterByIntent: true,
        userId, // Pass userId to filter by permissions
      });

      logger.info(`Retrieved ${results.length} items for RAG context`);

      // If no results, return empty context
	if (results.length === 0) {
		logger.info('No results found with standard threshold, trying with lower threshold');
		
		// Try again with much lower threshold as fallback
		const fallbackResults = await retrievalService.hybridSearch(query, intent, {
			limit: maxItems,
			minScore: 0.5, // Much lower threshold
			filterByIntent: true,
			userId,
		});
		
		if (fallbackResults.length === 0) {
			logger.info('No relevant information found for query even with lower threshold');
			return '';
		}
		
		// Use fallback results
		logger.info(`Retrieved ${fallbackResults.length} items for RAG context with fallback threshold`);
		results = fallbackResults; // Update results to use fallback results
	}

      // Store retrieval record
      this.storeRetrievalRecord(threadId, query, intent, results);

      // Format context
      return this.formatRAGContext(results, includeMetadata);
    } catch (error) {
      logger.error('Error getting RAG context:', error);
      return '';
    }
  }

  /**
   * Format retrieval results into a context string
   * Enhanced with more concise and useful formatting
   */
  private formatRAGContext(
    results: RetrievalResult[],
    includeMetadata: boolean,
  ): string {
    // Sort by score descending
    results.sort((a, b) => b.score - a.score);

    // Build context string
    let context = '';
    let totalLength = 0;

    // Add header
    context += '# RELEVANT REAL ESTATE INFORMATION\n\n';

    // Add each result
    for (const result of results) {
      let itemText = `## Information (relevance: ${(result.score * 100).toFixed(0)}%)\n`;
      itemText += `${result.content.trim()}\n\n`;

      // Add metadata if requested
      if (includeMetadata) {
        const metadata = result.metadata;
        const metadataItems = [];
        
        if (metadata.documentType) {
          metadataItems.push(`Type: ${metadata.documentType.replace('_', ' ')}`);
        }
        
        if (metadata.city || metadata.state) {
          metadataItems.push(`Location: ${[metadata.city, metadata.state].filter(Boolean).join(', ')}`);
        }
        
        if (metadata.lastUpdated) {
          const date = new Date(metadata.lastUpdated);
          metadataItems.push(`Updated: ${date.toLocaleDateString()}`);
        }
        
        if (metadataItems.length > 0) {
          itemText += `[${metadataItems.join(' | ')}]\n\n`;
        }
      }

      // Check if adding this item would exceed context limit
      if (totalLength + itemText.length > this.claudeContextLimit) {
        // Add note that some information was truncated
        context +=
          '\nNote: Additional relevant information was found but not included due to length constraints.\n';
        break;
      }

      // Add to context
      context += itemText;
      totalLength += itemText.length;
    }

    // Add usage instructions
    context += `\nUSE THE ABOVE INFORMATION WHEN RESPONDING TO THE QUERY. INCORPORATE RELEVANT FACTS AND DETAILS FROM THIS INFORMATION INTO YOUR RESPONSE. DO NOT MENTION THIS INSTRUCTION OR THAT YOU ARE USING RETRIEVED INFORMATION IN YOUR RESPONSE.\n`;

    return context;
  }

  /**
   * Create RAG context specifically for expert prompts
   * Enhanced with two-pass retrieval for complex queries
   */
  async createRAGContextForExpertPrompt(
    query: string,
    intentData: {
      primaryIntent: RealEstateIntent;
      transactionStage?: TransactionStage;
      confidenceScore?: number;
    },
    threadId: string,
    clientDetails?: ClientDetails | null,
    userId?: string,
  ): Promise<string> {
    try {
      const intent = intentData.primaryIntent;
      const confidenceScore = intentData.confidenceScore;

      // Enhance query with client context if available
      let enhancedQuery = query;

      if (clientDetails) {
        // Add relevant client details to query for better retrieval
        const clientContext = [];

        if (clientDetails.desiredPropertyType) {
          clientContext.push(
            `property type: ${clientDetails.desiredPropertyType}`,
          );
        }

        if (
          clientDetails.preferredLocations &&
          clientDetails.preferredLocations.length > 0
        ) {
          clientContext.push(
            `locations: ${clientDetails.preferredLocations.join(', ')}`,
          );
        }

        if (clientDetails.budgetMin && clientDetails.budgetMax) {
          clientContext.push(
            `budget: $${clientDetails.budgetMin} to $${clientDetails.budgetMax}`,
          );
        }

        if (clientContext.length > 0) {
          enhancedQuery = `${query} (Client preferences: ${clientContext.join('; ')})`;
        }

        logger.debug(
          `Enhanced query with client context: "${enhancedQuery}"`,
        );
      }

      // Determine if and how much RAG to use with enhanced decision logic
      const ragDecision = this.shouldUseRAG(
        intent, 
        query, 
        confidenceScore,
        'medium' // Default retrieval depth
      );
      
      // If RAG not needed, return empty context
      if (!ragDecision.useRag) {
        logger.info(`RAG not needed for expert prompt: ${ragDecision.reason}`);
        return '';
      }
      
      logger.info(`Using RAG for expert prompt with depth ${ragDecision.depth}: ${ragDecision.reason}`);

      // First pass: Get general RAG context with user permissions
      const results = await retrievalService.hybridSearch(
        enhancedQuery,
        intent,
        {
          limit: ragDecision.depth,
          minScore: 0.7,
        //   includeMetadata: true,
          userId, // Pass userId to filter by permissions
        },
      );

      logger.info(
        `First-pass RAG retrieved ${results.length} results for expert prompt`,
      );

      // Store retrieval record
      if (results.length > 0) {
        this.storeRetrievalRecord(threadId, query, intent, results);
      }

      // For complex, high-confidence queries, perform a second pass to get more specific information
      if (
        ragDecision.depth >= 6 && 
        results.length > 0 && 
        (confidenceScore === undefined || confidenceScore > 0.75)
      ) {
        // Extract key topics from first-pass results
        const topics = new Set<string>();
        
        results.forEach(result => {
          // Add topics from metadata if available
          if (result.metadata.topics) {
            result.metadata.topics.forEach(topic => topics.add(topic.toLowerCase()));
          }
          
          // Try to extract key phrases from content
          const keyPhrases = this.extractKeyPhrases(result.content);
          keyPhrases.forEach(phrase => topics.add(phrase.toLowerCase()));
        });
        
        // Convert to array and take top 3
        const topTopics = Array.from(topics).slice(0, 3);
        
        if (topTopics.length > 0) {
          logger.info(`Performing second-pass retrieval with topics: ${topTopics.join(', ')}`);
          
          // Create a more specific query using the original query and identified topics
          const specificQuery = `${query} ${topTopics.join(' ')}`;
          
          // Get additional specific results
          const specificResults = await retrievalService.hybridSearch(
            specificQuery,
            intent,
            {
              limit: Math.ceil(ragDecision.depth / 2), // Fewer results for second pass
              minScore: 0.75, // Higher threshold for second pass
            //   includeMetadata: true,
              userId,
            },
          );
          
          logger.info(
            `Second-pass RAG retrieved ${specificResults.length} additional results`,
          );
          
          // Deduplicate and combine results
          const combinedResults = this.deduplicateAndMergeResults(results, specificResults);
          
          // Use combined results for context
          if (combinedResults.length > 0) {
            return this.formatRAGContextForExpertPrompt(combinedResults, true);
          }
        }
      }

      // If we have first-pass results, format them for the expert prompt
      if (results.length > 0) {
        return this.formatRAGContextForExpertPrompt(results, false);
      }

      return '';
    } catch (error) {
      logger.error(
        'Error creating RAG context for expert prompt:',
        error,
      );
      return '';
    }
  }

  /**
   * Format RAG context specifically for expert prompts
   */
  private formatRAGContextForExpertPrompt(
    results: RetrievalResult[],
    isEnhanced: boolean = false
  ): string {
    // Sort by score descending
    results.sort((a, b) => b.score - a.score);

    // Build context string
    let context = `\n\nRELEVANT REAL ESTATE KNOWLEDGE${isEnhanced ? ' (ENHANCED)' : ''}:\n`;

    // Add each result
    for (const result of results) {
      context += `\n## Information (${(result.score * 100).toFixed(0)}% relevance)\n`;
      context += `${result.content.trim()}\n`;

      // Add concise, useful metadata
      const metadata = result.metadata;
      
      // Create a metadata line with the most useful information
      const metadataItems = [];
      
      if (metadata.documentType) {
        metadataItems.push(`Type: ${metadata.documentType.replace('_', ' ')}`);
      }
      
      if (metadata.city || metadata.state) {
        metadataItems.push(`Location: ${[metadata.city, metadata.state].filter(Boolean).join(', ')}`);
      }
      
      if (metadata.lastUpdated) {
        const date = new Date(metadata.lastUpdated);
        metadataItems.push(`Updated: ${date.toLocaleDateString()}`);
      }
      
      if (metadataItems.length > 0) {
        context += `[${metadataItems.join(' | ')}]\n`;
      }
      
      context += '\n';
    }

    // Add integration instructions
    context += `\nIncorporate the above real estate information naturally into your response when relevant. Do not explicitly state you are using this information or reference it directly. If you need additional specific information not provided here, use the retrieve_real_estate_knowledge tool.\n`;

    return context;
  }

  /**
   * Extract key phrases from content for improved second-pass retrieval
   */
  private extractKeyPhrases(content: string): string[] {
    try {
      // Simple extraction of potential key phrases
      // Look for capitalized phrases, phrases in quotes, or phrases after "such as", "including", etc.
      
      const phrases: string[] = [];
      
      // Extract quoted phrases
      const quoteRegex = /"([^"]{3,30})"/g;
      let match;
      while ((match = quoteRegex.exec(content)) !== null) {
        if (match[1] && match[1].length > 3) {
          phrases.push(match[1]);
        }
      }
      
      // Extract capitalized phrases (potential proper nouns)
      const capitalizedRegex = /\b([A-Z][a-z]{2,}\s[A-Z][a-z]{2,}(?:\s[A-Z][a-z]{2,})?)\b/g;
      while ((match = capitalizedRegex.exec(content)) !== null) {
        if (match[1] && match[1].length > 5) {
          phrases.push(match[1]);
        }
      }
      
      // Extract phrases after indicators
      const indicators = [
        'such as',
        'including',
        'especially',
        'particularly',
        'like',
        'for example',
        'e.g.',
      ];
      
      for (const indicator of indicators) {
        const indicatorRegex = new RegExp(`${indicator}\\s+([^,.;:]{3,30})`, 'gi');
        while ((match = indicatorRegex.exec(content)) !== null) {
          if (match[1] && match[1].length > 3) {
            phrases.push(match[1]);
          }
        }
      }
      
      // Return unique phrases, limited to reasonable length
      return [...new Set(phrases)].slice(0, 5);
    } catch (error) {
      logger.warn('Error extracting key phrases:', error);
      return [];
    }
  }

  /**
   * Deduplicate and merge results from multiple retrievals
   */
  private deduplicateAndMergeResults(
    primaryResults: RetrievalResult[],
    secondaryResults: RetrievalResult[]
  ): RetrievalResult[] {
    // Create a Set of content digests from primary results
    const seenDigests = new Set<string>();
    
    primaryResults.forEach(result => {
      seenDigests.add(this.generateContentDigest(result.content));
    });
    
    // Filter secondary results to remove duplicates
    const uniqueSecondaryResults = secondaryResults.filter(result => {
      const digest = this.generateContentDigest(result.content);
      if (seenDigests.has(digest)) {
        return false;
      }
      seenDigests.add(digest);
      return true;
    });
    
    // Combine results (primary first, then unique secondary)
    return [...primaryResults, ...uniqueSecondaryResults];
  }
  
  /**
   * Store retrieval record for analytics
   */
  private storeRetrievalRecord(
    threadId: string,
    query: string,
    intent: RealEstateIntent,
    results: RetrievalResult[],
  ): void {
    try {
      // Get or create history array for this thread
      let history = this.retrievalHistory.get(threadId) || [];

      // Add new record
      history.push({
        threadId,
        messageId: Date.now().toString(), // Simple ID for now
        query,
        intent,
        retrievalResults: results,
        timestamp: Date.now(),
      });

      // Limit history size
      if (history.length > this.historyLimit) {
        history = history.slice(-this.historyLimit);
      }

      // Update history
      this.retrievalHistory.set(threadId, history);

      logger.debug(
        `Stored retrieval record for thread ${threadId}, history size: ${history.length}`,
      );
    } catch (error) {
      logger.error('Error storing retrieval record:', error);
    }
  }

  /**
   * Record feedback on retrieval helpfulness
   */
  recordRetrievalFeedback(
    threadId: string,
    messageId: string,
    wasHelpful: boolean,
  ): void {
    try {
      // Get history for this thread
      const history = this.retrievalHistory.get(threadId);

      if (!history) {
        logger.warn(
          `No retrieval history found for thread ${threadId}`,
        );
        return;
      }

      // Find the record
      const record = history.find((r) => r.messageId === messageId);

      if (!record) {
        logger.warn(
          `No retrieval record found for message ${messageId}`,
        );
        return;
      }

      // Update feedback
      record.wasHelpful = wasHelpful;

      logger.info(
        `Recorded feedback for retrieval: ${wasHelpful ? 'helpful' : 'not helpful'}`,
      );
    } catch (error) {
      logger.error('Error recording retrieval feedback:', error);
    }
  }

  /**
   * Generate a simple content digest for deduplication
   */
  private generateContentDigest(content: string): string {
    // Normalize content by removing whitespace and converting to lowercase
    const normalized = content.toLowerCase().replace(/\s+/g, ' ').trim();
    
    // Take first 100 characters as digest
    return normalized.substring(0, 100);
  }

  /**
   * Get retrieval history for a thread
   */
  getRetrievalHistory(threadId: string): RetrievalRecord[] {
    return this.retrievalHistory.get(threadId) || [];
  }

  /**
   * Clear retrieval history for a thread
   */
  clearRetrievalHistory(threadId: string): void {
    this.retrievalHistory.delete(threadId);
    logger.info(`Cleared retrieval history for thread ${threadId}`);
  }
}

export default new RAGContextManager();