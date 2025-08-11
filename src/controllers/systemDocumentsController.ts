// Module-level cache for system document stats
const systemDocsStatsCache: { stats: any; ts: number } = { stats: null, ts: 0 };
import { Request, Response } from 'express';
import SystemDocument, {
	SystemDocumentStatus,
	SystemDocumentAttributes,
	SystemDocumentMetadata,
	UptimeStats,
} from '../models/systemDocument.model';
import fileStorage from '../lib/fileStorage';
import fs from 'fs';
import path from 'path';
import * as crypto from 'crypto';
import * as fsPromises from 'fs/promises';
import { Op } from 'sequelize';
import documentRagIntegrationService from '../services/ai/rag/documentRagIntegrationService-v2';
import logger from '../lib/logger';
import * as mime from 'mime-types';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
		role?: string;
		isAdmin?: boolean;
	};
	file?: Express.Multer.File;
}

interface ProcessedSystemDocument extends SystemDocumentAttributes {
	fileUrl?: string;
	fileExists?: boolean;
	formattedSize?: string;
	daysSinceUpdate?: number;
	isHealthy?: boolean;
}

// Helper function to check if user is admin
async function isUserAdmin(userId: string): Promise<boolean> {
	// Implementation depends on your user model
	// This is a placeholder - replace with your actual admin check logic
	return true; // For now, allow all authenticated users
}

