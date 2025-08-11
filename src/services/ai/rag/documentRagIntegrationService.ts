// services/rag/documentRagIntegrationService.ts

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import logger from '../../../lib/logger';
import documentManagementService, {
	DocumentInfo,
} from './documentManagementService';
import documentProcessingService from './documentProcessingService';
import { Document } from '../../../models/document.model';
import fileStorage from '../../../lib/fileStorage';
import vectorDatabaseService, {
	DocumentMetadata,
} from './vectorDatabaseService';
import { SystemDocument } from '../../../models/systemDocument.model';

interface RagProcessingQueue {
	documentId: string;
	documentType: 'regular' | 'system';
	operation: 'process' | 'remove';
	retryCount: number;
	createdAt: Date;
}

// Simple in-memory queue implementation
class ProcessingQueue {
	private queue: (() => Promise<void>)[] = [];
	private isProcessing = false;
	private maxConcurrent = 2; // Process up to 2 documents simultaneously
	private currentProcessing = 0;

	async add(processor: () => Promise<void>): Promise<void> {
		this.queue.push(processor);

		if (!this.isProcessing) {
			this.processQueue();
		}
	}

	private async processQueue(): Promise<void> {
		if (
			this.queue.length === 0 ||
			this.currentProcessing >= this.maxConcurrent
		) {
			if (this.currentProcessing === 0) {
				this.isProcessing = false;
			}
			return;
		}

		this.isProcessing = true;
		this.currentProcessing++;
		const processor = this.queue.shift();

		try {
			if (processor) {
				await processor();
			} else {
				logger.warn(
					'Processor was unexpectedly undefined in ProcessingQueue',
				);
			}
		} catch (error) {
			logger.error('Error processing queue item:', error);
		} finally {
			this.currentProcessing--;
			// Continue processing the queue
			this.processQueue();
		}
	}
}

/**
 * Service to handle integration between the Document system and RAG system
 */
class DocumentRagIntegrationService {
	private processingQueue: RagProcessingQueue[] = [];
	private isProcessing = false;
	private readonly maxRetries = 3;
	private readonly processingInterval = 5000; // 5 seconds
	private readonly systemDocumentsDirectory: string;
	private readonly maxPathResolveRetries = 2;
	private readonly pathResolveBackoffMs = 500;

	constructor() {
		this.systemDocumentsDirectory =
			process.env.SYSTEM_DOCUMENTS_DIR ||
			path.join(process.cwd(), 'assets', 'system-documents');
		// Defer queue start until enterprise init completes to avoid early path resolution races
		(async () => {
			try {
				const { enterpriseCloudSystemDocumentService } = await import('../../../services/enterpriseCloudSystemDocumentService');
				const waitStart = Date.now();
				let waited = 0;
				while (!enterpriseCloudSystemDocumentService.isInitialized() && waited < 30000) {
					await new Promise(r => setTimeout(r, 250));
					waited = Date.now() - waitStart;
				}
				this.startQueueProcessor();
				logger.info('DocumentRagIntegrationService initialized (queue started)');
			} catch (e) {
				// Fallback: still start the queue to avoid deadlock
				this.startQueueProcessor();
				logger.warn('Started RAG queue without enterprise init gate due to error:', e);
			}
		})();
	}

