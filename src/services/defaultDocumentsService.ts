// src/services/defaultDocumentsService.ts
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import logger from '../lib/logger';
import { v4 as uuidv4 } from 'uuid';
import { QueryTypes } from 'sequelize';
import documentProcessingService from './ai/rag/documentProcessingService';
import vectorDatabaseService, {
	DocumentMetadata,
} from './ai/rag/vectorDatabaseService';

interface DefaultDocument {
	filePath: string;
	documentName: string;
	documentType: string;
	description?: string;
	tags?: string[];
}

interface ProcessedFileRecord {
	filePath: string;
	checksum: string;
	processedAt: string;
	documentId: string;
	status: 'success' | 'failed';
	error?: string;
}

/**
 * Service responsible for initializing default system documents for the RAG system
 * This implementation bypasses the database and loads documents directly into the RAG system
 */
class DefaultDocumentsService {
	private readonly documentsDirectory: string;
	private readonly processedRecordsFile: string;
	private readonly documentTypeMap: Record<string, string> = {
		// Map keywords in filenames to document types
		purchase: 'legal',
		sale: 'legal',
		letter: 'legal',
		sop: 'legal',
		standard: 'legal',
		trec: 'legal',
		rights: 'legal',
		housing: 'market_report',
		market: 'market_report',
		insight: 'market_report',
		report: 'market_report',
		regulation: 'legal',
		financing: 'financing',
		form: 'legal',
		// Add more mappings as needed
	};

	// Track processed files to enable incremental updates
	private processedFiles: Map<string, ProcessedFileRecord> = new Map();

	constructor() {
		// Set documents directory from environment or use default
		this.documentsDirectory =
			process.env.DEFAULT_DOCUMENTS_DIR ||
			path.join(process.cwd(), 'assets', 'default-documents');

		// Define processed records file location
		this.processedRecordsFile = path.join(
			this.documentsDirectory,
			'.processed-files.json',
		);

		logger.info(
			`DefaultDocumentsService initialized with directory: ${this.documentsDirectory}`,
		);
	}

	/**
	 * Initialize or update default documents for the RAG system
	 * Only processes new or modified documents since last run
	 */
	public async initializeDefaultDocuments(): Promise<void> {
		try {
			logger.info('Starting default documents initialization');

			// Ensure directory exists before any operations
			try {
				await fs.mkdir(this.documentsDirectory, { recursive: true });
				logger.info(
					`Ensured documents directory exists: ${this.documentsDirectory}`,
				);
			} catch (dirError) {
				logger.error(
					`Failed to create documents directory: ${dirError instanceof Error ? dirError.message : String(dirError)}`,
				);
				throw new Error(
					`Failed to create documents directory: ${dirError instanceof Error ? dirError.message : String(dirError)}`,
				);
			}

			// Load records of previously processed files
			await this.loadProcessedFilesRecord();

			// Process documents with locking to prevent concurrent operations
			await this.executeWithLock(async () => {
				// Scan directory and process only new/modified files
				const results = await this.scanAndProcessDocuments();

				// Save updated processed files record
				await this.saveProcessedFilesRecord();

				logger.info(
					`Default documents initialization results: Total: ${results.total}, New/Updated: ${results.processed}, Failed: ${results.failed}`,
				);
			});
		} catch (error) {
			logger.error('Error initializing default documents:', error);
			// Don't throw error, allow application to continue
			logger.info(
				'Application will continue without all default documents',
			);
		}
	}

