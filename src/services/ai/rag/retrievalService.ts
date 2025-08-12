// services/rag/retrievalService.ts
import { OpenAI } from 'openai';
import logger from '../../../lib/logger';
import documentProcessingService from './documentProcessingService';
import vectorDatabaseService, {
	DocumentMetadata,
} from './vectorDatabaseService';
import { RealEstateIntent } from '../types';
import queryCache from './queryCache';

export interface RetrievalResult {
	content: string;
	metadata: DocumentMetadata;
	score: number;
}

export interface RetrievalOptions {
	limit?: number;
	filterByIntent?: boolean;
	filterParams?: any;
	rerank?: boolean;
	minScore?: number;
	userId?: string;
	includeMetadata?: boolean;
	searchContext?: string;
}

class RetrievalService {
	private openai: OpenAI;
	// Keyword extraction cache (query -> keywords) with TTL
	private keywordCache: Map<string, { keywords: string[]; ts: number }> = new Map<string, { keywords: string[]; ts: number }>();
	private keywordCacheTtlMs = 10 * 60 * 1000; // 10 minutes

	// Circuit breaker for Qdrant latency - EMERGENCY AGGRESSIVE SETTINGS
	private circuitBreakerOpenUntil = 0;
	private circuitBreakerThresholdMs = 1000; // >1s triggers breaker (more aggressive)
	private circuitBreakerCooldownMs = 10 * 1000; // 10s cooldown (shorter)
	private recentSlowCount = 0;
	private slowCountToTrip = 1; // single slow op trips immediately

	private isCircuitBreakerOpen(): boolean {
		return Date.now() < this.circuitBreakerOpenUntil;
	}

	private getCachedKeywords(query: string): string[] | null {
		const key = query.toLowerCase().trim();
		const entry = this.keywordCache.get(key);
		if (!entry) return null;
		if (Date.now() - entry.ts > this.keywordCacheTtlMs) {
			this.keywordCache.delete(key);
			return null;
		}
		return entry.keywords;
	}

	private setCachedKeywords(query: string, keywords: string[]): void {
		this.keywordCache.set(query.toLowerCase().trim(), { keywords, ts: Date.now() });
	}

	constructor() {
		try {
			const apiKey = process.env.OPENAI_API_KEY;
			if (!apiKey) {
				throw new Error(
					'OPENAI_API_KEY environment variable is required',
				);
			}

			this.openai = new OpenAI({ apiKey });
			logger.info('Enhanced Retrieval service initialized successfully');
		} catch (error) {
			logger.error('Error initializing retrieval service:', error);
			throw new Error('Failed to initialize retrieval service');
		}
	}

