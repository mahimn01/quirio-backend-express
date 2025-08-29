// services/rag/vectorDatabaseService.ts
import { QdrantClient } from '@qdrant/js-client-rest';
import logger from '../../../lib/logger';
import { EnhancedMetadata } from './metadataEnhancementService';

// Define our own Collection interface instead of importing it
interface Collection {
	name: string;
	vectors_count?: number;
	points_count?: number;
	status?: string;
	// Add other properties as needed
}

export interface DocumentMetadata {
	source: string;              // Origin of the document (file, url, text)
	documentId: string;          // Unique identifier

	originalDocumentId?: string; // Original document ID if chunked

	title?: string;              // Document title
	author?: string;             // Document author
	createdAt?: string;          // Creation date
	propertyId?: string;         // Related property ID
	listingId?: string;          // Related listing ID
	documentType: string;        // Type of document
	region?: string;             // Geographic region
	city?: string;               // City
	state?: string;              // State
	zipCode?: string;            // ZIP code
	priceRange?: [number, number]; // Price range
	bedrooms?: number;           // Number of bedrooms
	bathrooms?: number;          // Number of bathrooms
	intendedAudience?: string;   // Target audience
	lastUpdated?: string;        // Last update timestamp
	confidenceScore?: number;    // Confidence score
	chunkIndex?: number;         // Index of the chunk in the document
	realtorId?: string;          // ID of realtor who owns the document
	accessPermissions?: {        // Access permissions
		read: string[];
	};
	isSystemDocument?: boolean;  // Accessible to all users

	// Unstructured API and file processing fields
	fileType?: string;           // Type of file (pdf, word, excel, etc.)
	sourceUrl?: string;          // Original URL if source is 'url'
	extractionMethod?: string;   // Method used to extract text
	extractionMetadata?: {       // Metadata from extraction process
		elementTypes?: Record<string, number>; // Types of elements found
		pageCount?: number;      // Number of pages
		tables?: number;         // Number of tables
		formFields?: number;     // Number of form fields
		images?: number;         // Number of images
		textSections?: number;   // Number of text sections
		[key: string]: any;      // Other extraction metadata
	};
	contentError?: boolean;      // Flag for content extraction errors
	errorMessage?: string;       // Error message if extraction failed

	// Enhanced metadata fields
	enhanced?: EnhancedMetadata;    // Full enhanced metadata object
	keywords?: string[];            // Combined primary and secondary keywords
	topics?: string[];              // Key topics from the document
	summary?: string;               // Document summary
	propertyFeatures?: string[];    // Specific property features mentioned
	locationDetails?: string[];     // Location characteristics
	marketTrends?: string[];        // Market insights and trends
	contentComplexity?: string;     // Document complexity level
	contentFormat?: string;         // Document format/type
	sentimentAndTone?: string;      // Overall sentiment
	isFullDocument?: boolean;       // Indicates if this is a full document vector (not chunked)
	chunkContext?: string;          // Context of where this chunk appears in the document
}

export interface VectorRecord {
	id: string;
	vector: number[];
	payload: {
		content: string;
		metadata: DocumentMetadata;
	};
}

class VectorDatabaseService {
	private client: QdrantClient;
	private readonly collectionName: string;
	private readonly vectorDimensions: number;
	private initialized = false;
	private lastQueryDuration?: number; // Track performance for adaptive limiting

	constructor() {
		this.collectionName =
			process.env.QDRANT_COLLECTION || 'real_estate_knowledge';
		this.vectorDimensions = 1536; // OpenAI's text-embedding-3-small dimensions

		const qdrantUrl = process.env.QDRANT_URL || 'http://localhost:6333';
		const qdrantApiKey = process.env.QDRANT_API_KEY;

		try {
			logger.info(`Initializing Qdrant client at ${qdrantUrl}`);

			if (qdrantApiKey) {
				this.client = new QdrantClient({
					url: qdrantUrl,
					apiKey: qdrantApiKey,
					checkCompatibility: false, // Skip version compatibility check
				});
			} else {
				this.client = new QdrantClient({ 
					url: qdrantUrl,
					checkCompatibility: false, // Skip version compatibility check
				});
			}

			logger.info('Qdrant client initialized successfully');
		} catch (error) {
			logger.error('Failed to initialize Qdrant client:', error);
			throw new Error('Vector database initialization failed');
		}
	}

