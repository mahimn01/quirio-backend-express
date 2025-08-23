// services/rag/documentRagIntegrationService-v2.ts
// COMPLETE ARCHITECTURAL OVERHAUL: Persistent, Resumable, Non-blocking RAG Processing

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { Op, QueryTypes } from 'sequelize';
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
	private readonly BATCH_SIZE = Math.max(1, parseInt(process.env.RAG_BATCH_SIZE || '', 10) || 1); // Default 1 to minimize DB load
	private readonly PROCESSING_INTERVAL = Math.max(1000, parseInt(process.env.RAG_PROCESSING_INTERVAL_MS || '', 10) || 10000); // Default 10s
	private readonly CLEANUP_INTERVAL = 3600000; // 1 hour
	private readonly MAX_PROCESSING_TIME = Math.max(300000, parseInt(process.env.RAG_MAX_PROCESSING_MS || '', 10) || 1800000); // default 30m, min 5m
	private readonly OPERATION_TIMEOUT_MS = Math.max(60000, parseInt(process.env.RAG_OPERATION_TIMEOUT_MS || '', 10) || 300000); // 5 minutes per item
	private readonly MAX_RSS_MB = Math.max(0, parseInt(process.env.RAG_MAX_RSS_MB || '', 10) || 0); // 0 = disabled
	private readonly VECTOR_CACHE_TTL_MS = Math.max(10000, parseInt(process.env.RAG_VECTOR_CACHE_TTL_MS || '', 10) || 60000); // 60s default
	private readonly STATS_CACHE_TTL_MS = Math.max(1000, parseInt(process.env.RAG_STATS_CACHE_TTL_MS || '', 10) || 5000); // 5s default
	private readonly MAX_RETRY_TIMERS = Math.max(1000, parseInt(process.env.RAG_MAX_RETRY_TIMERS || '', 10) || 5000); // safety cap
	
	private processingTimer?: NodeJS.Timeout;
	private cleanupTimer?: NodeJS.Timeout;
	private isInitialized = false;
	private isProcessing = false;
	private dbPauseUntil: number = 0;
	private lastDbCheckAt: number = 0;
	private lastDbCheckOk: boolean = false;
	private lastMemoryWarnAt: number = 0;
	private lastRecoveryCheckAt: number = 0;
	private readonly RECOVERY_CHECK_INTERVAL_MS = Math.max(60000, parseInt(process.env.RAG_RECOVERY_CHECK_INTERVAL_MS || '', 10) || 300000); // 5 min
	// Optimization state
	private lastDedupeMeta?: { lastRun: number; lastPending: number };
	private vectorExistenceCache = new Map<string, { exists: boolean; expires: number }>();
	private lastStatsCache?: { at: number; stats: ProcessingStats };
	private retryTimers = new Set<NodeJS.Timeout>();

	/**
	 * Initialize the service
	 */
	async initialize(): Promise<void> {
		if (this.isInitialized) {
			return;
		}

		logger.info('🚀 Initializing Enterprise RAG Integration Service V2');

		// Ensure database table & indexes exist
		await this.ensureQueueTableExists();
		await this.ensurePerformanceIndexes();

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
	 * PERFORMANCE: Ensure helpful indexes exist (idempotent CREATE INDEX IF NOT EXISTS not available pre PG 9.5 so guard with catalog check)
	 */
	private async ensurePerformanceIndexes(): Promise<void> {
		try {
			// Guard: only attempt once per process lifetime
			const anyGlobal: any = global as any;
			if (anyGlobal.__RAG_INDEXES_DONE) return;

			const indexSpecs: { name: string; ddl: string }[] = [
				{
					name: 'idx_rag_queue_status_priority_created',
					ddl: 'CREATE INDEX CONCURRENTLY idx_rag_queue_status_priority_created ON rag_processing_queue(status, priority DESC, created_at ASC)'
				},
				{
					name: 'idx_rag_queue_notbefore_status',
					ddl: "CREATE INDEX CONCURRENTLY idx_rag_queue_notbefore_status ON rag_processing_queue((metadata->>'notBeforeTs'), status)"
				}
			];

			for (const spec of indexSpecs) {
				try {
					const [existsRow] = await db.sequelize.query<{ exists: boolean }>(
						`SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE tablename='rag_processing_queue' AND indexname=:name) AS exists`,
						{ replacements: { name: spec.name }, type: QueryTypes.SELECT }
					) as any[];
					if (existsRow?.exists) {
						continue; // already there
					}
					try {
						await db.sequelize.query(spec.ddl, { raw: true });
						logger.info(`✅ Created index ${spec.name}`);
					} catch (createErr: any) {
						// Ignore if created by another pod concurrently
						if (createErr?.original?.code === '42P07' || /already exists/i.test(createErr?.message || '')) {
							logger.info(`ℹ️ Index ${spec.name} already exists (race)`);
						} else if (/CONCURRENTLY/.test(spec.ddl) && /cannot.*within.*transaction/i.test(createErr?.message || '')) {
							logger.warn(`⚠️ Could not create index concurrently (will fallback non-concurrent) ${spec.name}`);
							try {
								const fallback = spec.ddl.replace(' CONCURRENTLY', '').replace('CONCURRENTLY ', '');
								await db.sequelize.query(fallback, { raw: true });
								logger.info(`✅ Created index ${spec.name} (non-concurrent fallback)`);
							} catch (fallbackErr) {
								logger.warn(`Failed fallback index creation for ${spec.name}`, fallbackErr);
							}
						} else {
							logger.warn(`Failed creating index ${spec.name} (non-fatal)`, createErr);
						}
					}
				} catch (checkErr) {
					logger.warn(`Index existence check failed for ${spec.name} (non-fatal)`, checkErr);
				}
			}
			anyGlobal.__RAG_INDEXES_DONE = true;
		} catch (e) {
			logger.warn('Could not ensure RAG performance indexes (outer catch, non-fatal)', e);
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
				try {
					await item.update({
						status: 'failed',
						lastError: 'Recovered from stuck processing state (timeout)',
						processingCompletedAt: new Date()
					});
					if (item.canRetry()) {
						await item.resetForRetry();
					}
				} catch (e) {
					logger.warn(`Failed to recover stuck item ${item.id}`, e);
				}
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

			// Check for existing active queue entry for this document (any operation)
			const existingActive = await RagProcessingQueue.findOne({
				where: {
					documentId,
					status: { [Op.in]: ['pending', 'processing'] }
				}
			});

			// Operation precedence: remove > reprocess > process
			const precedence: Record<'remove' | 'reprocess' | 'process', number> = { remove: 3, reprocess: 2, process: 1 };
			if (existingActive) {
				const existingOp = existingActive.operation as 'remove' | 'reprocess' | 'process';
				if (existingActive.status === 'pending' && precedence[operation] > precedence[existingOp]) {
					// Upgrade existing pending entry instead of adding another
					await existingActive.update({ operation, priority: operation === 'remove' ? 9 : operation === 'reprocess' ? 8 : 5 });
					logger.info(`🔼 Upgraded existing queue entry for ${documentId} from ${existingOp} → ${operation}`);
					return;
				}
				logger.info(`⏩ Document ${documentId} already has active queue entry (${existingActive.status}:${existingOp}), skipping new ${operation}`);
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
		// Optimization #2: lightweight in-memory cache to reduce duplicate existence checks
		const cacheKey = documentId;
		const cached = this.vectorExistenceCache.get(cacheKey);
		const now = Date.now();
		if (cached && cached.expires > now) {
			return cached.exists;
		}
		try {
			const count = await vectorDatabaseService.countByFilter({
				should: [
					{ key: 'metadata.documentId', match: { value: documentId } },
					{ key: 'metadata.originalDocumentId', match: { value: documentId } }
				]
			});
			const exists = count > 0;
			this.vectorExistenceCache.set(cacheKey, { exists, expires: now + this.VECTOR_CACHE_TTL_MS });
			// Trim cache opportunistically if it becomes large
			if (this.vectorExistenceCache.size > 5000) {
				for (const [k, v] of this.vectorExistenceCache) {
					if (v.expires <= now) this.vectorExistenceCache.delete(k);
				}
			}
			return exists;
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
				// Optional memory pressure guard to prevent OOMKills during heavy parsing/vectorization
				if (this.MAX_RSS_MB > 0) {
					const rssMB = Math.round(process.memoryUsage().rss / (1024 * 1024));
					if (rssMB > this.MAX_RSS_MB) {
						if (Date.now() - this.lastMemoryWarnAt > 30000) {
							logger.warn(`⏸️ Pausing RAG processing due to memory pressure: RSS=${rssMB}MB > ${this.MAX_RSS_MB}MB`);
							this.lastMemoryWarnAt = Date.now();
						}
						return; // skip this tick
					}
				}

				// Pause if DB deemed unavailable recently
				if (Date.now() < this.dbPauseUntil) {
					return;
				}

				// Light DB readiness check at most every 15s
				if (!(await this.isDbAvailable())) {
					this.pauseOnDbDown('DB not available during queue tick');
					return;
				}

				// Periodically recover stuck 'processing' items so they don't accumulate and cause endless active counts
				if (Date.now() - this.lastRecoveryCheckAt > this.RECOVERY_CHECK_INTERVAL_MS) {
					await this.recoverStuckProcessingItems();
					this.lastRecoveryCheckAt = Date.now();
				}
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
			// Opportunistically dedupe queue to avoid unique violations and wasted work
			// Optimization #1: Skip expensive dedupe when queue is small or unchanged since last run
			const now = Date.now();
			if (!this.lastDedupeMeta) this.lastDedupeMeta = { lastRun: 0, lastPending: 0 };
			let shouldDedupe = true;
			try {
				// Lightweight pending count using cached heuristic: only every 5s
				if (now - this.lastDedupeMeta.lastRun < 5000) {
					shouldDedupe = false; // too soon
				} else {
					const [pendingCountRow]: any = await db.sequelize.query("SELECT COUNT(1)::int AS c FROM rag_processing_queue WHERE status='pending'", { type: QueryTypes.SELECT });
					const pendingCount = pendingCountRow?.c || 0;
					if (pendingCount < 10 && this.lastDedupeMeta.lastPending === pendingCount) {
						shouldDedupe = false; // stable, small queue
					}
					this.lastDedupeMeta.lastPending = pendingCount;
				}
			} catch (_) {
				shouldDedupe = true; // if count fails, fall back to attempting dedupe silently
			}
			if (shouldDedupe) {
				await this.dedupeQueue();
				this.lastDedupeMeta.lastRun = now;
			}
			// Atomically claim next batch of pending items to avoid races across pods
			const claimed = await this.claimPendingBatch(this.BATCH_SIZE);
			if (claimed.length === 0) {
				// Nothing to do: short idle backoff to avoid tight loop at tail
				await new Promise(r => setTimeout(r, Math.min(2000, this.PROCESSING_INTERVAL)));
				return;
			}

			logger.info(`🔄 Processing batch of ${claimed.length} RAG queue items`);

			// Process items in parallel for maximum throughput
			const processingPromises = claimed.map(item => this.processQueueItem(item));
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
			logger.info(`🔄 Processing ${queueItem.documentType} document ${queueItem.documentId} (${queueItem.operation})`);

			// If this is a normal 'process' and vectors already exist, no work needed.
			if (queueItem.operation === 'process') {
				try {
					const exists = await this.checkVectorsExist(queueItem.documentId);
					if (exists) {
						logger.info(`⏭️ Skipping processing for ${queueItem.documentId} as vectors already exist`);
						await queueItem.markAsCompleted();
						return;
					}
				} catch (e) {
					logger.debug('Vector existence re-check failed (non-fatal), proceeding with processing', e);
				}
			}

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
            // Suppress noisy errors in development to keep console readable
            const isDev = process.env.NODE_ENV !== 'production';
            if (!isDev) {
                logger.error(`❌ Failed to process document ${queueItem.documentId}:`, error);
            } else {
                logger.debug(`(dev) Skipping noisy error log for document ${queueItem.documentId}: ${error instanceof Error ? error.message : String(error)}`);
            }

			// Mark as failed
			await queueItem.markAsFailed(errorMessage);

			// Schedule retry if possible
			if (queueItem.canRetry()) {
				const attempt = queueItem.retryCount + 1; // next attempt number
				// Exponential backoff with ±20% jitter
				const base = Math.min(60000 * Math.pow(2, queueItem.retryCount), 300000);
				const jitter = base * 0.2;
				const retryDelay = Math.max(5000, Math.floor(base - jitter / 2 + Math.random() * jitter));
                if (process.env.NODE_ENV === 'production') {
                    logger.info(`🔄 Scheduling retry for document ${queueItem.documentId} (attempt ${attempt}) after ${retryDelay}ms`);
                } else {
                    logger.debug(`(dev) Retry scheduled for document ${queueItem.documentId} in ${retryDelay}ms`);
                }
				if (this.retryTimers.size > this.MAX_RETRY_TIMERS) {
					// Drop the oldest timer to prevent unbounded growth
					const first = this.retryTimers.values().next().value as NodeJS.Timeout | undefined;
					if (first) {
						clearTimeout(first);
						this.retryTimers.delete(first);
					}
				}
				const handle = setTimeout(async () => {
					try {
						const notBefore = Date.now() + Math.floor(retryDelay / 2);
						queueItem.metadata = { ...(queueItem.metadata || {}), notBeforeTs: notBefore };
						await queueItem.resetForRetry();
					} catch (retryError) {
						logger.error(`Failed to schedule retry for document ${queueItem.documentId}:`, retryError);
					} finally {
						this.retryTimers.delete(handle);
					}
				}, retryDelay);
				this.retryTimers.add(handle);
			}
		}
	}

	/**
	 * Atomically claim next batch of pending items using UPDATE ... RETURNING.
	 * Ensures only one pod processes a given item.
	 */
	private async claimPendingBatch(limit: number): Promise<RagProcessingQueue[]> {
		try {
			// Optimization #3: Return full row set in single round-trip, build model instances directly
			const rows = await db.sequelize.query(
				`WITH candidates AS (
					SELECT p.id
					FROM rag_processing_queue p
					WHERE p.status = 'pending'
					  AND (p.metadata->>'notBeforeTs' IS NULL OR (p.metadata->>'notBeforeTs')::bigint <= EXTRACT(EPOCH FROM NOW())*1000)
					  AND NOT EXISTS (
						SELECT 1
						FROM rag_processing_queue x
						WHERE x.document_id = p.document_id
						  AND x.operation = p.operation
						  AND x.status = 'processing'
					  )
					  AND NOT EXISTS (
						-- ensure we only claim the oldest pending per (document,operation)
						SELECT 1
						FROM rag_processing_queue y
						WHERE y.status = 'pending'
						  AND y.document_id = p.document_id
						  AND y.operation = p.operation
						  AND (y.created_at < p.created_at OR (y.created_at = p.created_at AND y.id < p.id))
					  )
					ORDER BY p.priority DESC, p.created_at ASC
					LIMIT :limit
					FOR UPDATE SKIP LOCKED
				)
				UPDATE rag_processing_queue q
				SET status = 'processing', processing_started_at = NOW()
				FROM candidates c
				WHERE q.id = c.id
				  AND NOT EXISTS (
				    SELECT 1 FROM rag_processing_queue x
				    WHERE x.document_id = q.document_id
				      AND x.operation = q.operation
				      AND x.status = 'processing'
				      AND x.id <> q.id
				  )
				RETURNING q.*`,
				{ replacements: { limit }, type: QueryTypes.SELECT }
			) as any[];

			if (!rows || rows.length === 0) return [];
			// Build model instances without second query
			return rows.map(r => RagProcessingQueue.build({
				id: r.id,
				documentId: r.document_id,
				documentType: r.document_type,
				operation: r.operation,
				status: r.status,
				priority: r.priority,
				retryCount: r.retry_count,
				maxRetries: r.max_retries,
				lastError: r.last_error,
				processingStartedAt: r.processing_started_at,
				processingCompletedAt: r.processing_completed_at,
				metadata: r.metadata,
				createdAt: r.created_at,
				updatedAt: r.updated_at
			}, { isNewRecord: false }));
		} catch (e: any) {
			// Benign race: someone else claimed a conflicting (document_id,operation,status)
			if (e?.parent?.constraint === 'idx_rag_queue_unique_active' || e?.original?.constraint === 'idx_rag_queue_unique_active') {
				logger.info('Claim race detected (unique active constraint); will retry next tick');
				return [];
			}
			logger.error('Failed to claim pending batch:', e);
			// If we failed to query DB, pause further attempts briefly
			this.pauseOnDbDown('Failed to claim pending batch');
			return [];
		}
	}

	/**
	 * DEDUPLICATION: collapse duplicate pending items and skip ones shadowed by active processing
	 */
	private async dedupeQueue(): Promise<void> {
		try {
			await db.sequelize.query(
				`WITH active_processing AS (
					SELECT document_id, operation
					FROM rag_processing_queue
					WHERE status = 'processing'
					GROUP BY document_id, operation
				),
				dupes AS (
					SELECT id, document_id, operation,
					       ROW_NUMBER() OVER (
					       PARTITION BY document_id, operation
					       ORDER BY priority DESC, created_at ASC
					       ) AS rn
					FROM rag_processing_queue
					WHERE status = 'pending'
				)
				UPDATE rag_processing_queue q
				SET status = 'skipped',
					last_error = CASE 
						WHEN ap.document_id IS NOT NULL THEN 'Skipped pending duplicate: another processing exists'
						WHEN d.rn > 1 THEN 'Skipped lower-priority duplicate pending'
						ELSE q.last_error
					END,
					processing_completed_at = NOW()
				FROM dupes d
				LEFT JOIN active_processing ap
				  ON ap.document_id = d.document_id AND ap.operation = d.operation
				WHERE q.id = d.id
				  AND (ap.document_id IS NOT NULL OR d.rn > 1)`,
				{ type: QueryTypes.UPDATE }
			);
		} catch (err) {
			// Non-critical; log at debug to avoid noise
			logger.debug('Queue dedupe skipped or failed (non-fatal):', err);
		}
	}

	private async isDbAvailable(): Promise<boolean> {
		try {
			const now = Date.now();
			if (now - this.lastDbCheckAt < 15000) {
				return this.lastDbCheckOk;
			}
			this.lastDbCheckAt = now;
			await db.sequelize.authenticate();
			this.lastDbCheckOk = true;
			return true;
		} catch (e: any) {
			this.lastDbCheckOk = false;
			return false;
		}
	}

	private pauseOnDbDown(reason: string): void {
		this.dbPauseUntil = Date.now() + 30000; // pause 30s
		logger.warn(`⏸️ Pausing RAG queue processing for 30s: ${reason}`);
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

			// Skip vectorization for Real Estate system docs when configured
			if (documentType === 'system' && process.env.RE_SKIP_REAL_ESTATE_RAG === 'true') {
				const docType = (document as any).documentType || '';
				if (typeof docType === 'string' && docType.toLowerCase().includes('real_estate')) {
					logger.info(`⏭️ Skipping RAG processing for real estate system doc ${documentId}`);
					return;
				}
			}

			// Get file stream for processing
		const fileStream = await fileStorage.openReadStream(fileReference);
		const tempPath = `/tmp/rag-processing-${documentId}-${Date.now()}.pdf`;
		
		try {
			// Optimization #4 & #6: Stream to disk with cleanup + error handling; remove lingering temp files
			const writeStreamHandle = await fs.open(tempPath, 'w');
			try {
				for await (const chunk of fileStream) {
					// Guard against pathological huge chunks (shouldn't happen, but safety)
					if ((chunk as Buffer).length > 32 * 1024 * 1024) {
						throw new Error('Aborting: single chunk exceeds 32MB safety threshold');
					}
					await writeStreamHandle.write(chunk as Buffer);
				}
			} finally {
				await writeStreamHandle.close();
			}

			// Extract text content (tries LlamaParse first, then fallback methods)
			const textContent = await documentProcessingService.extractTextFromPdfWithLlamaParse(tempPath);
			const minChars = parseInt(process.env.MIN_RAG_TEXT_CHARS || '100', 10);
			const acceptShort = String(process.env.RAG_ACCEPT_SHORT_DOCS || '').toLowerCase() === 'true';
			const rawLength = textContent ? textContent.length : 0;
			const trimmedLength = textContent ? textContent.trim().length : 0;
			const nonWhitespaceLength = textContent ? textContent.replace(/\s+/g, '').length : 0;
			if (!textContent || trimmedLength === 0) {
				logger.warn(`📄 Extracted whitespace-only or empty content for document ${documentId} (raw=${rawLength}, trimmed=${trimmedLength}, nonWhitespace=${nonWhitespaceLength}). Likely scanned/image PDF or failed text layer.`);
				throw new Error(`Insufficient text content extracted (raw=${rawLength}, trimmed=${trimmedLength})`);
			}
			if (rawLength < minChars) {
				if (acceptShort && rawLength >= Math.min(25, minChars * 0.25)) {
					logger.warn(`⚠️ Accepting short document ${documentId}: raw=${rawLength} < ${minChars} (RAG_ACCEPT_SHORT_DOCS=true)`);
				} else {
					throw new Error(`Insufficient text content extracted (${rawLength} < ${minChars})`);
				}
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
					isSystemDocument: true,
					// Skip Real Estate tools system docs if configured
					...(process.env.RE_SKIP_REAL_ESTATE_RAG === 'true' ? {
						documentType: { [Op.notILike as any]: '%real_estate%'}
					} : {})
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
		// Optimization #5: cache stats briefly to protect DB under rapid polling
		const now = Date.now();
		if (this.lastStatsCache && (now - this.lastStatsCache.at) < this.STATS_CACHE_TTL_MS) {
			return this.lastStatsCache.stats;
		}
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

		// Add extra observability for tail behavior: oldest processing age and count over MAX_PROCESSING_TIME
		try {
			const [row] = await db.sequelize.query(
				`SELECT COALESCE(EXTRACT(EPOCH FROM (NOW() - MIN(processing_started_at)))::int, 0) AS oldest_processing_age_s,
					SUM(CASE WHEN processing_started_at IS NOT NULL AND NOW() - processing_started_at > INTERVAL '1 second' * :maxAge THEN 1 ELSE 0 END)::int AS over_age
				 FROM rag_processing_queue WHERE status = 'processing'`,
				{ replacements: { maxAge: Math.floor(this.MAX_PROCESSING_TIME / 1000) }, type: QueryTypes.SELECT }
			) as any[];
			(result as any).oldestProcessingAgeSeconds = row?.oldest_processing_age_s ?? 0;
			(result as any).processingOverAge = row?.over_age ?? 0;
		} catch (e) {
			logger.debug('Unable to compute extended processing stats (non-fatal)', e);
		}

		this.lastStatsCache = { at: now, stats: result };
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

		// Clear any pending retry timers
		for (const t of this.retryTimers) clearTimeout(t);
		this.retryTimers.clear();
		this.isInitialized = false;
		logger.info('✅ RAG Integration Service V2 shutdown complete');
	}
}

// Create singleton instance
const documentRagIntegrationServiceV2 = new DocumentRagIntegrationServiceV2();

export default documentRagIntegrationServiceV2;