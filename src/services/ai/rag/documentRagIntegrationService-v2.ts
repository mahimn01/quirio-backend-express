// services/rag/documentRagIntegrationService-v2.ts
// COMPLETE ARCHITECTURAL OVERHAUL: Persistent, Resumable, Non-blocking RAG Processing

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { Op, Transaction } from 'sequelize';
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
import { RagProcessingQueue } from '../../../models/ragProcessingQueue.model';
import { enterpriseCloudSystemDocumentService } from '../../enterpriseCloudSystemDocumentService';
import db from '../../../models';

interface ProcessingStats {
	pending: number;
	processing: number;
	completed: number;
	failed: number;
	total: number;
}

/**
 * ENTERPRISE-GRADE RAG INTEGRATION SERVICE V2
 * 
 * KEY ARCHITECTURAL IMPROVEMENTS:
 * 1. PERSISTENT DATABASE QUEUE - Never loses progress on restart
 * 2. VECTOR EXISTENCE CHECKING - No duplicate processing
 * 3. NON-BLOCKING PROCESSING - Doesn't block main document flow
 * 4. COMPREHENSIVE RESUMABILITY - Perfect restart behavior
 * 5. GRANULAR STATUS TRACKING - Full visibility into processing
 * 6. ENTERPRISE ERROR HANDLING - Robust retry mechanisms
 * 7. MEMORY OPTIMIZED - Batched processing with cleanup
 */
class DocumentRagIntegrationServiceV2 {
	private readonly BATCH_SIZE = Math.max(1, parseInt(process.env.RAG_BATCH_SIZE || '', 10) || 2); // Default 2 for lower DB load
	private readonly PROCESSING_INTERVAL = Math.max(1000, parseInt(process.env.RAG_PROCESSING_INTERVAL_MS || '', 10) || 10000); // Default 10s
	private readonly CLEANUP_INTERVAL = 3600000; // 1 hour
	private readonly MAX_PROCESSING_TIME = 1800000; // 30 minutes timeout for recovery of stuck items
	private readonly OPERATION_TIMEOUT_MS = Math.max(60000, parseInt(process.env.RAG_OPERATION_TIMEOUT_MS || '', 10) || 300000); // 5 minutes per item
	
	private processingTimer?: NodeJS.Timeout;
	private cleanupTimer?: NodeJS.Timeout;
	private isInitialized = false;
	private isProcessing = false;

	/**
	 * Initialize the service
	 */
	async initialize(): Promise<void> {
		if (this.isInitialized) {
			return;
		}

		logger.info('🚀 Initializing Enterprise RAG Integration Service V2');

		// Ensure database table exists
		await this.ensureQueueTableExists();

		// Recover any stuck processing items
		await this.recoverStuckProcessingItems();

		// Start background processors
		this.startQueueProcessor();
		this.startCleanupProcessor();

		this.isInitialized = true;
		logger.info('✅ Enterprise RAG Integration Service V2 initialized successfully');
	}

	/**
	 * CRITICAL: Ensure queue table exists (for migration safety)
	 */
	private async ensureQueueTableExists(): Promise<void> {
		try {
			await RagProcessingQueue.findOne({ limit: 1 });
			logger.info('✅ RAG processing queue table verified');
		} catch (error) {
			logger.error('❌ RAG processing queue table not found - migration required!', error);
			throw new Error('RAG processing queue table missing - run migrations');
		}
	}

	/**
	 * RECOVERY: Handle stuck processing items on startup
	 */
	private async recoverStuckProcessingItems(): Promise<void> {
		const stuckItems = await RagProcessingQueue.findAll({
			where: {
				status: 'processing',
				processingStartedAt: {
					[Op.lt]: new Date(Date.now() - this.MAX_PROCESSING_TIME)
				}
			}
		});

		if (stuckItems.length > 0) {
			logger.warn(`🔄 Recovering ${stuckItems.length} stuck processing items`);
			
			for (const item of stuckItems) {
				await item.update({
					status: 'pending',
					processingStartedAt: undefined,
					lastError: 'Recovered from stuck processing state'
				});
			}
			
			logger.info(`✅ Recovered ${stuckItems.length} stuck items`);
		}
	}

