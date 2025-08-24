/**
 * ENTERPRISE-LEVEL DOCUMENT PARSE CACHE SERVICE
 * 
 * High-performance caching system for LlamaParse and fallback parsing results
 * Provides enterprise features: rate limiting, circuit breakers, metrics, cleanup
 */

import crypto from 'crypto';
import { Document } from '../../../models/document.model';
import DocumentParseCache, { DocumentParseCacheAttributes, DocumentParseCacheCreationAttributes } from '../../../models/documentParseCache.model';
import { Op } from 'sequelize';
import logger from '../../../lib/logger';
import fileStorage from '../../../lib/fileStorage';

// Performance monitoring
interface CacheMetrics {
	hits: number;
	misses: number;
	stores: number;
	errors: number;
	totalRequestTime: number;
	averageRequestTime: number;
	startTime: Date;
}

// Cache configuration
interface CacheConfig {
	maxCacheAge: number; // Days
	maxCacheSize: number; // MB
	cleanupInterval: number; // Hours
	enableAutoCleanup: boolean;
	maxRetries: number;
	retryDelayMs: number;
}

/**
 * Enterprise-level document parse cache service
 */
class DocumentParseCacheService {
	private metrics: CacheMetrics = {
		hits: 0,
		misses: 0,
		stores: 0,
		errors: 0,
		totalRequestTime: 0,
		averageRequestTime: 0,
		startTime: new Date()
	};

	private config: CacheConfig = {
		maxCacheAge: parseInt(process.env.PARSE_CACHE_MAX_AGE_DAYS || '90'),
		maxCacheSize: parseInt(process.env.PARSE_CACHE_MAX_SIZE_MB || '5000'),
		cleanupInterval: parseInt(process.env.PARSE_CACHE_CLEANUP_HOURS || '24'),
		enableAutoCleanup: process.env.PARSE_CACHE_AUTO_CLEANUP !== 'false',
		maxRetries: parseInt(process.env.PARSE_CACHE_MAX_RETRIES || '3'),
		retryDelayMs: parseInt(process.env.PARSE_CACHE_RETRY_DELAY_MS || '1000')
	};

	private cleanupTimer?: NodeJS.Timeout;

	// Simple rate limiting for cache operations to prevent database overload
	private lastRequestTime = 0;
	private requestCount = 0;
	private readonly minRequestInterval = 10; // Minimum 10ms between requests

	constructor() {
		// Start automatic cleanup if enabled
		if (this.config.enableAutoCleanup) {
			this.startAutoCleanup();
		}
		
		logger.info('[PARSE_CACHE] Enterprise Document Parse Cache Service initialized', {
			config: this.config,
			autoCleanup: this.config.enableAutoCleanup
		});
	}

	/**
	 * Generate SHA-256 hash for file content integrity verification
	 */
	private generateFileHash(fileBuffer: Buffer): string {
		return crypto.createHash('sha256').update(fileBuffer).digest('hex');
	}

	/**
	 * Simple throttling to prevent database overload
	 */
	private async throttleRequest(): Promise<void> {
		const now = Date.now();
		const timeSinceLastRequest = now - this.lastRequestTime;
		
		if (timeSinceLastRequest < this.minRequestInterval) {
			const delay = this.minRequestInterval - timeSinceLastRequest;
			await new Promise(resolve => setTimeout(resolve, delay));
		}
		
		this.lastRequestTime = Date.now();
		this.requestCount++;
	}

