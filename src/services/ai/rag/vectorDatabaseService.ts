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
				});
			} else {
				this.client = new QdrantClient({ url: qdrantUrl });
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

			// Insert in batches of 100 to avoid overwhelming the database
			const batchSize = 100;
			for (let i = 0; i < points.length; i += batchSize) {
				const batch = points.slice(i, i + batchSize);
				try {
					await this.client.upsert(this.collectionName, {
						wait: true,
						points: batch,
					});
					logger.debug(
						`Inserted batch ${i / batchSize + 1}/${Math.ceil(points.length / batchSize)}`,
					);
				} catch (batchError) {
					logger.error(
						`Error inserting batch ${i / batchSize + 1}:`,
						batchError,
					);
					// Continue with next batch instead of failing completely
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
		try {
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
		} catch (error) {
			logger.error('Error searching vectors:', error);
			throw error;
		}
	}

	/**
	 * Get collection info for monitoring
	 */
	async getCollectionInfo(): Promise<Collection> {
		await this.initialize();
		const collection = await this.client.getCollection(this.collectionName);

		// Convert to our Collection interface
		return {
			name: this.collectionName, // Use our known collection name instead
			vectors_count: collection.vectors_count ?? undefined, // Convert null to undefined
			points_count: collection.points_count ?? undefined, // Convert null to undefined
			status: collection.status,
		};
	}

	/**
	 * Create filter for real estate queries based on intent and parameters
	 * Uses correct Qdrant filter syntax for complex conditions
	 * Enhanced to leverage the rich metadata
	 */
	createFilter(intent: string, params: any = {}, userId?: string): any {
		try {
			// Initialize base filter structure
			const filter: any = {};
			const mustConditions: any[] = [];

			// Add document type filter based on intent
			switch (intent) {
				case 'property_search':
					mustConditions.push({
						key: 'metadata.documentType',
						match: { value: 'listing' },
					});
					break;
				case 'market_analysis': {
					// For market analysis, create a condition with properly formatted min_should
					const marketAnalysisCondition = {
						should: [
							{
								key: 'metadata.documentType',
								match: { value: 'market_report' },
							},
							{
								key: 'metadata.documentType',
								match: { value: 'neighborhood' },
							},
						],
					};
					// We'll add this to mustConditions instead of directly to filter
					mustConditions.push(marketAnalysisCondition);
					break;
				}
				case 'legal_compliance':
					mustConditions.push({
						key: 'metadata.documentType',
						match: { value: 'legal' },
					});
					break;
				case 'renovation_assessment':
					mustConditions.push({
						key: 'metadata.documentType',
						match: { value: 'renovation' },
					});
					break;
				case 'financing_advice':
					mustConditions.push({
						key: 'metadata.documentType',
						match: { value: 'financing' },
					});
					break;
			}

			// Add user permissions filter if userId is provided
			if (userId) {
				// Add permission checks directly to the must array using a should condition
				// This creates: must contain document_type AND (is system OR has permission OR is owner)
				const permissionsCondition = {
					should: [
						// Document is a system document (accessible to all)
						{
							key: 'metadata.isSystemDocument',
							match: { value: true },
						},
						// User is in the read access list
						{
							key: 'metadata.accessPermissions.read',
							match: { value: userId },
						},
						// User is the owner of the document
						{
							key: 'metadata.realtorId',
							match: { value: userId },
						},
					],
				};
				mustConditions.push(permissionsCondition);
			}

			// Add location filters if provided
			if (params.city) {
				mustConditions.push({
					key: 'metadata.city',
					match: { value: params.city },
				});
			}

			if (params.state) {
				mustConditions.push({
					key: 'metadata.state',
					match: { value: params.state },
				});
			}

			if (params.zipCode) {
				mustConditions.push({
					key: 'metadata.zipCode',
					match: { value: params.zipCode },
				});
			}

			// Add property characteristic filters
			if (params.minBedrooms) {
				mustConditions.push({
					key: 'metadata.bedrooms',
					range: { gte: params.minBedrooms },
				});
			}

			if (params.minBathrooms) {
				mustConditions.push({
					key: 'metadata.bathrooms',
					range: { gte: params.minBathrooms },
				});
			}

			if (params.minPrice && params.maxPrice) {
				mustConditions.push({
					key: 'metadata.priceRange',
					range: {
						gte: params.minPrice,
						lte: params.maxPrice,
					},
				});
			} else if (params.minPrice) {
				mustConditions.push({
					key: 'metadata.priceRange',
					range: { gte: params.minPrice },
				});
			} else if (params.maxPrice) {
				mustConditions.push({
					key: 'metadata.priceRange',
					range: { lte: params.maxPrice },
				});
			}

			// Enhanced metadata filters

			// Keywords filter
			if (params.keywords && params.keywords.length > 0) {
				const keywordCondition = {
					should: params.keywords.map((keyword: string) => ({
						key: 'metadata.keywords',
						match: { value: keyword.toLowerCase() },
					})),
				};
				mustConditions.push(keywordCondition);
			}

			// Topics filter
			if (params.topics && params.topics.length > 0) {
				const topicCondition = {
					should: params.topics.map((topic: string) => ({
						key: 'metadata.topics',
						match: { value: topic.toLowerCase() },
					})),
				};
				mustConditions.push(topicCondition);
			}

			// Complexity level filter
			if (params.complexityLevel) {
				mustConditions.push({
					key: 'metadata.enhanced.complexityLevel',
					match: { value: params.complexityLevel },
				});
			}

			// Property features filter
			if (params.propertyFeatures && params.propertyFeatures.length > 0) {
				// Create a should condition for property features
				const featureCondition = {
					should: params.propertyFeatures.map((feature: string) => ({
						key: 'metadata.propertyFeatures',
						match: { value: feature.toLowerCase() },
					})),
				};
				mustConditions.push(featureCondition);
			}

			// Add must conditions if any exist
			if (mustConditions.length > 0) {
				filter.must = mustConditions;
			}

			// Return null if no filters are applied
			if (Object.keys(filter).length === 0) {
				return null;
			}

			// Log the filter for debugging
			logger.debug(`Created Qdrant filter: ${JSON.stringify(filter)}`);

			return filter;
		} catch (error) {
			logger.error('Error creating filter:', error);
			// Return a minimal filter that should work to avoid complete failure
			return null;
		}
	}
}

export default new VectorDatabaseService();
