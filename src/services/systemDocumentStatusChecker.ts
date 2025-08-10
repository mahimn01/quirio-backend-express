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
	 * CRITICAL FIX: Start the automatic status checker with safer scheduling
	 */
	public start(): void {
		if (this.isRunning) {
			logger.warn('Status checker is already running');
			return;
		}

		// CRITICAL FIX: Run every 12 hours instead of 6 to reduce load
		// Also disable immediate startup check to prevent memory issues on startup
		this.cronJob = cron.schedule('0 */12 * * *', async () => {
			await this.performScheduledStatusCheck();
		}, {
			timezone: 'UTC',
		});

		this.cronJob.start();
		this.isRunning = true;

		logger.info('Automatic status checker started - will run every 12 hours');

		// CRITICAL FIX: Delay initial check by 5 minutes and only if not in production startup
		// to prevent overwhelming the system during deployment
		const isProductionStartup = process.env.NODE_ENV === 'production' && process.uptime() < 60;
		if (!isProductionStartup) {
			setTimeout(() => {
				logger.info('Performing delayed initial status check...');
				this.performScheduledStatusCheck();
			}, 300000); // 5 minutes delay
		} else {
			logger.info('Skipping initial status check during production startup');
		}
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
	 * CRITICAL FIX: Clean up duplicate documents with batching to prevent memory issues
	 */
	public async cleanupDuplicateDocuments(): Promise<number> {
		try {
			logger.info('Starting duplicate cleanup with batching...');

			// CRITICAL FIX: Use pagination to avoid loading all documents
			const batchSize = 100;
			let offset = 0;
			let hasMore = true;
			const groupedDocs = new Map<string, SystemDocument[]>();

			while (hasMore) {
				const batch = await SystemDocument.findAll({
					where: { isSystemDocument: true },
					order: [['createdDate', 'ASC']], // Keep the oldest one
					limit: batchSize,
					offset: offset
				});

				if (batch.length === 0) {
					hasMore = false;
					continue;
				}

				// Group by title and sourceFile
				for (const doc of batch) {
					const key = `${doc.title}_${doc.metadata.sourceFile || 'unknown'}`;
					if (!groupedDocs.has(key)) {
						groupedDocs.set(key, []);
					}
					groupedDocs.get(key)!.push(doc);
				}

				offset += batchSize;
				hasMore = batch.length === batchSize;

				// Force garbage collection between batches
				if (global.gc) {
					global.gc();
				}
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
							// CRITICAL FIX: Skip expensive file existence check during cleanup
							// Just attempt deletion and handle errors gracefully
							try {
								await fileStorage.deleteFile(duplicate.fileReference, false);
							} catch (deleteError) {
								// File might not exist, that's OK
								logger.debug(`File deletion failed (safe to ignore): ${duplicate.fileReference}`);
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
	 * DISABLED: Enterprise cloud system is now in use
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

		logger.info('File system sync DISABLED - Enterprise cloud system is now in use');
		return result;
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
	 * CRITICAL FIX: Perform batched status check to prevent memory exhaustion
	 */
	private async performSystemStatusCheck(): Promise<StatusCheckResult[]> {
		const results: StatusCheckResult[] = [];

		try {
			// CRITICAL FIX: Use pagination to avoid loading all documents at once
			const batchSize = 20; // Process 20 documents at a time
			let offset = 0;
			let hasMore = true;

			while (hasMore) {
				const documents = await SystemDocument.findAll({
					where: { 
						isSystemDocument: true,
						// Only check documents that aren't manually set to deprecated
						status: {
							[Op.not]: 'deprecated'
						}
					},
					limit: batchSize,
					offset: offset,
					order: [['lastHealthCheck', 'ASC']] // Check oldest first
				});

				if (documents.length === 0) {
					hasMore = false;
					continue;
				}

				// CRITICAL FIX: Process documents sequentially to prevent GCS overload
				for (const doc of documents) {
					try {
						const result = await this.checkDocumentStatus(doc);
						results.push(result);

						// Update document if status changed
						if (result.previousStatus !== result.newStatus) {
							await this.updateDocumentStatus(doc, result.newStatus, result.issues);
						}

						// CRITICAL FIX: Add delay between checks to prevent GCS rate limiting
						await new Promise(resolve => setTimeout(resolve, 50)); // 50ms delay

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

				offset += batchSize;
				hasMore = documents.length === batchSize;

				// CRITICAL FIX: Force garbage collection between batches
				if (global.gc) {
					global.gc();
				}

				// Add delay between batches
				if (hasMore) {
					await new Promise(resolve => setTimeout(resolve, 200)); // 200ms delay
				}

				logger.info(`Processed batch of ${documents.length} documents, total so far: ${results.length}`);
			}

			logger.info(`Status check completed for ${results.length} documents`);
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
		// DISABLED: Enterprise cloud system is now in use - no local directory scanning
		logger.info('Local directory scanning DISABLED - Enterprise cloud system is now in use');
		return [];
	}

	private async scanDirectoryRecursive(dirPath: string, relativePath: string, files: any[]): Promise<void> {
		// DISABLED: Enterprise cloud system is now in use - no local directory scanning
		logger.info('Recursive directory scanning DISABLED - Enterprise cloud system is now in use');
		return;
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
		// Use the enterprise cloud system instead of legacy file scanning
		logger.warn(`Skipping legacy file addition: ${fileInfo.filename} - Enterprise cloud system is now in use`);
		return;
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