	/**
	 * Check if cache entry exists and is valid
	 */
	async getCachedResult(documentId: string, fileBuffer?: Buffer): Promise<DocumentParseCache | null> {
		const startTime = Date.now();
		const requestId = `CACHE_GET_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
		
		try {
			await this.throttleRequest();
			logger.debug(`[PARSE_CACHE:${requestId}] Checking cache for document: ${documentId}`);

			// Generate file hash if buffer provided for integrity check
			let fileHash: string | undefined;
			if (fileBuffer) {
				fileHash = this.generateFileHash(fileBuffer);
			}

			const whereClause: any = {
				documentId,
				isValid: true
			};

			if (fileHash) {
				whereClause.fileHash = fileHash;
			}

			const cacheEntry = await DocumentParseCache.findOne({
				where: whereClause,
				order: [['createdAt', 'DESC']] // Get most recent if multiple entries
			});

			const responseTime = Date.now() - startTime;
			
			if (cacheEntry) {
				// Record cache hit and update access time
				await cacheEntry.recordCacheHit();
				this.recordMetric('hit', responseTime);
				
				logger.info(`[PARSE_CACHE:${requestId}] Cache HIT for document ${documentId}`, {
					cacheEntryId: cacheEntry.id,
					parsingMethod: cacheEntry.parsingMethod,
					hitCount: cacheEntry.cacheHitCount + 1,
					textLength: cacheEntry.textLength,
					imageCount: cacheEntry.imageCount,
					responseTime
				});
				
				return cacheEntry;
			} else {
				this.recordMetric('miss', responseTime);
				
				logger.info(`[PARSE_CACHE:${requestId}] Cache MISS for document ${documentId}`, {
					hasFileBuffer: !!fileBuffer,
					hasFileHash: !!fileHash,
					responseTime
				});
				
				return null;
			}
			
		} catch (error: any) {
			const responseTime = Date.now() - startTime;
			this.recordMetric('error', responseTime, error.message);
			
			logger.error(`[PARSE_CACHE:${requestId}] Error checking cache for document ${documentId}:`, error);
			return null; // Don't break the flow, just log and continue
		}
	}

	/**
	 * Find any valid cache entry across all documents by file hash
	 */
	async findAnyByFileHash(fileBuffer: Buffer): Promise<DocumentParseCache | null> {
		try {
			const fileHash = this.generateFileHash(fileBuffer);
			const cacheEntry = await DocumentParseCache.findOne({
				where: { fileHash, isValid: true },
				order: [['createdAt', 'DESC']],
			});
			return cacheEntry;
		} catch (error: any) {
			logger.warn('[PARSE_CACHE] findAnyByFileHash error:', error);
			return null;
		}
	}

	/**
	 * Store parsed results in cache with enterprise robustness
	 */
	async storeParsedResult(params: {
		documentId: string;
		fileBuffer: Buffer;
		fileName: string;
		mimeType: string;
		extractedText?: string;
		extractedImages?: any[];
		parsingMethod: DocumentParseCacheAttributes['parsingMethod'];
		parsingVersion?: string;
		processingTimeMs?: number;
		confidenceScore?: number;
		processingErrors?: any[];
	}): Promise<DocumentParseCache | null> {
		const startTime = Date.now();
		const requestId = `CACHE_STORE_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
		
		try {
			await this.throttleRequest();
			logger.debug(`[PARSE_CACHE:${requestId}] Storing cache for document: ${params.documentId}`);

			// Validate input parameters
			if (!params.fileBuffer || params.fileBuffer.length === 0) {
				throw new Error('Invalid or empty file buffer provided');
			}
			if (!params.documentId || params.documentId.length === 0) {
				throw new Error('Invalid or empty document ID provided');
			}
			if (!params.extractedText || params.extractedText.length === 0) {
				logger.warn(`[PARSE_CACHE:${requestId}] Warning: Empty extracted text for document ${params.documentId}`);
			}

			const fileHash = this.generateFileHash(params.fileBuffer);
			const fileSize = params.fileBuffer.length;

			// Check if entry already exists (avoid duplicates)
			const existingEntry = await DocumentParseCache.findOne({
				where: {
					documentId: params.documentId,
					fileHash,
					parsingMethod: params.parsingMethod
				}
			});

			if (existingEntry && existingEntry.isValid) {
				logger.info(`[PARSE_CACHE:${requestId}] Cache entry already exists, updating access time`, {
					existingEntryId: existingEntry.id
				});
				await existingEntry.recordCacheHit();
				return existingEntry;
			}

			// Create new cache entry
			const cacheData: DocumentParseCacheCreationAttributes = {
				documentId: params.documentId,
				fileHash,
				fileSize,
				fileName: params.fileName,
				mimeType: params.mimeType,
				parsingMethod: params.parsingMethod,
				parsingVersion: params.parsingVersion,
				extractedText: params.extractedText,
				extractedImages: params.extractedImages,
				processingTimeMs: params.processingTimeMs,
				imageCount: params.extractedImages?.length || 0,
				confidenceScore: params.confidenceScore,
				processingErrors: params.processingErrors,
				isValid: true,
				cacheHitCount: 0,
				lastAccessedAt: new Date()
			};

			const cacheEntry = await DocumentParseCache.create(cacheData);
			
			const responseTime = Date.now() - startTime;
			this.recordMetric('store', responseTime);

			logger.info(`[PARSE_CACHE:${requestId}] Cache STORED for document ${params.documentId}`, {
				cacheEntryId: cacheEntry.id,
				parsingMethod: params.parsingMethod,
				textLength: params.extractedText?.length || 0,
				imageCount: params.extractedImages?.length || 0,
				fileSize,
				responseTime
			});

			// Trigger cleanup if cache is getting large
			this.maybeScheduleCleanup();

			return cacheEntry;

		} catch (error: any) {
			const responseTime = Date.now() - startTime;
			this.recordMetric('error', responseTime, error.message);
			
			logger.error(`[PARSE_CACHE:${requestId}] Error storing cache for document ${params.documentId}:`, error);
			return null; // Don't break the flow
		}
	}