	/**
	 * Enhanced content retrieval with TREC form-specific scoring and precision improvements
	 */
	async retrieveRelevantContent(
		query: string,
		intent: RealEstateIntent,
		options: RetrievalOptions = {},
	): Promise<RetrievalResult[]> {
		try {
			const startTime = Date.now();
			// Timing checkpoints for granular latency diagnostics
			const timeMarks: Record<string, number> = { start: startTime };
			logger.info(`Retrieving content for query: "${query}", intent: ${intent}`);

			const limit = options.limit || 10;
			const rerank = options.rerank !== false;
			const filterByIntent = options.filterByIntent !== false;
			let minScore = options.minScore || 0.55;
			const userId = options.userId;

			// PERFORMANCE BOOST: Check cache first
			const cacheKey = { intent, limit, rerank, filterByIntent, minScore, filterParams: options.filterParams };
			const cachedResult = queryCache.get<RetrievalResult[]>(query, userId || 'anonymous', cacheKey);
			if (cachedResult) {
				const duration = Date.now() - startTime;
				logger.info(`Cache HIT: Retrieved ${cachedResult.length} results in ${duration}ms for query: "${query}"`);
				return cachedResult;
			}
			
			// Enhanced TREC form detection in query
			const isTrecFormQuery = this.detectTrecFormQuery(query);
			if (isTrecFormQuery) {
				logger.info('TREC form query detected, adjusting scoring parameters');
				minScore = Math.min(minScore, 0.45); // Lower threshold for TREC forms
			}
			// Generate embedding (time instrumentation)
			timeMarks.preEmbed = Date.now();
			const queryEmbedding = await documentProcessingService.generateQueryEmbeddings(query);
			timeMarks.postEmbed = Date.now();
			const filter = filterByIntent ? vectorDatabaseService.createFilter(intent, options.filterParams, userId) : null;

			// PERFORMANCE FIX: Reduce initial fetch to prevent massive queries
			const searchLimit = rerank ? Math.min(limit * 2, 20) : limit; // Reduced from 4x to 2x, max 20
			timeMarks.preVectorSearch = Date.now();
			const searchResults = await vectorDatabaseService.search(queryEmbedding, filter, searchLimit);
			// Circuit breaker evaluation
			const vectorDuration = timeMarks.postVectorSearch - timeMarks.preVectorSearch;
			if (vectorDuration > this.circuitBreakerThresholdMs) {
				this.recentSlowCount++;
				logger.warn(`Vector search slow (${vectorDuration}ms). Slow count=${this.recentSlowCount}`);
				if (this.recentSlowCount >= this.slowCountToTrip) {
					this.circuitBreakerOpenUntil = Date.now() + this.circuitBreakerCooldownMs;
					this.recentSlowCount = 0; // reset counter
					logger.error(`Circuit breaker TRIPPED. Degrading retrieval for ${this.circuitBreakerCooldownMs}ms`);
				}
			} else if (Date.now() > this.circuitBreakerOpenUntil && this.recentSlowCount > 0) {
				// Gradual recovery if fast
				this.recentSlowCount = Math.max(0, this.recentSlowCount - 1);
			}
			timeMarks.postVectorSearch = Date.now();
			logger.info(`Retrieved ${searchResults.length} initial results from DB (Limit: ${searchLimit})`);

			logger.info(
				`Retrieved ${searchResults.length} initial results for query (Limit: ${searchLimit})`,
			);

			// Map to identify the original document IDs from the vector IDs
			const resultsWithDocumentIds = searchResults.map((result) => {
				// Get original document ID from metadata if available
				const originalDocId =
					result.metadata.originalDocumentId ||
					result.metadata.documentId;
				return {
					...result,
					metadata: {
						...result.metadata,
						documentId: originalDocId, // Ensure we use the original document ID
					},
				};
			});

			let results: RetrievalResult[];
			const breakerOpen = this.isCircuitBreakerOpen();
			if (breakerOpen) {
				logger.warn('Circuit breaker open: forcing semantic-only path (no rerank)');
			}
			const shouldRerank = !breakerOpen && rerank && resultsWithDocumentIds.length > 1 && resultsWithDocumentIds.length <= 25; // Gate rerank for efficiency
			if (shouldRerank) {
				timeMarks.preRerank = Date.now();
				results = await this.rerankResults(query, resultsWithDocumentIds, options.searchContext);
				timeMarks.postRerank = Date.now();
				logger.info(`Reranked results. ${results.length} results after reranking. Best score: ${results[0]?.score ?? 'N/A'}`);
			} else {
				if (!rerank) logger.debug('Rerank disabled by options');
				if (resultsWithDocumentIds.length <= 1) logger.debug('Skipping rerank (<=1 result)');
				if (resultsWithDocumentIds.length > 25) logger.debug('Skipping rerank (too many candidates)');
				results = resultsWithDocumentIds.map(result => ({
					content: result.content,
					metadata: result.metadata,
					score: result.score,
				}));
				results.sort((a, b) => b.score - a.score);
			}

			// **MUCH MORE LENIENT ADAPTIVE SCORING**
			// **REVISED ADAPTIVE SCORING**
			let adaptiveMinScore = minScore; // Start with the base score (now defaults lower, e.g., 0.55 or 0.65)
			const initialResultCount = results.length;

			if (initialResultCount === 0) {
				// If absolutely nothing found, maybe the threshold was way too high
				adaptiveMinScore = Math.min(minScore, 0.40); // Allow very low scores if initial search failed
				logger.debug(`No initial results, setting adaptiveMinScore extremely low: ${adaptiveMinScore.toFixed(2)}`);
			} else if (initialResultCount < limit) {
				// If fewer results than desired limit found, be more lenient
				adaptiveMinScore = Math.max(minScore * 0.85, 0.40); // Allow lower scores (e.g., 0.55*0.85 ≈ 0.47)
				logger.debug(`Fewer than limit results (${initialResultCount}), setting adaptiveMinScore leniently: ${adaptiveMinScore.toFixed(2)}`);
			} else if (initialResultCount > limit * 2) {
				// If many results found, can afford to be slightly stricter than base
				adaptiveMinScore = Math.max(minScore, 0.50); // Slightly raise floor if abundant (e.g., min 0.50 even if base was lower)
				logger.debug(`Many results (${initialResultCount}), setting adaptiveMinScore slightly stricter: ${adaptiveMinScore.toFixed(2)}`);
			} else {
				// Otherwise, use the base minScore passed in or the default
				adaptiveMinScore = minScore;
				logger.debug(`Moderate results (${initialResultCount}), using base minScore: ${adaptiveMinScore.toFixed(2)}`);
			}

			// Ensure score is not negative just in case
			adaptiveMinScore = Math.max(0, adaptiveMinScore);

			const initiallyFilteredCount = results.length; // Results count *before* this filter
			results = results.filter(result => result.score >= adaptiveMinScore);

			// Apply limit *last*
			const finalResults = results.slice(0, limit);

			const duration = Date.now() - startTime;
			logger.info(`Retrieved ${finalResults.length} final results (filtered from ${initiallyFilteredCount}) in ${duration}ms with adaptive score >= ${adaptiveMinScore.toFixed(2)}`);

			// PERFORMANCE BOOST: Cache the results for future use
			if (finalResults.length > 0) {
				queryCache.set(query, userId || 'anonymous', finalResults, cacheKey);
			}

			// Detailed timing log
			const timingReport = {
				embeddingMs: (timeMarks.postEmbed - timeMarks.preEmbed) || 0,
				vectorSearchMs: (timeMarks.postVectorSearch - timeMarks.preVectorSearch) || 0,
				rerankMs: timeMarks.postRerank && timeMarks.preRerank ? (timeMarks.postRerank - timeMarks.preRerank) : 0,
				totalMs: Date.now() - startTime,
				phaseBreakdown: timeMarks,
				candidateCount: resultsWithDocumentIds.length,
				finalCount: finalResults.length,
				rerankApplied: !!timeMarks.postRerank,
			};
			logger.info(`Retrieval Timing: ${JSON.stringify(timingReport)}`);
			return finalResults;

		} catch (error) {
			logger.error('Error retrieving content:', error);
			throw error;
		}
	}