	/**
	 * Initialize the vector database collection with improved error handling
	 */
	async initialize(): Promise<void> {
		try {
			if (this.initialized) {
				return;
			}

			// Check if collection exists
			const collections = await this.client.getCollections();
			const collectionExists = collections.collections.some(
				(collection: any) => collection.name === this.collectionName,
			);

			// Create collection if it doesn't exist
			if (!collectionExists) {
				logger.info(`Creating collection ${this.collectionName}`);
				await this.client.createCollection(this.collectionName, {
					vectors: {
						size: this.vectorDimensions,
						distance: 'Cosine',
					},
					optimizers_config: {
						default_segment_number: 2,
					},
					replication_factor: 1,
				});

				// Create indices for efficient filtering
				try {
					await this.createIndices();
					logger.info(
						`Collection ${this.collectionName} created successfully with indices`,
					);
				} catch (indicesError) {
					logger.warn(
						`Collection ${this.collectionName} created but indices creation failed:`,
						indicesError,
					);
					// Continue even if indices creation fails
				}
			} else {
				logger.info(`Collection ${this.collectionName} already exists`);
			}

			this.initialized = true;
		} catch (error) {
			logger.error(`Error initializing vector database:`, error);
			// Set initialized to true anyway to prevent repeated failed attempts
			this.initialized = true;
			throw error;
		}
	}

	/**
	 * Create indices for efficient filtering - improved error handling
	 */
	private async createIndices(): Promise<void> {
		try {
			const indices = [
				{ field: 'metadata.documentType', field_type: 'keyword' },
				{ field: 'metadata.region', field_type: 'keyword' },
				{ field: 'metadata.city', field_type: 'keyword' },
				{ field: 'metadata.state', field_type: 'keyword' },
				{ field: 'metadata.zipCode', field_type: 'keyword' },
				{ field: 'metadata.propertyId', field_type: 'keyword' },
				// Removed float_range as it's not directly supported
				{ field: 'metadata.priceRange', field_type: 'float' }, // Changed from float_range to float
				{ field: 'metadata.bedrooms', field_type: 'integer' },
				{ field: 'metadata.bathrooms', field_type: 'float' },
				// Handle datetime with fallback
				{ field: 'metadata.lastUpdated', field_type: 'keyword' }, // Changed from datetime to keyword
				// NEW: Full-text index on primary content to enable server-side filtering (improves fulltext & keyword search latency)
				{ field: 'content', field_type: 'text' },
			];

			logger.info(
				`Creating ${indices.length} indices for ${this.collectionName}`,
			);

			for (const { field, field_type } of indices) {
				try {
					// Convert string field_type to the correct schema type
					const fieldSchema = this.convertToFieldSchema(field_type);

					// Create the index
					await this.client.createPayloadIndex(this.collectionName, {
						field_name: field,
						field_schema: fieldSchema,
					});

					logger.debug(`Created index for ${field}`);
				} catch (indexError) {
					logger.warn(
						`Error creating index for ${field}:`,
						indexError,
					);
					// Continue with next index rather than failing completely
				}
			}

			logger.info('Indices creation completed');
		} catch (error) {
			logger.error('Error creating indices:', error);
			// Don't throw to allow collection creation to proceed
			logger.warn('Continuing without all indices');
		}
	}

