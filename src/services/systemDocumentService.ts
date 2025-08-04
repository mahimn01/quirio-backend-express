import * as fs from 'fs/promises';
import { accessSync } from 'fs';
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
import { OpenAI } from 'openai';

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
	details: {
		filePath: string;
		documentId: string;
		status: 'new' | 'updated' | 'skipped' | 'failed';
		error?: string;
	}[];
}

/**
 * Enhanced service for managing system documents with proper database integration
 * and health monitoring capabilities
 */
class SystemDocumentsService {
	private readonly documentsDirectory: string;
	private readonly processedRecordsFile: string;
	private readonly documentTypeMap: Record<string, string> = {
		// REGULATORY INFORMATION TOOL - Legal/compliance documents ONLY
		purchase: 'legal',
		sale: 'legal', 
		letter: 'legal',
		sop: 'legal',
		standard: 'legal',
		trec: 'form',
		rights: 'legal',
		regulation: 'regulatory',
		compliance: 'regulatory',
		licensing: 'regulatory',
		ethics: 'compliance',
		legal: 'legal',

		// MARKET INSIGHTS TOOL - Market analysis documents ONLY  
		housing: 'market_report',
		market: 'market_report', 
		insight: 'market_report',
		report: 'market_report',
		analysis: 'analysis',
		forecast: 'forecast',
		trends: 'market_report',
		pricing: 'market_report',
		economic: 'analysis',
		investment: 'analysis',

		// DOCUMENTATION INFORMATION TOOL - Forms/contracts/transactions ONLY
		financing: 'financing',
		loan: 'financing',
		mortgage: 'financing', 
		credit: 'financing',
		form: 'form',
		contract: 'contract',
		agreement: 'contract',
		disclosure: 'contract',
		transaction: 'transaction',

		// REALTOR GUIDES TOOL - Educational/tutorial content ONLY
		guide: 'guide',
		tutorial: 'tutorial',
		training: 'training',
		manual: 'manual',
		educational: 'educational',
		howto: 'educational',
		practices: 'guide',
		process: 'guide',

		// Default fallback
		default: 'general',
	};

	private processedFiles = new Map<string, ProcessedFileRecord>();
	private isShuttingDown = false;
	private processedFilesSaveInterval: NodeJS.Timeout | null = null;
	private maxConcurrentProcessing = parseInt(process.env.MAX_CONCURRENT_DOCS || '5'); // Configurable concurrency
	private fileProcessingTimeout = parseInt(process.env.FILE_PROCESSING_TIMEOUT || '300000'); // 5 minutes default
	private activeWorkers = new Set<string>(); // Track active workers for debugging
	private progressTracker = {
		totalFiles: 0,
		currentlyProcessing: new Set<string>(),
		completed: 0,
		startTime: 0
	};

	private openai: OpenAI;

	constructor() {
		this.documentsDirectory =
			process.env.SYSTEM_DOCUMENTS_DIR ||
			path.join(process.cwd(), 'assets', 'system-documents');

		this.processedRecordsFile = path.join(
			this.documentsDirectory,
			'.processed-files.json',
		);

		// Initialize OpenAI for AI-powered categorization
		const apiKey = process.env.OPENAI_API_KEY;
		if (!apiKey) {
			throw new Error('OPENAI_API_KEY environment variable is required for AI categorization');
		}
		this.openai = new OpenAI({ apiKey });

		logger.info(
			`SystemDocumentsService initialized with directory: ${this.documentsDirectory}`,
		);
		logger.info(
			`Parallel processing configured for ${this.maxConcurrentProcessing} concurrent documents`
		);

		// Set up graceful shutdown handlers
		this.setupGracefulShutdown();
	}

	/**
	 * Setup graceful shutdown handlers to save progress before exit
	 */
	private setupGracefulShutdown(): void {
		const gracefulShutdown = async (signal: string) => {
			logger.info(`Received ${signal}. Performing graceful shutdown...`);
			this.isShuttingDown = true;

			// Clear the save interval
			if (this.processedFilesSaveInterval) {
				clearInterval(this.processedFilesSaveInterval);
			}

			// Save current progress
			await this.saveProcessedFilesRecord();
			
			// Clean up lock file
			try {
				const lockFilePath = path.join(this.documentsDirectory, '.lock');
				await fs.unlink(lockFilePath).catch(() => {
					// Ignore if file doesn't exist
				}); // Fixed empty function lint error
			} catch (error) {
				logger.warn('Could not clean up lock file during shutdown:', error);
			}

			logger.info('Graceful shutdown completed');
			process.exit(0);
		};

		// Handle various shutdown signals
		process.on('SIGINT', () => gracefulShutdown('SIGINT'));
		process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
		process.on('SIGUSR2', () => gracefulShutdown('SIGUSR2')); // nodemon restart
		
		// Handle uncaught exceptions
		process.on('uncaughtException', async (error) => {
			logger.error('Uncaught exception:', error);
			await gracefulShutdown('UNCAUGHT_EXCEPTION');
		});

		process.on('unhandledRejection', async (reason, promise) => {
			logger.error('Unhandled rejection at:', promise, 'reason:', reason);
			await gracefulShutdown('UNHANDLED_REJECTION');
		});
	}