	/**
	 * Enhanced reranking with TREC form prioritization and context awareness
	 */
	private async rerankResults(
		query: string,
		results:
			| RetrievalResult[]
			| {
				id: string;
				score: number;
				content: string;
				metadata: DocumentMetadata;
			}[],
		searchContext?: string,
	): Promise<RetrievalResult[]> {
		try {
			logger.info(
				`Reranking ${results.length} results for query: "${query}"`,
			);

			// If there are no results or only one result, no need to rerank
			if (results.length <= 1) {
				return results.map((r) => ({
					content: r.content,
					metadata: r.metadata,
					score: r.score,
				}));
			}

			// Detect if this is a TREC form query for specialized reranking
			const isTrecFormQuery = this.detectTrecFormQuery(query);
			
			// Enhanced prompt for reranking with TREC form awareness
			const prompt = `You are a specialized real estate information retrieval expert with deep knowledge of TREC forms and Texas real estate practices. Your task is to rank the relevance of passages to the given query.

Query: ${query}
${searchContext ? `\nSearch Context: ${searchContext}` : ''}
${isTrecFormQuery ? `\nIMPORTANT: This query is specifically asking for TREC forms or form content. Prioritize passages that contain actual TREC form content, specific form numbers, official form language, or complete form sections over general real estate information.` : ''}

Below are passages that may contain relevant information. For each passage, provide a relevance score from 0.0 to 1.0, where 1.0 is perfectly relevant and 0.0 is completely irrelevant.

RANKING CRITERIA:
${isTrecFormQuery ? `
- HIGHEST PRIORITY (0.8-1.0): Actual TREC form content, official form language, specific form numbers (like "TREC NO. 20-14"), complete form sections
- HIGH PRIORITY (0.6-0.8): Related TREC form information, form explanations, clause details
- MEDIUM PRIORITY (0.4-0.6): General real estate contract information that relates to TREC forms
- LOW PRIORITY (0.0-0.4): General real estate information not specifically related to forms` : `
- HIGHEST PRIORITY (0.8-1.0): Direct answers to the specific question asked
- HIGH PRIORITY (0.6-0.8): Highly relevant information that supports the query
- MEDIUM PRIORITY (0.4-0.6): Somewhat relevant background information
- LOW PRIORITY (0.0-0.4): Tangentially related or general information`}

${results
					.map(
						(r, i) => `PASSAGE ${i + 1}:
${r.content}
`,
					)
					.join('\n')}

For each passage, return a JSON object with a 'rankings' array in this format:
{
  "rankings": [
    {"passage": 1, "score": 0.0 to 1.0, "reasoning": "Brief explanation focusing on form relevance"},
    {"passage": 2, "score": 0.0 to 1.0, "reasoning": "Brief explanation focusing on form relevance"}
  ]
}`;

			// Call OpenAI for reranking
			const response = await this.openai.chat.completions.create({
				model: process.env.RERANK_MODEL || process.env.FAST_LLM_MODEL || 'gpt-5-nano',
				messages: [{ role: 'user', content: prompt }],
				temperature: 0.1,
				response_format: { type: 'json_object' },
			});

			const content = response.choices[0].message.content;
			if (!content) {
				logger.warn('Empty reranking response, using original scores');
				return results.map((r) => ({
					content: r.content,
					metadata: r.metadata,
					score: r.score,
				}));
			}

			// Parse the reranking results
			let rerankedScores;
			try {
				const parsed = JSON.parse(content);

				// Extract the rankings array from the parsed object
				// Check multiple possible property names that might contain the array
				rerankedScores = Array.isArray(parsed)
					? parsed
					: parsed.rankings || parsed.results || parsed.scores || [];

				// Validate that we found an array
				if (
					!Array.isArray(rerankedScores) ||
					rerankedScores.length === 0
				) {
					logger.warn(
						'Response did not contain a valid rankings array, using original scores',
					);
					logger.debug(`Parsed content: ${JSON.stringify(parsed)}`);
					return results.map((r) => ({
						content: r.content,
						metadata: r.metadata,
						score: r.score,
					}));
				}

				logger.debug(
					`Parsed reranking scores: ${JSON.stringify(rerankedScores)}`,
				);
			} catch (e) {
				logger.error('Error parsing reranking response:', e);
				logger.error('Response content:', content);
				return results.map((r) => ({
					content: r.content,
					metadata: r.metadata,
					score: r.score,
				}));
			}

			// Map the reranked scores back to the original results
			const rerankedResults = rerankedScores.map((score: any) => {
				// Ensure passage number is valid
				const passageIndex = (score.passage || 0) - 1;

				// Guard against invalid passage numbers
				if (passageIndex < 0 || passageIndex >= results.length) {
					logger.warn(
						`Invalid passage number: ${score.passage}, valid range is 1-${results.length}`,
					);
					return {
						content: 'Invalid passage reference',
						metadata: {} as DocumentMetadata,
						score: 0,
						reasoning: 'Error: Invalid passage reference',
					};
				}

				const originalResult = results[passageIndex];
				return {
					content: originalResult.content,
					metadata: originalResult.metadata,
					score: typeof score.score === 'number' ? score.score : 0,
					reasoning: score.reasoning || 'No reasoning provided',
				};
			});

			// Add check for empty rerankedResults
			if (rerankedResults.length === 0 && results.length > 0) {
				logger.warn(
					'Reranking returned no valid results, using original scores',
				);
				return results.map((r) => ({
					content: r.content,
					metadata: r.metadata,
					score: Math.max(r.score, 0.6), // Ensure a minimum score
				}));
			}

			// Filter out any invalid results
			const validResults = rerankedResults.filter((r) => r.score > 0);

			// If all results were filtered out, return original results
			if (validResults.length === 0) {
				logger.warn(
					'No valid reranked results, falling back to original results',
				);
				return results.map((r) => ({
					content: r.content,
					metadata: r.metadata,
					score: r.score,
				}));
			}

			// Sort by score in descending order
			validResults.sort(
				(a: { score: number }, b: { score: number }) =>
					b.score - a.score,
			);

			logger.info(
				`Reranking complete, top score: ${validResults[0]?.score}`,
			);

			return validResults;
		} catch (error) {
			logger.error('Error reranking results:', error);
			// Return original results if reranking fails
			return results.map((r) => ({
				content: r.content,
				metadata: r.metadata,
				score: r.score,
			}));
		}
	}

