// services/systemDocumentStatusChecker.ts - Fixed version to prevent duplicates
import * as cron from 'node-cron';
import SystemDocument from '../models/systemDocument.model';
import fileStorage from '../lib/fileStorage';
import logger from '../lib/logger';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import { Op } from 'sequelize';

interface StatusCheckResult {
	documentId: string;
	previousStatus: string;
	newStatus: string;
	isFileAccessible: boolean;
	fileExists: boolean;
	issues: string[];
	lastChecked: Date;
}

interface SystemSyncResult {
	scanned: number;
	synced: number;
	removed: number;
	added: number;
	updated: number;
	duplicatesRemoved: number;
	errors: string[];
}

/**
 * Fixed Automatic Status Checker Service
 * Prevents duplicates and properly syncs with file system
 */
class SystemDocumentStatusChecker {
	private cronJob: cron.ScheduledTask | null = null;
	private isRunning: boolean = false;
	private isSyncing: boolean = false; // Prevent concurrent syncs
	private readonly documentsDirectory: string;
	private readonly uploadsDirectory: string;
	private lastSyncTime: Date | null = null;

	constructor() {
		this.documentsDirectory = process.env.SYSTEM_DOCUMENTS_DIR || 
			path.join(process.cwd(), 'assets', 'system-documents');
		this.uploadsDirectory = path.join(process.cwd(), 'uploads');
		
		logger.info('SystemDocumentStatusChecker initialized (Fixed Version)', {
			documentsDirectory: this.documentsDirectory,
			uploadsDirectory: this.uploadsDirectory
		});
	}

	/**
	 * Start the automatic status checker
	 */
	public start(): void {
		if (this.isRunning) {
			logger.warn('Status checker is already running');
			return;
		}

		// Run every 6 hours: '0 */6 * * *'
		// For testing, you can use '*/2 * * * *' (every 2 minutes)
		this.cronJob = cron.schedule('0 */6 * * *', async () => {
			await this.performScheduledStatusCheck();
		}, {
			timezone: 'UTC',
		});

		this.cronJob.start();
		this.isRunning = true;

		logger.info('Automatic status checker started - will run every 6 hours');

		// Perform initial check after 30 seconds
		setTimeout(() => {
			this.performScheduledStatusCheck();
		}, 30000);
	}

	/**
	 * Stop the automatic status checker
	 */
	public stop(): void {
		if (this.cronJob) {
			this.cronJob.stop();
			this.cronJob = null;
		}
		this.isRunning = false;
		logger.info('Automatic status checker stopped');
	}

	/**
	 * Manually trigger a complete system sync and status check
	 */
	public async performManualSync(): Promise<{
		statusCheck: StatusCheckResult[];
		fileSync: SystemSyncResult;
		summary: string;
	}> {
		if (this.isSyncing) {
			throw new Error('A sync operation is already in progress');
		}

		logger.info('Manual system sync triggered');
		
		try {
			this.isSyncing = true;

			// First clean up any duplicates
			const duplicatesRemoved = await this.cleanupDuplicateDocuments();
			
			// Then sync files with database
			const fileSync = await this.syncFilesWithDatabase();
			fileSync.duplicatesRemoved = duplicatesRemoved;
			
			// Then perform status checks
			const statusCheck = await this.performSystemStatusCheck();
			
			const summary = `Sync completed: ${fileSync.synced} files synced, ${fileSync.removed} removed, ${fileSync.added} added, ${duplicatesRemoved} duplicates cleaned. ${statusCheck.length} documents checked.`;
			
			return { statusCheck, fileSync, summary };
		} catch (error) {
			logger.error('Manual sync failed:', error);
			throw error;
		} finally {
			this.isSyncing = false;
		}
	}

	/**
	 * Get last sync information
	 */
	public getLastSyncInfo(): {
		lastSyncTime: Date | null;
		isRunning: boolean;
		isSyncing: boolean;
		nextRunTime: Date | null;
	} {
		return {
			lastSyncTime: this.lastSyncTime,
			isRunning: this.isRunning,
			isSyncing: this.isSyncing,
			nextRunTime: this.cronJob ? new Date(Date.now() + 6 * 60 * 60 * 1000) : null
		};
	}

