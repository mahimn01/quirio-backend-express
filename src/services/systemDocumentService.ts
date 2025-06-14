import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import logger from '../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import SystemDocument, {
	SystemDocumentStatus,
	SystemDocumentMetadata,
} from '../models/systemDocument.model';
import documentProcessingService from './ai/rag/documentProcessingService';
import { DocumentMetadata } from './ai/rag/vectorDatabaseService';
import fileStorage from '../lib/fileStorage';

interface SystemDocumentFile {
	filePath: string;
	documentId: string;
	title: string;
	description?: string;
	documentType: string;
	priority?: number;
	metadata?: Partial<SystemDocumentMetadata>;
}

interface ProcessedFileRecord {
	filePath: string;
	checksum: string;
	processedAt: string;
	documentId: string;
	systemDocumentId: string;
	status: 'success' | 'failed';
	error?: string;
}

interface ProcessingResult {
	total: number;
	processed: number;
	skipped: number;
	failed: number;
	details: Array<{
		filePath: string;
		documentId: string;
		status: 'new' | 'updated' | 'skipped' | 'failed';
		error?: string;
	}>;
}

/**
 * Enhanced service for managing system documents with proper database integration
 * and health monitoring capabilities
 */
class SystemDocumentsService {
	private readonly documentsDirectory: string;
	private readonly processedRecordsFile: string;
	private readonly documentTypeMap: Record<string, string> = {
		// Legal documents
		purchase: 'legal',
		sale: 'legal',
		letter: 'legal',
		sop: 'legal',
		standard: 'legal',
		trec: 'legal',
		rights: 'legal',
		regulation: 'legal',
		form: 'legal',
		contract: 'legal',
		agreement: 'legal',
		disclosure: 'legal',

		// Market reports
		housing: 'market_report',
		market: 'market_report',
		insight: 'market_report',
		report: 'market_report',
		analysis: 'market_report',
		forecast: 'market_report',
		trends: 'market_report',

		// Financing documents
		financing: 'financing',
		loan: 'financing',
		mortgage: 'financing',
		credit: 'financing',

		// Educational materials
		guide: 'educational',
		tutorial: 'educational',
		training: 'educational',
		manual: 'educational',

		// Default fallback
		default: 'general',
	};

	private processedFiles = new Map<string, ProcessedFileRecord>();

	constructor() {
		this.documentsDirectory =
			process.env.SYSTEM_DOCUMENTS_DIR ||
			path.join(process.cwd(), 'assets', 'system-documents');

		this.processedRecordsFile = path.join(
			this.documentsDirectory,
			'.processed-files.json',
		);

		logger.info(
			`SystemDocumentsService initialized with directory: ${this.documentsDirectory}`,
		);
	}

	/**
	 * Initialize system documents from the file system
	 */
	public async initializeSystemDocuments(): Promise<ProcessingResult> {
		try {
			logger.info('Starting system documents initialization');

			// Ensure directory exists
			await this.ensureDirectoryExists();

			// Load processed files record
			await this.loadProcessedFilesRecord();

			// Process documents with locking
			const results = await this.executeWithLock(async () => {
				return await this.scanAndProcessDocuments();
			});

			// Save updated record
			await this.saveProcessedFilesRecord();

			// Perform health checks on all processed documents
			await this.performBulkHealthCheck();

			logger.info(
				`System documents initialization completed: Total: ${results.total}, Processed: ${results.processed}, Failed: ${results.failed}`,
			);

			return results;
		} catch (error) {
			logger.error('Error initializing system documents:', error);
			throw error;
		}
	}