	/**
	 * Enhanced hybrid search with TREC form-specific multi-tier retrieval strategy
	 */
	async hybridSearch(
		query: string,
		intent: RealEstateIntent,
		options: RetrievalOptions = {},
	): Promise<RetrievalResult[]> {
		const startTime = Date.now();
		const marks: Record<string, number> = { start: startTime };
		try {
			logger.info(`Performing enhanced hybrid search for query: "${query}", intent: ${intent}`);
			
			// PERFORMANCE BOOST: Check cache for hybrid search
			const hybridCacheKey = { 
				type: 'hybrid', 
				intent, 
				limit: options.limit || 10, 
				minScore: options.minScore || 0.50,
				filterParams: options.filterParams 
			};
			const cachedHybridResult = queryCache.get<RetrievalResult[]>(query, options.userId || 'anonymous', hybridCacheKey);
			if (cachedHybridResult) {
				const duration = Date.now() - startTime;
				logger.info(`Hybrid Cache HIT: Retrieved ${cachedHybridResult.length} results in ${duration}ms for query: "${query}"`);
				return cachedHybridResult;
			}
			const limit = options.limit || 10;
			const userId = options.userId;
			let baseMinScore = options.minScore || 0.50;
			
			// Enhanced TREC form detection and multi-tier search strategy
			const isTrecFormQuery = this.detectTrecFormQuery(query);
			if (isTrecFormQuery) {
				logger.info('TREC form query detected - implementing multi-tier search strategy');
				baseMinScore = Math.min(baseMinScore, 0.40); // Even lower threshold for TREC forms
				
				// First try exact TREC form matching
				const exactFormResults = await this.performExactTrecFormSearch(query, intent, options);
				if (exactFormResults.length > 0) {
					logger.info(`Found ${exactFormResults.length} exact TREC form matches`);
					return exactFormResults;
				}
			}

			// --- Step 1: Semantic Search ---
			marks.preSemantic = Date.now();
			const semanticResults = await this.retrieveRelevantContent(query, intent, {
				...options,
				limit: Math.min(limit * 2, 15), // PERFORMANCE FIX: Reduced and capped at 15
				rerank: false, // Don't rerank semantic search *yet*
				minScore: baseMinScore, // Use the relaxed base score for initial fetch
				userId,
				searchContext: `Semantic search phase for query: ${query}`, // Add context
			});
			marks.postSemantic = Date.now();
			logger.info(`Hybrid: Semantic search returned ${semanticResults.length} results`);

			// --- Step 2: Optimized Keyword Search (Single Filter-Based Search) ---
			const keywords = await this.extractKeywords(query);
			logger.info(`Hybrid: Extracted keywords: ${keywords.join(', ')}`);

			let keywordResults: RetrievalResult[] = [];
			if (keywords.length > 0) {
				marks.preKeyword = Date.now();
				try {
					// Create a filter to match ANY of the keywords in the content
					// This requires 'content' to be indexed as 'text' in Qdrant
					const keywordFilter = {
						should: keywords.slice(0, 5).map((keyword: string) => ({ // Limit to top 5 keywords for performance
							key: 'content',
							match: { text: keyword } // Use Qdrant's text matching
						})),
						// Optionally add min_should: 1 if supported and desired
					};

					// Add user permission filter as well to the keyword filter
					let finalKeywordFilter: any = keywordFilter;
					if (userId) {
						const permissionsCondition: any = {
							should: [
								{ key: 'metadata.isSystemDocument', match: { value: true } },
								{ key: 'metadata.accessPermissions.read', match: { any: [userId] } },
								{ key: 'metadata.realtorId', match: { value: userId } },
							],
						};
						finalKeywordFilter = {
							must: [permissionsCondition, keywordFilter] // Combine permission MUST with keyword SHOULD
						};
					}

					logger.debug(`Hybrid: Constructed keyword filter: ${JSON.stringify(finalKeywordFilter)}`);

					// Use a specialized search method in vector DB service for filter-only search
					// We pass 'null' for queryVector to indicate filter-only search
					keywordResults = await vectorDatabaseService.filterSearch(
						finalKeywordFilter,
						Math.min(limit, 10), // PERFORMANCE FIX: Cap keyword search at 10 results
						(options.minScore || 0.60) * 0.80 // Use a potentially lower threshold for pure keyword matches
					);
					logger.info(`Hybrid: Optimized keyword filter search returned ${keywordResults.length} results`);

				} catch (kwError) {
					logger.error(`Hybrid: Error during optimized keyword search:`, kwError);
					// Continue without keyword results if this step fails
				}
				marks.postKeyword = Date.now();
			}

			// --- Step 3: Merge & Deduplicate ---
			const allResults = [...semanticResults, ...keywordResults];
			const uniqueResults = this.deduplicateResults(allResults); // Use content digest deduplication
			logger.info(`Hybrid: Combined ${allResults.length} results into ${uniqueResults.length} unique results`);

			// --- Step 4: Rerank Combined Results ---
			let finalResults: RetrievalResult[];
			if (options.rerank !== false && uniqueResults.length > 1 && uniqueResults.length <= 30) {
				marks.preRerank = Date.now();
				// Create temporary IDs for reranking if results don't have them
				const resultsToRerank = uniqueResults.map((r, i) => ({
					...r,
					id: r.metadata?.documentId || `temp-${i}` // Use doc ID or temp ID
				}));
				finalResults = await this.rerankResults(query, resultsToRerank, options.searchContext);
				marks.postRerank = Date.now();
				logger.info(`Hybrid: Reranked combined results. ${finalResults.length} results remain. Best score: ${finalResults[0]?.score ?? 'N/A'}`);
			} else {
				// If not reranking combined, just sort unique results by original score
				finalResults = uniqueResults;
				finalResults.sort((a, b) => (b.score || 0) - (a.score || 0)); // Handle potentially missing scores
			}

			// --- Step 5: Apply Final Filtering and Limit ---
			// const finalMinScore = options.minScore || 0.65; // <-- Original value causing issues
			// const finalMinScore = 0.50; // Previous suggestion, still too high based on logs
			const finalMinScore = 0.30; // <-- NEW VERY LENIENT value after reranking
			logger.info(`Hybrid: Applying final minimum score post-reranking/sorting: ${finalMinScore.toFixed(2)}`); // Log the score being used

			const countBeforeFinalFilter = finalResults.length; // Log count before filter
			finalResults = finalResults.filter(r => r.score >= finalMinScore);
			logger.info(`Hybrid: Kept ${finalResults.length} results out of ${countBeforeFinalFilter} after applying finalMinScore >= ${finalMinScore.toFixed(2)}`);

			// Apply limit AFTER filtering
			finalResults = finalResults.slice(0, limit);

			const duration = Date.now() - startTime;
			logger.info(`Hybrid search completed in ${duration}ms, returning ${finalResults.length} final results (Limit: ${limit}, Final Min Score Used: ${finalMinScore})`); // Log actual final count
			
			// PERFORMANCE BOOST: Cache hybrid search results
			if (finalResults.length > 0) {
				queryCache.set(query, options.userId || 'anonymous', finalResults, hybridCacheKey);
			}
			marks.end = Date.now();
			logger.info(`Hybrid Timing: ${JSON.stringify({
				semanticMs: marks.postSemantic && marks.preSemantic ? marks.postSemantic - marks.preSemantic : 0,
				keywordMs: marks.postKeyword && marks.preKeyword ? marks.postKeyword - marks.preKeyword : 0,
				rerankMs: marks.postRerank && marks.preRerank ? marks.postRerank - marks.preRerank : 0,
				totalMs: marks.end - marks.start,
				counts: { semantic: semanticResults.length, keyword: keywordResults.length, final: finalResults.length }
			})}`);
			return finalResults;

		} catch (error) {
			logger.error('Error in hybrid search:', error);
			logger.warn('Falling back to standard semantic search due to hybrid search error.');
			// Fallback logic: just perform the standard semantic search
			return this.retrieveRelevantContent(query, intent, { ...options, rerank: true }); // Ensure fallback uses reranking
		}
	}