	/**
	 * Get the correct file path for a document (handles both system docs and regular uploads)
	 */
		private async getDocumentFilePath(document: Document | SystemDocument): Promise<string> {
			// Determine if this is a system document (lives in GCS system docs bucket)
			const isSystemDocument = 'isSystemDocument' in document ? document.isSystemDocument : false;

			// For regular user uploads, rely on the standard storage path resolution/caching
			if (!isSystemDocument) {
				return await fileStorage.getLocalFilePath(document.fileReference);
			}

			// System documents: resolve using the enterprise cloud service
			const ref = document.fileReference || '';
			// Lazy import to avoid circular deps and only load when needed
			const { enterpriseCloudSystemDocumentService } = await import('../../../services/enterpriseCloudSystemDocumentService');

			// Helper detectors
			const looksLikeContentHash = (val: string) =>
				!!val && !val.includes('.') && (/[A-Za-z0-9+/=]{20,}/.test(val) || /[a-f0-9]{32,}/i.test(val)); // base64 or hex

			// IMPORTANT: Check for content-hash FIRST. Also use metadata.contentHash if available.
			const contentHashCandidate = looksLikeContentHash(ref)
				? ref
				: (('metadata' in document && (document as any).metadata?.contentHash) || '');
			if (contentHashCandidate && looksLikeContentHash(contentHashCandidate)) {
				const local = await enterpriseCloudSystemDocumentService.downloadDocumentByContentHash(contentHashCandidate);
				if (local) return local;
			}

			// If not a content hash, check if it looks like a cloud path (may include folders)
			if (ref.includes('/')) {
				// Use filename-based download (service resolves to current cloud path)
				const base = path.basename(ref);
				const localByName = await enterpriseCloudSystemDocumentService.downloadDocumentByFilename(base);
				if (localByName) return localByName;
				// Do NOT fall back to legacy local path in production; signal unresolved
				throw new Error('UNRESOLVED_SYSTEM_DOC_PATH');
			}

			// Legacy – a plain filename like "32-5.pdf"
			if (ref.toLowerCase().endsWith('.pdf')) {
				const localByName = await enterpriseCloudSystemDocumentService.downloadDocumentByFilename(ref);
				if (localByName) return localByName;
				throw new Error('UNRESOLVED_SYSTEM_DOC_PATH');
			}

			// Default fallback: unresolved
			throw new Error('UNRESOLVED_SYSTEM_DOC_PATH');
		}

	/**
	 * Queue a document for RAG processing
	 */
	async queueDocumentForRagProcessing(documentId: string): Promise<void> {
		try {
			// Check if it's a regular document or system document
			let regularDoc = await Document.findByPk(documentId);
			let systemDoc = await SystemDocument.findByPk(documentId);

			if (!regularDoc && !systemDoc) {
				// Fallback: support callers passing logical documentId field by looking it up and using PK
				systemDoc = await SystemDocument.findOne({ where: { documentId } });
				if (!systemDoc) {
					regularDoc = await Document.findOne({ where: { documentId } as any });
				}
				if (!regularDoc && !systemDoc) {
					throw new Error(`Document not found: ${documentId}`);
				}
				// Swap to PK for queueing
				documentId = (regularDoc?.id || systemDoc?.id) as any;
			}

			const documentType = regularDoc ? 'regular' : 'system';

			// Add to queue
			this.addToQueue({
				documentId,
				documentType,
				operation: 'process',
				retryCount: 0,
				createdAt: new Date()
			});

			logger.info(`Queued ${documentType} document ${documentId} for RAG processing`);

		} catch (error) {
			logger.error(`Error queuing document ${documentId} for RAG processing:`, error);
			throw error;
		}
	}

	/**
	 * Queue a document for RAG removal
	 */
	async queueDocumentForRagRemoval(documentId: string): Promise<void> {
		try {
			// Check document type
			const regularDoc = await Document.findByPk(documentId);
			const systemDoc = await SystemDocument.findByPk(documentId);

			if (!regularDoc && !systemDoc) {
				throw new Error(`Document not found: ${documentId}`);
			}

			const documentType = regularDoc ? 'regular' : 'system';

			this.addToQueue({
				documentId,
				documentType,
				operation: 'remove',
				retryCount: 0,
				createdAt: new Date()
			});

			logger.info(`Queued ${documentType} document ${documentId} for RAG removal`);

		} catch (error) {
			logger.error(`Error queuing document ${documentId} for RAG removal:`, error);
			throw error;
		}
	}

	/**
	 * Remove a document from RAG system (works for both regular and system docs)
	 */
	async removeDocumentFromRag(document: Document | SystemDocument): Promise<void> {
		try {
			const documentId = document.id;
			const isSystemDoc = document instanceof SystemDocument;

			logger.info(`Removing ${isSystemDoc ? 'system' : 'regular'} document ${documentId} from RAG`);

			// FIXED: Use the correct method name
			await vectorDatabaseService.deleteDocumentVectors(documentId);

			logger.info(`Successfully removed document ${documentId} from RAG`);

		} catch (error) {
			logger.error(`Error removing document from RAG:`, error);
			throw error;
		}
	}