	/**
	 * QUEUE MANAGEMENT: Add document to processing queue with duplicate prevention
	 */
	async queueDocumentForRagProcessing(documentId: string, operation: 'process' | 'remove' | 'reprocess' = 'process'): Promise<void> {
		try {
			// Check if it's a regular document or system document
			let regularDoc = await Document.findByPk(documentId);
			let systemDoc = await SystemDocument.findByPk(documentId);

			if (!regularDoc && !systemDoc) {
				// Fallback: support callers passing logical documentId field
				systemDoc = await SystemDocument.findOne({ where: { documentId } });
				if (!systemDoc) {
					regularDoc = await Document.findOne({ where: { documentId } as any });
				}
				if (!regularDoc && !systemDoc) {
					throw new Error(`Document not found: ${documentId}`);
				}
				// Use primary key for queueing
				documentId = (regularDoc?.id || systemDoc?.id) as any;
			}

			const documentType = regularDoc ? 'regular' : 'system';

			// CRITICAL: Check if vectors already exist (prevent duplicates)
			const vectorsExist = await this.checkVectorsExist(documentId);
			if (vectorsExist && operation !== 'reprocess') {
				logger.info(`⏩ Vectors already exist for ${documentType} document ${documentId}, skipping`);
				return;
			}

			// Check for existing queue entry
			const existingEntry = await RagProcessingQueue.findOne({
				where: {
					documentId,
					operation,
					status: ['pending', 'processing']
				}
			});

			if (existingEntry) {
				logger.info(`⏩ Document ${documentId} already queued for ${operation}`);
				return;
			}

			// Create new queue entry
			await RagProcessingQueue.create({
				documentId,
				documentType,
				operation,
				priority: operation === 'reprocess' ? 8 : 5, // Higher priority for reprocessing
				metadata: {
					queuedBy: 'documentRagIntegrationService',
					queuedAt: new Date().toISOString()
				}
			});

			logger.info(`📋 Queued ${documentType} document ${documentId} for RAG ${operation}`);

		} catch (error) {
			// Handle unique constraint violation gracefully
			if (error instanceof Error && error.name === 'SequelizeUniqueConstraintError' && (error as any).parent?.constraint === 'idx_rag_queue_unique_active') {
				logger.info(`⏩ Document ${documentId} already queued for ${operation} (caught race condition)`);
				return; // Treat as success since the document is already queued
			}
			
			logger.error(`❌ Error queuing document ${documentId} for RAG processing:`, error);
			throw error;
		}
	}

	/**
	 * VECTOR EXISTENCE CHECK: Prevent duplicate processing
	 */
	private async checkVectorsExist(documentId: string): Promise<boolean> {
		try {
			const count = await vectorDatabaseService.countByFilter({
				must: [{ key: 'documentId', match: { value: documentId } }]
			});
			return count > 0;
		} catch (error) {
			logger.warn(`Could not check vector existence for document ${documentId}:`, error);
			return false; // Assume vectors don't exist on error
		}
	}

	/**
	 * QUEUE PROCESSOR: Background processing with batching
	 */
	private startQueueProcessor(): void {
		this.processingTimer = setInterval(async () => {
			if (this.isProcessing) {
				return;
			}

			try {
				await this.processQueueBatch();
			} catch (error) {
				logger.error('Error in queue processor:', error);
			}
		}, this.PROCESSING_INTERVAL);

		logger.info(`🔄 Queue processor started (interval: ${this.PROCESSING_INTERVAL}ms)`);
	}

	/**
	 * BATCH PROCESSING: Process multiple queue items efficiently
	 */
	private async processQueueBatch(): Promise<void> {
		this.isProcessing = true;

		try {
			// Get next batch of pending items
			const queueItems = await RagProcessingQueue.findAll({
				where: { status: 'pending' },
				order: [['priority', 'DESC'], ['createdAt', 'ASC']],
				limit: this.BATCH_SIZE
			});

			if (queueItems.length === 0) {
				return;
			}

			logger.info(`🔄 Processing batch of ${queueItems.length} RAG queue items`);

			// Process items in parallel for maximum throughput
			const processingPromises = queueItems.map(item => this.processQueueItem(item));
			await Promise.allSettled(processingPromises);

			// Force garbage collection after batch
			if (global.gc) {
				global.gc();
			}

		} finally {
			this.isProcessing = false;
		}
	}