	/**
	 * Extract important keywords from a query
	 * Enhanced with fallback and error handling
	 */
	private async extractKeywords(query: string): Promise<string[]> {
		try {
			logger.debug(`Extracting keywords from: "${query}"`);
			// Cache check
			const existing = this.getCachedKeywords(query);
			if (existing) {
				logger.debug('Keyword cache HIT');
				return existing;
			}

			// Use OpenAI to extract keywords
			const prompt = `Extract the 3-5 most important real estate related keywords from this query. Return ONLY a JSON object with a "keywords" array containing strings. No explanation.

Query: ${query}`;

			const response = await this.openai.chat.completions.create({
				model: process.env.KEYWORD_MODEL || process.env.FAST_LLM_MODEL || 'gpt-5-nano',
				messages: [{ role: 'user', content: prompt }],
				temperature: 0.1,
				response_format: { type: 'json_object' },
			});

			const content = response.choices[0].message.content;
			if (!content) {
				logger.warn('Empty keyword extraction response');
				return this.extractKeywordsSimple(query);
			}

			// Parse the keywords
			try {
				const parsed = JSON.parse(content);
				const keywords = parsed.keywords || [];

				if (!Array.isArray(keywords) || keywords.length === 0) {
					logger.warn('Invalid keywords format or empty array');
					return this.extractKeywordsSimple(query);
				}

				logger.debug(`Extracted keywords: ${keywords.join(', ')}`);
				this.setCachedKeywords(query, keywords);
				return keywords;
			} catch (e) {
				logger.error('Error parsing keyword extraction response:', e);
				const simple = this.extractKeywordsSimple(query);
				this.setCachedKeywords(query, simple);
				return simple;
			}
		} catch (error) {
			logger.error('Error extracting keywords:', error);
			const simple = this.extractKeywordsSimple(query);
			this.setCachedKeywords(query, simple);
			return simple;
		}
	}