	/**
	 * Convert string field type to the proper field schema format for Qdrant
	 * @param fieldType The string field type
	 * @returns The properly formatted field schema object for Qdrant
	 */
	private convertToFieldSchema(fieldType: string): any {
		// Convert the string field type to the format expected by Qdrant
		switch (fieldType) {
			case 'keyword':
				return 'keyword'; // Just the type name, not an object
			case 'integer':
				return 'integer';
			case 'float':
				return 'float';
			case 'geo':
				return 'geo';
			case 'text':
				return { type: 'text', tokenizer: 'word' }; // Text requires tokenizer
			case 'float_range':
				// For range types, specify differently since they're not directly supported
				logger.warn(
					`'float_range' type not directly supported, using 'float' instead`,
				);
				return 'float';
			case 'datetime':
				// Handle datetime (supported since Qdrant 1.7.0)
				// Check if Qdrant version supports datetime, otherwise fall back to keyword
				try {
					return 'datetime';
				} catch (error) {
					logger.warn(
						`'datetime' type not supported in this Qdrant version, using 'keyword' instead`,
					);
					return 'keyword';
				}
			case 'bool':
				return 'bool';
			default:
				logger.warn(
					`Unknown field type: ${fieldType}, using 'keyword' as fallback`,
				);
				return 'keyword';
		}
	}

	/**
	 * Insert vectors with improved error handling
	 */
	async insertVectors(vectors: VectorRecord[]): Promise<void> {
		try {
			await this.initialize();

			logger.info(
				`Inserting ${vectors.length} vectors into ${this.collectionName}`,
			);

			const points = vectors.map((v) => ({
				id: v.id,
				vector: v.vector,
				payload: {
					content: v.payload.content,
					metadata: v.payload.metadata,
				},
			}));

			// Insert all points in a single batch (since we're already receiving optimally sized batches)
			try {
				await this.client.upsert(this.collectionName, {
					wait: true,
					points: points,
				});
				logger.debug(
					`Successfully inserted ${points.length} vectors into ${this.collectionName}`,
				);
			} catch (insertionError) {
				const errorMessage = insertionError instanceof Error ? insertionError.message : String(insertionError);
				logger.error(
					`Error inserting ${points.length} vectors into ${this.collectionName}:`,
					insertionError,
				);
				
				// For very large batches that might time out, try smaller sub-batches
				if (points.length > 100 && (errorMessage.includes('timeout') || errorMessage.includes('too large'))) {
					logger.info(`Retrying with smaller sub-batches due to size/timeout error`);
					
					const subBatchSize = 50;
					let successfulInsertions = 0;
					
					for (let i = 0; i < points.length; i += subBatchSize) {
						const subBatch = points.slice(i, i + subBatchSize);
						try {
							await this.client.upsert(this.collectionName, {
								wait: true,
								points: subBatch,
							});
							successfulInsertions += subBatch.length;
							logger.debug(`Successfully inserted sub-batch ${Math.floor(i / subBatchSize) + 1}/${Math.ceil(points.length / subBatchSize)}`);
						} catch (subBatchError) {
							logger.error(`Error inserting sub-batch ${Math.floor(i / subBatchSize) + 1}:`, subBatchError);
							// Continue with remaining sub-batches
						}
					}
					
					if (successfulInsertions === 0) {
						throw new Error(`All vector insertions failed, including sub-batch retry. Original error: ${errorMessage}`);
					} else if (successfulInsertions < points.length) {
						logger.warn(`Partial success: ${successfulInsertions}/${points.length} vectors inserted`);
					}
				} else {
					// For other errors, throw immediately
					throw new Error(`Vector insertion failed: ${errorMessage}`);
				}
			}

			logger.info(
				`Completed vector insertion process for ${vectors.length} vectors`,
			);
		} catch (error) {
			logger.error('Error inserting vectors:', error);
			throw error;
		}
	}

	/**
	 * Delete vectors by their IDs
	 * @param ids Array of vector IDs to delete
	 */
	async deleteVectors(ids: string[]): Promise<void> {
		try {
			await this.initialize();

			logger.info(
				`Deleting ${ids.length} vectors from ${this.collectionName}`,
			);

			await this.client.delete(this.collectionName, {
				wait: true,
				points: ids,
			});

			logger.info(`Successfully deleted ${ids.length} vectors`);
		} catch (error) {
			logger.error('Error deleting vectors:', error);
			throw error;
		}
	}