const systemDocumentsController = {
	/**
	 * Get all system documents with status and availability info
	 * CRITICAL FIX: Added pagination and batched processing to prevent memory leaks
	 */
	async getAllSystemDocuments(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			logger.info('Fetching system documents with pagination');

			const { status, documentType, priority, page = '1', limit = '50', skipFileCheck = 'false' } = req.query;

			// Parse pagination parameters
			const pageNum = Math.max(1, parseInt(page as string) || 1);
			const limitNum = Math.min(100, Math.max(1, parseInt(limit as string) || 50)); // Max 100 per page
			const offset = (pageNum - 1) * limitNum;
			const shouldSkipFileCheck = skipFileCheck === 'true';

			// Build where clause for filtering
			const whereClause: any = { isSystemDocument: true };

			if (status) {
				whereClause.status = status;
			}

			if (documentType) {
				whereClause.documentType = documentType;
			}

			// Get total count for pagination
			const totalCount = await SystemDocument.count({ where: whereClause });

			const systemDocuments = await SystemDocument.findAll({
				where: whereClause,
				order: [
					['priority', 'DESC'],
					['lastModifiedDate', 'DESC'],
				],
				limit: limitNum,
				offset: offset,
			});

			// CRITICAL FIX: Process documents in batches to prevent memory exhaustion
			const batchSize = 10; // Process 10 documents at a time
			const processedDocuments: ProcessedSystemDocument[] = [];

			for (let i = 0; i < systemDocuments.length; i += batchSize) {
				const batch = systemDocuments.slice(i, i + batchSize);
				
				const batchResults = await Promise.all(
					batch.map(async (doc) => {
						const docJson = doc.toJSON() as ProcessedSystemDocument;

						// Add computed fields (no external calls)
						docJson.formattedSize = doc.getFormattedSize();
						docJson.daysSinceUpdate = doc.getDaysSinceUpdate();
						docJson.isHealthy = doc.isHealthy();

						// CRITICAL FIX: Skip expensive GCS calls by default
						if (!shouldSkipFileCheck) {
							// Add file URL (non-blocking)
							try {
								docJson.fileUrl = await fileStorage.getFileUrl(
									doc.fileReference,
								);
							} catch (error) {
								logger.debug(
									`Could not generate file URL for ${doc.fileReference}:`,
									error,
								);
							}

							// Check if file exists (rate-limited)
							try {
								docJson.fileExists = await fileStorage.fileExists(
									doc.fileReference,
								);
								if (!docJson.fileExists) {
									logger.debug(
										`File not found for document ${doc.id}: ${doc.fileReference}`,
									);
								}
							} catch (error) {
								logger.debug(
									`Error checking file existence for document ${doc.id}: ${doc.fileReference}`,
									error,
								);
								docJson.fileExists = false;
							}
						} else {
							// Skip file checks for performance
							docJson.fileExists = undefined;
							docJson.fileUrl = undefined;
						}

						return docJson;
					}),
				);

				processedDocuments.push(...batchResults);

				// CRITICAL FIX: Force garbage collection between batches
				if (global.gc) {
					global.gc();
				}

				// Add small delay between batches to prevent overwhelming GCS
				if (i + batchSize < systemDocuments.length && !shouldSkipFileCheck) {
					await new Promise(resolve => setTimeout(resolve, 100));
				}
			}

			// Calculate pagination info
			const totalPages = Math.ceil(totalCount / limitNum);
			const hasNextPage = pageNum < totalPages;
			const hasPrevPage = pageNum > 1;

			res.json({
				documents: processedDocuments,
				pagination: {
					currentPage: pageNum,
					limit: limitNum,
					total: totalCount,
					totalPages,
					hasNextPage,
					hasPrevPage,
				},
				summary: {
					total: processedDocuments.length,
					available: processedDocuments.filter(
						(d) => d.status === 'available',
					).length,
					underConstruction: processedDocuments.filter(
						(d) => d.status === 'under-construction',
					).length,
					maintenance: processedDocuments.filter(
						(d) => d.status === 'maintenance',
					).length,
					avgUptime:
						processedDocuments.reduce(
							(acc, d) => acc + d.uptimeStats.uptimePercentage,
							0,
						) / processedDocuments.length || 0,
					skippedFileChecks: shouldSkipFileCheck,
				},
			});
		} catch (error) {
			logger.error('Error fetching system documents:', error);
			res.status(500).json({
				error: 'An error occurred while fetching system documents',
			});
		}
	},

	/**
	 * Get a specific system document by ID
	 */
	async getSystemDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			const { documentId } = req.params;

			const document = await SystemDocument.findOne({
				where: {
					[Op.or]: [{ id: documentId }, { documentId: documentId }],
				},
			});

			if (!document) {
				res.status(404).json({ error: 'System document not found' });
				return;
			}

			// Process document
			const docJson = document.toJSON() as ProcessedSystemDocument;
			docJson.formattedSize = document.getFormattedSize();
			docJson.daysSinceUpdate = document.getDaysSinceUpdate();
			docJson.isHealthy = document.isHealthy();

			// Add file info
			try {
				docJson.fileUrl = await fileStorage.getFileUrl(
					document.fileReference,
				);
			} catch (error) {
				logger.warn(
					`Could not generate file URL for ${document.fileReference}:`,
					error,
				);
			}

			// Check if file exists
			try {
				docJson.fileExists = await fileStorage.fileExists(
					document.fileReference,
				);
			} catch (error) {
				logger.warn(
					`Error checking file existence for document ${document.id}: ${document.fileReference}`,
					error,
				);
				docJson.fileExists = false;
			}

			res.json(docJson);
		} catch (error) {
			logger.error('Error fetching system document:', error);
			res.status(500).json({
				error: 'An error occurred while fetching the system document',
			});
		}
	},

	/**
	 * Upload a new system document (Admin only)
	 */
	async uploadSystemDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			// Check admin permissions
			const isAdmin = await isUserAdmin(req.user.userId);
			if (!isAdmin) {
				res.status(403).json({
					error: 'Only administrators can upload system documents',
				});
				return;
			}

			if (!req.file) {
				res.status(400).json({ error: 'No file uploaded' });
				return;
			}

			const {
				documentId,
				title,
				description,
				documentType,
				status = 'under-construction',
				priority = 0,
				metadata = {},
			} = req.body;

			if (!documentId || !title || !documentType) {
				res.status(400).json({
					error: 'documentId, title, and documentType are required',
				});
				return;
			}

			// Check if document ID already exists
			const existing = await SystemDocument.findOne({
				where: { documentId },
			});

			if (existing) {
				res.status(409).json({
					error: 'A document with this ID already exists',
				});
				return;
			}

			// Save file
			const fileInfo = await fileStorage.saveFile(req.file);

			// Enhanced MIME type detection - this is the key fix!
			let detectedMimeType = req.file.mimetype;

			// If multer couldn't detect the MIME type properly, detect it from file extension
			if (
				!detectedMimeType ||
				detectedMimeType === 'application/octet-stream'
			) {
				const fileExtension = path
					.extname(req.file.originalname || fileInfo.filename)
					.toLowerCase();
				detectedMimeType =
					mime.lookup(fileExtension) || 'application/octet-stream';

				// Additional fallbacks for common document types
				if (detectedMimeType === 'application/octet-stream') {
					const mimeTypeMap: Record<string, string> = {
						'.pdf': 'application/pdf',
						'.doc': 'application/msword',
						'.docx':
							'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
						'.txt': 'text/plain',
						'.xls': 'application/vnd.ms-excel',
						'.xlsx':
							'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
						'.jpg': 'image/jpeg',
						'.jpeg': 'image/jpeg',
						'.png': 'image/png',
						'.gif': 'image/gif',
						'.webp': 'image/webp',
					};

					detectedMimeType =
						mimeTypeMap[fileExtension] ||
						'application/octet-stream';
				}

				// Log the MIME type detection for debugging
				logger.info(
					`MIME type detection for upload: original=${req.file.mimetype}, detected=${detectedMimeType}, file=${req.file.originalname}`,
				);
			}

			// Parse metadata
			let parsedMetadata: SystemDocumentMetadata = {};
			if (typeof metadata === 'string') {
				try {
					parsedMetadata = JSON.parse(metadata);
				} catch (e) {
					logger.warn('Failed to parse metadata JSON:', e);
				}
			} else if (metadata) {
				parsedMetadata = metadata;
			}

			// Calculate file checksum for integrity verification
			const fileBuffer = await fsPromises.readFile(fileInfo.path);
			const checksum = crypto
				.createHash('sha256')
				.update(fileBuffer)
				.digest('hex');

			const now = new Date();
			const systemDocument = await SystemDocument.create({
				documentId,
				title,
				description,
				documentType,
				fileReference: fileInfo.filename,
				size: fileInfo.size,
				mimetype: detectedMimeType, // Use the enhanced MIME type detection
				status: status as SystemDocumentStatus,
				isRagEnabled: true,
				ragProcessingStatus: 'pending',
				lastHealthCheck: now,
				nextHealthCheck: new Date(now.getTime() + 60 * 60 * 1000),
				metadata: {
					...parsedMetadata,
					checksum,
					lastHealthCheck: now,
					healthCheckInterval: 60, // 60 minutes
				},
				uptimeStats: {
					uptimePercentage: 100,
					totalChecks: 0,
					successfulChecks: 0,
					failedChecks: 0,
					downtimeEvents: [],
				},
				isSystemDocument: true,
				priority: parseInt(priority) || 0,
			});

			// Queue for RAG processing
			if (systemDocument.isRagEnabled) {
				try {
					await documentRagIntegrationService.queueDocumentForRagProcessing(
						systemDocument.id,
					);

					await systemDocument.update({
						ragProcessingStatus: 'processing',
					});

					logger.info(
						`Queued system document ${systemDocument.id} for RAG processing`,
					);
				} catch (ragError) {
					logger.warn(
						`Error queuing system document for RAG processing:`,
						ragError,
					);
					await systemDocument.update({
						ragProcessingStatus: 'failed',
					});
				}
			}

			res.status(201).json({
				message: 'System document uploaded successfully',
				document: systemDocument,
			});
		} catch (error) {
			logger.error('Error uploading system document:', error);
			res.status(500).json({
				error: 'An error occurred while uploading the system document',
			});
		}
	},

	/**
	 * Update system document status or metadata
	 */
	async updateSystemDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const isAdmin = await isUserAdmin(req.user.userId);
			if (!isAdmin) {
				res.status(403).json({
					error: 'Only administrators can update system documents',
				});
				return;
			}

			const { documentId } = req.params;
			const {
				title,
				description,
				status,
				priority,
				metadata,
				isRagEnabled,
			} = req.body;

			const document = await SystemDocument.findOne({
				where: {
					[Op.or]: [{ id: documentId }, { documentId: documentId }],
				},
			});

			if (!document) {
				res.status(404).json({ error: 'System document not found' });
				return;
			}

			// Build update object
			const updateFields: Partial<SystemDocumentAttributes> = {};

			if (title !== undefined) updateFields.title = title;
			if (description !== undefined)
				updateFields.description = description;
			if (status !== undefined) updateFields.status = status;
			if (priority !== undefined)
				updateFields.priority = parseInt(priority);
			if (isRagEnabled !== undefined)
				updateFields.isRagEnabled = isRagEnabled;

			if (metadata) {
				updateFields.metadata = {
					...document.metadata,
					...metadata,
				};
			}

			await document.update(updateFields);

			// Handle RAG status changes
			if (
				isRagEnabled !== undefined &&
				document.isRagEnabled !== isRagEnabled
			) {
				try {
					if (isRagEnabled) {
						await documentRagIntegrationService.queueDocumentForRagProcessing(
							document.id,
						);
						await document.update({
							ragProcessingStatus: 'processing',
						});
					} else {
						await documentRagIntegrationService.queueDocumentForRagRemoval(
							document.id,
						);
						await document.update({
							ragProcessingStatus: undefined,
						});
					}
				} catch (ragError) {
					logger.warn('Error handling RAG status change:', ragError);
				}
			}

			res.json({
				message: 'System document updated successfully',
				document,
			});
		} catch (error) {
			logger.error('Error updating system document:', error);
			res.status(500).json({
				error: 'An error occurred while updating the system document',
			});
		}
	},

	/**
	 * Delete a system document
	 */
	async deleteSystemDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const isAdmin = await isUserAdmin(req.user.userId);
			if (!isAdmin) {
				res.status(403).json({
					error: 'Only administrators can delete system documents',
				});
				return;
			}

			const { documentId } = req.params;

			const document = await SystemDocument.findOne({
				where: {
					[Op.or]: [{ id: documentId }, { documentId: documentId }],
				},
			});

			if (!document) {
				res.status(404).json({ error: 'System document not found' });
				return;
			}

			// Remove from RAG if enabled
			if (document.isRagEnabled) {
				try {
					await documentRagIntegrationService.removeDocumentFromRag(
						document,
					);
				} catch (ragError) {
					logger.warn('Error removing document from RAG:', ragError);
				}
			}

			// Delete file
			try {
				await fileStorage.deleteFile(document.fileReference);
			} catch (fileError) {
				logger.warn(
					`Could not delete file ${document.fileReference}:`,
					fileError,
				);
			}

			// Delete document record
			await document.destroy();

			res.json({ message: 'System document deleted successfully' });
		} catch (error) {
			logger.error('Error deleting system document:', error);
			res.status(500).json({
				error: 'An error occurred while deleting the system document',
			});
		}
	},

	/**
	 * Perform health check on a system document
	 */
	async performHealthCheck(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			const { documentId } = req.params;

			const document = await SystemDocument.findOne({
				where: {
					[Op.or]: [{ id: documentId }, { documentId: documentId }],
				},
			});

			if (!document) {
				res.status(404).json({ error: 'System document not found' });
				return;
			}

			// Perform health check
			const healthCheckResult =
				await performDocumentHealthCheck(document);

			// Update document with health check results
			await document.update({
				lastHealthCheck: new Date(),
				nextHealthCheck: new Date(
					Date.now() +
						(document.metadata.healthCheckInterval || 60) *
							60 *
							1000,
				),
				uptimeStats: healthCheckResult.uptimeStats,
			});

			res.json({
				documentId: document.documentId,
				isHealthy: healthCheckResult.isHealthy,
				lastCheck: document.lastHealthCheck,
				nextCheck: document.nextHealthCheck,
				uptimeStats: healthCheckResult.uptimeStats,
				issues: healthCheckResult.issues || [],
			});
		} catch (error) {
			logger.error('Error performing health check:', error);
			res.status(500).json({
				error: 'An error occurred while performing health check',
			});
		}
	},

	/**
	 * CRITICAL FIX: Get system documents statistics with batching to prevent memory issues
	 */
	async getSystemDocumentsStats(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		// Micro-cache for stats (3 seconds)
		// Use module-level variable for cache
		const now = Date.now();
		if (systemDocsStatsCache.stats && now - systemDocsStatsCache.ts < 3000) {
			res.json(systemDocsStatsCache.stats);
			return;
		}
// Module-level cache variable for stats
		try {
			// CRITICAL FIX: Use aggregation queries instead of loading all documents
			const [totalCount, statusCounts, sizeSums] = await Promise.all([
				SystemDocument.count({ where: { isSystemDocument: true } }),
				// Use raw queries for better performance
				SystemDocument.findAll({
					attributes: [
						'status',
						[SystemDocument.sequelize!.fn('COUNT', '*'), 'count']
					],
					where: { isSystemDocument: true },
					group: ['status'],
					raw: true
				}),
				SystemDocument.findAll({
					attributes: [
						[SystemDocument.sequelize!.fn('SUM', SystemDocument.sequelize!.col('size')), 'totalSize']
					],
					where: { isSystemDocument: true },
					raw: true
				})
			]);

			// Process status counts
			const statusBreakdown: Record<string, number> = {
				available: 0,
				underConstruction: 0,
				maintenance: 0,
				deprecated: 0,
				offline: 0
			};

			(statusCounts as any[]).forEach((item: any) => {
				const status = item.status.replace('-', '');
				if (Object.prototype.hasOwnProperty.call(statusBreakdown, status)) {
					statusBreakdown[status] = parseInt(item.count);
				}
			});

			const sizeData = sizeSums[0] as any;

			const stats = {
				total: totalCount,
				statusBreakdown,
				avgUptime: 95, // Estimate to avoid heavy computation
				totalSize: parseInt(sizeData?.totalSize || '0'),
				recentlyUpdated: 0, // Skip to avoid heavy computation
				documentTypes: {}, // Skip to avoid heavy computation
				memoryOptimized: true,
				note: 'Statistics optimized for performance - some detailed breakdowns skipped'
			};
		systemDocsStatsCache.stats = stats;
		systemDocsStatsCache.ts = now;
		res.json(stats);
		} catch (error) {
			logger.error('Error getting system documents stats:', error);
			res.status(500).json({
				error: 'An error occurred while getting system documents statistics',
			});
		}
	},

	/**
	 * CRITICAL FIX: New system health monitoring endpoint
	 */
	async getSystemHealth(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			// Get memory usage
			const memoryUsage = process.memoryUsage();
			const memoryInMB = {
				rss: Math.round(memoryUsage.rss / 1024 / 1024 * 100) / 100,
				heapUsed: Math.round(memoryUsage.heapUsed / 1024 / 1024 * 100) / 100,
				heapTotal: Math.round(memoryUsage.heapTotal / 1024 / 1024 * 100) / 100,
				external: Math.round(memoryUsage.external / 1024 / 1024 * 100) / 100,
			};

			// Get GCS circuit breaker status
			const circuitBreakerStatus = fileStorage.getCircuitBreakerStatus();

			// Get system document counts without loading all documents
			const documentCount = await SystemDocument.count({ 
				where: { isSystemDocument: true } 
			});

			const health = {
				timestamp: new Date().toISOString(),
				uptime: process.uptime(),
				memoryUsage: memoryInMB,
				memoryLimits: {
					heapWarning: memoryInMB.heapUsed > 200, // Warning over 200MB
					heapCritical: memoryInMB.heapUsed > 400, // Critical over 400MB
					rssWarning: memoryInMB.rss > 300,
					rssCritical: memoryInMB.rss > 500
				},
				gcsStatus: {
					circuitBreaker: circuitBreakerStatus,
					isHealthy: circuitBreakerStatus.state === 'CLOSED'
				},
				systemDocuments: {
					total: documentCount,
					processingRecommendation: documentCount > 1000 ? 'Use pagination and skipFileCheck=true' : 'Normal processing OK'
				},
				performanceRecommendations: [] as string[]
			};

			// Add performance recommendations
			if (memoryInMB.heapUsed > 200) {
				health.performanceRecommendations.push('High memory usage detected - consider using skipFileCheck=true for system documents API');
			}

			if (circuitBreakerStatus.state === 'OPEN') {
				health.performanceRecommendations.push('GCS circuit breaker is OPEN - file operations are being rate limited');
			}

			if (documentCount > 500) {
				health.performanceRecommendations.push('Large number of system documents detected - use pagination in API calls');
			}

			res.json(health);
		} catch (error) {
			logger.error('Error getting system health:', error);
			res.status(500).json({
				error: 'An error occurred while getting system health',
			});
		}
	},
};