	/**
	 * INDIVIDUAL ITEM PROCESSING: Handle single queue item
	 */
	private async processQueueItem(queueItem: RagProcessingQueue): Promise<void> {
		// Removed transaction to avoid extra connection usage
		// const transaction: Transaction = await db.sequelize.transaction();

		try {
			// Mark as processing
			await queueItem.markAsProcessing();

			logger.info(`🔄 Processing ${queueItem.documentType} document ${queueItem.documentId} (${queueItem.operation})`);

			// Execute the operation with a timeout guard
			const op = (async () => {
				switch (queueItem.operation) {
					case 'process':
					case 'reprocess':
						await this.processDocumentVectors(queueItem.documentId, queueItem.documentType);
						break;
					case 'remove':
						await this.removeDocumentVectors(queueItem.documentId);
						break;
					default:
						throw new Error(`Unknown operation: ${queueItem.operation}`);
				}
			})();

			await Promise.race([
				op,
				new Promise((_, reject) => setTimeout(() => reject(new Error('Operation timeout')), this.OPERATION_TIMEOUT_MS))
			]);

			// Mark as completed
			await queueItem.markAsCompleted();
			logger.info(`✅ Completed ${queueItem.operation} for document ${queueItem.documentId}`);

		} catch (error) {
			// Removed transaction rollback
			
			const errorMessage = error instanceof Error ? error.message : 'Unknown error';
			logger.error(`❌ Failed to process document ${queueItem.documentId}:`, error);

			// Mark as failed
			await queueItem.markAsFailed(errorMessage);

			// Schedule retry if possible
			if (queueItem.canRetry()) {
				logger.info(`🔄 Scheduling retry for document ${queueItem.documentId} (attempt ${queueItem.retryCount + 1})`);
				
				// Add delay before retry (exponential backoff)
				const retryDelay = Math.min(60000 * Math.pow(2, queueItem.retryCount), 300000); // Max 5 minutes
				setTimeout(async () => {
					try {
						await queueItem.resetForRetry();
					} catch (retryError) {
						logger.error(`Failed to schedule retry for document ${queueItem.documentId}:`, retryError);
					}
				}, retryDelay);
			}
		}
	}

	/**
	 * VECTOR PROCESSING: Process document for RAG
	 */
	private async processDocumentVectors(documentId: string, documentType: 'regular' | 'system'): Promise<void> {
		// Find the document
		const document = documentType === 'regular' 
			? await Document.findByPk(documentId)
			: await SystemDocument.findByPk(documentId);

		if (!document) {
			throw new Error(`${documentType} document not found: ${documentId}`);
		}

		// Get document content
		const fileReference = document.fileReference;
		if (!fileReference) {
			throw new Error(`No file reference for document ${documentId}`);
		}

		// Check if file exists
		const fileExists = await fileStorage.fileExists(fileReference);
		if (!fileExists) {
			throw new Error(`File not found: ${fileReference}`);
		}

		// Get file stream for processing
		const fileStream = await fileStorage.openReadStream(fileReference);
		const tempPath = `/tmp/rag-processing-${documentId}-${Date.now()}.pdf`;
		
		try {
			// Save to temp file for processing
			const writeStream = await fs.open(tempPath, 'w');
			for await (const chunk of fileStream) {
				await writeStream.write(chunk as Buffer);
			}
			await writeStream.close();

			// Extract text content (tries LlamaParse first, then fallback methods)
			const textContent = await documentProcessingService.extractTextFromPdfWithLlamaParse(tempPath);
			if (!textContent || textContent.length < 100) {
				throw new Error('Insufficient text content extracted');
			}

			// Process with vector database
			const metadata: DocumentMetadata = {
				documentId,
				title: (document as any).name || (document as any).title || 'Untitled',
				source: documentType === 'system' ? 'system' : 'user',
				documentType: (document as any).documentType || 'pdf'
			};

			// Add to vector database (use processText method instead of addDocument)
			await documentProcessingService.processText(textContent, metadata, { 
				isSystemDocument: documentType === 'system' 
			});

			logger.info(`✅ Successfully processed ${textContent.length} characters for document ${documentId}`);

		} finally {
			// Cleanup temp file
			try {
				await fs.unlink(tempPath);
			} catch (cleanupError) {
				logger.warn(`Could not cleanup temp file ${tempPath}:`, cleanupError);
			}
		}
	}

	/**
	 * VECTOR REMOVAL: Remove document vectors
	 */
	private async removeDocumentVectors(documentId: string): Promise<void> {
		await vectorDatabaseService.deleteDocumentVectors(documentId);
		logger.info(`✅ Removed vectors for document ${documentId}`);
	}

	/**
	 * CLEANUP PROCESSOR: Clean completed items periodically
	 */
	private startCleanupProcessor(): void {
		this.cleanupTimer = setInterval(async () => {
			try {
				await this.cleanupCompletedItems();
			} catch (error) {
				logger.error('Error in cleanup processor:', error);
			}
		}, this.CLEANUP_INTERVAL);

		logger.info(`🧹 Cleanup processor started (interval: ${this.CLEANUP_INTERVAL}ms)`);
	}