	/**
	 * Delete all vectors for a specific document
	 * @param documentId ID of the document to delete vectors for
	 */
	async deleteDocumentVectors(documentId: string): Promise<void> {
		try {
			await this.initialize();

			logger.info(`Deleting all vectors for document ${documentId}`);

			await this.client.delete(this.collectionName, {
				wait: true,
				filter: {
					must: [
						{
							key: 'metadata.documentId',
							match: {
								value: documentId,
							},
						},
					],
				},
			});

			logger.info(
				`Successfully deleted vectors for document ${documentId}`,
			);
		} catch (error) {
			logger.error(
				`Error deleting vectors for document ${documentId}:`,
				error,
			);
			throw error;
		}
	}

	/**
	 * Search for similar vectors
	 * @param queryVector Embedding vector for the query
	 * @param filter Optional filter criteria
	 * @param limit Maximum number of results to return
	 */
	async search(
		queryVector: number[],
		filter?: any,
		limit = 5,
	): Promise<
		{
			id: string;
			score: number;
			content: string;
			metadata: DocumentMetadata;
		}[]
	> {
		const attemptSearch = async () => {
			await this.initialize();

			logger.info(
				`Searching ${this.collectionName} with filter: ${JSON.stringify(filter)}`,
			);

			const searchParams: any = {
				vector: queryVector,
				limit: limit,
				with_payload: true,
			};

			if (filter) {
				searchParams.filter = filter;
			}

			const results = await this.client.search(
				this.collectionName,
				searchParams,
			);

			logger.info(`Search returned ${results.length} results`);

			return results.map((result: any) => ({
				id: result.id.toString(),
				score: result.score,
				content: result.payload.content as string,
				metadata: result.payload.metadata as DocumentMetadata,
			}));
		};

		try {
			// Lightweight retry with jitter for 5xx/gateway issues
			const maxAttempts = 3;
			let lastError: any = null;
			for (let attempt = 1; attempt <= maxAttempts; attempt++) {
				try {
					return await attemptSearch();
				} catch (err: any) {
					lastError = err;
					const status = (err && (err.status || err.code)) || 0;
					const isGateway = String(err?.message || '').toLowerCase().includes('bad gateway') || Number(status) >= 500;
					if (attempt < maxAttempts && isGateway) {
						const backoff = 150 * attempt + Math.floor(Math.random() * 100);
						logger.warn(`Qdrant search transient error (attempt ${attempt}/${maxAttempts}): ${err?.message || err}. Retrying in ${backoff}ms`);
						await new Promise((r) => setTimeout(r, backoff));
						continue;
					}
					throw err;
				}
			}
			throw lastError;
		} catch (error) {
			// Fail-open: return [] so upstream can continue without hard failing the turn
			logger.error('Error searching vectors:', error);
			logger.warn('Qdrant search failed; returning empty results to keep UX responsive.');
			return [];
		}
	}

	/**
	 * Get collection info for monitoring
	 */
	async getCollectionInfo(): Promise<Collection> {
		await this.initialize();
		const collection = await this.client.getCollection(this.collectionName);

		// Convert to our Collection interface
		// FIXED: Qdrant returns points_count, not vectors_count
		return {
			name: this.collectionName, // Use our known collection name instead
			vectors_count: collection.points_count ?? collection.vectors_count ?? undefined,
			points_count: collection.points_count ?? undefined,
			status: collection.status,
		};
	}

		/**
		 * Count points matching a filter. Uses Qdrant count API with exact=true.
		 */
		async countByFilter(filter: any): Promise<number> {
			try {
				await this.initialize();
				const resp = await this.client.count(this.collectionName, {
					filter,
					exact: true,
				} as any);
				// js-client may return { count: number } depending on version
				const count = (resp as any)?.count;
				return typeof count === 'number' ? count : 0;
			} catch (e) {
				logger.warn('Qdrant countByFilter failed', e);
				return 0;
			}
		}

	/**
	 * PUBLIC GETTERS: For external script access
	 */
	public getClient(): QdrantClient {
		return this.client;
	}

	public getCollectionName(): string {
		return this.collectionName;
	}