	/**
	 * Simple keyword extraction fallback using regex
	 * Enhanced with real estate specific logic
	 */
	private extractKeywordsSimple(query: string): string[] {
		// Remove stop words and extract potential keywords
		const stopWords = new Set([
			'a',
			'an',
			'the',
			'and',
			'or',
			'but',
			'is',
			'are',
			'was',
			'were',
			'has',
			'have',
			'had',
			'can',
			'could',
			'will',
			'would',
			'should',
			'do',
			'does',
			'did',
			'to',
			'for',
			'with',
			'about',
			'against',
			'between',
			'into',
			'through',
			'during',
			'before',
			'after',
			'above',
			'below',
			'from',
			'up',
			'down',
			'in',
			'out',
			'on',
			'off',
			'over',
			'under',
			'again',
			'further',
			'then',
			'once',
			'here',
			'there',
			'when',
			'where',
			'why',
			'how',
			'all',
			'any',
			'both',
			'each',
			'few',
			'more',
			'most',
			'other',
			'some',
			'such',
			'no',
			'nor',
			'not',
			'only',
			'own',
			'same',
			'so',
			'than',
			'too',
			'very',
			's',
			't',
			'just',
			'don',
			'now',
		]);

		// Real estate specific terms to prioritize
		const realEstateTerms = new Set([
			'house',
			'home',
			'property',
			'apartment',
			'condo',
			'townhouse',
			'mortgage',
			'loan',
			'interest',
			'rate',
			'down payment',
			'closing',
			'agent',
			'broker',
			'realtor',
			'listing',
			'market',
			'price',
			'value',
			'appraisal',
			'inspection',
			'offer',
			'contract',
			'deed',
			'title',
			'escrow',
			'contingency',
			'bedroom',
			'bathroom',
			'kitchen',
			'garage',
			'yard',
			'pool',
			'basement',
			'attic',
			'foundation',
			'roof',
			'renovation',
			'remodel',
			'repair',
			'neighborhood',
			'school',
			'tax',
			'insurance',
			'foreclosure',
			'investment',
			'rental',
			'tenant',
			'landlord',
			'lease',
			'zoning',
			'commercial',
			'residential',
			'industrial',
			'acre',
			'lot',
			'square foot',
			'sqft',
			'hoa',
			'assessment',
		]);

		// Split by non-alphanumeric characters and filter
		const words = query
			.toLowerCase()
			.split(/[^a-zA-Z0-9]/)
			.filter((word) => word.length > 2 && !stopWords.has(word));

		// Extract multi-word real estate terms
		const multiWordMatches = [];
		for (const term of realEstateTerms) {
			if (term.includes(' ') && query.toLowerCase().includes(term)) {
				multiWordMatches.push(term);
			}
		}

		// Prioritize words that are real estate terms
		const prioritizedWords = words.filter((word) =>
			realEstateTerms.has(word),
		);
		const otherWords = words.filter((word) => !realEstateTerms.has(word));

		// Combine prioritized words, multi-word matches, and other words
		const combinedList = [
			...prioritizedWords,
			...multiWordMatches,
			...otherWords,
		];

		// Get unique words
		const uniqueWords = [...new Set(combinedList)];

		// Get at most 5 words
		return uniqueWords.slice(0, 5);
	}

