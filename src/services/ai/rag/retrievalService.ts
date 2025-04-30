// services/rag/retrievalService.ts
import { OpenAI } from 'openai';
import logger from '../../../lib/logger';
import documentProcessingService from './documentProcessingService';
import vectorDatabaseService, {
	DocumentMetadata,
} from './vectorDatabaseService';
import { RealEstateIntent } from '../types';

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
	 * Retrieve relevant content based on user query and intent
	 * Enhanced with adaptive quality filtering and improved search parameters
	 */
	async retrieveRelevantContent(
		query: string,
		intent: RealEstateIntent,
		options: RetrievalOptions = {},
	): Promise<RetrievalResult[]> {
		try {
			const startTime = Date.now();
			logger.info(`Retrieving content for query: "${query}", intent: ${intent}`);

			// const limit = options.limit || 7; // Let's aim for up to 7 results per call by default
			const limit = 10;
			const rerank = options.rerank !== false;
			const filterByIntent = options.filterByIntent !== false; // Still useful for initial filtering
			// **RELAXED BASE MIN SCORE FURTHER**
			// const minScore = options.minScore || 0.55; // Allow lower base relevance initially
			const minScore = 0.55;
			const userId = options.userId;

			const queryEmbedding = await documentProcessingService.generateQueryEmbeddings(query);
			const filter = filterByIntent ? vectorDatabaseService.createFilter(intent, options.filterParams, userId) : null;

			// **INCREASE INITIAL FETCH FOR RERANKING EVEN MORE**
			// Fetch significantly more initially to give reranker and adaptive score more options
			const searchLimit = rerank ? Math.max(limit * 4, 25) : limit; // Fetch up to 25-28

			const searchResults = await vectorDatabaseService.search(queryEmbedding, filter, searchLimit);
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
			if (rerank && resultsWithDocumentIds.length > 0) {
				results = await this.rerankResults(query, resultsWithDocumentIds, options.searchContext);
				logger.info(`Reranked results. ${results.length} results after reranking. Best score: ${results[0]?.score ?? 'N/A'}`);

			} else {
				// Map directly if not reranking
				results = resultsWithDocumentIds.map(result => ({
					content: result.content,
					metadata: result.metadata,
					score: result.score,
				}));
				// Sort by score if not reranked
				if (!rerank) {
					results.sort((a, b) => b.score - a.score);
				}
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

			return finalResults;

		} catch (error) {
			logger.error('Error retrieving content:', error);
			throw error;
		}
	}


	/**
	 * Rerank search results using OpenAI
	 * Enhanced with search context awareness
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

			// Prepare the prompt for reranking
			const prompt = `You are a real estate information retrieval expert. Your task is to rank the relevance of passages to the given query. The query is about real estate information.

Query: ${query}
${searchContext ? `\nSearch Context: ${searchContext}` : ''}

Below are passages that may contain relevant information. For each passage, provide a relevance score from 0.0 to 1.0, where 1.0 is perfectly relevant and 0.0 is completely irrelevant.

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
    {"passage": 1, "score": 0.0 to 1.0, "reasoning": "Brief explanation"},
    {"passage": 2, "score": 0.0 to 1.0, "reasoning": "Brief explanation"}
  ]
}`;

			// Call OpenAI for reranking
			const response = await this.openai.chat.completions.create({
				model: 'gpt-4o',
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
	 * Hybrid search using both semantic and keyword matching
	 * Enhanced with improved deduplication and filtering
	 */
	async hybridSearch(
		query: string,
		intent: RealEstateIntent,
		options: RetrievalOptions = {},
	): Promise<RetrievalResult[]> {
		const startTime = Date.now(); // Add start time for duration tracking
		try {
			logger.info(`Performing hybrid search for query: "${query}", intent: ${intent}`);
			const limit = options.limit || 10; // Use new default
			const userId = options.userId;
			const baseMinScore = options.minScore || 0.50; // Use NEW lower default for semantic fetch

			// --- Step 1: Semantic Search ---
			const semanticResults = await this.retrieveRelevantContent(query, intent, {
				...options,
				limit: Math.max(limit * 2, 15), // Get more semantic results (adjust as needed)
				rerank: false, // Don't rerank semantic search *yet*
				minScore: baseMinScore, // Use the relaxed base score for initial fetch
				userId,
				searchContext: `Semantic search phase for query: ${query}`, // Add context
			});
			logger.info(`Hybrid: Semantic search returned ${semanticResults.length} results`);

			// --- Step 2: Optimized Keyword Search (Single Filter-Based Search) ---
			const keywords = await this.extractKeywords(query);
			logger.info(`Hybrid: Extracted keywords: ${keywords.join(', ')}`);

			let keywordResults: RetrievalResult[] = [];
			if (keywords.length > 0) {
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
						const permissionsCondition = {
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
						Math.ceil(limit), // Limit results for keyword search
						(options.minScore || 0.60) * 0.80 // Use a potentially lower threshold for pure keyword matches
					);
					logger.info(`Hybrid: Optimized keyword filter search returned ${keywordResults.length} results`);

				} catch (kwError) {
					logger.error(`Hybrid: Error during optimized keyword search:`, kwError);
					// Continue without keyword results if this step fails
				}
			}

			// --- Step 3: Merge & Deduplicate ---
			const allResults = [...semanticResults, ...keywordResults];
			const uniqueResults = this.deduplicateResults(allResults); // Use content digest deduplication
			logger.info(`Hybrid: Combined ${allResults.length} results into ${uniqueResults.length} unique results`);

			// --- Step 4: Rerank Combined Results ---
			let finalResults: RetrievalResult[];
			if (options.rerank !== false && uniqueResults.length > 0) {
				// Create temporary IDs for reranking if results don't have them
				const resultsToRerank = uniqueResults.map((r, i) => ({
					...r,
					id: r.metadata?.documentId || `temp-${i}` // Use doc ID or temp ID
				}));
				finalResults = await this.rerankResults(query, resultsToRerank, options.searchContext);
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

			// Use OpenAI to extract keywords
			const prompt = `Extract the 3-5 most important real estate related keywords from this query. Return ONLY a JSON object with a "keywords" array containing strings. No explanation.

Query: ${query}`;

			const response = await this.openai.chat.completions.create({
				model: 'gpt-4o',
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
				return keywords;
			} catch (e) {
				logger.error('Error parsing keyword extraction response:', e);
				return this.extractKeywordsSimple(query);
			}
		} catch (error) {
			logger.error('Error extracting keywords:', error);
			return this.extractKeywordsSimple(query);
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
