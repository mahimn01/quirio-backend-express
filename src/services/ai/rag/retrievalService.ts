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
			logger.info(
				`Retrieving content for query: "${query}", intent: ${intent}`,
			);

			// Set default options
			const limit = options.limit || 5;
			const filterByIntent = options.filterByIntent !== false;
			const rerank = options.rerank !== false;
			const minScore = options.minScore || 0.65; // Lower default threshold
			const userId = options.userId; // Get userId from options

			// Generate query embedding
			const queryEmbedding =
				await documentProcessingService.generateQueryEmbeddings(query);

			// Create filter based on intent if needed
			const filter = filterByIntent
				? vectorDatabaseService.createFilter(
						intent,
						options.filterParams,
						userId, // Pass userId to filter creation
					)
				: null;

			// Search vector database - retrieve more results if reranking will be applied
			const searchLimit = rerank ? Math.max(limit * 2, 10) : limit;

			const searchResults = await vectorDatabaseService.search(
				queryEmbedding,
				filter,
				searchLimit,
			);

			logger.info(
				`Retrieved ${searchResults.length} initial results for query`,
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

			// Rerank results if needed
			let results: RetrievalResult[];

			if (rerank && resultsWithDocumentIds.length > 0) {
				// If we have search context, include it in reranking
				results = await this.rerankResults(
					query,
					resultsWithDocumentIds,
					options.searchContext,
				);
				logger.info(
					`Reranked results, best score: ${results[0]?.score}`,
				);
			} else {
				results = resultsWithDocumentIds.map((result) => ({
					content: result.content,
					metadata: result.metadata,
					score: result.score,
				}));
			}

			// Apply adaptive quality filtering based on result count
			// If we have many results, we can be more selective
			let adaptiveMinScore = minScore;
			if (results.length > limit * 2) {
				adaptiveMinScore = Math.max(minScore, 0.8); // More selective
			} else if (results.length <= limit / 2) {
				adaptiveMinScore = Math.max(minScore * 0.7, 0.5); // Much less selective
			} else {
				adaptiveMinScore = Math.max(minScore * 0.9, 0.6); // Less selective
			}

			// Filter by adaptive minimum score
			results = results.filter(
				(result) => result.score >= adaptiveMinScore,
			);

			// Limit results
			results = results.slice(0, limit);

			const duration = Date.now() - startTime;
			logger.info(
				`Retrieved ${results.length} results in ${duration}ms with minimum score ${adaptiveMinScore}`,
			);

			return results;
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
				model: 'gpt-3.5-turbo-0125',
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
		try {
			logger.info(
				`Performing hybrid search for query: "${query}", intent: ${intent}`,
			);

			// Set default options
			const limit = options.limit || 5;
			const userId = options.userId; // Get userId from options

			// First, get semantic search results
			const semanticResults = await this.retrieveRelevantContent(
				query,
				intent,
				{
					...options,
					limit: limit * 2, // Get more results for merging
					rerank: false, // Don't rerank yet
					userId, // Pass userId to filter by permissions
				},
			);

			logger.info(
				`Semantic search returned ${semanticResults.length} results`,
			);

			// Extract important keywords for keyword search
			const keywords = await this.extractKeywords(query);
			logger.info(`Extracted keywords: ${keywords.join(', ')}`);

			// Generate embeddings for the keywords and run separate searches
			// This mimics keyword search by searching for embeddings of individual keywords
			const keywordResults: RetrievalResult[] = [];

			// Use semantic analysis to determine which keywords to prioritize
			const keywordPromises = keywords
				.slice(0, 3)
				.map(async (keyword) => {
					try {
						const keywordSearchResults =
							await this.retrieveRelevantContent(
								keyword,
								intent,
								{
									...options,
									limit: Math.ceil(limit / 2),
									rerank: false,
									minScore: (options.minScore || 0.75) * 0.9, // Slightly lower threshold for keywords
									userId, // Pass userId to filter by permissions
									searchContext: query, // Pass original query as context
								},
							);
						return keywordSearchResults;
					} catch (error) {
						logger.error(
							`Error in keyword search for "${keyword}":`,
							error,
						);
						return [];
					}
				});

			// Wait for all keyword searches to complete
			const keywordSearchResults = await Promise.all(keywordPromises);

			// Flatten results
			keywordSearchResults.forEach((results) => {
				keywordResults.push(...results);
			});

			logger.info(
				`Keyword search returned ${keywordResults.length} results`,
			);

			// Merge results and remove duplicates using improved deduplication
			const allResults = [...semanticResults, ...keywordResults];
			const uniqueResults = this.deduplicateResults(allResults);

			logger.info(
				`Combined ${allResults.length} results into ${uniqueResults.length} unique results`,
			);

			// Rerank if requested
			let finalResults: RetrievalResult[];

			if (options.rerank !== false && uniqueResults.length > 1) {
				const uniqueResultsWithIds = uniqueResults.map(
					(result, index) => ({
						id: `result-${index}`, // Add mock IDs
						...result,
					}),
				);
				finalResults = await this.rerankResults(
					query,
					uniqueResultsWithIds,
					options.searchContext,
				);
				logger.info(
					`Reranked hybrid results, best score: ${finalResults[0]?.score}`,
				);
			} else {
				finalResults = uniqueResults.map((result) => ({
					content: result.content,
					metadata: result.metadata,
					score: result.score,
				}));
			}

			// Apply minimum score and limit
			finalResults = finalResults
				.filter((result) => result.score >= (options.minScore || 0.7))
				.slice(0, limit);

			logger.info(
				`Hybrid search returning ${finalResults.length} results`,
			);
			return finalResults;
		} catch (error) {
			logger.error('Error in hybrid search:', error);
			// Fallback to regular semantic search
			logger.info('Falling back to regular semantic search');
			return this.retrieveRelevantContent(query, intent, options);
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
				model: 'gpt-3.5-turbo-0125',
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
			.replace(/[^\w\s]/g, '')
			.trim();

		// For very short content, use the whole content
		if (normalized.length < 100) {
			return normalized;
		}

		// For longer content, take both beginning and end sections
		// This helps distinguish documents that start the same but differ later
		const start = normalized.substring(0, 70);
		const end = normalized.substring(normalized.length - 30);

		return start + end;
	}
}

export default new RetrievalService();
