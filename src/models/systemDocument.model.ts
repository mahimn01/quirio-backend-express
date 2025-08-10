// models/systemDocument.model.ts - Updated with unique constraints to prevent duplicates

import {
	Table,
	Column,
	Model,
	DataType,
	BeforeUpdate,
	BeforeCreate,
	Index,
} from 'sequelize-typescript';
import { Sequelize } from 'sequelize';

export type SystemDocumentStatus =
	| 'available'
	| 'under-construction'
	| 'maintenance'
	| 'deprecated'
	| 'offline';

export interface SystemDocumentMetadata {
	version?: string;
	category?: string;
	tags?: string[];
	description?: string;
	sourceUrl?: string;
	checksum?: string;
	lastHealthCheck?: Date;
	healthCheckInterval?: number; // in minutes
	dependencies?: string[];
	maintainer?: string;
    extractedYear?: string;
    sourceFile?: string;
    lastSynced?: string; // ISO date string
    syncIssue?: string; // For tracking sync problems
	aiCategorization?: {
		confidence: number;
		reasoning: string;
		method: string;
	};
	// PERFECT SOLUTION: Content-based identification fields
	contentHash?: string; // Primary identifier (etag/md5Hash)
	etag?: string; // GCS etag for change detection
	md5Hash?: string; // GCS MD5 hash
	generation?: string; // GCS generation for versioning
	filename?: string; // Current filename
	cloudPath?: string; // Current GCS path
	originalPath?: string; // Path when first discovered
	processingMode?: string; // 'content-based' or 'legacy'
	firstProcessed?: string; // ISO date string
	pathHistory?: string[]; // Track path changes
	previousPath?: string; // Previous path for moved files
	lastLocationUpdate?: string; // ISO date string
	failureReason?: string; // For failed processing
	failureTimestamp?: string; // ISO date string
}

export interface UptimeStats {
	uptimePercentage: number;
	totalChecks: number;
	successfulChecks: number;
	failedChecks: number;
	lastSuccessfulCheck?: Date;
	lastFailedCheck?: Date;
	downtimeEvents: {
		start: Date;
		end?: Date;
		reason?: string;
	}[];
}

export interface SystemDocumentAttributes {
	id: string;
	documentId: string; // Unique identifier for the document (e.g., REG2024001)
	title: string;
	description?: string;
	documentType: string;
	fileReference: string;
	size: number;
	mimetype: string;
	status: SystemDocumentStatus;
	isRagEnabled: boolean;
	ragProcessingStatus?: 'pending' | 'processing' | 'completed' | 'failed';
	createdDate: Date;
	lastModifiedDate: Date;
	lastHealthCheck: Date;
	nextHealthCheck: Date;
	metadata: SystemDocumentMetadata;
	uptimeStats: UptimeStats;
	isSystemDocument: boolean;
	priority: number; // Higher number = higher priority
}

@Table({
	tableName: 'system_documents',
	timestamps: true,
	underscored: true,
	indexes: [
		// Unique constraint on documentId
		{
			unique: true,
			fields: ['document_id']
		},
		// Unique constraint on checksum to prevent duplicate files
		{
			unique: true,
			fields: [Sequelize.literal("(metadata->>'checksum')")],
			name: 'system_documents_checksum_unique',
			where: {
				is_system_document: true,
				// Only apply to system documents with checksums
			}
		},
		// Index for better query performance
		{
			fields: ['is_system_document', 'status']
		},
		{
			fields: ['last_health_check']
		},
		{
			fields: ['next_health_check']
		}
	]
})
export class SystemDocument extends Model<
	SystemDocumentAttributes,
	Omit<SystemDocumentAttributes, 'id' | 'createdDate' | 'lastModifiedDate'>