	/**
	 * Detect if a query is specifically asking for TREC forms
	 */
	private detectTrecFormQuery(query: string): boolean {
		const trecFormQueryPatterns = [
			// Direct TREC form references
			/TREC\s+(?:form|no\.?)\s*\d{2}-\d{2}/i,
			/form\s+\d{2}-\d{2}/i,
			/TREC\s+\d{2}-\d{2}/i,
			
			// Common TREC form names
			/one\s+to\s+four\s+family\s+residential\s+contract/i,
			/residential\s+contract/i,
			/seller'?s?\s+disclosure\s+notice/i,
			/listing\s+agreement/i,
			/property\s+condition\s+addendum/i,
			/financing\s+addendum/i,
			/inspection\s+addendum/i,
			/amendment\s+to\s+contract/i,
			/notice\s+of\s+termination/i,
			/buyer'?s?\s+walk.?through/i,
			
			// Query phrases that indicate form lookup
			/what\s+is\s+(?:TREC\s+)?form/i,
			/show\s+me\s+(?:TREC\s+)?form/i,
			/find\s+(?:TREC\s+)?form/i,
			/complete\s+(?:TREC\s+)?form/i,
			/full\s+(?:TREC\s+)?form/i,
			/entire\s+(?:TREC\s+)?form/i,
			
			// Specific clause requests
			/(?:TREC\s+)?form.*(?:clause|section|provision)/i,
			/(?:financing|inspection|title|closing|default).*(?:clause|provision).*(?:form|TREC)/i,
		];

		return trecFormQueryPatterns.some(pattern => pattern.test(query));
	}