	/**
	 * Add a new system document from file
	 */
	public async addSystemDocumentFromFile(
		filePath: string,
		documentInfo: Omit<SystemDocumentFile, 'filePath'>,
	): Promise<SystemDocument> {
		try {
			// Validate file exists
			await fs.access(filePath);

			// Read file for checksum and size
			const fileBuffer = await fs.readFile(filePath);
			const checksum = crypto
				.createHash('sha256')
				.update(fileBuffer)
				.digest('hex');
			const fileSize = fileBuffer.length;

			// Determine mimetype
			const extension = path.extname(filePath).toLowerCase();
			const mimetype = this.getMimetypeFromExtension(extension);

			// Generate unique filename for storage
			const filename = `${uuidv4()}${extension}`;

			// Copy file to storage directory
			const storageDir = await fileStorage.getUploadDirectory();
			const storagePath = path.join(storageDir, filename);
			await fs.copyFile(filePath, storagePath);

			const isSystemDocument =
				filePath.includes('system-documents') ||
				filePath.includes('/assets/system-documents/') ||
				this.documentsDirectory.includes('system-documents');

			// Create system document record
			const systemDocument = await SystemDocument.create({
				documentId: documentInfo.documentId,
				title: documentInfo.title,
				description: documentInfo.description,
				documentType: documentInfo.documentType,
				fileReference: filename,
				size: fileSize,
				mimetype,
				status: 'available',
				isRagEnabled: true,
				ragProcessingStatus: 'pending',
				lastHealthCheck: new Date(),
				nextHealthCheck: new Date(
					new Date().getTime() + 60 * 60 * 1000,
				), // 1 hour from now
				uptimeStats: {
					uptimePercentage: 100,
					totalChecks: 0,
					successfulChecks: 0,
					failedChecks: 0,
					downtimeEvents: [],
				},
				isSystemDocument: isSystemDocument, // ✅ NOW IT'S DYNAMIC!
				metadata: {
					...documentInfo.metadata,
					checksum,
					sourceFile: path.basename(filePath),
					lastHealthCheck: new Date(),
					healthCheckInterval: 60,
				},
				priority: documentInfo.priority || 0,
			});

			// Process for RAG
			if (systemDocument.isRagEnabled) {
				await this.processDocumentForRAG(
					systemDocument,
					fileBuffer,
					isSystemDocument,
				);
			}

			logger.info(
				`Added system document: ${documentInfo.title} (${systemDocument.id})`,
			);
			return systemDocument;
		} catch (error) {
			logger.error(
				`Error adding system document from file ${filePath}:`,
				error,
			);
			throw error;
		}
	}

	/**
	 * Update system document status
	 */
	public async updateDocumentStatus(
		documentId: string,
		status: SystemDocumentStatus,
		reason?: string,
	): Promise<void> {
		try {
			const document = await SystemDocument.findOne({
				where: { documentId },
			});

			if (!document) {
				throw new Error(`System document not found: ${documentId}`);
			}

			// Update status and add to downtime events if going offline
			const updateData: any = { status };

			if (status === 'offline' || status === 'maintenance') {
				const uptimeStats = { ...document.uptimeStats };

				// Check if already in downtime
				const lastEvent =
					uptimeStats.downtimeEvents[
						uptimeStats.downtimeEvents.length - 1
					];
				if (!lastEvent || lastEvent.end) {
					uptimeStats.downtimeEvents.push({
						start: new Date(),
						reason: reason || `Status changed to ${status}`,
					});
				}

				updateData.uptimeStats = uptimeStats;
			} else if (status === 'available') {
				// End downtime if recovering
				const uptimeStats = { ...document.uptimeStats };
				const lastEvent =
					uptimeStats.downtimeEvents[
						uptimeStats.downtimeEvents.length - 1
					];

				if (lastEvent && !lastEvent.end) {
					lastEvent.end = new Date();
				}

				updateData.uptimeStats = uptimeStats;
			}

			await document.update(updateData);

			logger.info(`Updated document ${documentId} status to ${status}`);
		} catch (error) {
			logger.error(`Error updating document status:`, error);
			throw error;
		}
	}