	/**
	 * Start periodic saving of processed files during long operations
	 */
	private startPeriodicSaving(): void {
		if (this.processedFilesSaveInterval) {
			clearInterval(this.processedFilesSaveInterval);
		}

		// Save progress every 30 seconds during processing
		this.processedFilesSaveInterval = setInterval(async () => {
			if (!this.isShuttingDown) {
				try {
					await this.saveProcessedFilesRecord();
					logger.debug('Periodic save of processed files completed');
				} catch (error) {
					logger.warn('Error during periodic save:', error);
				}
			}
		}, 30000); // 30 seconds
	}

	/**
	 * Stop periodic saving
	 */
	private stopPeriodicSaving(): void {
		if (this.processedFilesSaveInterval) {
			clearInterval(this.processedFilesSaveInterval);
			this.processedFilesSaveInterval = null;
		}
	}

	/**
	 * AI-powered document categorization that analyzes content to determine appropriate tool category
	 */
	private async categorizeDocumentWithAI(filePath: string, filename: string): Promise<{
		documentType: string;
		confidence: number;
		reasoning: string;
		tags: string[];
	}> {
		try {
			// First extract text from the document
			let documentText = '';
			try {
				const fileExtension = path.extname(filePath).toLowerCase();
				if (fileExtension === '.pdf') {
					documentText = await documentProcessingService.extractTextFromPdf(filePath);
				} else if (fileExtension === '.html' || fileExtension === '.htm') {
					const html = await fs.readFile(filePath, 'utf-8');
					documentText = documentProcessingService.extractTextFromHtmlString(html);
				} else {
					documentText = await fs.readFile(filePath, 'utf-8');
				}
			} catch (extractError) {
				logger.warn(`Could not extract text from ${filePath}, using filename only:`, extractError);
				documentText = filename; // Fallback to filename analysis
			}

			// Limit text to first 4000 characters to avoid token limits
			const textToAnalyze = documentText.substring(0, 4000);

			const completion = await this.openai.chat.completions.create({
				model: 'gpt-4o-mini',
				messages: [
					{
						role: 'system',
						content: `You are a real estate document categorization expert. Analyze documents and categorize them into EXACTLY ONE of these categories with NO OVERLAP:

**REGULATORY INFORMATION TOOL CATEGORIES:**
- "legal" - Purchase agreements, contracts, legal documents, compliance docs (non-TREC)
- "regulatory" - Government regulations, licensing requirements, compliance guidelines  
- "compliance" - Ethics rules, regulatory compliance, professional standards

**MARKET INSIGHTS TOOL CATEGORIES:**
- "market_report" - Market analyses, housing reports, market statistics
- "analysis" - Economic analysis, investment analysis, market studies
- "forecast" - Market predictions, economic forecasts, trend projections

**DOCUMENTATION INFORMATION TOOL CATEGORIES:**
- "financing" - Loan documents, mortgage info, credit applications
- "contract" - Service contracts, agreements, disclosures
- "form" - TREC forms, general forms, applications, worksheets
- "transaction" - Transaction guides, closing documents, settlement info

**REALTOR GUIDES TOOL CATEGORIES:**
- "educational" - Learning materials, educational content, how-to guides
- "guide" - Best practices, process guides, professional development
- "tutorial" - Step-by-step instructions, training materials
- "training" - Training programs, skill development, certification prep
- "manual" - Reference manuals, handbooks, procedural documentation

IMPORTANT: Respond with ONLY valid JSON (no markdown code blocks, no extra text). Use this exact format:
{"documentType": "category", "confidence": 0-100, "reasoning": "explanation", "tags": ["tag1", "tag2"]}`
					},
					{
						role: 'user',
						content: `Categorize this real estate document:

FILENAME: ${filename}

CONTENT PREVIEW:
${textToAnalyze}

Analyze the content and determine which single category this document belongs to. Consider the primary purpose and intended use of the document.`
					}
				],
				temperature: 0.1,
				max_tokens: 500
			});

			const response = completion.choices[0].message.content;
			if (!response) {
				throw new Error('No response from AI categorization');
			}

			// Clean up the response - remove markdown code blocks if present
			let cleanedResponse = response.trim();
			if (cleanedResponse.startsWith('```json')) {
				cleanedResponse = cleanedResponse.replace(/^```json\s*/, '').replace(/\s*```$/, '');
			} else if (cleanedResponse.startsWith('```')) {
				cleanedResponse = cleanedResponse.replace(/^```\s*/, '').replace(/\s*```$/, '');
			}

			// Additional cleanup - extract JSON from potential extra text
			const jsonMatch = cleanedResponse.match(/\{[\s\S]*\}/);
			if (jsonMatch) {
				cleanedResponse = jsonMatch[0];
			}

			let result;
			try {
				result = JSON.parse(cleanedResponse);
			} catch (parseError) {
				logger.warn(`Failed to parse AI response for ${filename}. Raw response: ${response}`);
				throw new Error(`Invalid JSON response from AI: ${parseError}`);
			}
			
			// Validate the result
			const validTypes = [
				'legal', 'regulatory', 'compliance', 
				'market_report', 'analysis', 'forecast',
				'financing', 'contract', 'form', 'transaction',
				'educational', 'guide', 'tutorial', 'training', 'manual'
			];

			if (!validTypes.includes(result.documentType)) {
				logger.warn(`AI returned invalid document type: ${result.documentType}, falling back to filename analysis`);
				return this.fallbackCategorization(filename);
			}

			logger.info(`AI categorized ${filename} as ${result.documentType} with ${result.confidence}% confidence: ${result.reasoning}`);
			return result;

		} catch (error) {
			logger.error(`Error in AI categorization for ${filename}:`, error);
			return this.fallbackCategorization(filename);
		}
	}