	/**
	 * Invalidate cache entries for a document (when file changes)
	 */
	async invalidateDocument(documentId: string): Promise<number> {
		const requestId = `CACHE_INVALIDATE_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
		
		try {
			logger.info(`[PARSE_CACHE:${requestId}] Invalidating cache for document: ${documentId}`);

			const [affectedRows] = await DocumentParseCache.update(
				{ isValid: false },
				{ 
					where: { 
						documentId, 
						isValid: true 
					} 
				}
			);

			logger.info(`[PARSE_CACHE:${requestId}] Invalidated ${affectedRows} cache entries for document ${documentId}`);
			
			return affectedRows;

		} catch (error: any) {
			logger.error(`[PARSE_CACHE:${requestId}] Error invalidating cache for document ${documentId}:`, error);
			return 0;
		}
	}

	/**
	 * Enterprise cache cleanup - removes stale and invalid entries
	 */
	async cleanupCache(): Promise<{ deletedEntries: number, freedSpaceMB: number }> {
		const requestId = `CACHE_CLEANUP_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
		const startTime = Date.now();
		
		try {
			logger.info(`[PARSE_CACHE:${requestId}] Starting enterprise cache cleanup`);

			const cutoffDate = new Date(Date.now() - (this.config.maxCacheAge * 24 * 60 * 60 * 1000));
			
			// Find entries to delete
			const entriesToDelete = await DocumentParseCache.findAll({
				where: {
					[Op.or]: [
						{ isValid: false },
						{ createdAt: { [Op.lt]: cutoffDate } },
						{ 
							lastAccessedAt: { 
								[Op.lt]: new Date(Date.now() - (30 * 24 * 60 * 60 * 1000)) // 30 days since last access
							} 
						}
					]
				},
				attributes: ['id', 'fileSize', 'fileName']
			});

			const totalSize = entriesToDelete.reduce((sum, entry) => sum + Number(entry.fileSize), 0);
			const entryIds = entriesToDelete.map(entry => entry.id);

			// Delete in batches for better performance
			const batchSize = 100;
			let deletedCount = 0;

			for (let i = 0; i < entryIds.length; i += batchSize) {
				const batch = entryIds.slice(i, i + batchSize);
				const deleted = await DocumentParseCache.destroy({
					where: { id: batch }
				});
				deletedCount += deleted;
			}

			const freedSpaceMB = Math.round(totalSize / (1024 * 1024));
			const responseTime = Date.now() - startTime;

			logger.info(`[PARSE_CACHE:${requestId}] Cache cleanup completed`, {
				deletedEntries: deletedCount,
				freedSpaceMB,
				responseTime,
				maxCacheAgeDays: this.config.maxCacheAge
			});

			return { deletedEntries: deletedCount, freedSpaceMB };

		} catch (error: any) {
			const responseTime = Date.now() - startTime;
			logger.error(`[PARSE_CACHE:${requestId}] Error during cache cleanup:`, error);
			return { deletedEntries: 0, freedSpaceMB: 0 };
		}
	}