	/**
	 * Perform exact TREC form search for high-precision form matching
	 */
	private async performExactTrecFormSearch(
		query: string,
		intent: RealEstateIntent,
		options: RetrievalOptions = {}
	): Promise<RetrievalResult[]> {
		try {
			logger.info('Performing exact TREC form search');
			
			// Extract form number or name from query
			const formIdentifiers = this.extractTrecFormIdentifiers(query);
			if (formIdentifiers.length === 0) {
				return [];
			}

			// Create specialized filter for exact form matching
			const exactFormFilter: any = {
				must: [
					// Must contain TREC
					{ key: 'content', match: { text: 'TREC' } },
					// Must match one of the form identifiers
					{
						should: formIdentifiers.map(identifier => ({
							key: 'content',
							match: { text: identifier }
						}))
					},
					// Must be a legal document (where TREC forms are stored)
					{ key: 'metadata.documentType', match: { value: 'legal' } }
				]
			};

			// Add user permissions
			if (options.userId) {
				exactFormFilter.must.push({
					should: [
						{ key: 'metadata.isSystemDocument', match: { value: true } },
						{ key: 'metadata.accessPermissions.read', match: { any: [options.userId] } },
						{ key: 'metadata.realtorId', match: { value: options.userId } },
					]
				});
			}

			// Search with exact form filter
			const exactResults = await vectorDatabaseService.filterSearch(
				exactFormFilter,
				Math.min(options.limit || 10, 15), // Get more results for exact matching
				0.30 // Very low threshold for exact matches
			);

			// Enhance results with form-specific scoring
			const enhancedResults = exactResults.map(result => {
				let formMatchScore = result.score;
				
				// Boost score based on form-specific indicators
				if (result.content.includes('TREC NO.') || result.content.includes('TREC FORM')) {
					formMatchScore += 0.2;
				}
				if (result.metadata.isFullDocument) {
					formMatchScore += 0.15; // Boost full documents
				}
				if (formIdentifiers.some(id => result.content.toLowerCase().includes(id.toLowerCase()))) {
					formMatchScore += 0.1;
				}

				return {
					...result,
					score: Math.min(formMatchScore, 1.0) // Cap at 1.0
				};
			});

			// Sort by enhanced score
			enhancedResults.sort((a, b) => b.score - a.score);

			logger.info(`Exact TREC form search found ${enhancedResults.length} results`);
			return enhancedResults;

		} catch (error) {
			logger.error('Error in exact TREC form search:', error);
			return [];
		}
	}

	/**
	 * Extract TREC form identifiers from query
	 */
	private extractTrecFormIdentifiers(query: string): string[] {
		const identifiers: string[] = [];
		
		// Extract form numbers (e.g., "20-14", "23-13")
		const formNumberMatches = query.match(/\d{2}-\d{2}/g);
		if (formNumberMatches) {
			identifiers.push(...formNumberMatches);
		}

		// Extract specific form names
		const formNamePatterns = [
			{ pattern: /one\s+to\s+four\s+family\s+residential\s+contract/i, identifier: 'One to Four Family Residential Contract' },
			{ pattern: /residential\s+contract/i, identifier: 'Residential Contract' },
			{ pattern: /seller'?s?\s+disclosure\s+notice/i, identifier: 'Seller\'s Disclosure Notice' },
			{ pattern: /listing\s+agreement/i, identifier: 'Listing Agreement' },
			{ pattern: /property\s+condition\s+addendum/i, identifier: 'Property Condition Addendum' },
			{ pattern: /financing\s+addendum/i, identifier: 'Financing Addendum' },
			{ pattern: /inspection\s+addendum/i, identifier: 'Inspection Addendum' },
			{ pattern: /amendment\s+to\s+contract/i, identifier: 'Amendment to Contract' },
			{ pattern: /notice\s+of\s+termination/i, identifier: 'Notice of Termination' },
		];

		for (const { pattern, identifier } of formNamePatterns) {
			if (pattern.test(query)) {
				identifiers.push(identifier);
			}
		}

		return [...new Set(identifiers)]; // Remove duplicates
	}

	/**
	 * Remove duplicate results based on content similarity
	 * Enhanced with better content comparison
	 */
	private deduplicateResults(results: RetrievalResult[]): RetrievalResult[] {
		const seen = new Map<string, RetrievalResult>();

		for (const result of results) {
			// Use content digest as key to detect duplicates
			const contentDigest = this.generateContentDigest(result.content);

			// If we haven't seen this content before, add it
			if (!seen.has(contentDigest)) {
				seen.set(contentDigest, result);
			} else {
				// If we have seen it, keep the higher-scored version
				const existingResult = seen.get(contentDigest)!;
				if (result.score > existingResult.score) {
					seen.set(contentDigest, result);
				}
			}
		}

		// Convert map values back to array
		return Array.from(seen.values());
	}

	/**
	 * Generate a content digest for deduplication
	 * Enhanced with improved content normalization
	 */
	private generateContentDigest(content: string): string {
		// Normalize content by removing whitespace, punctuation, and converting to lowercase
		const normalized = content
			.toLowerCase()
			.replace(/\s+/g, ' ')
			.replace(/[^\w\s]/g, '') // Remove non-alphanumeric/whitespace
			.trim();

		// For very short content, use the whole content
		if (normalized.length < 100) {
			return normalized;
		}

		// For longer content, take both beginning and end sections
		const start = normalized.substring(0, 70);
		const end = normalized.substring(normalized.length - 30);

		return start + end; // Combine start and end for a more robust digest
	}
}

export default new RetrievalService();