> {
	@Column({
		type: DataType.UUID,
		defaultValue: DataType.UUIDV4,
		primaryKey: true,
		field: 'id',
	})
	id!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		unique: {
			name: 'system_documents_document_id_unique',
			msg: 'Document ID must be unique'
		},
		validate: {
			notEmpty: {
				msg: 'Document ID cannot be empty'
			},
			len: {
				args: [3, 50],
				msg: 'Document ID must be between 3 and 50 characters'
			}
		},
		field: 'document_id',
	})
	documentId!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		validate: {
			notEmpty: {
				msg: 'Title cannot be empty'
			},
			len: {
				args: [1, 255],
				msg: 'Title must be between 1 and 255 characters'
			}
		},
		field: 'title',
	})
	title!: string;

	@Column({
		type: DataType.TEXT,
		allowNull: true,
		field: 'description',
	})
	description?: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		validate: {
			notEmpty: {
				msg: 'Document type cannot be empty'
			}
		},
		field: 'document_type',
	})
	documentType!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		validate: {
			notEmpty: {
				msg: 'File reference cannot be empty'
			}
		},
		field: 'file_reference',
	})
	fileReference!: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
		defaultValue: 0,
		validate: {
			min: {
				args: [0],
				msg: 'File size cannot be negative'
			}
		},
		field: 'size',
	})
	size!: number;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		validate: {
			notEmpty: {
				msg: 'MIME type cannot be empty'
			}
		},
		field: 'mimetype',
	})
	mimetype!: string;

	@Column({
		type: DataType.ENUM(
			'available',
			'under-construction',
			'maintenance',
			'deprecated',
			'offline',
		),
		allowNull: false,
		defaultValue: 'available',
		field: 'status',
	})
	status!: SystemDocumentStatus;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: false,
		defaultValue: true,
		field: 'is_rag_enabled',
	})
	isRagEnabled!: boolean;

	@Column({
		type: DataType.ENUM('pending', 'processing', 'completed', 'failed'),
		allowNull: true,
		field: 'rag_processing_status',
	})
	ragProcessingStatus?: 'pending' | 'processing' | 'completed' | 'failed';

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
		field: 'created_date',
	})
	createdDate!: Date;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
		field: 'last_modified_date',
	})
	lastModifiedDate!: Date;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
		field: 'last_health_check',
	})
	lastHealthCheck!: Date;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		field: 'next_health_check',
	})
	nextHealthCheck!: Date;

	@Column({
		type: DataType.JSONB,
		allowNull: false,
		defaultValue: {},
		validate: {
			isValidMetadata(value: SystemDocumentMetadata) {
				if (typeof value !== 'object' || value === null) {
					throw new Error('Metadata must be a valid object');
				}
				
				// Validate checksum format if present
				if (value.checksum && typeof value.checksum !== 'string') {
					throw new Error('Checksum must be a string');
				}
				
				// Validate tags if present
				if (value.tags && !Array.isArray(value.tags)) {
					throw new Error('Tags must be an array');
				}
			}
		}
	})
	metadata!: SystemDocumentMetadata;

	@Column({
		type: DataType.JSONB,
		allowNull: false,
		defaultValue: {
			uptimePercentage: 100,
			totalChecks: 0,
			successfulChecks: 0,
			failedChecks: 0,
			downtimeEvents: [],
		},
		validate: {
			isValidUptimeStats(value: UptimeStats) {
				if (typeof value !== 'object' || value === null) {
					throw new Error('Uptime stats must be a valid object');
				}
				
				if (typeof value.uptimePercentage !== 'number' || 
					value.uptimePercentage < 0 || value.uptimePercentage > 100) {
					throw new Error('Uptime percentage must be between 0 and 100');
				}
				
				if (typeof value.totalChecks !== 'number' || value.totalChecks < 0) {
					throw new Error('Total checks must be a non-negative number');
				}
			}
		}
	})
	uptimeStats!: UptimeStats;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: false,
		defaultValue: true,
		field: 'is_system_document',
	})
	isSystemDocument!: boolean;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
		defaultValue: 0,
		validate: {
			min: {
				args: [0],
				msg: 'Priority must be non-negative'
			},
			max: {
				args: [100],
				msg: 'Priority must not exceed 100'
			}
		},
		field: 'priority',
	})
	priority!: number;

	@BeforeUpdate
	static updateLastModifiedDate(instance: SystemDocument) {
		instance.lastModifiedDate = new Date();
	}

	@BeforeCreate
	static setInitialHealthCheck(instance: SystemDocument) {
		const now = new Date();
		instance.lastHealthCheck = now;
		instance.nextHealthCheck = new Date(now.getTime() + 60 * 60 * 1000); // 1 hour from now
	}

	@BeforeCreate
	@BeforeUpdate
	static validateUniqueConstraints(instance: SystemDocument) {
		// Additional validation can be added here if needed
		// The database constraints will handle the actual uniqueness enforcement
	}

	// Instance methods for status management
	public isAvailable(): boolean {
		return this.status === 'available';
	}

	public isHealthy(): boolean {
		const now = new Date();
		const timeSinceLastCheck =
			now.getTime() - this.lastHealthCheck.getTime();
		const maxAllowedGap = 2 * 60 * 60 * 1000; // 2 hours

		return (
			this.status === 'available' && timeSinceLastCheck < maxAllowedGap
		);
	}

	public getUptimePercentage(): number {
		return this.uptimeStats.uptimePercentage;
	}

	public getDaysSinceUpdate(): number {
		const now = new Date();
		const diffTime = Math.abs(
			now.getTime() - this.lastModifiedDate.getTime(),
		);
		return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
	}

	public getFormattedSize(): string {
		const bytes = this.size;
		if (bytes === 0) return '0 Bytes';

		const k = 1024;
		const sizes = ['Bytes', 'KB', 'MB', 'GB'];
		const i = Math.floor(Math.log(bytes) / Math.log(k));

		return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
	}

	/**
	 * Check if this document has the same content as another file
	 */
	public hasSameContentAs(checksum: string): boolean {
		return this.metadata.checksum === checksum;
	}

	/**
	 * Get a summary of the document's health status
	 */
	public getHealthSummary(): {
		isHealthy: boolean;
		issues: string[];
		lastCheck: Date;
		uptime: number;
	} {
		const issues: string[] = [];
		
		if (!this.isHealthy()) {
			issues.push('Document is not currently healthy');
		}
		
		if (this.status === 'offline') {
			issues.push('Document is offline');
		}
		
		if (this.getDaysSinceUpdate() > 365) {
			issues.push('Document is over 1 year old');
		}
		
		if (this.uptimeStats.uptimePercentage < 95) {
			issues.push(`Low uptime: ${this.uptimeStats.uptimePercentage.toFixed(1)}%`);
		}

		return {
			isHealthy: this.isHealthy(),
			issues,
			lastCheck: this.lastHealthCheck,
			uptime: this.uptimeStats.uptimePercentage
		};
	}

	/**
	 * Static method to find potential duplicates
	 */
	public static async findPotentialDuplicates(): Promise<{
		byTitle: Map<string, SystemDocument[]>;
		byChecksum: Map<string, SystemDocument[]>;
		byContent: SystemDocument[][];
	}> {
		const allDocs = await this.findAll({
			where: { isSystemDocument: true }
		});

		const byTitle = new Map<string, SystemDocument[]>();
		const byChecksum = new Map<string, SystemDocument[]>();

		for (const doc of allDocs) {
			// Group by title
			const titleKey = doc.title.toLowerCase().trim();
			if (!byTitle.has(titleKey)) {
				byTitle.set(titleKey, []);
			}
			byTitle.get(titleKey)!.push(doc);

			// Group by checksum
			if (doc.metadata.checksum) {
				if (!byChecksum.has(doc.metadata.checksum)) {
					byChecksum.set(doc.metadata.checksum, []);
				}
				byChecksum.get(doc.metadata.checksum)!.push(doc);
			}
		}

		// Filter out groups with only one document
		for (const [key, docs] of byTitle.entries()) {
			if (docs.length <= 1) {
				byTitle.delete(key);
			}
		}

		for (const [key, docs] of byChecksum.entries()) {
			if (docs.length <= 1) {
				byChecksum.delete(key);
			}
		}

		// Find content duplicates (same checksum)
		const byContent = Array.from(byChecksum.values()).filter(docs => docs.length > 1);

		return { byTitle, byChecksum, byContent };
	}

	/**
	 * Static method to clean up duplicates safely
	 */
	public static async cleanupDuplicates(dryRun: boolean = true): Promise<{
		duplicatesFound: number;
		duplicatesRemoved: number;
		errors: string[];
		details: {
			kept: string;
			removed: string[];
			reason: string;
		}[];
	}> {
		const result = {
			duplicatesFound: 0,
			duplicatesRemoved: 0,
			errors: [] as string[],
			details: [] as {
				kept: string;
				removed: string[];
				reason: string;
			}[]
		};

		try {
			const duplicates = await this.findPotentialDuplicates();
			
			// Process content duplicates (same checksum) - these are definitely duplicates
			for (const docs of duplicates.byContent) {
				result.duplicatesFound += docs.length - 1;
				
				// Sort by creation date (keep the oldest)
				docs.sort((a, b) => a.createdDate.getTime() - b.createdDate.getTime());
				
				const toKeep = docs[0];
				const toRemove = docs.slice(1);
				
				if (!dryRun) {
					for (const doc of toRemove) {
						try {
							await doc.destroy();
							result.duplicatesRemoved++;
						} catch (error) {
							result.errors.push(`Error removing ${doc.documentId}: ${error}`);
						}
					}
				} else {
					result.duplicatesRemoved += toRemove.length;
				}
				
				result.details.push({
					kept: toKeep.documentId,
					removed: toRemove.map(d => d.documentId),
					reason: 'Identical content (same checksum)'
				});
			}

			return result;

		} catch (error) {
			result.errors.push(`Cleanup failed: ${error}`);
			return result;
		}
	}
}

export default SystemDocument;