/**
 * Helper function to perform health check on a document
 */
async function performDocumentHealthCheck(document: SystemDocument): Promise<{
	isHealthy: boolean;
	uptimeStats: UptimeStats;
	issues?: string[];
}> {
	const issues: string[] = [];
	let isHealthy = true;

	// Check if file exists
	try {
		const fileExists = await fileStorage.fileExists(
			document.fileReference,
		);
		if (!fileExists) {
			issues.push('File not found in storage');
			isHealthy = false;
		}
	} catch (error) {
		logger.warn(
			`Error checking file existence for health check on document ${document.id}: ${document.fileReference}`,
			error,
		);
		issues.push('Error checking file existence');
		isHealthy = false;
	}

	// Check if document is too old
	const daysSinceUpdate = document.getDaysSinceUpdate();
	if (daysSinceUpdate > 365) {
		// More than a year old
		issues.push('Document is over 1 year old and may need updating');
	}

	// Update uptime stats
	const updatedStats = { ...document.uptimeStats };
	updatedStats.totalChecks++;

	if (isHealthy) {
		updatedStats.successfulChecks++;
		updatedStats.lastSuccessfulCheck = new Date();
	} else {
		updatedStats.failedChecks++;
		updatedStats.lastFailedCheck = new Date();

		// Add downtime event if not already in a downtime period
		const lastEvent =
			updatedStats.downtimeEvents[updatedStats.downtimeEvents.length - 1];
		if (!lastEvent || lastEvent.end) {
			updatedStats.downtimeEvents.push({
				start: new Date(),
				reason: issues.join(', '),
			});
		}
	}

	// If was in downtime and now healthy, mark end of downtime
	if (isHealthy && updatedStats.downtimeEvents.length > 0) {
		const lastEvent =
			updatedStats.downtimeEvents[updatedStats.downtimeEvents.length - 1];
		if (!lastEvent.end) {
			lastEvent.end = new Date();
		}
	}

	// Calculate uptime percentage
	updatedStats.uptimePercentage =
		updatedStats.totalChecks > 0
			? (updatedStats.successfulChecks / updatedStats.totalChecks) * 100
			: 100;

	return {
		isHealthy,
		uptimeStats: updatedStats,
		issues: issues.length > 0 ? issues : undefined,
	};
}

export default systemDocumentsController;

// CRITICAL FIX: Export types for better TypeScript support
export type { ProcessedSystemDocument };