	/**
	 * Perform health check on all system documents
	 */
	public async performBulkHealthCheck(): Promise<{
		total: number;
		healthy: number;
		unhealthy: number;
		results: Array<{
			documentId: string;
			isHealthy: boolean;
			issues?: string[];
		}>;
	}> {
		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true },
			});

			const results = [];
			let healthyCount = 0;

			for (const doc of documents) {
				const healthResult = await this.performDocumentHealthCheck(doc);

				if (healthResult.isHealthy) {
					healthyCount++;
				}

				results.push({
					documentId: doc.documentId,
					isHealthy: healthResult.isHealthy,
					issues: healthResult.issues,
				});

				// Update document with health check results
				await doc.update({
					lastHealthCheck: new Date(),
					nextHealthCheck: new Date(
						Date.now() +
							(doc.metadata.healthCheckInterval || 60) *
								60 *
								1000,
					),
					uptimeStats: healthResult.uptimeStats,
				});
			}

			logger.info(
				`Health check completed: ${healthyCount}/${documents.length} documents healthy`,
			);

			return {
				total: documents.length,
				healthy: healthyCount,
				unhealthy: documents.length - healthyCount,
				results,
			};
		} catch (error) {
			logger.error('Error performing bulk health check:', error);
			throw error;
		}
	}

	/**
	 * Get system documents statistics
	 */
	public async getSystemDocumentsStatistics(): Promise<{
		total: number;
		statusBreakdown: Record<string, number>;
		avgUptime: number;
		totalSize: number;
		ragEnabled: number;
		documentTypes: Record<string, number>;
		healthStatus: {
			healthy: number;
			unhealthy: number;
			lastBulkCheck?: Date;
		};
	}> {
		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true },
			});

			const stats = {
				total: documents.length,
				statusBreakdown: documents.reduce(
					(acc: Record<string, number>, doc) => {
						acc[doc.status] = (acc[doc.status] || 0) + 1;
						return acc;
					},
					{},
				),
				avgUptime:
					documents.length > 0
						? documents.reduce(
								(acc, doc) =>
									acc + doc.uptimeStats.uptimePercentage,
								0,
							) / documents.length
						: 100,
				totalSize: documents.reduce((acc, doc) => acc + doc.size, 0),
				ragEnabled: documents.filter((doc) => doc.isRagEnabled).length,
				documentTypes: documents.reduce(
					(acc: Record<string, number>, doc) => {
						acc[doc.documentType] =
							(acc[doc.documentType] || 0) + 1;
						return acc;
					},
					{},
				),
				healthStatus: {
					healthy: documents.filter((doc) => doc.isHealthy()).length,
					unhealthy: documents.filter((doc) => !doc.isHealthy())
						.length,
					lastBulkCheck:
						documents.length > 0
							? new Date(
									Math.max(
										...documents.map((doc) =>
											doc.lastHealthCheck.getTime(),
										),
									),
								)
							: undefined,
				},
			};

			return stats;
		} catch (error) {
			logger.error('Error getting system documents statistics:', error);
			throw error;
		}
	}

	/**
	 * Private methods
	 */

	private async ensureDirectoryExists(): Promise<void> {
		try {
			await fs.mkdir(this.documentsDirectory, { recursive: true });
			logger.debug(
				`Ensured documents directory exists: ${this.documentsDirectory}`,
			);
		} catch (error) {
			logger.error(`Failed to create documents directory: ${error}`);
			throw error;
		}
	}

	private async loadProcessedFilesRecord(): Promise<void> {
		try {
			this.processedFiles.clear();

			try {
				const data = await fs.readFile(
					this.processedRecordsFile,
					'utf-8',
				);
				const records: ProcessedFileRecord[] = JSON.parse(data);

				records.forEach((record) => {
					this.processedFiles.set(record.filePath, record);
				});

				logger.info(
					`Loaded ${this.processedFiles.size} processed file records`,
				);
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
					logger.info('No previous processed files record found');
				} else {
					logger.warn('Error reading processed files record:', error);
				}
			}
		} catch (error) {
			logger.error('Error loading processed files record:', error);
		}
	}

	private async saveProcessedFilesRecord(): Promise<void> {
		try {
			const records = Array.from(this.processedFiles.values());
			await fs.writeFile(
				this.processedRecordsFile,
				JSON.stringify(records, null, 2),
				'utf-8',
			);
			logger.debug(`Saved ${records.length} processed file records`);
		} catch (error) {
			logger.error('Error saving processed files record:', error);
		}
	}

	private async scanAndProcessDocuments(): Promise<ProcessingResult> {
		const results: ProcessingResult = {
			total: 0,
			processed: 0,
			skipped: 0,
			failed: 0,
			details: [],
		};

		try {
			const files = await this.scanDirectory(this.documentsDirectory);
			const documentFiles = files.filter(
				(file) =>
					!file.startsWith('.') &&
					['.pdf', '.docx', '.doc', '.txt'].includes(
						path.extname(file).toLowerCase(),
					),
			);

			results.total = documentFiles.length;

			for (const file of documentFiles) {
				try {
					const fullPath = path.join(this.documentsDirectory, file);
					const content = await fs.readFile(fullPath);
					const checksum = crypto
						.createHash('sha256')
						.update(content)
						.digest('hex');

					const existingRecord = this.processedFiles.get(file);

					if (
						existingRecord &&
						existingRecord.checksum === checksum
					) {
						results.skipped++;
						results.details.push({
							filePath: file,
							documentId: existingRecord.documentId,
							status: 'skipped',
						});
						continue;
					}

					// Process new/updated file
					const documentInfo = this.parseDocumentInfoFromFile(file);
					const systemDocument = await this.addSystemDocumentFromFile(
						fullPath,
						documentInfo,
					);

					// Record successful processing
					this.processedFiles.set(file, {
						filePath: file,
						checksum,
						processedAt: new Date().toISOString(),
						documentId: documentInfo.documentId,
						systemDocumentId: systemDocument.id,
						status: 'success',
					});

					results.processed++;
					results.details.push({
						filePath: file,
						documentId: documentInfo.documentId,
						status: existingRecord ? 'updated' : 'new',
					});
				} catch (error) {
					results.failed++;
					results.details.push({
						filePath: file,
						documentId: 'unknown',
						status: 'failed',
						error:
							error instanceof Error
								? error.message
								: String(error),
					});

					logger.error(`Error processing file ${file}:`, error);
				}
			}

			return results;
		} catch (error) {
			logger.error('Error scanning and processing documents:', error);
			throw error;
		}
	}

	private parseDocumentInfoFromFile(
		filePath: string,
	): Omit<SystemDocumentFile, 'filePath'> {
		const basename = path.basename(filePath, path.extname(filePath));

		// Try to extract document ID from filename (e.g., REG2024001_document_name.pdf)
		const documentIdMatch = basename.match(/^([A-Z]{3}\d{7})/);
		const documentId = documentIdMatch
			? documentIdMatch[1]
			: this.generateDocumentId();

		// Extract title (remove document ID prefix if present)
		const title = documentIdMatch
			? basename.replace(/^[A-Z]{3}\d{7}_?/, '').replace(/[_-]/g, ' ')
			: basename.replace(/[_-]/g, ' ');

		const formattedTitle = this.formatTitle(title);
		const documentType = this.determineDocumentType(basename);
		const tags = this.extractTagsFromFilename(basename);

		return {
			documentId,
			title: formattedTitle,
			documentType,
			metadata: {
				tags,
				sourceFile: path.basename(filePath),
				category: documentType,
			},
		};
	}

	private generateDocumentId(): string {
		const year = new Date().getFullYear();
		const random = Math.floor(Math.random() * 9999)
			.toString()
			.padStart(4, '0');
		return `SYS${year}${random}`;
	}

	private formatTitle(title: string): string {
		return title.replace(
			/\w\S*/g,
			(txt) =>
				txt.charAt(0).toUpperCase() + txt.substring(1).toLowerCase(),
		);
	}

	private determineDocumentType(filename: string): string {
		const lowerFilename = filename.toLowerCase();

		for (const [keyword, docType] of Object.entries(this.documentTypeMap)) {
			if (lowerFilename.includes(keyword)) {
				return docType;
			}
		}

		return 'general';
	}

	private extractTagsFromFilename(filename: string): string[] {
		const tags: string[] = [];
		const baseName = filename.toLowerCase();
		const words = baseName
			.split(/[^a-z0-9]+/)
			.filter((word) => word.length > 3);

		words.forEach((word) => {
			if (!tags.includes(word)) {
				tags.push(word);
			}
		});

		return tags;
	}

	private getMimetypeFromExtension(extension: string): string {
		const mimeTypes: Record<string, string> = {
			'.pdf': 'application/pdf',
			'.doc': 'application/msword',
			'.docx':
				'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			'.txt': 'text/plain',
			'.xls': 'application/vnd.ms-excel',
			'.xlsx':
				'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		};

		return mimeTypes[extension] || 'application/octet-stream';
	}

	private async processDocumentForRAG(
		document: SystemDocument,
		fileBuffer: Buffer,
		isSystemDocument: boolean = false, // Add this parameter
	): Promise<void> {
		try {
			const metadata: DocumentMetadata = {
				documentId: document.id,
				title: document.title,
				source: 'system',
				documentType: document.documentType,
				lastUpdated: document.lastModifiedDate.toISOString(),
				accessPermissions: {
					read: ['*'], // System documents are readable by all
				},
				isSystemDocument: isSystemDocument, // Use the parameter instead of hardcoded true
				enhanced: {
					keyTopics: document.metadata.tags || [],
					contentTags: document.metadata.tags || [],
					primaryKeywords: document.metadata.tags || [],
					documentSummary:
						document.description ||
						`System document: ${document.title}`,
					complexityLevel: 'intermediate',
					contentFormat: document.documentType,
					targetAudience: ['real estate professionals'],
					lastEnhanced: new Date().toISOString(),
					enhancementModel: 'system',
					secondaryKeywords: document.metadata.tags || [],
					synonymsAndRelatedTerms: document.metadata.tags || [],
					industryTerminology: document.metadata.tags || [],
					toneAndStyle: 'professional',
				},
			};

			// Save buffer to temporary file for processing
			const tempFilePath = path.join(
				await fileStorage.getUploadDirectory(),
				`temp_${document.fileReference}`,
			);

			await fs.writeFile(tempFilePath, fileBuffer);

			try {
				await documentProcessingService.processFile(
					tempFilePath,
					metadata,
				);

				await document.update({
					ragProcessingStatus: 'completed',
				});

				logger.info(
					`RAG processing completed for document ${document.documentId}`,
				);
			} finally {
				// Clean up temp file
				try {
					await fs.unlink(tempFilePath);
				} catch (error) {
					logger.warn(
						`Could not delete temp file ${tempFilePath}:`,
						error,
					);
				}
			}
		} catch (error) {
			await document.update({
				ragProcessingStatus: 'failed',
			});

			logger.error(
				`RAG processing failed for document ${document.documentId}:`,
				error,
			);
			throw error;
		}
	}

	private async performDocumentHealthCheck(
		document: SystemDocument,
	): Promise<{
		isHealthy: boolean;
		uptimeStats: typeof document.uptimeStats;
		issues?: string[];
	}> {
		const issues: string[] = [];
		let isHealthy = true;

		// Check file existence
		try {
			const uploadDir = await fileStorage.getUploadDirectory();
			const filePath = path.join(uploadDir, document.fileReference);
			await fs.access(filePath);
		} catch (error) {
			issues.push('File not found on disk');
			isHealthy = false;
		}

		// Check document age
		const daysSinceUpdate = document.getDaysSinceUpdate();
		if (daysSinceUpdate > 365) {
			issues.push('Document is over 1 year old');
		}

		// Update uptime statistics
		const updatedStats = { ...document.uptimeStats };
		updatedStats.totalChecks++;

		if (isHealthy) {
			updatedStats.successfulChecks++;
			updatedStats.lastSuccessfulCheck = new Date();
		} else {
			updatedStats.failedChecks++;
			updatedStats.lastFailedCheck = new Date();
		}

		updatedStats.uptimePercentage =
			updatedStats.totalChecks > 0
				? (updatedStats.successfulChecks / updatedStats.totalChecks) *
					100
				: 100;

		return {
			isHealthy,
			uptimeStats: updatedStats,
			issues: issues.length > 0 ? issues : undefined,
		};
	}

	private async scanDirectory(dirPath: string): Promise<string[]> {
		const files: string[] = [];

		try {
			const entries = await fs.readdir(dirPath, { withFileTypes: true });

			for (const entry of entries) {
				const entryPath = path.join(dirPath, entry.name);
				const relativePath = path.relative(
					this.documentsDirectory,
					entryPath,
				);

				if (entry.isDirectory()) {
					const subFiles = await this.scanDirectory(entryPath);
					files.push(...subFiles);
				} else {
					files.push(relativePath);
				}
			}
		} catch (error) {
			logger.error(`Error scanning directory ${dirPath}:`, error);
			throw error;
		}

		return files;
	}

	private async executeWithLock<T>(fn: () => Promise<T>): Promise<T> {
		const lockFilePath = path.join(this.documentsDirectory, '.lock');

		try {
			// Create lock
			const lockData = {
				pid: process.pid,
				timestamp: Date.now(),
			};

			await fs.writeFile(lockFilePath, JSON.stringify(lockData), {
				flag: 'wx',
			});

			try {
				return await fn();
			} finally {
				// Release lock
				await fs.unlink(lockFilePath);
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
				// Lock exists, check if stale
				try {
					const lockData = JSON.parse(
						await fs.readFile(lockFilePath, 'utf-8'),
					);
					const lockAge = Date.now() - lockData.timestamp;

					if (lockAge > 5 * 60 * 1000) {
						// 5 minutes
						await fs.unlink(lockFilePath);
						return await this.executeWithLock(fn);
					} else {
						logger.warn(
							'Another process is currently processing system documents',
						);
						throw new Error(
							'System documents processing is locked by another process',
						);
					}
				} catch (parseError) {
					// Invalid lock file, remove it
					await fs.unlink(lockFilePath);
					return await this.executeWithLock(fn);
				}
			}

			throw error;
		}
	}
}

export default new SystemDocumentsService();
