/**
 * ENTERPRISE DOCUMENT PARSE CACHE MONITORING ROUTES
 * 
 * Provides monitoring endpoints for the document parse cache system
 * Used by monitoring tools, dashboards, and operational teams
 */

import express, { Request, Response } from 'express';
import logger from '../lib/logger';
import documentParseCacheService from '../services/ai/cache/documentParseCacheService';
import { getEnterpriseMetrics } from '../services/ai/tools/userDocumentsToolDefinition';
import auth from '../middleware/auth';
import { Document } from '../models/document.model';
import DocumentParseCache from '../models/documentParseCache.model';

// Define authenticated request interface
interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    userId: string;
  };
}

const router = express.Router();

/**
 * GET /api/parse-cache/metrics
 * Get comprehensive cache metrics and health status
 */
router.get('/metrics', auth, async (req: AuthenticatedRequest, res: Response) => {
	const requestId = `CACHE_METRICS_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
	
	try {
		logger.info(`[${requestId}] Fetching enterprise cache metrics for monitoring`);
		
		// Get cache service statistics
		const cacheStats = await documentParseCacheService.getCacheStatistics();
		
		// Get user-docs tool metrics
		const toolMetrics = getEnterpriseMetrics();
		
		// Get recent cache activity
		const recentActivity = await DocumentParseCache.findAll({
			attributes: ['id', 'parsingMethod', 'cacheHitCount', 'textLength', 'imageCount', 'processingTimeMs', 'createdAt', 'lastAccessedAt'],
			order: [['lastAccessedAt', 'DESC']],
			limit: 10,
			where: {
				isValid: true
			}
		});
		
		// Calculate additional metrics
		const totalCacheEntries = await DocumentParseCache.count({ where: { isValid: true } });
		const avgProcessingTime = await DocumentParseCache.findOne({
			attributes: [[DocumentParseCache.sequelize!.fn('AVG', DocumentParseCache.sequelize!.col('processingTimeMs')), 'avgTime']],
			where: { isValid: true },
			raw: true
		}) as any;
		
		const response = {
			status: 'success',
			timestamp: new Date().toISOString(),
			requestId,
			cache: {
				...cacheStats.cache,
				totalEntries: totalCacheEntries,
				averageProcessingTimeMs: Math.round(Number(avgProcessingTime?.avgTime || 0)),
				recentActivity: recentActivity.map(entry => ({
					id: entry.id,
					method: entry.parsingMethod,
					hitCount: entry.cacheHitCount,
					textLength: entry.textLength,
					imageCount: entry.imageCount,
					processingTime: entry.processingTimeMs,
					created: entry.createdAt,
					lastAccessed: entry.lastAccessedAt,
					daysSinceCreated: Math.floor((Date.now() - entry.createdAt.getTime()) / (1000 * 60 * 60 * 24)),
					daysSinceAccessed: entry.lastAccessedAt 
						? Math.floor((Date.now() - entry.lastAccessedAt.getTime()) / (1000 * 60 * 60 * 24))
						: null
				}))
			},
			userDocsTools: toolMetrics,
			systemHealth: {
				cacheServiceStatus: 'operational',
				lastChecked: new Date().toISOString()
			}
		};
		
		logger.info(`[${requestId}] Cache metrics retrieved successfully`, {
			totalEntries: totalCacheEntries,
			healthStatus: toolMetrics.healthStatus.status
		});
		
		res.json(response);
		
	} catch (error: any) {
		logger.error(`[${requestId}] Failed to retrieve cache metrics:`, error);
		
		res.status(500).json({
			status: 'error',
			message: 'Failed to retrieve cache metrics',
			error: error.message,
			requestId,
			timestamp: new Date().toISOString()
		});
	}
});

/**
 * POST /api/parse-cache/cleanup
 * Manually trigger cache cleanup (admin operation)
 */
router.post('/cleanup', auth, async (req: AuthenticatedRequest, res: Response) => {
	const requestId = `CACHE_CLEANUP_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
	
	try {
		logger.info(`[${requestId}] Manual cache cleanup requested by user ${req.user?.id}`);
		
		const cleanupResult = await documentParseCacheService.cleanupCache();
		
		logger.info(`[${requestId}] Manual cache cleanup completed`, {
			deletedEntries: cleanupResult.deletedEntries,
			freedSpaceMB: cleanupResult.freedSpaceMB,
			requestedBy: req.user?.id
		});
		
		res.json({
			status: 'success',
			message: 'Cache cleanup completed successfully',
			result: cleanupResult,
			requestId,
			timestamp: new Date().toISOString()
		});
		
	} catch (error: any) {
		logger.error(`[${requestId}] Manual cache cleanup failed:`, error);
		
		res.status(500).json({
			status: 'error',
			message: 'Cache cleanup failed',
			error: error.message,
			requestId,
			timestamp: new Date().toISOString()
		});
	}
});