	/**
	 * Process a regular document for RAG
	 */
	async processRegularDocumentForRag(document: Document): Promise<void> {
		try {
			logger.info(`Processing regular document ${document.id} for RAG`);

			// Get file path using the correct FileStorage method
			const filePath = await this.getDocumentFilePath(document);

			// Create metadata for RAG
			const metadata: DocumentMetadata = {
				documentId: document.id,
				title: document.name,
				source: 'user_upload',
				documentType: document.documentType,
				lastUpdated: document.lastModifiedDate.toISOString(),
				accessPermissions: {
					read: document.accessPermissions.read,
				},
				isSystemDocument: false,
				// Include user-specific context
				realtorId: document.realtorId,
			};

			// Add enhanced metadata if available
			if (document.ragMetadata) {
				metadata.enhanced = {
					documentSummary: document.ragMetadata.documentSummary || '',
					keyTopics: document.ragMetadata.keyTopics || [],
					contentTags: document.ragMetadata.contentTags || [],
					complexityLevel: document.ragMetadata.complexityLevel || 'intermediate',
					contentFormat: document.ragMetadata.contentFormat || 'document',
					toneAndStyle: document.ragMetadata.toneAndStyle || 'professional',
					targetAudience: document.ragMetadata.targetAudience || ['general'],
					primaryKeywords: document.ragMetadata.primaryKeywords || [],
					secondaryKeywords: document.ragMetadata.secondaryKeywords || [],
					synonymsAndRelatedTerms: document.ragMetadata.synonymsAndRelatedTerms || [],
					industryTerminology: document.ragMetadata.industryTerminology || [],
					enhancementModel: document.ragMetadata.enhancementModel || 'default',
					lastEnhanced: new Date().toISOString(),
                    
					// Optional properties with defaults
					propertyFeatures: document.ragMetadata.propertyFeatures,
					locationCharacteristics: document.ragMetadata.locationCharacteristics,
					marketInsights: document.ragMetadata.marketInsights,
					financialDetails: document.ragMetadata.financialDetails,
					legalConsiderations: document.ragMetadata.legalConsiderations,
					transactionType: document.ragMetadata.transactionType,
					peopleReferenced: document.ragMetadata.peopleReferenced,
					organizationsReferenced: document.ragMetadata.organizationsReferenced,
					locationsReferenced: document.ragMetadata.locationsReferenced,
					timeReferences: document.ragMetadata.timeReferences,
					numericalData: document.ragMetadata.numericalData,
					sentimentAndTone: document.ragMetadata.sentimentAndTone,
					relevanceScore: document.ragMetadata.relevanceScore,
					confidenceLevel: document.ragMetadata.confidenceLevel
				};
			}

			// Process the file
			await documentProcessingService.processFile(filePath, metadata);

			logger.info(`Successfully processed regular document ${document.id} for RAG`);

		} catch (error) {
			logger.error(`Error processing regular document ${document.id} for RAG:`, error);
			throw error;
		}
	}

	/**
	 * Process a system document for RAG
	 */
	async processSystemDocumentForRag(document: SystemDocument): Promise<void> {
		try {
			logger.info(`Processing system document ${document.id} for RAG`);

			// Resolve path with limited retries/backoff to avoid early startup races
			const filePath = await this.resolveWithRetry(() => this.getDocumentFilePath(document));

			// Create metadata for RAG
			const metadata: DocumentMetadata = {
				documentId: document.id,
				title: document.title,
				source: 'system',
				documentType: document.documentType,
				lastUpdated: document.lastModifiedDate.toISOString(),
				accessPermissions: {
					read: ['*'], // System documents are readable by all
				},
				isSystemDocument: true,
			};

			// Add enhanced metadata
			if (document.metadata.tags) {
				metadata.enhanced = {
					keyTopics: document.metadata.tags,
					contentTags: document.metadata.tags,
					primaryKeywords: document.metadata.tags,
					documentSummary: document.description || `System document: ${document.title}`,
					complexityLevel: 'intermediate',
					contentFormat: document.documentType,
					targetAudience: ['real estate professionals'],
					lastEnhanced: new Date().toISOString(),
					enhancementModel: 'system',
					toneAndStyle: 'professional',
					secondaryKeywords: document.metadata.tags || [],
					synonymsAndRelatedTerms: document.metadata.tags || [],
					industryTerminology: document.metadata.tags || []				
				};
			}

			// Process the file
			await documentProcessingService.processFile(filePath, metadata);

			// Update system document status
			await document.update({
				ragProcessingStatus: 'completed'
			});

			logger.info(`Successfully processed system document ${document.id} for RAG`);

		} catch (error) {
			// Update system document status on failure
			if (document instanceof SystemDocument) {
				await document.update({
					ragProcessingStatus: 'failed'
				});
			}

			// Downgrade noisy unresolved-path errors on first attempts
			if (error instanceof Error && error.message === 'UNRESOLVED_SYSTEM_DOC_PATH') {
				logger.warn(`System doc ${document.id} not yet resolved; will retry via queue/backoff.`);
			} else {
				logger.error(`Error processing system document ${document.id} for RAG:`, error);
			}
			throw error;
		}
	}

