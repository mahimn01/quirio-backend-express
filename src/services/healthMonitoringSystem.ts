// services/healthMonitoringService.ts
import * as cron from 'node-cron';
import SystemDocument from '../models/systemDocument.model';
import logger from '../lib/logger';

interface HealthCheckResult {
	documentId: string;
	isHealthy: boolean;
	issues?: string[];
	responseTime: number;
	timestamp: Date;
}

interface MonitoringStats {
	totalDocuments: number;
	healthyDocuments: number;
	unhealthyDocuments: number;
	averageResponseTime: number;
	lastCheckTime: Date;
	uptimePercentage: number;
}

/**
 * Service for monitoring system document health and availability
 * Runs periodic health checks and maintains uptime statistics
 */
class HealthMonitoringService {
	private isRunning: boolean = false;
	private cronJob: cron.ScheduledTask | null = null;
	private healthHistory: HealthCheckResult[] = [];
	private readonly maxHistorySize = 1000; // Keep last 1000 health checks

	constructor() {
		logger.info('HealthMonitoringService initialized');
	}

	/**
	 * Start the health monitoring service
	 */
	public start(): void {
		if (this.isRunning) {
			logger.warn('Health monitoring service is already running');
			return;
		}

		// Schedule health checks every 15 minutes
		this.cronJob = cron.schedule('*/15 * * * *', async () => {
			await this.performScheduledHealthCheck();
		}, {
			timezone: 'UTC'
		});

		this.cronJob.start();
		this.isRunning = true;

		logger.info('Health monitoring service started - checks will run every 15 minutes');

		// Perform initial health check
		setTimeout(() => {
			this.performScheduledHealthCheck();
		}, 5000); // Wait 5 seconds for app to fully initialize
	}

	/**
	 * Stop the health monitoring service
	 */
	public stop(): void {
		if (this.cronJob) {
			this.cronJob.stop();
			this.cronJob = null;
		}

		this.isRunning = false;
		logger.info('Health monitoring service stopped');
	}