	/**
	 * Load records of previously processed files
	 */
	private async loadProcessedFilesRecord(): Promise<void> {
		try {
			// Clear existing records
			this.processedFiles.clear();

			// Check if records file exists
			try {
				const data = await fs.readFile(
					this.processedRecordsFile,
					'utf-8',
				);
				const records: ProcessedFileRecord[] = JSON.parse(data);

				// Add to the Map for easy lookup
				records.forEach((record) => {
					this.processedFiles.set(record.filePath, record);
				});

				logger.info(
					`Loaded records for ${this.processedFiles.size} previously processed files`,
				);
			} catch (error) {
				// If file doesn't exist or isn't valid JSON, start with empty records
				if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
					logger.info(
						'No previous processed files record found, creating new one',
					);
				} else {
					logger.warn(
						'Error reading processed files record, starting fresh:',
						error,
					);
				}
			}
		} catch (error) {
			logger.error('Error loading processed files record:', error);
			// Continue with empty records if loading fails
		}
	}

	/**
	 * Save records of processed files
	 */
	private async saveProcessedFilesRecord(): Promise<void> {
		try {
			const records = Array.from(this.processedFiles.values());
			await fs.writeFile(
				this.processedRecordsFile,
				JSON.stringify(records, null, 2),
				'utf-8',
			);
			logger.info(`Saved records for ${records.length} processed files`);
		} catch (error) {
			logger.error('Error saving processed files record:', error);
		}
	}

	/**
	 * Scan documents directory and process new or modified files
	 */
	private async scanAndProcessDocuments(): Promise<{
		total: number;
		processed: number;
		skipped: number;
		failed: number;
		details: {
			name: string;
			status: 'new' | 'updated' | 'skipped' | 'failed';
			error?: string;
		}[];
	}> {
		const results = {
			total: 0,
			processed: 0,
			skipped: 0,
			failed: 0,
			details: [] as {
				name: string;
				status: 'new' | 'updated' | 'skipped' | 'failed';
				error?: string;
			}[],
		};

		try {
			// Get all files in the documents directory
			const files = await this.scanDirectory(this.documentsDirectory);
			const documentFiles = files.filter(
				(file) =>
					!file.startsWith('.') && // Skip hidden files
					path.extname(file).toLowerCase() === '.pdf', // Only process PDFs for now
			);

			logger.info(
				`Found ${documentFiles.length} document files in directory`,
			);
			results.total = documentFiles.length;

			// Process each file
			for (const file of documentFiles) {
				const fullPath = path.join(this.documentsDirectory, file);

				try {
					// Calculate checksum to detect changes
					const content = await fs.readFile(fullPath);
					const checksum = crypto
						.createHash('sha256')
						.update(content)
						.digest('hex');

					// Check if file was previously processed
					const existingRecord = this.processedFiles.get(file);

					if (
						existingRecord &&
						existingRecord.checksum === checksum
					) {
						// File already processed and hasn't changed
						results.skipped++;
						results.details.push({
							name: file,
							status: 'skipped',
						});
						logger.debug(`Skipping unchanged file: ${file}`);
						continue;
					}

					// File is new or has changed, process it
					const documentName = path.basename(
						file,
						path.extname(file),
					);
					const documentType = this.determineDocumentType(file);
					const tags = this.extractTagsFromFilename(file);

					const status = existingRecord ? 'updated' : 'new';
					logger.info(`Processing ${status} document: ${file}`);

					// Create document directly in RAG system
					const documentId = await this.addDocumentToRag(
						fullPath,
						this.formatDocumentName(documentName),
						documentType,
						tags,
					);

					if (documentId) {
						// Record successful processing
						this.processedFiles.set(file, {
							filePath: file,
							checksum,
							processedAt: new Date().toISOString(),
							documentId,
							status: 'success',
						});

						results.processed++;
						results.details.push({
							name: file,
							status: status as 'new' | 'updated',
						});

						logger.info(
							`Successfully processed ${status} document: ${file} with ID ${documentId}`,
						);
					} else {
						throw new Error('Failed to add document to RAG system');
					}
				} catch (error) {
					// Record failed processing
					this.processedFiles.set(file, {
						filePath: file,
						checksum: '',
						processedAt: new Date().toISOString(),
						documentId: '',
						status: 'failed',
						error:
							error instanceof Error
								? error.message
								: String(error),
					});

					results.failed++;
					results.details.push({
						name: file,
						status: 'failed',
						error:
							error instanceof Error
								? error.message
								: String(error),
					});

					logger.error(`Error processing document ${file}:`, error);
				}
			}

			return results;
		} catch (error) {
			logger.error('Error scanning documents directory:', error);
			throw error;
		}
	}

	/**
	 * Add a document directly to the RAG system without going through the database
	 * @param filePath Path to the document file
	 * @param documentName Name of the document
	 * @param documentType Type of document
	 * @param tags Tags for the document
	 * @returns Document ID in the RAG system
	 */
	private async addDocumentToRag(
		filePath: string,
		documentName: string,
		documentType: string,
		tags: string[],
	): Promise<string> {
		try {
			// Generate a unique ID for this document
			const documentId = uuidv4();

			logger.info(
				`Adding document to RAG system: ${documentName} (${documentId})`,
			);

			// Create metadata for the document
			const metadata: DocumentMetadata = {
				documentId,
				title: documentName,
				source: 'file',
				documentType,
				lastUpdated: new Date().toISOString(),
				accessPermissions: {
					read: ['*'], // Make readable by all
				},
				isSystemDocument: true, // Mark as system document
				// Include tags and initial enhanced metadata to reduce the need for metadata enhancement
				enhanced: {
					keyTopics: tags,
					contentTags: tags,
					primaryKeywords: tags,
					secondaryKeywords: tags,
					documentSummary: `System document: ${documentName}`,
					complexityLevel: 'intermediate',
					contentFormat: documentType,
					toneAndStyle: 'informational',
					targetAudience: ['real estate professionals'],
					synonymsAndRelatedTerms: tags,
					industryTerminology: [],
					lastEnhanced: new Date().toISOString(),
					enhancementModel: 'system',
				},
			};

			// Add a reasonable retry mechanism for document processing
			let attempts = 0;
			const maxAttempts = 3;

			while (attempts < maxAttempts) {
				attempts++;
				try {
					// Process the file directly with documentProcessingService
					await documentProcessingService.processFile(
						filePath,
						metadata,
					);

					logger.info(
						`Added document to RAG system: ${documentName} (${documentId})`,
					);
					return documentId;
				} catch (processingError) {
					// Log the error
					logger.error(
						`Attempt ${attempts}/${maxAttempts} failed to process document:`,
						processingError,
					);

					// If final attempt, rethrow the error
					if (attempts >= maxAttempts) {
						throw processingError;
					}

					// Otherwise, wait briefly and retry
					logger.info(
						`Retrying document processing, attempt ${attempts + 1}/${maxAttempts}...`,
					);
					await new Promise((resolve) =>
						setTimeout(resolve, 1000 * attempts),
					);
				}
			}

			// This should never be reached due to the rethrow above, but TypeScript needs it
			throw new Error(
				`Failed to process document after ${maxAttempts} attempts`,
			);
		} catch (error) {
			logger.error(
				`Error adding document to RAG system: ${documentName}`,
				error,
			);

			// Try an alternative approach with minimal processing
			try {
				logger.info(
					`Attempting fallback approach for document: ${documentName}`,
				);

				// Read the file content
				const content = await fs.readFile(filePath, 'utf-8');

				// Generate a unique ID for this document
				const documentId = uuidv4();

				// Create a simplified metadata
				const simpleMetadata: DocumentMetadata = {
					documentId,
					title: documentName,
					source: 'file',
					documentType,
					lastUpdated: new Date().toISOString(),
					accessPermissions: {
						read: ['*'],
					},
					isSystemDocument: true,
					// Skip enhanced metadata
				};

				// Use text processing directly instead of file processing
				await documentProcessingService.processText(
					content.substring(0, 50000), // Take only first 50K chars to avoid issues
					simpleMetadata,
				);

				logger.info(
					`Added document to RAG system using fallback approach: ${documentName} (${documentId})`,
				);
				return documentId;
			} catch (fallbackError) {
				logger.error(`Fallback approach also failed:`, fallbackError);
				throw error; // Throw the original error
			}
		}
	}
	/**
	 * Recursively scan a directory for files
	 */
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
					// Recursively scan subdirectories
					const subFiles = await this.scanDirectory(entryPath);
					// Add subdirectory files with relative paths
					files.push(...subFiles);
				} else {
					// Add file with relative path
					files.push(relativePath);
				}
			}
		} catch (error) {
			logger.error(`Error scanning directory ${dirPath}:`, error);
			throw error;
		}

		return files;
	}

	/**
	 * Format document name from filename
	 */
	private formatDocumentName(filename: string): string {
		// Replace underscores and hyphens with spaces
		let name = filename.replace(/[_-]/g, ' ');

		// Capitalize each word
		name = name.replace(/\w\S*/g, (txt) => {
			return txt.charAt(0).toUpperCase() + txt.substring(1).toLowerCase();
		});

		return name;
	}

	/**
	 * Determine document type based on filename
	 */
	private determineDocumentType(filename: string): string {
		const lowerFilename = filename.toLowerCase();

		// Try to match keywords in the filename to document types
		for (const [keyword, docType] of Object.entries(this.documentTypeMap)) {
			if (lowerFilename.includes(keyword)) {
				return docType;
			}
		}

		// Default to general if no matches found
		return 'general';
	}

	/**
	 * Extract potential tags from filename
	 */
	private extractTagsFromFilename(filename: string): string[] {
		const tags: string[] = [];
		const baseName = path.basename(filename, path.extname(filename));

		// Convert filename to lowercase and split by non-alphanumeric characters
		const words = baseName.toLowerCase().split(/[^a-z0-9]+/);

		// Filter out short words and add as tags
		words
			.filter((word) => word.length > 3)
			.forEach((word) => {
				if (!tags.includes(word)) {
					tags.push(word);
				}
			});

		// Add year if present in filename
		const yearMatch = baseName.match(/\b(20\d{2})\b/);
		if (yearMatch) {
			tags.push(`year:${yearMatch[1]}`);
		}

		return tags;
	}

	/**
	 * Execute a function with a lock to prevent concurrent execution
	 */
	private async executeWithLock<T>(fn: () => Promise<T>): Promise<T> {
		try {
			// First, ensure the documents directory exists before attempting to create lock file
			await fs.mkdir(this.documentsDirectory, { recursive: true });
			logger.debug(
				`Ensured documents directory exists: ${this.documentsDirectory}`,
			);

			const lockFilePath = path.join(this.documentsDirectory, '.lock');

			try {
				// Try to create lock file
				const lockData = {
					pid: process.pid,
					timestamp: Date.now(),
					serverId: process.env.SERVER_ID || 'default',
				};

				try {
					// Attempt to create the lock file exclusively
					await fs.writeFile(lockFilePath, JSON.stringify(lockData), {
						flag: 'wx',
					});
					logger.debug(`Created lock file at ${lockFilePath}`);
				} catch (lockError) {
					// Check if lock is stale (older than 5 minutes)
					try {
						const lockStat = await fs.stat(lockFilePath);
						const lockAge = Date.now() - lockStat.mtime.getTime();

						if (lockAge > 5 * 60 * 1000) {
							logger.warn('Removing stale lock file');
							await fs.unlink(lockFilePath);
							// Recreate the lock
							await fs.writeFile(
								lockFilePath,
								JSON.stringify(lockData),
							);
							logger.debug(
								'Created new lock file after removing stale one',
							);
						} else {
							// Lock is valid, another process is working
							logger.warn(
								'Lock file exists and is still valid, skipping operation',
							);
							return await fn(); // Proceed anyway but don't remove lock file
						}
					} catch (statError) {
						// If we can't check the lock, assume it's invalid and try to recreate
						logger.warn(
							`Couldn't check lock file stats, assuming invalid: ${statError instanceof Error ? statError.message : String(statError)}`,
						);
						await fs.writeFile(
							lockFilePath,
							JSON.stringify(lockData),
						);
						logger.debug(
							'Created new lock file after failure to check existing one',
						);
					}
				}

				// Execute the function
				const result = await fn();

				// Release the lock
				try {
					await fs.unlink(lockFilePath);
					logger.debug(
						'Removed lock file after successful execution',
					);
				} catch (unlockError) {
					logger.warn(
						`Failed to remove lock file: ${unlockError instanceof Error ? unlockError.message : String(unlockError)}`,
					);
				}

				return result;
			} catch (error) {
				// In case of error, try to release the lock
				try {
					await fs.unlink(lockFilePath);
					logger.debug('Removed lock file after execution error');
				} catch (unlockError) {
					// Ignore errors when removing lock
					logger.debug(
						`Failed to remove lock file after error: ${unlockError instanceof Error ? unlockError.message : String(unlockError)}`,
					);
				}

				throw error;
			}
		} catch (dirError) {
			// If we can't even create the directory, just run the function without locking
			logger.warn(
				`Could not create documents directory, proceeding without lock: ${dirError instanceof Error ? dirError.message : String(dirError)}`,
			);
			return await fn();
		}
	}

	/**
	 * Manually trigger reprocessing of all documents
	 * Useful for maintenance operations
	 */
	public async reprocessAllDocuments(): Promise<{
		total: number;
		processed: number;
		failed: number;
	}> {
		try {
			logger.info('Starting reprocessing of all default documents');

			// Clear the processed files record
			this.processedFiles.clear();

			// Delete the record file if it exists
			try {
				await fs.unlink(this.processedRecordsFile);
				logger.info(
					'Deleted processed files record for full reprocessing',
				);
			} catch (error) {
				// Ignore if file doesn't exist
				if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
					logger.warn(
						'Error deleting processed files record:',
						error,
					);
				}
			}

			// Re-scan and process all documents
			const results = await this.executeWithLock(async () => {
				return await this.scanAndProcessDocuments();
			});

			// Save updated processed files record
			await this.saveProcessedFilesRecord();

			logger.info(
				`Reprocessing complete: Total: ${results.total}, Processed: ${results.processed}, Failed: ${results.failed}`,
			);

			return {
				total: results.total,
				processed: results.processed,
				failed: results.failed,
			};
		} catch (error) {
			logger.error('Error reprocessing documents:', error);
			throw error;
		}
	}

	/**
	 * Get status of default documents
	 */
	public async getDefaultDocumentsStatus(): Promise<{
		totalDocuments: number;
		processedDocuments: number;
		failedDocuments: number;
		fileStatuses: Record<string, string>;
		documentTypes: Record<string, number>;
		lastProcessed?: string;
	}> {
		try {
			// Load processed files record if not already loaded
			if (this.processedFiles.size === 0) {
				await this.loadProcessedFilesRecord();
			}

			// Get all files in the documents directory
			const files = await this.scanDirectory(this.documentsDirectory);
			const documentFiles = files.filter(
				(file) =>
					!file.startsWith('.') && // Skip hidden files
					path.extname(file).toLowerCase() === '.pdf', // Only process PDFs for now
			);

			// Prepare file statuses
			const fileStatuses: Record<string, string> = {};
			const documentTypes: Record<string, number> = {};
			let lastProcessed: string | undefined;

			// Count processed and failed
			let processedCount = 0;
			let failedCount = 0;

			// Check each file
			for (const file of documentFiles) {
				const record = this.processedFiles.get(file);

				if (record) {
					fileStatuses[file] = record.status;

					if (record.status === 'success') {
						processedCount++;

						// Track document types
						const docType = this.determineDocumentType(file);
						documentTypes[docType] =
							(documentTypes[docType] || 0) + 1;

						// Track last processed time
						if (
							!lastProcessed ||
							record.processedAt > lastProcessed
						) {
							lastProcessed = record.processedAt;
						}
					} else {
						failedCount++;
					}
				} else {
					fileStatuses[file] = 'unprocessed';
				}
			}

			return {
				totalDocuments: documentFiles.length,
				processedDocuments: processedCount,
				failedDocuments: failedCount,
				fileStatuses,
				documentTypes,
				lastProcessed,
			};
		} catch (error) {
			logger.error('Error getting default documents status:', error);
			throw error;
		}
	}
}

export default new DefaultDocumentsService();