	/**
	 * Get RAG processing status
	 */
	async getRagProcessingStatus(): Promise<{
		queueLength: number;
		isProcessing: boolean;
		recentProcessed: number;
		recentFailed: number;
	}> {
		return {
			queueLength: this.processingQueue.length,
			isProcessing: this.isProcessing,
			recentProcessed: 0, // Would be tracked in a database
			recentFailed: 0,    // Would be tracked in a database
		};
	}

	/**
	 * CRITICAL FIX: Reprocess all system documents for RAG with batching
	 */
	async reprocessAllSystemDocuments(): Promise<void> {
		try {
			logger.info('Starting batched reprocessing of system documents for RAG');

			// CRITICAL FIX: Use pagination to avoid loading all documents at once
			const batchSize = 50;
			let offset = 0;
			let hasMore = true;
			let totalQueued = 0;

			while (hasMore) {
				const systemDocuments = await SystemDocument.findAll({
					where: { 
						isRagEnabled: true,
						isSystemDocument: true 
					},
					limit: batchSize,
					offset: offset,
					order: [['createdDate', 'ASC']]
				});

				if (systemDocuments.length === 0) {
					hasMore = false;
					continue;
				}

				// Queue documents with delay to prevent overwhelming the system
				for (const doc of systemDocuments) {
					await this.queueDocumentForRagProcessing(doc.id);
					totalQueued++;
					
					// Add small delay between queueing
					await new Promise(resolve => setTimeout(resolve, 10));
				}

				offset += batchSize;
				hasMore = systemDocuments.length === batchSize;

				// Force garbage collection between batches
				if (global.gc) {
					global.gc();
				}

				// Add delay between batches
				if (hasMore) {
					await new Promise(resolve => setTimeout(resolve, 1000)); // 1 second delay
				}

				logger.info(`Processed batch of ${systemDocuments.length} documents, total queued: ${totalQueued}`);
			}

			logger.info(`Queued ${totalQueued} system documents for RAG reprocessing`);

		} catch (error) {
			logger.error('Error reprocessing all system documents:', error);
			throw error;
		}
	}

	/**
	 * Private methods for queue management
	 */

	private addToQueue(item: RagProcessingQueue): void {
		// Check if item already exists in queue
		const existingIndex = this.processingQueue.findIndex(
			queueItem => queueItem.documentId === item.documentId && 
			queueItem.operation === item.operation
		);

		if (existingIndex !== -1) {
			// Update existing item
			this.processingQueue[existingIndex] = item;
		} else {
			// Add new item
			this.processingQueue.push(item);
		}
	}

	private startQueueProcessor(): void {
		setInterval(async () => {
			if (this.isProcessing) return;
			if (this.processingQueue.length === 0) return;
			await this.processQueue();
		}, this.processingInterval);
	}

	/**
	 * Get basic vector DB metrics for health reporting
	 */
	async getVectorMetrics(): Promise<{ vectors?: number; points?: number }> {
		try {
			const info = await vectorDatabaseService.getCollectionInfo();
			return { vectors: info.vectors_count, points: info.points_count };
		} catch (e) {
			logger.warn('Unable to fetch vector DB metrics', e);
			return {};
		}
	}

	private async processQueue(): Promise<void> {
		if (this.isProcessing || this.processingQueue.length === 0) {
			return;
		}

		this.isProcessing = true;

		try {
			const item = this.processingQueue.shift();
			if (!item) return;

			logger.info(`Processing RAG queue item: ${item.documentType} document ${item.documentId} - ${item.operation}`);

			if (item.operation === 'process') {
				await this.processDocumentFromQueue(item);
			} else if (item.operation === 'remove') {
				await this.removeDocumentFromQueue(item);
			}

			logger.info(`Successfully processed RAG queue item: ${item.documentId}`);

		} catch (error) {
			logger.error('Error processing RAG queue item:', error);

			// Handle retry logic
			const item = this.processingQueue[0]; // The item we just tried to process
			if (item && item.retryCount < this.maxRetries) {
				item.retryCount++;
				this.addToQueue(item);
				logger.info(`Retrying RAG processing for ${item.documentId} (attempt ${item.retryCount})`);
			} else if (item) {
				logger.error(`Max retries reached for RAG processing of ${item.documentId}`);
			}

		} finally {
			this.isProcessing = false;
		}
	}