	/**
	 * Clean up duplicate documents
	 */
	public async cleanupDuplicateDocuments(): Promise<number> {
		try {
			logger.info('Starting duplicate cleanup...');

			// Find documents with the same title and similar content
			const allDocs = await SystemDocument.findAll({
				where: { isSystemDocument: true },
				order: [['createdDate', 'ASC']] // Keep the oldest one
			});

			// Group by title and sourceFile
			const groupedDocs = new Map<string, SystemDocument[]>();
			
			for (const doc of allDocs) {
				const key = `${doc.title}_${doc.metadata.sourceFile || 'unknown'}`;
				if (!groupedDocs.has(key)) {
					groupedDocs.set(key, []);
				}
				groupedDocs.get(key)!.push(doc);
			}

			let duplicatesRemoved = 0;

			// Remove duplicates, keeping the oldest document
			for (const [key, docs] of groupedDocs.entries()) {
				if (docs.length > 1) {
					logger.info(`Found ${docs.length} duplicates for: ${key}`);
					
					// Keep the first (oldest) document, remove the rest
					const toKeep = docs[0];
					const toRemove = docs.slice(1);

					for (const duplicate of toRemove) {
						try {
							// Try to delete the file if it exists
							const fileExists = await fileStorage.fileExists(duplicate.fileReference);
							if (fileExists) {
								await fileStorage.deleteFile(duplicate.fileReference, false);
							}

							// Remove from database
							await duplicate.destroy();
							duplicatesRemoved++;
							
							logger.info(`Removed duplicate document: ${duplicate.documentId} (kept: ${toKeep.documentId})`);
						} catch (error) {
							logger.error(`Error removing duplicate ${duplicate.documentId}:`, error);
						}
					}
				}
			}

			logger.info(`Duplicate cleanup completed: ${duplicatesRemoved} duplicates removed`);
			return duplicatesRemoved;

		} catch (error) {
			logger.error('Error during duplicate cleanup:', error);
			return 0;
		}
	}

	/**
	 * Private method for scheduled status checks
	 */
	private async performScheduledStatusCheck(): Promise<void> {
		if (this.isSyncing) {
			logger.warn('Skipping scheduled check - sync already in progress');
			return;
		}

		try {
			logger.info('Starting scheduled system document status check');
			const startTime = Date.now();
			this.isSyncing = true;

			// Clean duplicates first
			const duplicatesRemoved = await this.cleanupDuplicateDocuments();

			// Sync files
			const syncResult = await this.syncFilesWithDatabase();
			syncResult.duplicatesRemoved = duplicatesRemoved;
			
			// Then check statuses
			const statusResults = await this.performSystemStatusCheck();
			
			const duration = Date.now() - startTime;
			this.lastSyncTime = new Date();

			// Log summary
			const changedStatuses = statusResults.filter(r => r.previousStatus !== r.newStatus);
			
			logger.info('Scheduled status check completed', {
				duration: `${duration}ms`,
				documentsChecked: statusResults.length,
				statusChanges: changedStatuses.length,
				filesAdded: syncResult.added,
				filesRemoved: syncResult.removed,
				duplicatesRemoved: syncResult.duplicatesRemoved,
				syncErrors: syncResult.errors.length
			});

			// Log status changes
			if (changedStatuses.length > 0) {
				logger.info('Status changes detected:', changedStatuses.map(r => ({
					documentId: r.documentId,
					from: r.previousStatus,
					to: r.newStatus,
					issues: r.issues
				})));
			}

			// Log sync errors
			if (syncResult.errors.length > 0) {
				logger.warn('Sync errors occurred:', syncResult.errors);
			}

		} catch (error) {
			logger.error('Scheduled status check failed:', error);
		} finally {
			this.isSyncing = false;
		}
	}