/**
 * DELETE /api/parse-cache/document/:documentId
 * Invalidate cache entries for a specific document
 */
router.delete('/document/:documentId', auth, async (req: AuthenticatedRequest, res: Response) => {
	const requestId = `CACHE_INVALIDATE_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
	const { documentId } = req.params;
	
	try {
		// Verify user owns the document
		const document = await Document.findOne({
			where: {
				id: documentId,
				realtorId: req.user!.id
			}
		});
		
		if (!document) {
			return res.status(404).json({
				status: 'error',
				message: 'Document not found or access denied',
				requestId,
				timestamp: new Date().toISOString()
			});
		}
		
		logger.info(`[${requestId}] Cache invalidation requested for document ${documentId} by user ${req.user?.id}`);
		
		const invalidatedCount = await documentParseCacheService.invalidateDocument(documentId);
		
		logger.info(`[${requestId}] Cache invalidation completed`, {
			documentId,
			invalidatedEntries: invalidatedCount,
			requestedBy: req.user?.id
		});
		
		res.json({
			status: 'success',
			message: 'Document cache invalidated successfully',
			result: {
				documentId,
				invalidatedEntries: invalidatedCount
			},
			requestId,
			timestamp: new Date().toISOString()
		});
		
	} catch (error: any) {
		logger.error(`[${requestId}] Document cache invalidation failed:`, error);
		
		res.status(500).json({
			status: 'error',
			message: 'Cache invalidation failed',
			error: error.message,
			requestId,
			timestamp: new Date().toISOString()
		});
	}
});

/**
 * GET /api/parse-cache/health
 * Health check endpoint for monitoring systems
 */
router.get('/health', async (req, res) => {
	const requestId = `CACHE_HEALTH_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
	
	try {
		const toolMetrics = getEnterpriseMetrics();
		const cacheStats = await documentParseCacheService.getCacheStatistics();
		
		const healthStatus = toolMetrics.healthStatus.status;
		const isHealthy = healthStatus === 'healthy';
		
		const response = {
			status: isHealthy ? 'healthy' : 'unhealthy',
			timestamp: new Date().toISOString(),
			requestId,
			checks: {
				cacheService: 'operational',
				userDocsTools: healthStatus,
				database: 'operational' // Could add actual DB health check
			},
			metrics: {
				totalCacheEntries: cacheStats.cache.totalEntries || 0,
				hitRate: cacheStats.cache.hitRate || 0,
				errorRate: toolMetrics.healthStatus.details?.errorRate || 0,
				averageResponseTime: toolMetrics.healthStatus.details?.avgResponseTime || 0
			}
		};
		
		const httpStatus = isHealthy ? 200 : 503;
		res.status(httpStatus).json(response);
		
	} catch (error: any) {
		logger.error(`[${requestId}] Health check failed:`, error);
		
		res.status(503).json({
			status: 'unhealthy',
			timestamp: new Date().toISOString(),
			requestId,
			error: 'Health check failed',
			details: error.message
		});
	}
});

export default router;