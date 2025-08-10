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
import documentRagIntegrationService from '../services/ai/rag/documentRagIntegrationService';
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
	 */
	async getAllSystemDocuments(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			logger.info('Fetching all system documents');

			const { status, documentType, priority } = req.query;

			// Build where clause for filtering
			const whereClause: any = { isSystemDocument: true };

			if (status) {
				whereClause.status = status;
			}

			if (documentType) {
				whereClause.documentType = documentType;
			}

			const systemDocuments = await SystemDocument.findAll({
				where: whereClause,
				order: [
					['priority', 'DESC'],
					['lastModifiedDate', 'DESC'],
				],
			});

			// Process documents to add computed fields and file info
			const processedDocuments: ProcessedSystemDocument[] =
				await Promise.all(
					systemDocuments.map(async (doc) => {
						const docJson = doc.toJSON() as ProcessedSystemDocument;

						// Add computed fields
						docJson.formattedSize = doc.getFormattedSize();
						docJson.daysSinceUpdate = doc.getDaysSinceUpdate();
						docJson.isHealthy = doc.isHealthy();

						// Add file URL
						try {
							docJson.fileUrl = await fileStorage.getFileUrl(
								doc.fileReference,
							);
						} catch (error) {
							logger.warn(
								`Could not generate file URL for ${doc.fileReference}:`,
								error,
							);
						}

						// Check if file exists
						try {
							docJson.fileExists = await fileStorage.fileExists(
								doc.fileReference,
							);
							if (!docJson.fileExists) {
								logger.warn(
									`File not found for document ${doc.id}: ${doc.fileReference}`,
								);
							}
						} catch (error) {
							logger.warn(
								`Error checking file existence for document ${doc.id}: ${doc.fileReference}`,
								error,
							);
							docJson.fileExists = false;
						}

						return docJson;
					}),
				);

			res.json({
				documents: processedDocuments,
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
	 * Get system documents statistics
	 */
	async getSystemDocumentsStats(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true },
			});

			const stats = {
				total: documents.length,
				statusBreakdown: {
					available: documents.filter((d) => d.status === 'available')
						.length,
					underConstruction: documents.filter(
						(d) => d.status === 'under-construction',
					).length,
					maintenance: documents.filter(
						(d) => d.status === 'maintenance',
					).length,
					deprecated: documents.filter(
						(d) => d.status === 'deprecated',
					).length,
					offline: documents.filter((d) => d.status === 'offline')
						.length,
				},
				avgUptime:
					documents.reduce(
						(acc, d) => acc + d.uptimeStats.uptimePercentage,
						0,
					) / documents.length || 0,
				totalSize: documents.reduce((acc, d) => acc + d.size, 0),
				ragEnabled: documents.filter((d) => d.isRagEnabled).length,
				recentlyUpdated: documents.filter((d) => {
					const daysSince = Math.ceil(
						(Date.now() - d.lastModifiedDate.getTime()) /
							(1000 * 60 * 60 * 24),
					);
					return daysSince <= 7;
				}).length,
				documentTypes: documents.reduce(
					(acc: Record<string, number>, d) => {
						acc[d.documentType] = (acc[d.documentType] || 0) + 1;
						return acc;
					},
					{},
				),
			};

			res.json(stats);
		} catch (error) {
			logger.error('Error getting system documents stats:', error);
			res.status(500).json({
				error: 'An error occurred while getting system documents statistics',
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