	/**
	 * Sync files in the assets/system-documents directory with database
	 */
	private async syncFilesWithDatabase(): Promise<SystemSyncResult> {
		const result: SystemSyncResult = {
			scanned: 0,
			synced: 0,
			removed: 0,
			added: 0,
			updated: 0,
			duplicatesRemoved: 0,
			errors: []
		};

		try {
			logger.info('Starting file system sync with database');

			// Get all files from the documents directory
			const filesOnDisk = await this.scanDocumentsDirectory();
			result.scanned = filesOnDisk.length;

			// Get all system documents from database
			const documentsInDB = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			// Create maps for efficient comparison using file checksum as key
			const diskFileMap = new Map<string, any>(); // checksum -> file info
			const dbDocMap = new Map<string, SystemDocument>(); // checksum -> document

			// Process disk files and calculate checksums
			for (const fileInfo of filesOnDisk) {
				try {
					const checksum = await this.calculateFileChecksum(fileInfo.fullPath);
					fileInfo.checksum = checksum;
					diskFileMap.set(checksum, fileInfo);
				} catch (error) {
					logger.error(`Error calculating checksum for ${fileInfo.relativePath}:`, error);
					result.errors.push(`Checksum error for ${fileInfo.relativePath}: ${error}`);
				}
			}

			// Process database documents
			for (const doc of documentsInDB) {
				if (doc.metadata.checksum) {
					dbDocMap.set(doc.metadata.checksum, doc);
				}
			}

			// Find documents in DB that no longer exist on disk
			for (const [checksum, dbDoc] of dbDocMap.entries()) {
				if (!diskFileMap.has(checksum)) {
					try {
						// Check if file exists in uploads directory
						const uploadsFileExists = await this.checkUploadsFile(dbDoc.fileReference);
						
						if (!uploadsFileExists) {
							// Remove from database if file doesn't exist anywhere
							await dbDoc.destroy();
							result.removed++;
							logger.info(`Removed orphaned document: ${dbDoc.documentId} (checksum: ${checksum.substring(0, 8)}...)`);
						} else {
							// File exists in uploads but not in source - mark as offline
							await dbDoc.update({ 
								status: 'offline',
								metadata: {
									...dbDoc.metadata,
									syncIssue: 'Source file missing but backup exists in uploads'
								}
							});
							logger.warn(`Source file missing for ${dbDoc.documentId}, marked as offline`);
						}
					} catch (error) {
						result.errors.push(`Error removing ${dbDoc.documentId}: ${error}`);
					}
				}
			}

			// Find files on disk that aren't in database
			for (const [checksum, fileInfo] of diskFileMap.entries()) {
				if (!dbDocMap.has(checksum)) {
					try {
						// Create stable document ID based on filename and content
						const stableId = this.generateStableDocumentId(fileInfo.filename, checksum);
						
						// Check if document with this stable ID already exists
						const existingDoc = await SystemDocument.findOne({
							where: { documentId: stableId }
						});

						if (existingDoc) {
							// Update existing document with new checksum
							await existingDoc.update({
								metadata: {
									...existingDoc.metadata,
									checksum,
									sourceFile: fileInfo.relativePath,
									lastSynced: new Date().toISOString()
								}
							});
							result.updated++;
							logger.info(`Updated existing document: ${stableId}`);
						} else {
							// Create new document
							await this.addNewSystemDocument(fileInfo, stableId);
							result.added++;
							logger.info(`Added new system document: ${stableId} from ${fileInfo.relativePath}`);
						}
					} catch (error) {
						result.errors.push(`Error adding ${fileInfo.relativePath}: ${error}`);
					}
				}
			}

			result.synced = result.added + result.updated;
			
			logger.info('File system sync completed', result);
			return result;

		} catch (error) {
			logger.error('File system sync failed:', error);
			result.errors.push(`Sync failed: ${error}`);
			return result;
		}
	}

	/**
	 * Generate a stable document ID based on filename and content
	 */
	private generateStableDocumentId(filename: string, checksum: string): string {
		// Try to extract existing document ID from filename
		const basename = path.basename(filename, path.extname(filename));
		const documentIdMatch = basename.match(/^([A-Z]{3}\d{7})/);
		
		if (documentIdMatch) {
			return documentIdMatch[1];
		}

		// Generate stable ID based on filename and checksum
		const year = new Date().getFullYear();
		const hashInput = `${filename}_${checksum}`;
		const hash = crypto.createHash('md5').update(hashInput).digest('hex');
		const numericHash = parseInt(hash.substring(0, 4), 16);
		
		return `SYS${year}${numericHash.toString().padStart(4, '0')}`;
	}

	/**
	 * Calculate file checksum
	 */
	private async calculateFileChecksum(filePath: string): Promise<string> {
		try {
			const fileBuffer = await fs.readFile(filePath);
			return crypto.createHash('sha256').update(fileBuffer).digest('hex');
		} catch (error) {
			logger.error(`Error calculating checksum for ${filePath}:`, error);
			throw error;
		}
	}