	private async resolveWithRetry<T>(fn: () => Promise<T>): Promise<T> {
		let lastErr: any;
		for (let i = 0; i <= this.maxPathResolveRetries; i++) {
			try {
				return await fn();
			} catch (e) {
				lastErr = e;
				if (e instanceof Error && e.message === 'UNRESOLVED_SYSTEM_DOC_PATH') {
					if (i < this.maxPathResolveRetries) {
						await new Promise(r => setTimeout(r, this.pathResolveBackoffMs * (i + 1)));
						continue;
					}
				}
				break;
			}
		}
		throw lastErr;
	}

	private async processDocumentFromQueue(item: RagProcessingQueue): Promise<void> {
		if (item.documentType === 'regular') {
			const document = await Document.findByPk(item.documentId);
			if (document && document.isRagEnabled) {
				await this.processRegularDocumentForRag(document);
			}
		} else if (item.documentType === 'system') {
			const document = await SystemDocument.findByPk(item.documentId);
			if (document && document.isRagEnabled) {
				await this.processSystemDocumentForRag(document);
			}
		}
	}

	private async removeDocumentFromQueue(item: RagProcessingQueue): Promise<void> {
		// FIXED: Use the correct method name
		await vectorDatabaseService.deleteDocumentVectors(item.documentId);
		
		// Update document status if it's a system document
		if (item.documentType === 'system') {
			const document = await SystemDocument.findByPk(item.documentId);
			if (document) {
				await document.update({
					ragProcessingStatus: undefined
				});
			}
		}
	}

	/**
	 * Utility method to check if a document is processed in RAG
	 */
	async isDocumentInRag(documentId: string): Promise<boolean> {
		try {
			// FIXED: Use the correct method with proper parameters
			const result = await vectorDatabaseService.search(
				new Array(1536).fill(0), // Dummy vector for filter-only search
				{
					must: [{
						key: 'metadata.documentId',
						match: { value: documentId }
					}]
				},
				1
			);

			return result.length > 0;

		} catch (error) {
			logger.error(`Error checking if document ${documentId} is in RAG:`, error);
			return false;
		}
	}

	/**
	 * Get documents that are in RAG but not in database (cleanup utility)
	 */
	async getOrphanedRagDocuments(): Promise<string[]> {
		try {
			// This would be implemented based on your vector database structure
			// For now, return empty array as this requires specific vector DB queries
			logger.info('Checking for orphaned RAG documents...');
			return [];

		} catch (error) {
			logger.error('Error checking for orphaned RAG documents:', error);
			return [];
		}
	}

	/**
	 * Clean up orphaned documents from RAG system
	 */
	async cleanupOrphanedRagDocuments(): Promise<number> {
		try {
			const orphanedIds = await this.getOrphanedRagDocuments();
			
			for (const documentId of orphanedIds) {
				// FIXED: Use the correct method name
				await vectorDatabaseService.deleteDocumentVectors(documentId);
			}

			logger.info(`Cleaned up ${orphanedIds.length} orphaned documents from RAG`);
			return orphanedIds.length;

		} catch (error) {
			logger.error('Error cleaning up orphaned RAG documents:', error);
			throw error;
		}
	}