	/**
	 * Enhanced filter creation with intelligent TREC form separation and form-type prioritization
	 * **REVISED** with comprehensive TREC form support and multi-tier filtering strategy
	 */
	createFilter(intent: string, params: any = {}, userId?: string): any {
		try {
			const filter: any = {};
			const mustConditions: any[] = [];
			const shouldConditions: any[] = [];

			logger.debug(`Creating filter with params: ${JSON.stringify(params)} and userId: ${userId}`);

			// --- User Permissions Filter (MUST HAVE) ---
			if (userId) {
				const permissionsCondition = {
					should: [
						{ key: 'metadata.isSystemDocument', match: { value: true } },
						{ key: 'metadata.accessPermissions.read', match: { any: [userId] } }, // Use 'any' for array matching
						{ key: 'metadata.realtorId', match: { value: userId } },
					],
					// min_count: 1 // Qdrant v1.10+
				};
				mustConditions.push(permissionsCondition);
				logger.debug(`Added Permissions Filter to MUST`);
			}

			// --- Topic Filters (SHOULD HAVE) ---
			if (params.topics && Array.isArray(params.topics) && params.topics.length > 0) {
				// **SIMPLIFIED STRUCTURE:** Match ANY of the provided topics directly in 'should'
				const topicCondition = {
					should: params.topics.map((topic: string) => ({
						key: 'metadata.topics',
						match: {
							value: topic // Assuming stored topics match case, otherwise consider lowercasing both filter and stored data
						}
						// For case-insensitive or fuzzy matching, you might need text search on topics field if indexed that way:
						// match: { text: topic }
					})),
					// min_count: 1 // Qdrant v1.10+ ensures at least one topic matches
				};
				shouldConditions.push(topicCondition); // Add the condition block to the main should array
				logger.debug(`Added Topic Filter to SHOULD: ${JSON.stringify(params.topics)}`);
			}


			// --- Location Keywords Filter (SHOULD HAVE - Uses text search on specific field or general content) ---
			// This is tricky. Filtering a specific metadata field might not work well if AI extraction is inconsistent.
			// Option 1: Filter on 'enhanced.locationsReferenced' if consistently populated (check your data)
			if (params.locationKeywords && Array.isArray(params.locationKeywords) && params.locationKeywords.length > 0) {
				const locationCondition = {
					should: params.locationKeywords.map((locKeyword: string) => ({
						key: 'metadata.enhanced.locationsReferenced', // TARGET THE AI FIELD
						match: { value: locKeyword } // Match if AI extracted the exact keyword
					})),
					// min_count: 1
				};
				shouldConditions.push(locationCondition);
				logger.debug(`Added Location Keywords Filter (targeting enhanced.locationsReferenced) to SHOULD: ${JSON.stringify(params.locationKeywords)}`);

				// Option 2: (Alternative/Additional) Use Qdrant's full-text filter on the main 'content' payload
				// This requires indexing the 'content' field for full-text search in Qdrant setup.
				// const fullTextLocationCondition = {
				//     must: params.locationKeywords.map((locKeyword: string) => ({
				//         key: 'content', // Requires 'content' payload to be indexed as 'text'
				//         match: { text: locKeyword } // Performs full-text search
				//     }))
				// };
				// mustConditions.push(fullTextLocationCondition);
				// logger.debug(`Added Full-Text Location Filter to MUST: ${JSON.stringify(params.locationKeywords)}`);
			}


			// --- Required Keywords Filter (MUST HAVE - Uses full-text search on content) ---
			// This assumes the 'content' field is indexed for full-text search in Qdrant.
			if (params.keywords && Array.isArray(params.keywords) && params.keywords.length > 0) {
				const keywordCondition = {
					must: params.keywords.map((keyword: string) => ({
						key: 'content', // TARGET THE ACTUAL TEXT CONTENT
						match: { text: keyword } // Use Qdrant's text matching capabilities
					}))
				};
				mustConditions.push(keywordCondition);
				logger.debug(`Added Required Keywords (Full-Text) Filter to MUST: ${JSON.stringify(params.keywords)}`);
			}


			// --- Complexity Level Filter (SHOULD HAVE) ---
			if (params.complexityLevel) {
				shouldConditions.push({
					key: 'metadata.enhanced.complexityLevel', // Target the correct nested field
					match: { value: params.complexityLevel }
				});
				logger.debug(`Added Complexity Filter to SHOULD: ${params.complexityLevel}`);
			}

			// --- Enhanced Document Type Filter with TREC Form Intelligence ---
			if (params.documentTypes && Array.isArray(params.documentTypes) && params.documentTypes.length > 0) {
				const docTypeCondition = {
					should: params.documentTypes.map((docType: string) => ({
						key: 'metadata.documentType',
						match: { value: docType }
					})),
					// min_count: 1 // At least one document type must match
				};
				mustConditions.push(docTypeCondition);
				logger.debug(`Added Document Type Filter to MUST: ${JSON.stringify(params.documentTypes)}`);
			}

			// --- TREC Form Specific Filters (High Priority for Form Queries) ---
			if (params.trecFormNumbers && Array.isArray(params.trecFormNumbers) && params.trecFormNumbers.length > 0) {
				const trecFormNumberCondition = {
					should: params.trecFormNumbers.map((formNumber: string) => ({
						key: 'metadata.trecFormNumbers',
						match: { value: formNumber }
					})),
				};
				shouldConditions.push(trecFormNumberCondition);
				logger.debug(`Added TREC Form Number Filter to SHOULD: ${JSON.stringify(params.trecFormNumbers)}`);
			}

			if (params.trecFormNames && Array.isArray(params.trecFormNames) && params.trecFormNames.length > 0) {
				const trecFormNameCondition = {
					should: params.trecFormNames.map((formName: string) => ({
						key: 'metadata.trecFormNames',
						match: { value: formName }
					})),
				};
				shouldConditions.push(trecFormNameCondition);
				logger.debug(`Added TREC Form Name Filter to SHOULD: ${JSON.stringify(params.trecFormNames)}`);
			}

			if (params.formClauses && Array.isArray(params.formClauses) && params.formClauses.length > 0) {
				const formClauseCondition = {
					should: params.formClauses.map((clause: string) => ({
						key: 'metadata.formClauses',
						match: { value: clause }
					})),
				};
				shouldConditions.push(formClauseCondition);
				logger.debug(`Added Form Clause Filter to SHOULD: ${JSON.stringify(params.formClauses)}`);
			}

			if (params.formSections && Array.isArray(params.formSections) && params.formSections.length > 0) {
				const formSectionCondition = {
					should: params.formSections.map((section: string) => ({
						key: 'metadata.formSections',
						match: { value: section }
					})),
				};
				shouldConditions.push(formSectionCondition);
				logger.debug(`Added Form Section Filter to SHOULD: ${JSON.stringify(params.formSections)}`);
			}

			// --- Full Document Prioritization ---
			if (params.includeFullDocument || params.contentType === 'full_document_only' || params.contentType === 'both') {
				const fullDocumentCondition = {
					key: 'metadata.isFullDocument',
					match: { value: true }
				};
				shouldConditions.push(fullDocumentCondition);
				logger.debug('Added Full Document Filter to SHOULD');
			}

			// --- Property Features Filter (SHOULD HAVE) ---
			if (params.propertyFeatures && Array.isArray(params.propertyFeatures) && params.propertyFeatures.length > 0) {
				const featureCondition = {
					should: params.propertyFeatures.map((feature: string) => ({
						key: 'metadata.propertyFeatures', // Targets top-level field populated from enhanced
						match: { value: feature.toLowerCase() } // Assuming features are stored lowercased or consistently
					})),
					// min_count: 1
				};
				shouldConditions.push(featureCondition);
				logger.debug(`Added Property Features Filter to SHOULD: ${JSON.stringify(params.propertyFeatures)}`);
			}


			// --- Construct Final Filter ---
			if (mustConditions.length > 0) filter.must = mustConditions;
			if (shouldConditions.length > 0) {
				filter.should = shouldConditions;
				// filter.min_should = 1; // Add if using Qdrant v1.10+ and want at least one SHOULD to match
			}

			if (mustConditions.length === 0 && shouldConditions.length === 0) {
				logger.debug('No filter conditions generated, returning null.');
				return null;
			}

			logger.info(`Created Qdrant filter: ${JSON.stringify(filter)}`); // Use info level for the final filter
			return filter;

		} catch (error) {
			logger.error('Error creating filter:', error);
			return null; // Fallback to no filter on error
		}
	}