	/**
	 * Perform status check on all system documents
	 */
	private async performSystemStatusCheck(): Promise<StatusCheckResult[]> {
		const results: StatusCheckResult[] = [];

		try {
			const documents = await SystemDocument.findAll({
				where: { 
					isSystemDocument: true,
					// Only check documents that aren't manually set to deprecated
					status: {
						[Op.not]: 'deprecated'
					}
				}
			});

			for (const doc of documents) {
				try {
					const result = await this.checkDocumentStatus(doc);
					results.push(result);

					// Update document if status changed
					if (result.previousStatus !== result.newStatus) {
						await this.updateDocumentStatus(doc, result.newStatus, result.issues);
					}

				} catch (error) {
					logger.error(`Error checking status for document ${doc.documentId}:`, error);
					results.push({
						documentId: doc.documentId,
						previousStatus: doc.status,
						newStatus: 'offline',
						isFileAccessible: false,
						fileExists: false,
						issues: [`Status check failed: ${error}`],
						lastChecked: new Date()
					});
				}
			}

			return results;

		} catch (error) {
			logger.error('System status check failed:', error);
			throw error;
		}
	}

	/**
	 * Check individual document status
	 */
	private async checkDocumentStatus(document: SystemDocument): Promise<StatusCheckResult> {
		const issues: string[] = [];
		const previousStatus = document.status;
		let newStatus = document.status;
		let fileExists = false;
		let isFileAccessible = false;

		try {
			// Check if file exists in uploads directory
			const uploadsPath = path.join(this.uploadsDirectory, document.fileReference);
			
			try {
				await fs.access(uploadsPath, fs.constants.F_OK);
				fileExists = true;
				
				// Check if file is readable
				await fs.access(uploadsPath, fs.constants.R_OK);
				isFileAccessible = true;
				
			} catch (error) {
				fileExists = false;
				isFileAccessible = false;
				issues.push('File not found or not accessible in uploads directory');
			}

			// Check source file if specified
			if (document.metadata.sourceFile) {
				const sourcePath = path.join(this.documentsDirectory, document.metadata.sourceFile);
				try {
					await fs.access(sourcePath, fs.constants.F_OK);
				} catch (error) {
					issues.push('Source file not found in assets directory');
				}
			}

			// Determine new status based on file accessibility
			if (!fileExists || !isFileAccessible) {
				newStatus = 'offline';
				issues.push('Document files are not accessible');
			} else {
				// File is accessible - determine appropriate status
				if (document.status === 'offline' || document.status === 'maintenance') {
					// If it was offline/maintenance and file is now accessible, make it available
					newStatus = 'available';
				} else if (document.status === 'under-construction') {
					// Keep under-construction status unless manually changed
					newStatus = 'under-construction';
				} else {
					// Default to available if file is accessible
					newStatus = 'available';
				}
			}

			// Additional checks
			const daysSinceUpdate = document.getDaysSinceUpdate();
			if (daysSinceUpdate > 365) {
				issues.push(`Document is ${daysSinceUpdate} days old and may need updating`);
			}

			return {
				documentId: document.documentId,
				previousStatus,
				newStatus,
				isFileAccessible,
				fileExists,
				issues,
				lastChecked: new Date()
			};

		} catch (error) {
			return {
				documentId: document.documentId,
				previousStatus,
				newStatus: 'offline',
				isFileAccessible: false,
				fileExists: false,
				issues: [`Status check error: ${error}`],
				lastChecked: new Date()
			};
		}
	}

	/**
	 * Helper methods
	 */

	private async scanDocumentsDirectory(): Promise<{
		relativePath: string;
		fullPath: string;
		filename: string;
		size: number;
		mtime: Date;
		checksum?: string;
	}[]> {
		const files: any[] = [];
		
		try {
			await this.scanDirectoryRecursive(this.documentsDirectory, '', files);
			return files;
		} catch (error) {
			logger.error('Error scanning documents directory:', error);
			return [];
		}
	}