	/**
	 * Process a document for RAG when it's marked as RAG-enabled
	 * @param document The document to process
	 */
	async processDocumentForRag(document: Document): Promise<boolean> {
		try {
			logger.info(`Processing document ${document.id} for RAG`);

			// Skip if document is not RAG-enabled
			if (!document.isRagEnabled) {
				logger.info(
					`Document ${document.id} is not RAG-enabled, skipping RAG processing`,
				);
				return false;
			}

			// Update document to indicate RAG processing is in progress
			const inProgressMetadata = {
				...(document.ragMetadata || {}),
				ragProcessingStatus: 'processing',
				ragProcessingStarted: new Date().toISOString(),
			};

			await document.update({
				ragMetadata: inProgressMetadata,
			});

			logger.info(
				`Updated document ${document.id} with RAG processing status: processing`,
			);

			// Get the file path using the correct path resolution method with retry/backoff
			const filePath = await this.resolveWithRetry(() => this.getDocumentFilePath(document));

			// Check if file exists with one retry before warning
			try {
				await fs.access(filePath, fs.constants.F_OK);
			} catch (error) {
				await new Promise(r => setTimeout(r, 500));
				try {
					await fs.access(filePath, fs.constants.F_OK);
				} catch (_error) {
					logger.warn(`File not found for document ${document.id} after retry; deferring. ref=${document.fileReference}`);

				// Update document to indicate RAG processing failed
				const errorMetadata = {
					...inProgressMetadata,
					ragProcessingStatus: 'failed',
					ragProcessingError: 'File not found',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				return false;
				}
			}

			// Prepare metadata for RAG - IMPORTANT: Now include access permissions
			const ragMetadata: DocumentMetadata = {
				documentId: document.id.toString(),
				title: document.name,
				source: 'file',
				documentType: this.mapDocumentType(document.documentType),
				lastUpdated: document.lastModifiedDate.toISOString(),
				// Include client and home information if available
				...(document.clientId ? { clientId: document.clientId } : {}),
				...(document.homeId ? { homeId: document.homeId } : {}),
				// Add realtorId who owns the document
				realtorId: document.realtorId,
				// Add access permissions to metadata
				accessPermissions: {
					read: document.accessPermissions.read || [],
					// No need to include write/delete permissions for RAG
				},
				// Add a flag to indicate if this is a system document (accessible to all)
				isSystemDocument:
					document.ragMetadata?.isSystemDocument === true,
			};

			// Add any custom metadata from the document
			if (
				document.ragMetadata &&
				typeof document.ragMetadata === 'object'
			) {
				// Filter out our internal tracking fields
				const customMetadata = { ...document.ragMetadata };
				delete customMetadata.ragProcessingStatus;
				delete customMetadata.ragProcessingStarted;
				delete customMetadata.ragProcessingCompleted;
				delete customMetadata.ragProcessingError;
				delete customMetadata.ragDocumentId;
				delete customMetadata.ragRemovedAt;

				// Add remaining custom metadata
				Object.assign(ragMetadata, customMetadata);
			}

			// Remove any existing document with this ID from RAG before creating a new one
			try {
				// Try to delete by document ID
				await documentManagementService.deleteDocument(
					document.id.toString(),
				);
				logger.info(
					`Removed existing document ${document.id} from RAG by document ID`,
				);

				// Also try to delete by RAG document ID if it exists
				const ragDocumentId = document.ragMetadata?.ragDocumentId;
				if (ragDocumentId) {
					await documentManagementService.deleteDocument(
						ragDocumentId,
					);
					logger.info(
						`Removed existing document ${document.id} from RAG by RAG document ID ${ragDocumentId}`,
					);
				}
			} catch (deleteError) {
				// Ignore errors, document might not exist in RAG
				logger.debug(
					`No existing document found in RAG for ${document.id}, or error removing:`,
					deleteError,
				);
			}

			// Create document in RAG system
			let documentInfo: DocumentInfo;

			try {
				documentInfo =
					await documentManagementService.createDocumentFromFile(
						filePath,
						ragMetadata,
					);
			} catch (processingError) {
				// If direct file processing fails, try to extract text first
				logger.warn(
					`Error processing document directly, attempting text extraction: ${processingError}`,
				);

				try {
					// Extract text from the document
					let extractedText: string;
					const fileExtension = path.extname(filePath).toLowerCase();

					if (fileExtension === '.pdf') {
						extractedText =
							await documentProcessingService.extractTextFromPdfWithLlamaParse(
								filePath,
							);
					} else if (
						fileExtension === '.html' ||
						fileExtension === '.htm'
					) {
						const html = await fs.readFile(filePath, 'utf-8');
						extractedText =
							documentProcessingService.extractTextFromHtmlString(
								html,
							);
					} else {
						extractedText = await fs.readFile(filePath, 'utf-8');
					}

					// Create document from extracted text
					documentInfo =
						await documentManagementService.createDocumentFromText(
							extractedText,
							ragMetadata,
						);
				} catch (extractionError) {
					logger.error(
						`Error extracting text from document: ${extractionError}`,
					);
					throw new Error(
						`Failed to process document: ${extractionError}`,
					);
				}
			}

			logger.info(
				`Successfully processed document ${document.id} for RAG, created RAG document ${documentInfo.id}`,
			);

			// Update RAG metadata with success information
			const successMetadata = {
				...inProgressMetadata,
				ragDocumentId: documentInfo.id,
				ragProcessingStatus: 'completed',
				ragProcessingCompleted: new Date().toISOString(),
			};

			// Update the document with the RAG document ID and status
			await document.update({
				ragMetadata: successMetadata,
			});

			logger.info(
				`Updated document ${document.id} with RAG document ID ${documentInfo.id} and status: completed`,
			);

			return true;
		} catch (error) {
			logger.error(
				`Error processing document ${document.id} for RAG:`,
				error,
			);

			// Update document to indicate RAG processing failed
			try {
				const errorMetadata = {
					...(document.ragMetadata || {}),
					ragProcessingError:
						error instanceof Error ? error.message : String(error),
					ragProcessingStatus: 'failed',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				logger.info(
					`Updated document ${document.id} with RAG processing error and status: failed`,
				);
			} catch (updateError) {
				logger.error(
					`Error updating document ${document.id} with RAG processing error:`,
					updateError,
				);
			}

			return false;
		}
	}

	/**
	 * Map document type to RAG document type
	 * @param documentType The document type from the Document system
	 * @returns The corresponding document type for the RAG system
	 */
	private mapDocumentType(documentType: string): string {
		// Map from document system document types to RAG system document types
		const typeMap: Record<string, string> = {
			contract: 'legal',
			listing: 'listing',
			market_report: 'market_report',
			renovation_plan: 'renovation',
			financing: 'financing',
			neighborhood_info: 'neighborhood',
			legal: 'legal',
		};

		return typeMap[documentType.toLowerCase()] || 'general';
	}

	/**
	 * Handle RAG processing with fallback for Qdrant errors
	 * @param document The document to process
	 */
	async processDocumentForRagWithFallback(
		document: Document,
	): Promise<boolean> {
		try {
			return await this.processDocumentForRag(document);
		} catch (error) {
			logger.error(
				`Error in primary RAG processing for document ${document.id}:`,
				error,
			);

			// Check if it's a Qdrant-specific error
			const isQdrantError =
				error instanceof Error &&
				(error.message.includes('Qdrant') ||
					error.stack?.includes('qdrant') ||
					error.message.includes('PayloadFieldSchema'));

			if (isQdrantError) {
				logger.info(
					`Attempting fallback processing for document ${document.id} due to Qdrant error`,
				);
				return await this.processDocumentWithFallback(document);
			}

			// For non-Qdrant errors, rethrow
			throw error;
		}
	}

	/**
	 * Process document with fallback approach that doesn't rely on vector DB
	 * This stores the document text in document metadata instead of vector DB
	 */
	private async processDocumentWithFallback(
		document: Document,
	): Promise<boolean> {
		try {
			logger.info(
				`Processing document ${document.id} using fallback approach`,
			);

			// Update document to indicate fallback processing is in progress
			const inProgressMetadata = {
				...(document.ragMetadata || {}),
				ragProcessingStatus: 'processing_fallback',
				ragProcessingStarted: new Date().toISOString(),
			};

			await document.update({
				ragMetadata: inProgressMetadata,
			});

			// Get the file path using the correct path resolution method
			const filePath = await this.getDocumentFilePath(document);

			// Check if file exists
			try {
				await fs.access(filePath, fs.constants.F_OK);
			} catch (error) {
				logger.error(
					`File not found for document ${document.id}: ${document.fileReference}`,
				);

				// Update document to indicate fallback processing failed
				const errorMetadata = {
					...inProgressMetadata,
					ragProcessingStatus: 'failed',
					ragProcessingError: 'File not found',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				return false;
			}

			// Extract text from the document
			let extractedText: string;
			try {
				const fileExtension = path.extname(filePath).toLowerCase();

				if (fileExtension === '.pdf') {
					extractedText =
						await documentProcessingService.extractTextFromPdfWithLlamaParse(
							filePath,
						);
				} else if (
					fileExtension === '.html' ||
					fileExtension === '.htm'
				) {
					const html = await fs.readFile(filePath, 'utf-8');
					extractedText =
						documentProcessingService.extractTextFromHtmlString(
							html,
						);
				} else {
					extractedText = await fs.readFile(filePath, 'utf-8');
				}

				logger.info(
					`Extracted ${extractedText.length} characters from ${filePath}`,
				);
			} catch (extractError) {
				logger.error(
					`Error extracting text from document ${document.id}:`,
					extractError,
				);

				// Update document to indicate fallback processing failed
				const errorMetadata = {
					...inProgressMetadata,
					ragProcessingStatus: 'failed',
					ragProcessingError: `Error extracting text: ${extractError instanceof Error ? extractError.message : String(extractError)}`,
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				return false;
			}

			// Split the text into chunks (smaller chunks for metadata storage)
			const chunkSize = 2000; // Smaller chunk size for metadata
			const chunks: string[] = [];

			for (let i = 0; i < extractedText.length; i += chunkSize) {
				chunks.push(extractedText.substring(i, i + chunkSize));
			}

			logger.info(
				`Split document into ${chunks.length} chunks for fallback storage`,
			);

			// Generate a unique ID for this RAG document (not using vector DB)
			const ragDocId = uuidv4();

			// Store the document metadata with text chunks embedded
			const successMetadata = {
				...inProgressMetadata,
				ragDocumentId: ragDocId,
				ragProcessingStatus: 'completed_fallback',
				ragProcessingMethod: 'metadata_storage',
				ragContentChunks: chunks,
				ragProcessingCompleted: new Date().toISOString(),
				ragContentSummary:
					extractedText.substring(0, 500) +
					(extractedText.length > 500 ? '...' : ''),
			};

			// Update the document with the chunks and status
			await document.update({
				ragMetadata: successMetadata,
			});

			logger.info(
				`Completed fallback processing for document ${document.id} with ragDocId ${ragDocId}`,
			);
			logger.info(
				`Stored ${chunks.length} text chunks in document metadata`,
			);

			return true;
		} catch (error) {
			logger.error(
				`Error in fallback processing for document ${document.id}:`,
				error,
			);

			// Update document to indicate fallback processing failed
			try {
				const errorMetadata = {
					...(document.ragMetadata || {}),
					ragProcessingError:
						error instanceof Error ? error.message : String(error),
					ragProcessingStatus: 'failed',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});
			} catch (updateError) {
				logger.error(
					`Error updating document ${document.id} metadata after fallback failure:`,
					updateError,
				);
			}

			return false;
		}
	}

	/**
	 * CRITICAL FIX: Check and repair RAG integration with batching to prevent memory exhaustion
	 */
	async repairRagIntegration(): Promise<{
		processed: number;
		removed: number;
		failed: number;
	}> {
		logger.info('Starting batched RAG integration repair process');

		const stats = {
			processed: 0,
			removed: 0,
			failed: 0,
		};

		try {
			// CRITICAL FIX: Use pagination to avoid loading all documents at once
			const batchSize = 100;
			let offset = 0;
			let hasMore = true;
			let totalProcessed = 0;

			while (hasMore) {
				const documents = await Document.findAll({
					limit: batchSize,
					offset: offset,
					order: [['createdAt', 'ASC']]
				});

				if (documents.length === 0) {
					hasMore = false;
					continue;
				}

				totalProcessed += documents.length;
				logger.info(`Processing batch of ${documents.length} documents, total processed: ${totalProcessed}`);

				for (const document of documents) {
					try {
						if (document.isRagEnabled) {
							// Check if document needs processing
							const needsProcessing =
								!document.ragMetadata?.ragDocumentId ||
								document.ragMetadata?.ragProcessingStatus ===
									'failed';

							if (needsProcessing) {
								await this.queueDocumentForRagProcessing(
									document.id,
								);
								stats.processed++;
							}
						} else if (document.ragMetadata?.ragDocumentId) {
							// Document has RAG ID but is not RAG-enabled, needs removal
							await this.queueDocumentForRagRemoval(document.id);
							stats.removed++;
						}

						// Add small delay between documents to prevent overwhelming
						await new Promise(resolve => setTimeout(resolve, 5));

					} catch (error) {
						logger.error(
							`Error repairing RAG integration for document ${document.id}:`,
							error,
						);
						stats.failed++;
					}
				}

				offset += batchSize;
				hasMore = documents.length === batchSize;

				// Force garbage collection between batches
				if (global.gc) {
					global.gc();
				}

				// Add delay between batches
				if (hasMore) {
					await new Promise(resolve => setTimeout(resolve, 500)); // 500ms delay
				}
			}

			logger.info(
				`RAG integration repair completed: ${stats.processed} processed, ${stats.removed} removed, ${stats.failed} failed`,
			);
			return stats;
		} catch (error) {
			logger.error('Error in RAG integration repair process:', error);
			throw error;
		}
	}
}

export default new DocumentRagIntegrationService();