	/**
	 * Fallback categorization based on filename keywords
	 */
	private fallbackCategorization(filename: string): {
		documentType: string;
		confidence: number;
		reasoning: string;
		tags: string[];
	} {
		const lowerFilename = filename.toLowerCase();
		const documentType = this.determineDocumentType(lowerFilename);
		const tags = this.extractTagsFromFilename(lowerFilename);
		
		return {
			documentType,
			confidence: 60, // Lower confidence for filename-based categorization
			reasoning: `Categorized based on filename keywords from: ${filename}`,
			tags
		};
	}

	/**
	 * Initialize system documents from the file system
	 */
	public async initializeSystemDocuments(): Promise<ProcessingResult> {
		try {
			logger.info('Starting system documents initialization');

			// Ensure directory exists
			await this.ensureDirectoryExists();

			// Load processed files record and sync with database
			await this.loadProcessedFilesRecord();

			// Skip cleanup during normal initialization to prevent deleting valid records
			// Cleanup can be run manually using the diagnostic scripts if needed

			// Start periodic saving during processing
			this.startPeriodicSaving();

			let results: ProcessingResult;
			
			try {
				// Process documents with locking
				results = await this.executeWithLock(async () => {
					return await this.scanAndProcessDocuments();
				});

				// Final save
				await this.saveProcessedFilesRecord();
				
				// Perform health checks on all processed documents (if not shutting down)
				if (!this.isShuttingDown) {
					await this.performBulkHealthCheck();
				}
			} finally {
				// Always stop periodic saving
				this.stopPeriodicSaving();
			}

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
	 * Clean up orphaned database records that don't have corresponding files
	 */
	private async cleanupOrphanedDatabaseRecords(): Promise<void> {
		try {
			logger.info('Checking for orphaned database records...');
			
			const dbDocuments = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			let orphanedCount = 0;
			const orphanedDocuments: SystemDocument[] = [];

			for (const dbDoc of dbDocuments) {
				try {
					// For system documents, construct the proper file path
					let filePath: string;
					
					if (dbDoc.isSystemDocument) {
						// System documents should be in the system documents directory
						if (path.isAbsolute(dbDoc.fileReference)) {
							filePath = dbDoc.fileReference;
						} else {
							// Relative path from system documents directory
							filePath = path.join(this.documentsDirectory, dbDoc.fileReference);
						}
					} else {
						// User uploads
						filePath = await this.getDocumentFilePath(dbDoc);
					}

					// Check if the file still exists
					await fs.access(filePath);
					
					// If we get here, file exists - check if content matches
					const content = await fs.readFile(filePath);
					const currentChecksum = crypto
						.createHash('sha256')
						.update(content)
						.digest('hex');

					if (dbDoc.metadata.checksum && dbDoc.metadata.checksum !== currentChecksum) {
						logger.warn(`Document ${dbDoc.documentId} has changed on disk (checksum mismatch)`);
						// Don't delete, but mark for reprocessing by removing from JSON cache
						const relativePath = this.findRelativePathForDocument(dbDoc);
						if (relativePath) {
							this.processedFiles.delete(relativePath);
						}
					}

				} catch (error) {
					// Only consider it orphaned if the file truly doesn't exist
					if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
						logger.warn(`Orphaned database record found: ${dbDoc.documentId} (file: ${dbDoc.fileReference})`);
						orphanedDocuments.push(dbDoc);
						orphanedCount++;
					} else {
						// Other errors (permissions, etc.) - don't delete the record
						logger.warn(`Error accessing file for ${dbDoc.documentId}: ${error}`);
					}
				}
			}

			// Remove orphaned records only if we're confident they're truly orphaned
			if (orphanedDocuments.length > 0) {
				logger.info(`Removing ${orphanedDocuments.length} orphaned database records...`);
				
				for (const doc of orphanedDocuments) {
					try {
						await doc.destroy();
						logger.debug(`Removed orphaned record: ${doc.documentId}`);
					} catch (error) {
						logger.error(`Error removing orphaned record ${doc.documentId}:`, error);
					}
				}
			}

			logger.info(`Orphaned records cleanup completed: ${orphanedCount} records removed`);

		} catch (error) {
			logger.error('Error cleaning up orphaned database records:', error);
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

			const isSystemDocument =
				filePath.includes('system-documents') ||
				filePath.includes('/assets/system-documents/') ||
				this.documentsDirectory.includes('system-documents');

			let fileReference: string;
			let storagePath: string;

			if (isSystemDocument) {
				// For system documents, use relative path from system documents directory
				// This avoids copying files and keeps them in their original location
				fileReference = path.relative(this.documentsDirectory, filePath);
				storagePath = filePath; // Keep original path
				logger.debug(`System document will be stored at original location: ${fileReference}`);
			} else {
				// For user uploads, copy to uploads directory with UUID filename
				const filename = `${uuidv4()}${extension}`;
				const storageDir = await fileStorage.getUploadDirectory();
				storagePath = path.join(storageDir, filename);
				await fs.copyFile(filePath, storagePath);
				fileReference = filename;
				logger.debug(`User document copied to uploads directory: ${filename}`);
			}

			// Create system document record with retry for duplicate IDs
			let systemDocument: SystemDocument | undefined;
			let retryCount = 0;
			const maxRetries = 3;

			while (retryCount < maxRetries) {
				try {
					systemDocument = await SystemDocument.create({
						documentId: documentInfo.documentId,
						title: documentInfo.title,
						description: documentInfo.description,
						documentType: documentInfo.documentType,
						fileReference: fileReference,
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
						isSystemDocument: isSystemDocument,
						metadata: {
							...documentInfo.metadata,
							checksum,
							sourceFile: path.basename(filePath),
							lastHealthCheck: new Date(),
							healthCheckInterval: 60,
						},
						priority: documentInfo.priority || 0,
					});
					break; // Success, exit retry loop
				} catch (error: any) {
					if (error.name === 'SequelizeUniqueConstraintError' && retryCount < maxRetries - 1) {
						// Generate new document ID and retry
						retryCount++;
						documentInfo.documentId = this.generateDocumentId();
						logger.warn(`Document ID collision, retrying with new ID: ${documentInfo.documentId} (attempt ${retryCount + 1})`);
						await new Promise(resolve => setTimeout(resolve, 100 * retryCount)); // Brief delay
					} else {
						throw error; // Re-throw if not a duplicate ID error or max retries reached
					}
				}
			}

			// Ensure systemDocument was created successfully
			if (!systemDocument) {
				throw new Error('Failed to create system document after maximum retries');
			}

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
		results: {
			documentId: string;
			isHealthy: boolean;
			issues?: string[];
		}[];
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
	 * Validate database consistency and provide repair options
	 */
	public async validateDatabaseConsistency(): Promise<{
		isConsistent: boolean;
		issues: string[];
		repairActions: string[];
		statistics: {
			totalDbRecords: number;
			totalJsonRecords: number;
			matchingRecords: number;
			orphanedDbRecords: number;
			orphanedJsonRecords: number;
		};
	}> {
		try {
			const issues: string[] = [];
			const repairActions: string[] = [];

			// Get all database records
			const dbDocuments = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			// Get all JSON records
			const jsonRecords = Array.from(this.processedFiles.values());

			// Create maps for comparison
			const dbByChecksum = new Map<string, SystemDocument>();
			const jsonByChecksum = new Map<string, ProcessedFileRecord>();

			dbDocuments.forEach(doc => {
				if (doc.metadata.checksum) {
					dbByChecksum.set(doc.metadata.checksum, doc);
				}
			});

			jsonRecords.forEach(record => {
				jsonByChecksum.set(record.checksum, record);
			});

			// Find matching records
			const matchingChecksums = new Set<string>();
			for (const checksum of dbByChecksum.keys()) {
				if (jsonByChecksum.has(checksum)) {
					matchingChecksums.add(checksum);
				}
			}

			// Find orphaned records
			const orphanedDbRecords = dbDocuments.filter(doc => 
				doc.metadata.checksum && !jsonByChecksum.has(doc.metadata.checksum)
			);

			const orphanedJsonRecords = jsonRecords.filter(record => 
				!dbByChecksum.has(record.checksum)
			);

			// Check for issues
			if (orphanedDbRecords.length > 0) {
				issues.push(`${orphanedDbRecords.length} database records have no corresponding JSON entries`);
				repairActions.push('Run syncProcessedFilesWithDatabase() to add missing JSON entries');
			}

			if (orphanedJsonRecords.length > 0) {
				issues.push(`${orphanedJsonRecords.length} JSON records have no corresponding database entries`);
				repairActions.push('Run cleanupOrphanedDatabaseRecords() to remove stale JSON entries');
			}

			// Check file existence for database records
			let missingFiles = 0;
			for (const doc of dbDocuments) {
				try {
					const filePath = await this.getDocumentFilePath(doc);
					await fs.access(filePath);
				} catch {
					missingFiles++;
				}
			}

			if (missingFiles > 0) {
				issues.push(`${missingFiles} database records point to missing files`);
				repairActions.push('Run cleanupOrphanedDatabaseRecords() to remove records for missing files');
			}

			const statistics = {
				totalDbRecords: dbDocuments.length,
				totalJsonRecords: jsonRecords.length,
				matchingRecords: matchingChecksums.size,
				orphanedDbRecords: orphanedDbRecords.length,
				orphanedJsonRecords: orphanedJsonRecords.length,
			};

			const isConsistent = issues.length === 0;

			return {
				isConsistent,
				issues,
				repairActions,
				statistics
			};

		} catch (error) {
			logger.error('Error validating database consistency:', error);
			return {
				isConsistent: false,
				issues: [`Validation failed: ${error}`],
				repairActions: ['Check logs and retry validation'],
				statistics: {
					totalDbRecords: 0,
					totalJsonRecords: 0,
					matchingRecords: 0,
					orphanedDbRecords: 0,
					orphanedJsonRecords: 0,
				}
			};
		}
	}

	/**
	 * Manually clean up orphaned database records (use with caution)
	 */
	public async manualCleanupOrphanedRecords(): Promise<{
		orphanedCount: number;
		removedCount: number;
		errors: string[];
	}> {
		try {
			logger.info('Manual cleanup of orphaned database records requested');
			
			const dbDocuments = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			let orphanedCount = 0;
			let removedCount = 0;
			const errors: string[] = [];
			const orphanedDocuments: SystemDocument[] = [];

			for (const dbDoc of dbDocuments) {
				try {
					// For system documents, construct the proper file path
					let filePath: string;
					
					if (dbDoc.isSystemDocument) {
						// System documents should be in the system documents directory
						if (path.isAbsolute(dbDoc.fileReference)) {
							filePath = dbDoc.fileReference;
						} else {
							// Relative path from system documents directory
							filePath = path.join(this.documentsDirectory, dbDoc.fileReference);
						}
					} else {
						// User uploads
						filePath = await this.getDocumentFilePath(dbDoc);
					}

					// Check if the file still exists
					await fs.access(filePath);
					
				} catch (error) {
					// Only consider it orphaned if the file truly doesn't exist
					if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
						logger.warn(`Orphaned database record found: ${dbDoc.documentId} (file: ${dbDoc.fileReference})`);
						orphanedDocuments.push(dbDoc);
						orphanedCount++;
					}
				}
			}

			// Remove orphaned records
			if (orphanedDocuments.length > 0) {
				logger.info(`Removing ${orphanedDocuments.length} orphaned database records...`);
				
				for (const doc of orphanedDocuments) {
					try {
						await doc.destroy();
						removedCount++;
						logger.debug(`Removed orphaned record: ${doc.documentId}`);
					} catch (error) {
						const errorMsg = `Error removing orphaned record ${doc.documentId}: ${error}`;
						logger.error(errorMsg);
						errors.push(errorMsg);
					}
				}
			}

			logger.info(`Manual cleanup completed: ${removedCount} records removed`);

			return {
				orphanedCount,
				removedCount,
				errors
			};

		} catch (error) {
			logger.error('Error in manual cleanup of orphaned database records:', error);
			return {
				orphanedCount: 0,
				removedCount: 0,
				errors: [`Cleanup failed: ${error}`]
			};
		}
	}

	/**
	 * Get current processing status with detailed progress information
	 */
	public getProcessingStatus(): {
		isProcessing: boolean;
		isShuttingDown: boolean;
		processedFilesCount: number;
		hasLock: boolean;
		lastSaveTime?: Date;
		progress?: {
			totalFiles: number;
			completed: number;
			currentlyProcessing: string[];
			percentage: number;
			estimatedTimeRemaining?: number;
			processingRate?: number;
		};
	} {
		const lockFilePath = path.join(this.documentsDirectory, '.lock');
		let hasLock = false;
		
		try {
			accessSync(lockFilePath);
			hasLock = true;
		} catch {
			hasLock = false;
		}

		let progress: any = undefined;
		
		// Add progress information if currently processing
		if (hasLock && this.progressTracker.totalFiles > 0) {
			const elapsedTime = (Date.now() - this.progressTracker.startTime) / 1000;
			const processingRate = this.progressTracker.completed / elapsedTime;
			const remainingFiles = this.progressTracker.totalFiles - this.progressTracker.completed;
			
			progress = {
				totalFiles: this.progressTracker.totalFiles,
				completed: this.progressTracker.completed,
				currentlyProcessing: Array.from(this.progressTracker.currentlyProcessing),
				percentage: Math.round((this.progressTracker.completed / this.progressTracker.totalFiles) * 100),
				estimatedTimeRemaining: processingRate > 0 ? Math.round(remainingFiles / processingRate) : undefined,
				processingRate: Math.round(processingRate * 100) / 100, // Round to 2 decimal places
				activeWorkers: this.activeWorkers.size,
				memoryUsage: {
					heapUsed: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
					heapTotal: Math.round(process.memoryUsage().heapTotal / 1024 / 1024)
				}
			};
		}

		return {
			isProcessing: hasLock,
			isShuttingDown: this.isShuttingDown,
			processedFilesCount: this.processedFiles.size,
			hasLock,
			lastSaveTime: this.processedFilesSaveInterval ? new Date() : undefined,
			progress
		};
	}

	/**
	 * Force save processed files (can be called externally)
	 */
	public async forceSaveProgress(): Promise<void> {
		await this.saveProcessedFilesRecord();
		logger.info('Progress forcefully saved');
	}

	/**
	 * Check for hung workers and provide recovery options
	 */
	public getWorkerStatus(): {
		activeWorkers: number;
		currentlyProcessing: string[];
		possibleHang: boolean;
		recommendations: string[];
	} {
		const recommendations: string[] = [];
		const currentTime = Date.now();
		const elapsedTime = (currentTime - this.progressTracker.startTime) / 1000;
		const avgTimePerFile = this.progressTracker.completed > 0 ? elapsedTime / this.progressTracker.completed : 0;
		
		// Detect possible hang (no progress for 2x average processing time)
		const possibleHang = this.activeWorkers.size > 0 && avgTimePerFile > 0 && 
			(currentTime - this.progressTracker.startTime) > (avgTimePerFile * 2 * 1000);

		if (possibleHang) {
			recommendations.push('Workers may be hung - consider restarting the process');
			recommendations.push('Check memory usage and available disk space');
			recommendations.push('Review logs for stuck AI categorization or RAG processing');
		}

		if (this.activeWorkers.size === 0 && this.progressTracker.completed < this.progressTracker.totalFiles) {
			recommendations.push('No active workers but processing incomplete - system may have crashed');
		}

		return {
			activeWorkers: this.activeWorkers.size,
			currentlyProcessing: Array.from(this.progressTracker.currentlyProcessing),
			possibleHang,
			recommendations
		};
	}

	/**
	 * Check if garbage collection should be run based on memory usage
	 */
	private shouldRunGarbageCollection(): boolean {
		const memUsage = process.memoryUsage();
		const heapUsagePercent = (memUsage.heapUsed / memUsage.heapTotal) * 100;
		return heapUsagePercent > 85; // Run GC if heap usage > 85%
	}

	/**
	 * Find existing document in database by checksum
	 */
	private async findExistingDocumentByChecksum(checksum: string): Promise<SystemDocument | null> {
		try {
			return await SystemDocument.findOne({
				where: {
					isSystemDocument: true,
					// Use JSON query to find document with matching checksum
					metadata: {
						checksum: checksum
					}
				}
			});
		} catch (error) {
			logger.warn(`Error finding document by checksum ${checksum}:`, error);
			return null;
		}
	}

	/**
	 * Get the actual file path for a document (handles both system docs and uploads)
	 */
	private async getDocumentFilePath(document: SystemDocument): Promise<string> {
		if (document.isSystemDocument) {
			// System document - normalize path separators for cross-platform compatibility
			const normalizedPath = document.fileReference.replace(/\\/g, path.sep);
			return path.join(this.documentsDirectory, normalizedPath);
		} else {
			// User upload with UUID filename or absolute path
			const uploadDir = await fileStorage.getUploadDirectory();
			return path.join(uploadDir, document.fileReference);
		}
	}

	/**
	 * Process multiple files in parallel with controlled concurrency
	 */
	private async processFilesInParallel(documentFiles: string[], results: ProcessingResult): Promise<void> {
		const semaphore = new Array(this.maxConcurrentProcessing).fill(null);
		let fileIndex = 0;

		const processNextBatch = async (): Promise<void> => {
			const promises: Promise<void>[] = [];

			// Create batch of concurrent processing tasks
			for (let i = 0; i < semaphore.length && fileIndex < documentFiles.length; i++) {
				if (this.isShuttingDown) {
					logger.info('Shutdown signal received, stopping parallel file processing');
					break;
				}

				const currentFileIndex = fileIndex++;
				const file = documentFiles[currentFileIndex];
				const workerId = `worker_${currentFileIndex}`;
				
				this.activeWorkers.add(workerId);
				
				// Wrap processing with timeout and proper cleanup
				const processWithTimeout = async (): Promise<void> => {
					try {
						await Promise.race([
							this.processSingleFile(file, currentFileIndex + 1, results.total, results),
							new Promise<never>((_, reject) => 
								setTimeout(() => reject(new Error(`Processing timeout after ${this.fileProcessingTimeout}ms`)), this.fileProcessingTimeout)
							)
						]);
					} catch (error) {
						logger.error(`Worker ${workerId} failed for file ${file}:`, error);
						results.failed++;
						results.details.push({
							filePath: file,
							documentId: 'timeout_error',
							status: 'failed',
							error: error instanceof Error ? error.message : String(error),
						});
					} finally {
						this.activeWorkers.delete(workerId);
						this.progressTracker.currentlyProcessing.delete(file);
						this.progressTracker.completed++;
					}
				};
				
				promises.push(processWithTimeout());
			}

			// Wait for current batch to complete
			await Promise.all(promises);
			
			// Memory management between batches
			if (global.gc && this.shouldRunGarbageCollection()) {
				logger.info('Running garbage collection due to high memory usage');
				global.gc();
			}
			
			// Log progress and active workers
			const memUsage = process.memoryUsage();
			logger.info(`Batch completed. Memory: ${Math.round(memUsage.heapUsed / 1024 / 1024)}MB, Active workers: ${this.activeWorkers.size}, Progress: ${this.progressTracker.completed}/${this.progressTracker.totalFiles}`);

			// Continue with next batch if there are more files
			if (fileIndex < documentFiles.length && !this.isShuttingDown) {
				await processNextBatch();
			}
		};

		// Initialize progress tracking
		this.progressTracker.totalFiles = documentFiles.length;
		this.progressTracker.completed = 0;
		this.progressTracker.currentlyProcessing.clear();
		this.progressTracker.startTime = Date.now();

		logger.info(`Starting parallel processing with ${this.maxConcurrentProcessing} concurrent workers`);
		await processNextBatch();
		
		const duration = (Date.now() - this.progressTracker.startTime) / 1000;
		logger.info(`Parallel processing completed in ${duration.toFixed(1)}s. Processed: ${results.processed}, Skipped: ${results.skipped}, Failed: ${results.failed}`);
	}

	/**
	 * Process a single file (used by parallel processing)
	 */
	private async processSingleFile(
		file: string, 
		fileNumber: number, 
		totalFiles: number, 
		results: ProcessingResult
	): Promise<void> {
		try {
			// Track current processing
			this.progressTracker.currentlyProcessing.add(file);
			
			const fullPath = path.join(this.documentsDirectory, file);
			const content = await fs.readFile(fullPath);
			const checksum = crypto
				.createHash('sha256')
				.update(content)
				.digest('hex');

			// Check both JSON record AND database for existing document
			const existingRecord = this.processedFiles.get(file);
			const existingDbDocument = await this.findExistingDocumentByChecksum(checksum);

			// Skip if document exists in database with same checksum
			if (existingDbDocument && existingDbDocument.hasSameContentAs(checksum)) {
				// Update JSON record to match database
				this.processedFiles.set(file, {
					filePath: file,
					checksum,
					processedAt: existingDbDocument.createdDate.toISOString(),
					documentId: existingDbDocument.documentId,
					systemDocumentId: existingDbDocument.id,
					status: 'success',
				});

				results.skipped++;
				results.details.push({
					filePath: file,
					documentId: existingDbDocument.documentId,
					status: 'skipped',
				});
				logger.debug(`[${fileNumber}/${totalFiles}] Skipped ${file} (exists in database with same checksum)`);
				return;
			}

			// Skip if JSON record exists with same checksum AND database document exists
			if (existingRecord && existingRecord.checksum === checksum && existingDbDocument) {
				results.skipped++;
				results.details.push({
					filePath: file,
					documentId: existingRecord.documentId,
					status: 'skipped',
				});
				logger.debug(`[${fileNumber}/${totalFiles}] Skipped ${file} (unchanged and exists in database)`);
				return;
			}

			// Process new/updated file using AI-powered categorization
			logger.info(`[${fileNumber}/${totalFiles}] Processing: ${file}`);
			const documentInfo = await this.parseDocumentInfoFromFileWithAI(fullPath);
			const systemDocument = await this.addSystemDocumentFromFile(
				fullPath,
				documentInfo,
			);

			// Record successful processing (thread-safe update)
			this.processedFiles.set(file, {
				filePath: file,
				checksum,
				processedAt: new Date().toISOString(),
				documentId: documentInfo.documentId,
				systemDocumentId: systemDocument.id, // Safe since we verified existence above
				status: 'success',
			});

			results.processed++;
			results.details.push({
				filePath: file,
				documentId: documentInfo.documentId,
				status: existingRecord ? 'updated' : 'new',
			});

			logger.info(`[${fileNumber}/${totalFiles}] ✅ Completed: ${file} -> ${documentInfo.documentType}`);
		} catch (error) {
			results.failed++;
			results.details.push({
				filePath: file,
				documentId: 'unknown',
				status: 'failed',
				error: error instanceof Error ? error.message : String(error),
			});

			logger.error(`[${fileNumber}/${totalFiles}] ❌ Failed: ${file}:`, error);
		} finally {
			// Update progress tracking
			this.progressTracker.currentlyProcessing.delete(file);
			this.progressTracker.completed++;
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

				// Sync JSON records with database to ensure consistency
				await this.syncProcessedFilesWithDatabase();

			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
					logger.info('No previous processed files record found');
					// Initialize from database if JSON file doesn't exist
					await this.initializeProcessedFilesFromDatabase();
				} else {
					logger.warn('Error reading processed files record:', error);
				}
			}
		} catch (error) {
			logger.error('Error loading processed files record:', error);
		}
	}

