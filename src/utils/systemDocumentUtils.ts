// utils/systemDocumentsUtils.ts
import SystemDocument, { SystemDocumentStatus, SystemDocumentMetadata } from '../models/systemDocument.model';
import logger from '../lib/logger';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';

export interface DocumentValidationResult {
	isValid: boolean;
	errors: string[];
	warnings: string[];
}

export interface SystemDocumentStats {
	totalDocuments: number;
	statusCounts: Record<SystemDocumentStatus, number>;
	typeCounts: Record<string, number>;
	sizeCounts: {
		small: number;    // < 1MB
		medium: number;   // 1-10MB
		large: number;    // > 10MB
	};
	ageCounts: {
		recent: number;   // < 30 days
		moderate: number; // 30-365 days
		old: number;      // > 365 days
	};
	ragStats: {
		enabled: number;
		processing: number;
		completed: number;
		failed: number;
	};
}

/**
 * Utility functions for SystemDocuments management
 */
export class SystemDocumentsUtils {
	
	/**
	 * Validate system document data before creation/update
	 */
	static validateSystemDocument(data: Partial<SystemDocument>): DocumentValidationResult {
		const errors: string[] = [];
		const warnings: string[] = [];

		// Required fields validation
		if (!data.documentId) {
			errors.push('Document ID is required');
		} else if (!/^[A-Z]{3}\d{7}$/.test(data.documentId)) {
			errors.push('Document ID must follow format: 3 letters + 7 digits (e.g., REG2024001)');
		}

		if (!data.title || data.title.trim().length === 0) {
			errors.push('Title is required');
		} else if (data.title.length > 255) {
			errors.push('Title must be 255 characters or less');
		}

		if (!data.documentType) {
			errors.push('Document type is required');
		}

		if (!data.fileReference) {
			errors.push('File reference is required');
		}

		// Status validation
		const validStatuses: SystemDocumentStatus[] = [
			'available', 'under-construction', 'maintenance', 'deprecated', 'offline'
		];
		if (data.status && !validStatuses.includes(data.status)) {
			errors.push(`Status must be one of: ${validStatuses.join(', ')}`);
		}

		// Priority validation
		if (data.priority !== undefined && (data.priority < 0 || data.priority > 100)) {
			warnings.push('Priority should be between 0 and 100');
		}

		// Size validation
		if (data.size !== undefined && data.size < 0) {
			errors.push('File size cannot be negative');
		} else if (data.size && data.size > 100 * 1024 * 1024) { // 100MB
			warnings.push('File size is very large (>100MB)');
		}

		// Metadata validation
		if (data.metadata) {
			if (data.metadata.tags && !Array.isArray(data.metadata.tags)) {
				errors.push('Metadata tags must be an array');
			}
			
			if (data.metadata.healthCheckInterval && 
				(data.metadata.healthCheckInterval < 5 || data.metadata.healthCheckInterval > 1440)) {
				warnings.push('Health check interval should be between 5 and 1440 minutes');
			}
		}

		return {
			isValid: errors.length === 0,
			errors,
			warnings
		};
	}

	/**
	 * Generate a unique document ID
	 */
	static generateDocumentId(prefix: string = 'SYS'): string {
		const year = new Date().getFullYear();
		const random = Math.floor(Math.random() * 9999).toString().padStart(4, '0');
		return `${prefix.toUpperCase()}${year}${random}`;
	}

	/**
	 * Parse document type from filename
	 */
	static parseDocumentTypeFromFilename(filename: string): string {
		const typeMap: Record<string, string> = {
			// Legal documents
			'purchase': 'legal',
			'sale': 'legal',
			'contract': 'legal',
			'agreement': 'legal',
			'disclosure': 'legal',
			'form': 'legal',
			'regulation': 'legal',
			'sop': 'legal',
			'standard': 'legal',
			'trec': 'legal',
			'rights': 'legal',
			
			// Market reports
			'market': 'market_report',
			'housing': 'market_report',
			'report': 'market_report',
			'analysis': 'market_report',
			'insight': 'market_report',
			'forecast': 'market_report',
			'trends': 'market_report',
			
			// Financing
			'financing': 'financing',
			'loan': 'financing',
			'mortgage': 'financing',
			'credit': 'financing',
			
			// Educational
			'guide': 'educational',
			'manual': 'educational',
			'tutorial': 'educational',
			'training': 'educational',
		};

		const lowerFilename = filename.toLowerCase();
		
		for (const [keyword, type] of Object.entries(typeMap)) {
			if (lowerFilename.includes(keyword)) {
				return type;
			}
		}

		return 'general';
	}