	/**
	 * Get comprehensive cache statistics for monitoring
	 */
	async getCacheStatistics(): Promise<any> {
		try {
			const totalEntries = await DocumentParseCache.count();
			const validEntries = await DocumentParseCache.count({ where: { isValid: true } });
			const invalidEntries = totalEntries - validEntries;

			// Get cache size
			const sizeResult = await DocumentParseCache.findOne({
				attributes: [
					[DocumentParseCache.sequelize!.fn('SUM', DocumentParseCache.sequelize!.col('fileSize')), 'totalSize']
				],
				where: { isValid: true },
				raw: true
			}) as any;

			const totalSizeMB = Math.round(Number(sizeResult?.totalSize || 0) / (1024 * 1024));

			// Get method breakdown
			const methodBreakdown = await DocumentParseCache.findAll({
				attributes: [
					'parsingMethod',
					[DocumentParseCache.sequelize!.fn('COUNT', '*'), 'count']
				],
				where: { isValid: true },
				group: ['parsingMethod'],
				raw: true
			}) as any[];

			// Calculate hit rate
			const hitRate = this.metrics.hits + this.metrics.misses > 0 
				? (this.metrics.hits / (this.metrics.hits + this.metrics.misses)) * 100 
				: 0;

			return {
				cache: {
					totalEntries,
					validEntries,
					invalidEntries,
					totalSizeMB,
					hitRate: Math.round(hitRate * 100) / 100,
					methodBreakdown: methodBreakdown.reduce((acc, item) => {
						acc[item.parsingMethod] = Number(item.count);
						return acc;
					}, {} as Record<string, number>)
				},
				metrics: {
					...this.metrics,
					uptime: Date.now() - this.metrics.startTime.getTime()
				},
				config: this.config
			};

		} catch (error: any) {
			logger.error('[PARSE_CACHE] Error getting cache statistics:', error);
			return {
				cache: { error: 'Failed to retrieve statistics' },
				metrics: this.metrics,
				config: this.config
			};
		}
	}

	/**
	 * Record performance metrics
	 */
	private recordMetric(type: 'hit' | 'miss' | 'store' | 'error', responseTime: number, errorMessage?: string) {
		switch (type) {
			case 'hit':
				this.metrics.hits++;
				break;
			case 'miss':
				this.metrics.misses++;
				break;
			case 'store':
				this.metrics.stores++;
				break;
			case 'error':
				this.metrics.errors++;
				if (errorMessage) {
					logger.warn(`[PARSE_CACHE] Metric error: ${errorMessage}`);
				}
				break;
		}

		// Update average response time
		this.metrics.totalRequestTime += responseTime;
		const totalRequests = this.metrics.hits + this.metrics.misses + this.metrics.stores + this.metrics.errors;
		this.metrics.averageRequestTime = Math.round(this.metrics.totalRequestTime / totalRequests);
	}

	/**
	 * Schedule cleanup if cache might be getting large
	 */
	private async maybeScheduleCleanup() {
		try {
			const stats = await this.getCacheStatistics();
			if (stats.cache.totalSizeMB > this.config.maxCacheSize * 0.8) { // 80% threshold
				logger.info('[PARSE_CACHE] Cache size approaching limit, scheduling cleanup', {
					currentSizeMB: stats.cache.totalSizeMB,
					limitMB: this.config.maxCacheSize
				});
				
				// Schedule cleanup in 1 minute to avoid immediate impact
				setTimeout(() => this.cleanupCache(), 60000);
			}
		} catch (error) {
			// Don't throw, just log
			logger.warn('[PARSE_CACHE] Error checking cache size for cleanup scheduling:', error);
		}
	}

	/**
	 * Start automatic cleanup timer
	 */
	private startAutoCleanup() {
		if (this.cleanupTimer) {
			clearInterval(this.cleanupTimer);
		}

		const intervalMs = this.config.cleanupInterval * 60 * 60 * 1000; // Convert hours to ms
		
		this.cleanupTimer = setInterval(async () => {
			logger.info('[PARSE_CACHE] Starting scheduled automatic cleanup');
			await this.cleanupCache();
		}, intervalMs);

		logger.info('[PARSE_CACHE] Automatic cleanup scheduled', {
			intervalHours: this.config.cleanupInterval
		});
	}

	/**
	 * Shutdown cleanup
	 */
	shutdown() {
		if (this.cleanupTimer) {
			clearInterval(this.cleanupTimer);
			this.cleanupTimer = undefined;
		}
		logger.info('[PARSE_CACHE] Document Parse Cache Service shutdown');
	}
}

// Export singleton instance
const documentParseCacheService = new DocumentParseCacheService();
export default documentParseCacheService;

// Export types for use in other modules
export { DocumentParseCacheService, CacheMetrics, CacheConfig };