	/**
	 * Sync processed files JSON with database to ensure consistency
	 */
	private async syncProcessedFilesWithDatabase(): Promise<void> {
		try {
			logger.info('Syncing processed files record with database...');
			
			const dbDocuments = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			let syncedCount = 0;
			let removedCount = 0;

			// Create a map of database documents by checksum for quick lookup
			const dbDocsByChecksum = new Map<string, SystemDocument>();
			dbDocuments.forEach(doc => {
				if (doc.metadata.checksum) {
					dbDocsByChecksum.set(doc.metadata.checksum, doc);
				}
			});

			// Check each JSON record against database
			for (const [filePath, record] of this.processedFiles.entries()) {
				const dbDoc = dbDocsByChecksum.get(record.checksum);
				
				if (!dbDoc) {
					// Document in JSON but not in database - remove from JSON
					this.processedFiles.delete(filePath);
					removedCount++;
					logger.debug(`Removed stale record for ${filePath} (not in database)`);
				} else {
					// Update JSON record with current database info
					record.systemDocumentId = dbDoc.id;
					record.documentId = dbDoc.documentId;
					syncedCount++;
				}
			}

			// Add database documents that aren't in JSON
			for (const dbDoc of dbDocuments) {
				if (dbDoc.metadata.checksum && dbDoc.metadata.sourceFile) {
					// Try to find the file path that would match this document
					const possiblePaths = Array.from(this.processedFiles.keys()).filter(path => 
						path.includes(dbDoc.metadata.sourceFile!)
					);

					if (possiblePaths.length === 0) {
						// Add missing record to JSON
						const relativePath = this.findRelativePathForDocument(dbDoc);
						if (relativePath) {
							this.processedFiles.set(relativePath, {
								filePath: relativePath,
								checksum: dbDoc.metadata.checksum,
								processedAt: dbDoc.createdDate.toISOString(),
								documentId: dbDoc.documentId,
								systemDocumentId: dbDoc.id,
								status: 'success',
							});
							syncedCount++;
						}
					}
				}
			}

			logger.info(`Sync completed: ${syncedCount} records synced, ${removedCount} stale records removed`);

		} catch (error) {
			logger.error('Error syncing processed files with database:', error);
		}
	}