	/**
	 * CLEANUP: Remove old completed/failed items
	 */
	private async cleanupCompletedItems(): Promise<void> {
		const cutoffDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // 7 days ago

		const deletedCount = await RagProcessingQueue.destroy({
			where: {
				status: ['completed', 'skipped'],
				processingCompletedAt: {
					[Op.lt]: cutoffDate
				}
			}
		});

		if (deletedCount > 0) {
			logger.info(`🧹 Cleaned up ${deletedCount} old queue items`);
		}
	}

	/**
	 * QUEUE MANAGEMENT: Remove document from queue
	 */
	async queueDocumentForRagRemoval(documentId: string): Promise<void> {
		await this.queueDocumentForRagProcessing(documentId, 'remove');
	}

	/**
	 * Remove document from RAG system (legacy compatibility method)
	 */
	async removeDocumentFromRag(document: any): Promise<void> {
		return this.queueDocumentForRagRemoval(document.id);
	}

	/**
	 * MASS OPERATIONS: Reprocess all system documents with smart filtering
	 */
	async reprocessAllSystemDocuments(): Promise<void> {
		logger.info('🔄 Starting smart reprocessing of system documents');

		let totalQueued = 0;
		let totalSkipped = 0;
		const batchSize = 50;
		let offset = 0;

		// Iterate in pages until no results
		for (;;) {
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
				break;
			}

			for (const doc of systemDocuments) {
				// Check if vectors already exist
				const vectorsExist = await this.checkVectorsExist(doc.id);
				
				if (vectorsExist) {
					totalSkipped++;
					logger.debug(`⏩ Skipping document ${doc.id} - vectors already exist`);
					continue;
				}

				// Queue for processing
				await this.queueDocumentForRagProcessing(doc.id, 'process');
				totalQueued++;

				// Small delay to prevent overwhelming
				await new Promise(resolve => setTimeout(resolve, 10));
			}

			offset += batchSize;

			// Force garbage collection between batches
			if (global.gc) {
				global.gc();
			}
		}

		logger.info(`✅ Reprocessing complete: ${totalQueued} queued, ${totalSkipped} skipped (already processed)`);
	}

	/**
	 * MONITORING: Get processing statistics
	 */
	async getProcessingStats(): Promise<ProcessingStats> {
		const stats = await RagProcessingQueue.findAll({
			attributes: [
				'status',
				[db.sequelize.fn('COUNT', db.sequelize.col('id')), 'count']
			],
			group: ['status'],
			raw: true
		}) as any[];

		const result: ProcessingStats = {
			pending: 0,
			processing: 0,
			completed: 0,
			failed: 0,
			total: 0
		};

		for (const stat of stats) {
			const count = parseInt(stat.count, 10);
			result[stat.status as keyof ProcessingStats] = count;
			result.total += count;
		}

		return result;
	}

	/**
	 * MONITORING: Get vector metrics for health reporting
	 */
	async getVectorMetrics(): Promise<{ vectors?: number; points?: number }> {
		try {
			const info = await vectorDatabaseService.getCollectionInfo();
			return { 
				vectors: info.points_count, // FIXED: Use points_count, not vectors_count
				points: info.points_count 
			};
		} catch (e) {
			logger.warn('Unable to fetch vector DB metrics', e);
			return {};
		}
	}

	/**
	 * HEALTH CHECK: Verify service health
	 */
	async healthCheck(): Promise<{ status: string; details: any }> {
		try {
			const stats = await this.getProcessingStats();
			const vectorMetrics = await this.getVectorMetrics();

			return {
				status: 'healthy',
				details: {
					initialized: this.isInitialized,
					processing: this.isProcessing,
					queue: stats,
					vectors: vectorMetrics,
					lastCheck: new Date().toISOString()
				}
			};
		} catch (error) {
			return {
				status: 'unhealthy',
				details: {
					error: error instanceof Error ? error.message : 'Unknown error',
					lastCheck: new Date().toISOString()
				}
			};
		}
	}

	/**
	 * CLEANUP: Shutdown gracefully
	 */
	async shutdown(): Promise<void> {
		logger.info('🛑 Shutting down RAG Integration Service V2');

		if (this.processingTimer) {
			clearInterval(this.processingTimer);
		}

		if (this.cleanupTimer) {
			clearInterval(this.cleanupTimer);
		}

		// Wait for current processing to complete
		let attempts = 0;
		while (this.isProcessing && attempts < 30) {
			await new Promise(resolve => setTimeout(resolve, 1000));
			attempts++;
		}

		this.isInitialized = false;
		logger.info('✅ RAG Integration Service V2 shutdown complete');
	}
}

// Create singleton instance
const documentRagIntegrationServiceV2 = new DocumentRagIntegrationServiceV2();

export default documentRagIntegrationServiceV2;