	/**
	 * Get current monitoring statistics
	 */
	public async getMonitoringStats(): Promise<MonitoringStats> {
		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			const healthyCount = documents.filter(doc => doc.isHealthy()).length;
			const recentChecks = this.healthHistory.slice(-100); // Last 100 checks
			const averageResponseTime = recentChecks.length > 0
				? recentChecks.reduce((sum, check) => sum + check.responseTime, 0) / recentChecks.length
				: 0;

			// Calculate overall system uptime
			const totalUptime = documents.reduce((sum, doc) => sum + doc.uptimeStats.uptimePercentage, 0);
			const systemUptimePercentage = documents.length > 0 ? totalUptime / documents.length : 100;

			return {
				totalDocuments: documents.length,
				healthyDocuments: healthyCount,
				unhealthyDocuments: documents.length - healthyCount,
				averageResponseTime,
				lastCheckTime: recentChecks.length > 0 
					? recentChecks[recentChecks.length - 1].timestamp 
					: new Date(),
				uptimePercentage: systemUptimePercentage
			};

		} catch (error) {
			logger.error('Error getting monitoring stats:', error);
			throw error;
		}
	}

	/**
	 * Get health history for a specific document
	 */
	public getDocumentHealthHistory(documentId: string, limit: number = 50): HealthCheckResult[] {
		return this.healthHistory
			.filter(result => result.documentId === documentId)
			.slice(-limit);
	}

	/**
	 * Get recent system-wide health checks
	 */
	public getRecentHealthChecks(limit: number = 100): HealthCheckResult[] {
		return this.healthHistory.slice(-limit);
	}

	/**
	 * Manually trigger a health check for all documents
	 */
	public async performManualHealthCheck(): Promise<{
		results: HealthCheckResult[];
		summary: MonitoringStats;
	}> {
		logger.info('Manual health check triggered');
		
		const results = await this.performHealthChecks();
		const summary = await this.getMonitoringStats();

		return { results, summary };
	}

	/**
	 * Perform health check for a specific document
	 */
	public async performDocumentHealthCheck(documentId: string): Promise<HealthCheckResult | null> {
		try {
			const document = await SystemDocument.findOne({
				where: { documentId }
			});

			if (!document) {
				logger.warn(`Document not found for health check: ${documentId}`);
				return null;
			}

			const startTime = Date.now();
			const healthResult = await this.checkDocumentHealth(document);
			const responseTime = Date.now() - startTime;

			const result: HealthCheckResult = {
				documentId: document.documentId,
				isHealthy: healthResult.isHealthy,
				issues: healthResult.issues,
				responseTime,
				timestamp: new Date()
			};

			// Add to history
			this.addToHistory(result);

			// Update document with health check results
			await document.update({
				lastHealthCheck: new Date(),
				nextHealthCheck: new Date(Date.now() + (document.metadata.healthCheckInterval || 60) * 60 * 1000),
				uptimeStats: healthResult.uptimeStats
			});

			return result;

		} catch (error) {
			logger.error(`Error performing health check for document ${documentId}:`, error);
			return {
				documentId,
				isHealthy: false,
				issues: [`Health check failed: ${error instanceof Error ? error.message : 'Unknown error'}`],
				responseTime: 0,
				timestamp: new Date()
			};
		}
	}

	/**
	 * Check if system is healthy overall
	 */
	public async isSystemHealthy(): Promise<boolean> {
		try {
			const stats = await this.getMonitoringStats();
			
			// System is considered healthy if:
			// 1. At least 90% of documents are healthy
			// 2. Overall uptime is above 95%
			const healthyPercentage = (stats.healthyDocuments / stats.totalDocuments) * 100;
			
			return healthyPercentage >= 90 && stats.uptimePercentage >= 95;

		} catch (error) {
			logger.error('Error checking system health:', error);
			return false;
		}
	}

	/**
	 * Get system status for external monitoring
	 */
	public async getSystemStatus(): Promise<{
		status: 'healthy' | 'degraded' | 'unhealthy';
		details: MonitoringStats;
		issues: string[];
	}> {
		try {
			const stats = await this.getMonitoringStats();
			const healthyPercentage = (stats.healthyDocuments / stats.totalDocuments) * 100;
			const issues: string[] = [];

			let status: 'healthy' | 'degraded' | 'unhealthy';

			if (healthyPercentage >= 95 && stats.uptimePercentage >= 98) {
				status = 'healthy';
			} else if (healthyPercentage >= 80 && stats.uptimePercentage >= 90) {
				status = 'degraded';
				if (healthyPercentage < 95) {
					issues.push(`${stats.unhealthyDocuments} documents are unhealthy`);
				}
				if (stats.uptimePercentage < 98) {
					issues.push(`System uptime is ${stats.uptimePercentage.toFixed(1)}%`);
				}
			} else {
				status = 'unhealthy';
				issues.push(`System is experiencing significant issues: ${stats.unhealthyDocuments}/${stats.totalDocuments} documents unhealthy`);
			}

			return { status, details: stats, issues };

		} catch (error) {
			logger.error('Error getting system status:', error);
			return {
				status: 'unhealthy',
				details: {
					totalDocuments: 0,
					healthyDocuments: 0,
					unhealthyDocuments: 0,
					averageResponseTime: 0,
					lastCheckTime: new Date(),
					uptimePercentage: 0
				},
				issues: ['Unable to determine system status']
			};
		}
	}

	/**
	 * Private methods
	 */

	private async performScheduledHealthCheck(): Promise<void> {
		try {
			logger.info('Starting scheduled health check');
			const startTime = Date.now();
			
			const results = await this.performHealthChecks();
			const duration = Date.now() - startTime;

			const healthyCount = results.filter(r => r.isHealthy).length;
			const unhealthyCount = results.length - healthyCount;

			logger.info(`Scheduled health check completed in ${duration}ms: ${healthyCount} healthy, ${unhealthyCount} unhealthy`);

			// Log any unhealthy documents
			if (unhealthyCount > 0) {
				const unhealthyDocs = results.filter(r => !r.isHealthy);
				logger.warn(`Unhealthy documents detected:`, unhealthyDocs.map(d => ({
					documentId: d.documentId,
					issues: d.issues
				})));
			}

		} catch (error) {
			logger.error('Error in scheduled health check:', error);
		}
	}

	private async performHealthChecks(): Promise<HealthCheckResult[]> {
		const results: HealthCheckResult[] = [];

		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			// Perform health checks in parallel, but limit concurrency
			const concurrencyLimit = 5;
			const batches = [];
			
			for (let i = 0; i < documents.length; i += concurrencyLimit) {
				batches.push(documents.slice(i, i + concurrencyLimit));
			}

			for (const batch of batches) {
				const batchResults = await Promise.all(
					batch.map(async (doc) => {
						const result = await this.performDocumentHealthCheck(doc.documentId);
						return result!;
					})
				);

				results.push(...batchResults);
			}

			return results;

		} catch (error) {
			logger.error('Error performing health checks:', error);
			throw error;
		}
	}

	private async checkDocumentHealth(document: SystemDocument): Promise<{
		isHealthy: boolean;
		uptimeStats: typeof document.uptimeStats;
		issues?: string[];
	}> {
		const issues: string[] = [];
		let isHealthy = true;

		// Check file accessibility using the correct resolver per doc type
		try {
			const fs = await import('fs/promises');
			const path = await import('path');
			let filePath: string | null = null;
			if (document.isSystemDocument) {
				const { enterpriseCloudSystemDocumentService } = await import('../services/enterpriseCloudSystemDocumentService');
				const contentHash = (document.metadata as any)?.contentHash || document.fileReference;
				filePath = contentHash
					? await enterpriseCloudSystemDocumentService.downloadDocumentByContentHash(contentHash)
					: await enterpriseCloudSystemDocumentService.downloadDocumentByFilename(path.basename(document.fileReference));
			} else {
				const fileStorage = (await import('../lib/fileStorage')).default;
				const uploadDir = await fileStorage.getUploadDirectory();
				filePath = path.join(uploadDir, document.fileReference);
			}
			if (!filePath) throw new Error('Unresolved document path');
			await fs.access(filePath);
		} catch (error) {
			issues.push('File not accessible');
			isHealthy = false;
		}

		// Check document age
		const daysSinceUpdate = document.getDaysSinceUpdate();
		if (daysSinceUpdate > 365) {
			issues.push(`Document is ${daysSinceUpdate} days old`);
		}

		// Check RAG processing status
		if (document.isRagEnabled && document.ragProcessingStatus === 'failed') {
			issues.push('RAG processing failed');
			isHealthy = false;
		}

		// Update uptime statistics
		const updatedStats = { ...document.uptimeStats };
		updatedStats.totalChecks++;

		if (isHealthy) {
			updatedStats.successfulChecks++;
			updatedStats.lastSuccessfulCheck = new Date();

			// End any ongoing downtime
			const lastEvent = updatedStats.downtimeEvents[updatedStats.downtimeEvents.length - 1];
			if (lastEvent && !lastEvent.end) {
				lastEvent.end = new Date();
			}
		} else {
			updatedStats.failedChecks++;
			updatedStats.lastFailedCheck = new Date();

			// Start downtime event if not already in one
			const lastEvent = updatedStats.downtimeEvents[updatedStats.downtimeEvents.length - 1];
			if (!lastEvent || lastEvent.end) {
				updatedStats.downtimeEvents.push({
					start: new Date(),
					reason: issues.join(', ')
				});
			}
		}

		// Calculate uptime percentage
		updatedStats.uptimePercentage = updatedStats.totalChecks > 0
			? (updatedStats.successfulChecks / updatedStats.totalChecks) * 100
			: 100;

		return {
			isHealthy,
			uptimeStats: updatedStats,
			issues: issues.length > 0 ? issues : undefined
		};
	}

	private addToHistory(result: HealthCheckResult): void {
		this.healthHistory.push(result);

		// Trim history if it gets too large
		if (this.healthHistory.length > this.maxHistorySize) {
			this.healthHistory = this.healthHistory.slice(-this.maxHistorySize);
		}
	}
}