	/**
	 * Initialize processed files from database when JSON file doesn't exist
	 */
	private async initializeProcessedFilesFromDatabase(): Promise<void> {
		try {
			logger.info('Initializing processed files record from database...');
			
			const dbDocuments = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			for (const dbDoc of dbDocuments) {
				if (dbDoc.metadata.checksum && dbDoc.metadata.sourceFile) {
					const relativePath = this.findRelativePathForDocument(dbDoc);
					if (relativePath) {
						this.processedFiles.set(relativePath, {
							filePath: relativePath,
							checksum: dbDoc.metadata.checksum,
							processedAt: dbDoc.createdDate.toISOString(),
							documentId: dbDoc.documentId,
							systemDocumentId: dbDoc.id,
							status: 'success',
						});
					}
				}
			}

			logger.info(`Initialized ${this.processedFiles.size} processed file records from database`);

		} catch (error) {
			logger.error('Error initializing processed files from database:', error);
		}
	}

	/**
	 * Find the relative file path for a database document
	 */
	private findRelativePathForDocument(dbDoc: SystemDocument): string | null {
		try {
			// If fileReference is already a relative path, use it
			if (dbDoc.fileReference && !path.isAbsolute(dbDoc.fileReference)) {
				return dbDoc.fileReference;
			}

			// Try to construct from sourceFile metadata
			if (dbDoc.metadata.sourceFile) {
				// This is a simplified approach - in a real scenario you might need more sophisticated path resolution
				return dbDoc.metadata.sourceFile;
			}

			return null;
		} catch (error) {
			logger.warn(`Error finding relative path for document ${dbDoc.documentId}:`, error);
			return null;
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
			logger.info(`Scanning for documents in: ${this.documentsDirectory}`);
			const files = await this.scanDirectory(this.documentsDirectory);
			const documentFiles = files.filter(
				(file) =>
					!file.startsWith('.') &&
					!file.includes('upload') && // Explicitly exclude upload directory
					['.pdf', '.docx', '.doc', '.txt'].includes(
						path.extname(file).toLowerCase(),
					),
			);

			logger.info(`Found ${documentFiles.length} document files to process (excluding uploads)`);
			results.total = documentFiles.length;

			// Process files in parallel with controlled concurrency
			await this.processFilesInParallel(documentFiles, results);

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

	/**
	 * Enhanced AI-powered document parsing with intelligent categorization
	 */
	private async parseDocumentInfoFromFileWithAI(
		filePath: string,
	): Promise<Omit<SystemDocumentFile, 'filePath'>> {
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

		// Use AI-powered categorization for more accurate document type detection
		const aiCategorization = await this.categorizeDocumentWithAI(filePath, basename);

		return {
			documentId,
			title: formattedTitle,
			documentType: aiCategorization.documentType,
			metadata: {
				tags: aiCategorization.tags,
				sourceFile: path.basename(filePath),
				category: aiCategorization.documentType,
				aiCategorization: {
					confidence: aiCategorization.confidence,
					reasoning: aiCategorization.reasoning,
					method: 'ai-powered'
				}
			},
		};
	}

	private generateDocumentId(): string {
		const year = new Date().getFullYear();
		const timestamp = Date.now().toString().slice(-6); // Last 6 digits of timestamp
		const random = Math.floor(Math.random() * 999)
			.toString()
			.padStart(3, '0');
		return `SYS${year}${timestamp}${random}`;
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
			const uploadDir = await fileStorage.getUploadDirectory();
			const sanitizedFileName = document.fileReference.replace(/[^a-zA-Z0-9.-]/g, '_');
			const tempFilePath = path.join(uploadDir, `temp_${document.id}_${sanitizedFileName}`);
			
			// Ensure temp file directory exists
			await fs.mkdir(path.dirname(tempFilePath), { recursive: true });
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
			const filePath = await this.getDocumentFilePath(document);
			await fs.access(filePath);
			logger.debug(`Health check: File exists at ${filePath}`);
		} catch (error) {
			issues.push('File not found on disk');
			isHealthy = false;
			logger.warn(`Health check: File not found for document ${document.documentId}:`, error);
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