	/**
	 * Extract metadata from filename and content
	 */
	static extractMetadataFromFile(filename: string, fileSize: number): SystemDocumentMetadata {
		const baseName = path.basename(filename, path.extname(filename));
		
		// Extract tags from filename
		const tags = baseName
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter(word => word.length > 3)
			.slice(0, 10); // Limit to 10 tags

		// Extract year if present
		const yearMatch = baseName.match(/\b(20\d{2})\b/);
		const year = yearMatch ? yearMatch[1] : undefined;

		return {
			tags,
			category: this.parseDocumentTypeFromFilename(filename),
			sourceUrl: filename,
			extractedYear: year,
			healthCheckInterval: 60, // Default 60 minutes
		};
	}

	/**
	 * Calculate file checksum
	 */
	static async calculateFileChecksum(filePath: string): Promise<string> {
		try {
			const fileBuffer = await fs.readFile(filePath);
			return crypto.createHash('sha256').update(fileBuffer).digest('hex');
		} catch (error) {
			logger.error(`Error calculating checksum for ${filePath}:`, error);
			throw error;
		}
	}

	/**
	 * Get comprehensive system documents statistics
	 */
	static async getSystemDocumentsStats(): Promise<SystemDocumentStats> {
		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			const stats: SystemDocumentStats = {
				totalDocuments: documents.length,
				statusCounts: {
					'available': 0,
					'under-construction': 0,
					'maintenance': 0,
					'deprecated': 0,
					'offline': 0,
				},
				typeCounts: {},
				sizeCounts: {
					small: 0,
					medium: 0,
					large: 0,
				},
				ageCounts: {
					recent: 0,
					moderate: 0,
					old: 0,
				},
				ragStats: {
					enabled: 0,
					processing: 0,
					completed: 0,
					failed: 0,
				}
			};

			const now = new Date();
			const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
			const oneYearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
			const oneMB = 1024 * 1024;
			const tenMB = 10 * 1024 * 1024;

			documents.forEach(doc => {
				// Status counts
				stats.statusCounts[doc.status]++;

				// Type counts
				stats.typeCounts[doc.documentType] = (stats.typeCounts[doc.documentType] || 0) + 1;

				// Size counts
				if (doc.size < oneMB) {
					stats.sizeCounts.small++;
				} else if (doc.size < tenMB) {
					stats.sizeCounts.medium++;
				} else {
					stats.sizeCounts.large++;
				}

				// Age counts
				if (doc.lastModifiedDate > thirtyDaysAgo) {
					stats.ageCounts.recent++;
				} else if (doc.lastModifiedDate > oneYearAgo) {
					stats.ageCounts.moderate++;
				} else {
					stats.ageCounts.old++;
				}

				// RAG stats
				if (doc.isRagEnabled) {
					stats.ragStats.enabled++;
					
					switch (doc.ragProcessingStatus) {
						case 'processing':
							stats.ragStats.processing++;
							break;
						case 'completed':
							stats.ragStats.completed++;
							break;
						case 'failed':
							stats.ragStats.failed++;
							break;
					}
				}
			});

			return stats;

		} catch (error) {
			logger.error('Error getting system documents stats:', error);
			throw error;
		}
	}

	/**
	 * Format file size for human reading
	 */
	static formatFileSize(bytes: number): string {
		if (bytes === 0) return '0 Bytes';
		
		const k = 1024;
		const sizes = ['Bytes', 'KB', 'MB', 'GB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));
		
		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	/**
	 * Calculate document age in human-readable format
	 */
	static calculateDocumentAge(date: Date): string {
		const now = new Date();
		const diffTime = Math.abs(now.getTime() - date.getTime());
		const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

		if (diffDays === 1) return '1 day ago';
		if (diffDays < 30) return `${diffDays} days ago`;
		if (diffDays < 365) {
			const months = Math.floor(diffDays / 30);
			return months === 1 ? '1 month ago' : `${months} months ago`;
		}
		
		const years = Math.floor(diffDays / 365);
		return years === 1 ? '1 year ago' : `${years} years ago`;
	}

	/**
	 * Check if document needs health check
	 */
	static needsHealthCheck(document: SystemDocument): boolean {
		const now = new Date();
		return document.nextHealthCheck <= now;
	}

	/**
	 * Get documents that need health checks
	 */
	static async getDocumentsNeedingHealthCheck(): Promise<SystemDocument[]> {
		const now = new Date();
		
		return await SystemDocument.findAll({
			where: {
				isSystemDocument: true,
				nextHealthCheck: {
					[require('sequelize').Op.lte]: now
				}
			},
			order: [['nextHealthCheck', 'ASC']]
		});
	}

	/**
	 * Validate document file exists and is accessible
	 */
	static async validateDocumentFile(document: SystemDocument): Promise<{
		exists: boolean;
		accessible: boolean;
		size?: number;
		error?: string;
	}> {
		try {
			const fileStorage = (await import('../lib/fileStorage')).default;
			const uploadDir = await fileStorage.getUploadDirectory();
			const filePath = path.join(uploadDir, document.fileReference);

			try {
				const stats = await fs.stat(filePath);
				return {
					exists: true,
					accessible: true,
					size: stats.size
				};
			} catch (error) {
				return {
					exists: false,
					accessible: false,
					error: error instanceof Error ? error.message : 'Unknown error'
				};
			}

		} catch (error) {
			return {
				exists: false,
				accessible: false,
				error: error instanceof Error ? error.message : 'Storage error'
			};
		}
	}

	/**
	 * Clean up unused files in storage
	 */
	static async cleanupUnusedFiles(): Promise<{
		totalFiles: number;
		referencedFiles: number;
		orphanedFiles: number;
		deletedFiles: number;
		errors: string[];
	}> {
		const result = {
			totalFiles: 0,
			referencedFiles: 0,
			orphanedFiles: 0,
			deletedFiles: 0,
			errors: [] as string[]
		};

		try {
			const fileStorage = (await import('../lib/fileStorage')).default;
			const uploadDir = await fileStorage.getUploadDirectory();
			
			// Get all files in upload directory
			const allFiles = await fs.readdir(uploadDir);
			result.totalFiles = allFiles.length;

			// Get all referenced files from database
			const documents = await SystemDocument.findAll({
				attributes: ['fileReference']
			});
			
			const referencedFiles = new Set(documents.map(doc => doc.fileReference));
			result.referencedFiles = referencedFiles.size;

			// Find orphaned files
			const orphanedFiles = allFiles.filter(file => 
				!referencedFiles.has(file) && 
				!file.startsWith('.') && // Ignore hidden files
				file !== 'temp' // Ignore temp directory
			);
			
			result.orphanedFiles = orphanedFiles.length;

			// Delete orphaned files (be careful with this!)
			for (const file of orphanedFiles) {
				try {
					await fs.unlink(path.join(uploadDir, file));
					result.deletedFiles++;
					logger.info(`Deleted orphaned file: ${file}`);
				} catch (error) {
					const errorMsg = `Failed to delete ${file}: ${error instanceof Error ? error.message : 'Unknown error'}`;
					result.errors.push(errorMsg);
					logger.warn(errorMsg);
				}
			}

			return result;

		} catch (error) {
			result.errors.push(`Cleanup failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
			logger.error('Error during file cleanup:', error);
			return result;
		}
	}

	/**
	 * Export system documents metadata to JSON
	 */
	static async exportDocumentsMetadata(): Promise<any[]> {
		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true },
				order: [['documentId', 'ASC']]
			});

			return documents.map(doc => ({
				documentId: doc.documentId,
				title: doc.title,
				description: doc.description,
				documentType: doc.documentType,
				status: doc.status,
				size: doc.size,
				formattedSize: this.formatFileSize(doc.size),
				priority: doc.priority,
				isRagEnabled: doc.isRagEnabled,
				ragProcessingStatus: doc.ragProcessingStatus,
				createdDate: doc.createdDate,
				lastModifiedDate: doc.lastModifiedDate,
				lastHealthCheck: doc.lastHealthCheck,
				age: this.calculateDocumentAge(doc.lastModifiedDate),
				uptimePercentage: doc.uptimeStats.uptimePercentage,
				metadata: doc.metadata,
			}));

		} catch (error) {
			logger.error('Error exporting documents metadata:', error);
			throw error;
		}
	}

	/**
	 * Get system health summary
	 */
	static async getSystemHealthSummary(): Promise<{
		overallHealth: 'healthy' | 'warning' | 'critical';
		healthyCount: number;
		warningCount: number;
		criticalCount: number;
		averageUptime: number;
		issues: string[];
	}> {
		try {
			const documents = await SystemDocument.findAll({
				where: { isSystemDocument: true }
			});

			let healthyCount = 0;
			let warningCount = 0;
			let criticalCount = 0;
			const issues: string[] = [];

			documents.forEach(doc => {
				if (doc.status === 'offline' || !doc.isHealthy()) {
					criticalCount++;
					issues.push(`${doc.documentId}: ${doc.status === 'offline' ? 'Offline' : 'Unhealthy'}`);
				} else if (doc.status === 'maintenance' || doc.getDaysSinceUpdate() > 365) {
					warningCount++;
					if (doc.getDaysSinceUpdate() > 365) {
						issues.push(`${doc.documentId}: Document is over 1 year old`);
					}
				} else {
					healthyCount++;
				}
			});

			const totalUptime = documents.reduce((sum, doc) => sum + doc.uptimeStats.uptimePercentage, 0);
			const averageUptime = documents.length > 0 ? totalUptime / documents.length : 100;

			let overallHealth: 'healthy' | 'warning' | 'critical';
			if (criticalCount > 0 || averageUptime < 90) {
				overallHealth = 'critical';
			} else if (warningCount > 0 || averageUptime < 98) {
				overallHealth = 'warning';
			} else {
				overallHealth = 'healthy';
			}

			return {
				overallHealth,
				healthyCount,
				warningCount,
				criticalCount,
				averageUptime,
				issues
			};

		} catch (error) {
			logger.error('Error getting system health summary:', error);
			throw error;
		}
	}
}

export default SystemDocumentsUtils;