	private async scanDirectoryRecursive(dirPath: string, relativePath: string, files: any[]): Promise<void> {
		try {
			const entries = await fs.readdir(dirPath, { withFileTypes: true });

			for (const entry of entries) {
				if (entry.name.startsWith('.')) continue; // Skip hidden files
				
				const fullPath = path.join(dirPath, entry.name);
				const entryRelativePath = path.join(relativePath, entry.name);

				if (entry.isDirectory()) {
					await this.scanDirectoryRecursive(fullPath, entryRelativePath, files);
				} else if (this.isDocumentFile(entry.name)) {
					const stats = await fs.stat(fullPath);
					files.push({
						relativePath: entryRelativePath,
						fullPath,
						filename: entry.name,
						size: stats.size,
						mtime: stats.mtime
					});
				}
			}
		} catch (error) {
			logger.error(`Error scanning directory ${dirPath}:`, error);
		}
	}

	private isDocumentFile(filename: string): boolean {
		const allowedExtensions = ['.pdf', '.doc', '.docx', '.txt', '.xls', '.xlsx'];
		const ext = path.extname(filename).toLowerCase();
		return allowedExtensions.includes(ext);
	}

	private async checkUploadsFile(fileReference: string): Promise<boolean> {
		try {
			const filePath = path.join(this.uploadsDirectory, fileReference);
			await fs.access(filePath, fs.constants.F_OK);
			return true;
		} catch (error) {
			return false;
		}
	}

	private async addNewSystemDocument(fileInfo: any, documentId: string): Promise<void> {
		// Import the system documents service to add the new document
		const SystemDocumentsService = (await import('./systemDocumentService')).default;
		
		const documentInfo = this.parseDocumentInfoFromFile(fileInfo.filename, documentId);
		await SystemDocumentsService.addSystemDocumentFromFile(fileInfo.fullPath, documentInfo);
	}

	private async updateDocumentStatus(document: SystemDocument, newStatus: string, issues: string[]): Promise<void> {
		const updateData: any = { 
			status: newStatus,
			lastHealthCheck: new Date(),
			nextHealthCheck: new Date(Date.now() + 6 * 60 * 60 * 1000) // Next check in 6 hours
		};

		// Update uptime stats
		const uptimeStats = { ...document.uptimeStats };
		uptimeStats.totalChecks++;

		if (newStatus === 'available') {
			uptimeStats.successfulChecks++;
			uptimeStats.lastSuccessfulCheck = new Date();
			
			// End any ongoing downtime
			const lastEvent = uptimeStats.downtimeEvents[uptimeStats.downtimeEvents.length - 1];
			if (lastEvent && !lastEvent.end) {
				lastEvent.end = new Date();
			}
		} else {
			uptimeStats.failedChecks++;
			uptimeStats.lastFailedCheck = new Date();
			
			// Start new downtime event if not already in one
			const lastEvent = uptimeStats.downtimeEvents[uptimeStats.downtimeEvents.length - 1];
			if (!lastEvent || lastEvent.end) {
				uptimeStats.downtimeEvents.push({
					start: new Date(),
					reason: issues.join(', ') || `Status changed to ${newStatus}`
				});
			}
		}

		uptimeStats.uptimePercentage = uptimeStats.totalChecks > 0
			? (uptimeStats.successfulChecks / uptimeStats.totalChecks) * 100
			: 100;

		updateData.uptimeStats = uptimeStats;

		await document.update(updateData);
	}

	private parseDocumentInfoFromFile(filename: string, documentId: string): any {
		const basename = path.basename(filename, path.extname(filename));
		
		// Extract title (remove document ID prefix if present)
		const title = basename.replace(/^[A-Z]{3}\d{7}_?/, '').replace(/[_-]/g, ' ');
		const formattedTitle = this.formatTitle(title);
		const documentType = this.determineDocumentType(basename);
		
		return {
			documentId,
			title: formattedTitle,
			documentType
		};
	}

	private formatTitle(title: string): string {
		return title.replace(/\w\S*/g, (txt) => 
			txt.charAt(0).toUpperCase() + txt.substring(1).toLowerCase()
		);
	}

	private determineDocumentType(filename: string): string {
		const lowerFilename = filename.toLowerCase();
		
		if (lowerFilename.includes('legal') || lowerFilename.includes('contract')) return 'legal';
		if (lowerFilename.includes('market') || lowerFilename.includes('report')) return 'market_report';
		if (lowerFilename.includes('guide') || lowerFilename.includes('educational')) return 'educational';
		if (lowerFilename.includes('financing') || lowerFilename.includes('loan')) return 'financing';
		if (lowerFilename.includes('trec')) return 'form';
		if (lowerFilename.includes('standard')) return 'legal';
		
		return 'general';
	}
}

export default new SystemDocumentStatusChecker();