export default new HealthMonitoringService();

// Add this to your app.ts initialization:
/*
// In your app.ts init() method, add after system documents initialization:

// Start health monitoring
const healthMonitoringService = (await import('./services/healthMonitoringService')).default;
healthMonitoringService.start();

// Graceful shutdown
process.on('SIGTERM', () => {
    healthMonitoringService.stop();
});

process.on('SIGINT', () => {
    healthMonitoringService.stop();
});
*/

// Additional routes for health monitoring (add to your routes):
/*
// routes/health.ts
import { Router } from 'express';
import healthMonitoringService from '../services/healthMonitoringService';

const router = Router();

// Get system health status
router.get('/status', async (req, res) => {
    try {
        const status = await healthMonitoringService.getSystemStatus();
        res.json(status);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get system status' });
    }
});

// Get monitoring statistics
router.get('/stats', async (req, res) => {
    try {
        const stats = await healthMonitoringService.getMonitoringStats();
        res.json(stats);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get monitoring stats' });
    }
});

// Manual health check trigger (admin only)
router.post('/check', adminOnly, async (req, res) => {
    try {
        const result = await healthMonitoringService.performManualHealthCheck();
        res.json(result);
    } catch (error) {
        res.status(500).json({ error: 'Failed to perform health check' });
    }
});

// Get health history for a document
router.get('/history/:documentId', async (req, res) => {
    try {
        const { documentId } = req.params;
        const limit = parseInt(req.query.limit as string) || 50;
        const history = healthMonitoringService.getDocumentHealthHistory(documentId, limit);
        res.json(history);
    } catch (error) {
        res.status(500).json({ error: 'Failed to get health history' });
    }
});

export default router;
*/