	/**
	 * Retrieve documents based solely on filter criteria using the scroll API.
	 * This is efficient for keyword-only searches or other metadata filtering without a query vector.
	 * @param filter Qdrant filter object
	 * @param limit Maximum number of results
	 * @param minScore Optional minimum score (Note: Scroll API doesn't inherently use score, but we can simulate filtering if needed later or rely on subsequent reranking)
	 * @returns Array of matching documents
	 */
	async filterSearch(
		filter: any,
		limit = 10,
		minScore?: number // Usually not used directly with scroll, but kept for interface consistency
	): Promise<
		{
			id: string;
			score: number; // Will be artificial score (e.g., 1.0 or 0.0) as scroll doesn't score
			content: string;
			metadata: DocumentMetadata;
		}[]
	> {
		const startTime = Date.now();
		try {
			await this.initialize();
			
			// EMERGENCY PERFORMANCE FIX: Drastically reduce limits if performance issues detected
			let maxAllowed = 100;
			
			// If the previous operation was slow, be extremely conservative
			if (this.lastQueryDuration && this.lastQueryDuration > 5000) {
				maxAllowed = 5; // EMERGENCY: max 5 results if last query was >5s
				logger.warn(`🚨 EMERGENCY MODE: Last query took ${this.lastQueryDuration}ms, limiting to ${maxAllowed} results`);
			} else if (this.lastQueryDuration && this.lastQueryDuration > 2000) {
				maxAllowed = 15; // Degraded mode: max 15 results if last query was >2s
				logger.warn(`⚠️ DEGRADED MODE: Last query took ${this.lastQueryDuration}ms, limiting to ${maxAllowed} results`);
			}
			
			const safeLimit = Math.min(Math.max(limit, 1), maxAllowed);
			if (limit > maxAllowed) {
				logger.warn(`filterSearch: Requested limit ${limit} exceeded maximum ${maxAllowed}, clamped to ${safeLimit}`);
			}
			
			logger.info(`Performing filter-only search (scroll) on ${this.collectionName} with safe limit ${safeLimit}`);
			logger.debug(`Filter details: ${JSON.stringify(filter)}`);

			const scrollResponse = await this.client.scroll(this.collectionName, {
				filter: filter,
				limit: safeLimit,
				with_payload: true,
				with_vector: false, // No need for vectors in filter-only search
			});

			const duration = Date.now() - startTime;
			this.lastQueryDuration = duration; // Track for adaptive limiting
			logger.info(`Filter-only search completed in ${duration}ms, returned ${scrollResponse.points.length} results`);
			
			// Performance warning for slow queries
			if (duration > 2000) {
				logger.warn(`Slow filter search detected: ${duration}ms for ${scrollResponse.points.length} results`);
			}

			// Map results, assigning an artificial score (e.g., 1.0) since scroll doesn't rank by similarity
			// The subsequent reranking step in hybridSearch will assign meaningful scores.
			return scrollResponse.points.map((point: any) => ({
				id: point.id.toString(),
				score: 1.0, // Assign artificial score of 1.0 for reranking input
				content: point.payload.content as string,
				metadata: point.payload.metadata as DocumentMetadata,
			}));

		} catch (error) {
			const duration = Date.now() - startTime;
			this.lastQueryDuration = duration; // Track even failed queries
			logger.error(`Error during filter-only search (${duration}ms):`, error);
			// Don't throw, return empty array to allow hybrid search to continue
			return [];
		}
	}
}

export default new VectorDatabaseService();
