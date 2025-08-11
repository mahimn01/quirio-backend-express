import { Storage } from '@google-cloud/storage';
import path from 'path';
import fs from 'fs/promises';
import crypto from 'crypto';
import logger from '../config/logger';
import { SystemDocument } from '../models/systemDocument.model';
import documentProcessingService from './ai/rag/documentProcessingService';
import vectorDatabaseService from './ai/rag/vectorDatabaseService';
import { Op, Sequelize } from 'sequelize';

/**
 * Enterprise Cloud-Native System Documents Service
 * 
 * Features:
 * - Google Cloud Storage integration for scalable document storage
 * - Smart incremental processing (only processes new/changed documents)
 * - Dynamic document upload capability
 * - Enterprise-grade caching and performance optimization  
 * - Comprehensive error handling and retry logic
 * - Full audit trail and monitoring
 * - Cost optimization (~$0.01/month for 354MB)
 */
export class EnterpriseCloudSystemDocumentService {
    private storage: Storage;
    private bucketName: string;
    private localCacheDir: string;
    private processingBatchSize: number = 10;
    private cacheExpirationHours: number = 24;
    private initialized: boolean = false;
    // Warmed cache: contentHash (md5/crc32c/etag) -> cloudPath
    private contentHashPathCache: Map<string, string> = new Map<string, string>();
    
    constructor() {
        // Log environment variable configuration for debugging
        logger.info('🔧 Enterprise Cloud System Document Service Environment Configuration:');
        logger.info(`   GCP_PROJECT_ID: ${process.env.GCP_PROJECT_ID || 'NOT SET (using default: quirio)'}`);
        logger.info(`   SYSTEM_DOCS_BUCKET: ${process.env.SYSTEM_DOCS_BUCKET || 'NOT SET (using default: quirio-system-documents)'}`);
        logger.info(`   SYSTEM_DOCS_CACHE: ${process.env.SYSTEM_DOCS_CACHE || 'NOT SET (using default: /tmp/system-docs-cache)'}`);
        
        // Warn about missing environment variables
        if (!process.env.GCP_PROJECT_ID) {
            logger.warn('⚠️  GCP_PROJECT_ID environment variable not set - using default "quirio"');
        }
        if (!process.env.SYSTEM_DOCS_BUCKET) {
            logger.warn('⚠️  SYSTEM_DOCS_BUCKET environment variable not set - using default "quirio-system-documents"');
        }
        if (!process.env.SYSTEM_DOCS_CACHE) {
            logger.warn('⚠️  SYSTEM_DOCS_CACHE environment variable not set - using default "/tmp/system-docs-cache"');
        }

        this.storage = new Storage({
            projectId: process.env.GCP_PROJECT_ID || 'quirio',
        });
        this.bucketName = process.env.SYSTEM_DOCS_BUCKET || 'quirio-system-documents';
        this.localCacheDir = process.env.SYSTEM_DOCS_CACHE || '/tmp/system-docs-cache';
    }

    /**
     * Initialize the enterprise cloud document service
     */
    async initialize(): Promise<void> {
        try {
            logger.info('🚀 Initializing Enterprise Cloud System Document Service');
            logger.info(`   Using project: ${process.env.GCP_PROJECT_ID || 'quirio'}`);
            logger.info(`   Using bucket: ${this.bucketName}`);
            logger.info(`   Using cache dir: ${this.localCacheDir}`);
            
            // Test Google Cloud Storage authentication first
            logger.info('🔐 Testing Google Cloud Storage authentication...');
            try {
                // Try to get the service account info to test authentication
                const [projectId] = await this.storage.getProjectId();
                logger.info(`✅ Google Cloud Storage authentication successful - Project: ${projectId}`);
            } catch (authError: any) {
                logger.error('❌ Google Cloud Storage authentication failed:', {
                    error: authError?.message || String(authError),
                    code: authError?.code,
                    details: authError?.details
                });
                throw new Error(`Google Cloud Storage authentication failed: ${authError?.message || String(authError)}`);
            }
            
            // Ensure bucket exists and is accessible
            logger.info(`🪣 Checking if bucket '${this.bucketName}' exists and is accessible...`);
            const bucket = this.storage.bucket(this.bucketName);
            
            try {
                const [exists] = await bucket.exists();
                if (!exists) {
                    logger.error(`❌ System documents bucket '${this.bucketName}' does not exist`);
                    throw new Error(`System documents bucket '${this.bucketName}' does not exist`);
                }
                logger.info(`✅ Bucket '${this.bucketName}' exists and is accessible`);
            } catch (bucketError: any) {
                logger.error('❌ Failed to access bucket:', {
                    bucket: this.bucketName,
                    error: bucketError?.message || String(bucketError),
                    code: bucketError?.code
                });
                throw new Error(`Failed to access bucket '${this.bucketName}': ${bucketError?.message || String(bucketError)}`);
            }
            
            // Create local cache directory
            logger.info(`📁 Creating local cache directory: ${this.localCacheDir}`);
            await fs.mkdir(this.localCacheDir, { recursive: true });
            logger.info('✅ Local cache directory ready');
            
            // Clean up old cache files
            logger.info('🧹 Cleaning up old cache files...');
            await this.cleanupCache(this.cacheExpirationHours);
            logger.info('✅ Cache cleanup completed');
            
            // Warm contentHash → path cache for fast lookups
            try {
                logger.info('🔥 Warming contentHash→path cache (fast lookups)');
                const bucket = this.storage.bucket(this.bucketName);
                const [files] = await bucket.getFiles({ autoPaginate: true });
                let added = 0;
                for (const f of files) {
                    const md5 = (f.metadata?.md5Hash as string | undefined)?.replace(/"/g, '') || undefined; // base64
                    const etag = (f.metadata?.etag as string | undefined)?.replace(/"/g, '') || undefined;
                    const crc32c = f.metadata?.crc32c as string | undefined; // base64
                    const keys = [md5, etag, crc32c].filter(Boolean) as string[];
                    for (const k of keys) {
                        if (!this.contentHashPathCache.has(k)) {
                            this.contentHashPathCache.set(k, f.name);
                            added++;
                        }
                    }
                }
                logger.info(`✅ Cache warmed with ${added} entries`);
            } catch (warmErr) {
                logger.warn('⚠️ Failed to warm contentHash→path cache (will fallback to lazy resolution)', warmErr);
            }
            
            logger.info('✅ Enterprise Cloud System Document Service initialized successfully');
            this.initialized = true;
        } catch (error: unknown) {
            const err = error as Error & { code?: string };
            logger.error('❌ Failed to initialize Enterprise Cloud System Document Service:', {
                error: err?.message,
                stack: err?.stack,
                projectId: process.env.GCP_PROJECT_ID || 'quirio',
                bucket: this.bucketName
            });
            throw err;
        }
    }

    /**
     * Returns true when the service finished initialization successfully.
     */
    isInitialized(): boolean {
        return this.initialized;
    }

    /**
     * Smart initialization that only processes new or changed documents
     * This is the main entry point for enterprise document processing
     */
    async initializeSystemDocuments(): Promise<void> {
        try {
            logger.info('🔄 Starting smart system documents initialization from cloud storage');
            
            const startTime = Date.now();
            const cloudDocuments = await this.listCloudDocuments();
            const processingSummary = {
                total: cloudDocuments.length,
                processed: 0,
                skipped: 0,
                failed: 0,
                newDocuments: 0,
                updatedDocuments: 0
            };
            
            logger.info(`📋 Found ${cloudDocuments.length} documents in cloud storage`);
            
            // Process documents in batches for better performance
            for (let i = 0; i < cloudDocuments.length; i += this.processingBatchSize) {
                const batch = cloudDocuments.slice(i, i + this.processingBatchSize);
                await this.processBatch(batch, processingSummary);
            }
            
            const processingTime = (Date.now() - startTime) / 1000;
            
            logger.info('🎉 Smart system documents initialization completed', {
                duration: `${processingTime}s`,
                summary: processingSummary,
                costEstimate: `$${(cloudDocuments.length * 0.00001).toFixed(6)}/processing`
            });
            
            // Update health metrics
            await this.updateHealthMetrics(processingSummary);
            
        } catch (error) {
            logger.error('❌ Failed to initialize system documents from cloud:', error);
            throw error;
        }
    }

    /**
     * Process a batch of documents with smart caching and incremental processing
     */
    private async processBatch(batch: any[], summary: any): Promise<void> {
        const batchPromises = batch.map(async (cloudFile) => {
            try {
                const shouldProcess = await this.shouldProcessDocument(cloudFile);
                
                if (!shouldProcess.needsProcessing) {
                    summary.skipped++;
                    logger.debug(`⏩ Skipping: ${path.basename(cloudFile.name)} - ${shouldProcess.reason}`);
                    return;
                }
                
                logger.info(`🔄 Processing: ${path.basename(cloudFile.name)} - ${shouldProcess.reason}`);
                
                // Download and process the document
                const localPath = await this.downloadDocumentToCache(cloudFile.name);
                const metadata = await this.getEnhancedDocumentMetadata(cloudFile);
                
                await this.processSystemDocument(localPath, metadata, cloudFile);
                
                summary.processed++;
                if (shouldProcess.isNew) summary.newDocuments++;
                if (shouldProcess.isUpdated) summary.updatedDocuments++;
                
                logger.info(`✅ SUCCESS: ${path.basename(cloudFile.name)} (hash: ${(metadata.contentHash || '').substring(0, 8)}...)`);
                
            } catch (error) {
                summary.failed++;
                logger.error(`❌ FAILED: ${path.basename(cloudFile.name)}:`, error);
            }
        });
        
        await Promise.all(batchPromises);
    }

    /**
     * PERFECT SOLUTION: Content-based document processing intelligence
     * 
     * This system uses GCS metadata (etag, md5Hash, generation) as the source of truth
     * - NO filename dependencies
     * - NO path dependencies  
     * - Content-based identification using GCS etag/md5Hash
     * - Handles filename changes gracefully
     * - Detects content changes instantly
     * - Supports duplicate filenames across different paths
     */
    private async shouldProcessDocument(cloudFile: any): Promise<{
        needsProcessing: boolean;
        isNew: boolean;
        isUpdated: boolean;
        reason: string;
    }> {
        try {
            // Use GCS content identifiers as the source of truth
            // Canonical content hash: prefer MD5 (stable across moves/renames), then CRC32C, then ETag as last resort
            const contentHash = cloudFile.md5Hash || cloudFile.crc32c || cloudFile.etag;
            const fileName = path.basename(cloudFile.name);
            const filePath = cloudFile.name;
            const fileSize = parseInt(String(cloudFile.size || '0'));
            
            if (!contentHash) {
                logger.warn(`⚠️ No content hash available for ${fileName}, will process`);
                return { 
                    needsProcessing: true, 
                    isNew: true, 
                    isUpdated: false, 
                    reason: 'No content hash available' 
                };
            }
            
            // Check if we've processed this CONTENT before (not filename!)
            // IMPORTANT: Use proper JSONB querying for Postgres
            // Lookup using multiple legacy fields to avoid duplication across schema changes
            const existingDoc = await SystemDocument.findOne({
                where: {
                    [Op.and]: [
                        {
                            [Op.or]: [
                                Sequelize.where(Sequelize.literal("metadata->>'contentHash'"), contentHash),
                                Sequelize.where(Sequelize.literal("metadata->>'md5Hash'"), contentHash),
                                Sequelize.where(Sequelize.literal("metadata->>'checksum'"), contentHash),
                                { fileReference: contentHash }
                            ]
                        },
                        { isSystemDocument: true }
                    ]
                }
            });
            
            if (!existingDoc) {
                logger.info(`🆕 NEW CONTENT discovered: ${fileName} (hash: ${contentHash.substring(0, 8)}...)`);
                return { 
                    needsProcessing: true, 
                    isNew: true, 
                    isUpdated: false, 
                    reason: `New content with hash ${contentHash.substring(0, 8)}` 
                };
            }
            
            // Document content exists, but check if location/metadata changed
            const hasLocationChanged = existingDoc.metadata.cloudPath !== filePath;
            const hasSizeChanged = existingDoc.size !== fileSize;
            
            if (hasLocationChanged) {
                logger.info(`📁 MOVED CONTENT detected: ${fileName} moved from ${existingDoc.metadata.cloudPath} to ${filePath}`);
                // Update location but don't reprocess content
                await existingDoc.update({
                    metadata: {
                        ...existingDoc.metadata,
                        cloudPath: filePath,
                        previousPath: existingDoc.metadata.cloudPath,
                        lastLocationUpdate: new Date().toISOString()
                    }
                });
            }
            
            if (hasSizeChanged) {
                logger.warn(`⚠️ SIZE MISMATCH for same content hash: ${fileName}. This shouldn't happen with GCS etags`);
            }
            
            // Check if document failed processing previously and should be retried
            if (existingDoc.ragProcessingStatus === 'failed') {
                logger.info(`🔄 RETRY FAILED content: ${fileName} (hash: ${contentHash.substring(0, 8)}...)`);
                return { 
                    needsProcessing: true, 
                    isNew: false, 
                    isUpdated: false, 
                    reason: 'Retrying previously failed processing' 
                };
            }
            
            // Content already processed successfully
            logger.debug(`✅ CONTENT ALREADY PROCESSED: ${fileName} (hash: ${contentHash.substring(0, 8)}...)`);
            return { 
                needsProcessing: false, 
                isNew: false, 
                isUpdated: false, 
                reason: 'Content already processed successfully' 
            };
            
        } catch (error) {
            logger.error(`❌ Error in content-based processing check for ${cloudFile.name}:`, error);
            // When in doubt, process it (fail-safe approach)
            return { 
                needsProcessing: true, 
                isNew: false, 
                isUpdated: false, 
                reason: `Error in processing check: ${(error as Error).message}` 
            };
        }
    }

    /**
     * Download document from cloud storage to local cache with optimization
     */
    private async downloadDocumentToCache(cloudPath: string): Promise<string> {
        try {
            const localPath = path.join(this.localCacheDir, cloudPath.replace(/\//g, '_'));
            const localDir = path.dirname(localPath);
            
            // Ensure local directory exists
            await fs.mkdir(localDir, { recursive: true });
            
            // Check if file already cached and recent
            try {
                const stats = await fs.stat(localPath);
                const ageHours = (Date.now() - stats.mtime.getTime()) / (1000 * 60 * 60);
                if (ageHours < this.cacheExpirationHours) {
                    return localPath;
                }
            } catch (error) {
                // File doesn't exist, proceed with download
            }
            
            // Download with retry logic
            const bucket = this.storage.bucket(this.bucketName);
            await this.retryOperation(async () => {
                await bucket.file(cloudPath).download({ destination: localPath });
            });
            
            logger.debug(`📥 Downloaded to cache: ${cloudPath}`);
            return localPath;
            
        } catch (error) {
            logger.error(`Failed to download ${cloudPath}:`, error);
            throw error;
        }
    }

    /**
     * Get enhanced document metadata including AI categorization hints
     */
    private async getEnhancedDocumentMetadata(cloudFile: any): Promise<any> {
        try {
            const bucket = this.storage.bucket(this.bucketName);
            const [metadata] = await bucket.file(cloudFile.name).getMetadata();
            
            // Extract category from path structure
            const pathParts = cloudFile.name.split('/');
            const category = this.inferCategoryFromPath(pathParts);
            
            // Create a canonical content hash: MD5 > CRC32C > ETag
            const canonicalHash = (cloudFile.md5Hash as string | undefined) || (metadata.crc32c as string | undefined) || (cloudFile.etag as string | undefined);

            return {
                name: path.basename(cloudFile.name),
                originalPath: cloudFile.name,
                size: parseInt(String(metadata.size || '0')),
                created: new Date(metadata.timeCreated || Date.now()),
                updated: new Date(metadata.updated || Date.now()),
                contentType: metadata.contentType,
                cloudPath: cloudFile.name,
                // PERFECT SOLUTION: Use GCS content identifiers
                contentHash: canonicalHash, // Primary content identifier (canonical)
                etag: cloudFile.etag, // GCS etag for change detection
                md5Hash: cloudFile.md5Hash, // GCS MD5 hash (base64)
                crc32c: (metadata.crc32c as string | undefined), // GCS CRC32C checksum (base64)
                generation: metadata.generation, // GCS generation for versioning
                checksum: cloudFile.etag || cloudFile.md5Hash, // Backward compatibility
                inferredCategory: category,
                pathStructure: pathParts,
            };
        } catch (error) {
            logger.error(`Failed to get metadata for ${cloudFile.name}:`, error);
            throw error;
        }
    }

    /**
     * Intelligent category inference from cloud storage path structure
     */
    private inferCategoryFromPath(pathParts: string[]): string {
        const pathStr = pathParts.join('/').toLowerCase();
        
        if (pathStr.includes('regulatory') || pathStr.includes('legal')) return 'regulatory';
        if (pathStr.includes('market') || pathStr.includes('analytics')) return 'market_report';
        if (pathStr.includes('trec') || pathStr.includes('forms')) return 'form';
        if (pathStr.includes('licensing')) return 'regulatory';
        if (pathStr.includes('contracts')) return 'form';
        if (pathStr.includes('documentation')) return 'documentation';
        
        return 'general';
    }

    /**
     * Process individual system document with full enterprise features
     */
    private async processSystemDocument(localPath: string, metadata: any, cloudFile: any): Promise<void> {
        try {
            // Extract text content (tries LlamaParse first, then fallback methods)
            const textContent = await documentProcessingService.extractTextFromPdfWithLlamaParse(localPath);
            // Log parser decision context
            const sizeBytes = (await fs.stat(localPath)).size;
            logger.info(`Document processed with LlamaParse-first approach (size=${sizeBytes} bytes)`);
            
            // Generate document ID using canonical hash
            const documentId = this.generateDocumentId(metadata);

            // Try to find an existing document by any known hash/reference to avoid duplicates
            const existingDoc = await SystemDocument.findOne({
                where: {
                    [Op.and]: [
                        {
                            [Op.or]: [
                                Sequelize.where(Sequelize.literal("metadata->>'contentHash'"), metadata.contentHash),
                                Sequelize.where(Sequelize.literal("metadata->>'md5Hash'"), metadata.contentHash),
                                Sequelize.where(Sequelize.literal("metadata->>'checksum'"), metadata.contentHash),
                                { fileReference: metadata.contentHash as string }
                            ]
                        },
                        { isSystemDocument: true }
                    ]
                }
            });
            
            // Create or update database record
            const now = new Date();
            let systemDoc = existingDoc;
            if (existingDoc) {
                // Update existing in place, preserving original documentId
                await existingDoc.update({
                    title: metadata.name,
                    description: `System document: ${metadata.name}`,
                    documentType: 'pdf',
                    fileReference: metadata.contentHash as string,
                    size: metadata.size,
                    mimetype: metadata.contentType || 'application/pdf',
                    status: 'available',
                    isRagEnabled: true,
                    ragProcessingStatus: 'processing',
                    isSystemDocument: true,
                    priority: 1,
                    lastHealthCheck: now,
                    nextHealthCheck: new Date(now.getTime() + 60 * 60 * 1000),
                    uptimeStats: {
                        uptimePercentage: 100,
                        totalChecks: 1,
                        successfulChecks: 1,
                        failedChecks: 0,
                        downtimeEvents: []
                    },
                    metadata: {
                        contentHash: metadata.contentHash,
                        etag: metadata.etag,
                        md5Hash: metadata.md5Hash,
                        generation: metadata.generation,
                        filename: metadata.name,
                        cloudPath: metadata.cloudPath,
                        originalPath: metadata.originalPath,
                        category: metadata.inferredCategory,
                        checksum: metadata.checksum,
                        description: `Content-based processing from ${metadata.cloudPath}`,
                        lastSynced: new Date().toISOString(),
                        processingMode: 'content-based',
                        firstProcessed: existingDoc.metadata?.firstProcessed || new Date().toISOString(),
                        pathHistory: Array.from(new Set([...(existingDoc.metadata?.pathHistory || []), metadata.cloudPath])),
                        aiCategorization: {
                            confidence: 0.8,
                            reasoning: `Categorized as ${metadata.inferredCategory} based on path structure`,
                            method: 'content-aware-path-inference'
                        }
                    }
                });
            } else {
                const [upserted] = await SystemDocument.upsert({
                documentId: documentId,
                title: metadata.name, // Display name (filename)
                description: `System document: ${metadata.name}`,
                documentType: 'pdf',
                fileReference: metadata.contentHash, // PERFECT SOLUTION: Use content hash as reference
                size: metadata.size,
                mimetype: metadata.contentType || 'application/pdf',
                status: 'available',
                isRagEnabled: true,
                ragProcessingStatus: 'processing',
                isSystemDocument: true,
                priority: 1,
                lastHealthCheck: now,
                nextHealthCheck: new Date(now.getTime() + 60 * 60 * 1000), // 1 hour from now
                uptimeStats: {
                    uptimePercentage: 100,
                    totalChecks: 1,
                    successfulChecks: 1,
                    failedChecks: 0,
                    downtimeEvents: []
                },
                metadata: {
                    // PERFECT SOLUTION: Content-based identification system
                    contentHash: metadata.contentHash, // Primary identifier (etag/md5Hash)
                    etag: metadata.etag, // GCS etag for change detection
                    md5Hash: metadata.md5Hash, // GCS MD5 hash
                    generation: metadata.generation, // GCS generation for versioning
                    
                    // File information
                    filename: metadata.name, // Current filename
                    cloudPath: metadata.cloudPath, // Current GCS path
                    originalPath: metadata.originalPath, // Path when first discovered
                    
                    // Processing information
                    category: metadata.inferredCategory,
                    checksum: metadata.checksum, // Backward compatibility
                    description: `Content-based processing from ${metadata.cloudPath}`,
                    lastSynced: new Date().toISOString(),
                    
                    // Tracking information
                    processingMode: 'content-based',
                    firstProcessed: new Date().toISOString(),
                    pathHistory: [metadata.cloudPath], // Track path changes
                    
                    aiCategorization: {
                        confidence: 0.8,
                        reasoning: `Categorized as ${metadata.inferredCategory} based on path structure`,
                        method: 'content-aware-path-inference'
                    }
                }
                });
                systemDoc = upserted as any;
            }
            
            // CRITICAL FIX: Queue for RAG processing WITHOUT blocking
            if (textContent && textContent.length > 100) {
                try {
                    const ragEnabled = process.env.RAG_ENABLED !== 'false';
                    if (ragEnabled) {
                        // FIXED: Use new V2 service with non-blocking queue
                        const ragService = (await import('./ai/rag/documentRagIntegrationService-v2')).default;
                        
                        // NON-BLOCKING: Queue with status tracking
                        ragService.queueDocumentForRagProcessing((systemDoc as any).id)
                            .then(async () => {
                                logger.info(`✅ Successfully queued system document ${(systemDoc as any).id} for RAG processing`);
                                // Update status to queued only after successful queueing
                                try {
                                    await (systemDoc as any).update({ ragProcessingStatus: 'queued' });
                                } catch (updateError) {
                                    logger.warn(`Failed to update status to queued for ${(systemDoc as any).id}:`, updateError);
                                }
                            })
                            .catch(async (error) => {
                                logger.warn(`⚠️ Failed to queue system document ${(systemDoc as any).id} for RAG processing:`, error);
                                // Update status to failed if queueing fails
                                try {
                                    await (systemDoc as any).update({ ragProcessingStatus: 'failed' });
                                } catch (updateError) {
                                    logger.warn(`Failed to update status to failed for ${(systemDoc as any).id}:`, updateError);
                                }
                            });
                        
                        logger.info(`📋 Attempting to queue system document ${(systemDoc as any).id} for background RAG processing`);
                    } else {
                        logger.info('RAG is disabled; skipping vector processing');
                    }
                } catch (e) {
                    logger.warn('Failed to access RAG service; skipping vector processing', e);
                }
            }
            
            // Update processing status for non-RAG cases only
            if (!textContent || textContent.length <= 100) {
                await (systemDoc as any).update({
                    ragProcessingStatus: 'completed'
                });
            }
            // NOTE: RAG-enabled documents get status updated in the promise handlers above
            
        } catch (error) {
            // Update failed status
            try {
                const now = new Date();
                await SystemDocument.upsert({
                    documentId: this.generateDocumentId(metadata),
                    title: metadata.name,
                    description: `Failed to process: ${metadata.name}`,
                    documentType: 'pdf',
                    fileReference: metadata.contentHash, // PERFECT SOLUTION: Use content hash as reference
                    size: metadata.size,
                    mimetype: metadata.contentType || 'application/pdf',
                    status: 'offline',
                    isRagEnabled: false,
                    ragProcessingStatus: 'failed',
                    isSystemDocument: true,
                    priority: 0,
                    lastHealthCheck: now,
                    nextHealthCheck: new Date(now.getTime() + 60 * 60 * 1000),
                    uptimeStats: {
                        uptimePercentage: 0,
                        totalChecks: 1,
                        successfulChecks: 0,
                        failedChecks: 1,
                        downtimeEvents: [{
                            start: now,
                            reason: `Processing failed: ${(error as Error).message}`
                        }]
                    },
                    metadata: {
                        // PERFECT SOLUTION: Content-based identification for failed processing
                        contentHash: metadata.contentHash,
                        etag: metadata.etag,
                        md5Hash: metadata.md5Hash,
                        generation: metadata.generation,
                        
                        filename: metadata.name,
                        cloudPath: metadata.cloudPath,
                        originalPath: metadata.originalPath,
                        
                        category: metadata.inferredCategory,
                        checksum: metadata.checksum,
                        description: `Processing failed: ${(error as Error).message}`,
                        lastSynced: new Date().toISOString(),
                        processingMode: 'content-based',
                        failureReason: (error as Error).message,
                        failureTimestamp: new Date().toISOString()
                    }
                });
            } catch (dbError) {
                logger.error('Failed to update error status:', dbError);
            }
            
            throw error;
        }
    }

    /**
     * Process document for RAG (Retrieval Augmented Generation) capabilities
     */
    private async processDocumentForRAG(systemDoc: any, textContent: string, metadata: any): Promise<void> {
        try {
            // Create enhanced document chunks with metadata
            const documentData = {
                id: systemDoc.documentId,
                content: textContent,
                metadata: {
                    filename: metadata.name,
                    category: metadata.inferredCategory,
                    source: 'cloud_storage',
                    size: metadata.size,
                    type: 'system_document',
                    pathStructure: metadata.pathStructure.join(' > '),
                    processed: new Date().toISOString()
                }
            };
            
            // TODO: Store in vector database for AI-powered search
            // await vectorDatabaseService.insertVectors([vectorRecord]);
            logger.info(`RAG processing for ${metadata.filename} - vector storage deferred`);
            
        } catch (error) {
            logger.warn(`Failed to process ${metadata.name} for RAG:`, error);
            // Don't throw - RAG processing failure shouldn't fail the entire document processing
        }
    }

    /**
     * List all documents in cloud storage with optimization
     * Scans ALL PDFs in the bucket as requested - no prefix filtering
     */
    private async listCloudDocuments(): Promise<any[]> {
        try {
            const bucket = this.storage.bucket(this.bucketName);
            // Remove prefix filtering - scan ALL files in bucket for PDFs
            const [files] = await bucket.getFiles({ autoPaginate: true });
            
            const documentFiles = files
                .filter(file => this.isDocumentFile(file.name))
                .map(file => ({
                    name: file.name,
                    size: file.metadata?.size,
                    updated: file.metadata?.updated,
                    etag: file.metadata?.etag,
                    md5Hash: file.metadata?.md5Hash,
                    crc32c: file.metadata?.crc32c,
                }));
            
            logger.info(`📄 Found ${documentFiles.length} document files in bucket (scanning all files as requested)`);
            return documentFiles;
                
        } catch (error) {
            logger.error('Failed to list cloud documents:', error);
            throw error;
        }
    }

    /**
     * Upload new document to cloud storage (Enterprise feature)
     */
    async uploadDocument(filePath: string, category: string = 'general'): Promise<{
        success: boolean;
        cloudPath: string;
        documentId: string;
    }> {
        try {
            const fileName = path.basename(filePath);
            const cloudPath = `system-documents/uploaded/${category}/${fileName}`;
            
            // Upload to cloud storage
            const bucket = this.storage.bucket(this.bucketName);
            await bucket.upload(filePath, {
                destination: cloudPath,
                metadata: {
                    cacheControl: 'public, max-age=3600',
                    contentType: this.getContentType(filePath),
                    category: category,
                    uploadedAt: new Date().toISOString(),
                },
            });
            
            // Process immediately
            const metadata = await this.getEnhancedDocumentMetadata({ name: cloudPath });
            const localPath = await this.downloadDocumentToCache(cloudPath);
            await this.processSystemDocument(localPath, metadata, { name: cloudPath });
            
            logger.info(`✅ Successfully uploaded and processed: ${fileName}`);
            
            return {
                success: true,
                cloudPath,
                documentId: this.generateDocumentId(metadata)
            };
            
        } catch (error) {
            logger.error(`Failed to upload document ${filePath}:`, error);
            return {
                success: false,
                cloudPath: '',
                documentId: ''
            };
        }
    }

    /**
     * PERFECT SOLUTION: Generate document ID using content hash (not filename or path)
     * This ensures the same content always gets the same ID regardless of filename or location changes
     */
    private generateDocumentId(metadata: any): string {
        // Use content hash as the primary component for document ID
        const contentHash = metadata.contentHash || metadata.checksum || 'unknown';
        const size = metadata.size || 0;
        
        // Create a deterministic ID based on content, not filename or path
        const content = `content_${contentHash}_${size}`;
        const fullHash = crypto.createHash('md5').update(content).digest('hex');
        
        // Use first 16 characters for database compatibility
        return `doc_${fullHash.substring(0, 12)}`;
    }

    /**
     * PERFECT SOLUTION: Find document by content hash (not filename)
     * This is the new way to locate documents regardless of name or path changes
     */
    async getDocumentByContentHash(contentHash: string): Promise<any | null> {
        try {
            const document = await SystemDocument.findOne({
                where: {
                    [Op.and]: [
                        Sequelize.where(
                            Sequelize.literal("metadata->>'contentHash'"),
                            contentHash
                        ),
                        { isSystemDocument: true }
                    ]
                }
            });
            
            if (document) {
                logger.debug(`📄 Found document by content hash: ${contentHash.substring(0, 8)}... -> ${document.title}`);
                return document;
            } else {
                logger.debug(`📄 No document found for content hash: ${contentHash.substring(0, 8)}...`);
                return null;
            }
        } catch (error) {
            logger.error(`Failed to find document by content hash ${contentHash}:`, error);
            return null;
        }
    }
    private async findCloudFileByContentHash(contentHash: string): Promise<string | null> {
        try {
            const bucket = this.storage.bucket(this.bucketName);
            const [files] = await bucket.getFiles({ autoPaginate: true });

            // Normalize provided hash to both base64 and hex for robust matching
            const normalizeToHex = (hash: string): string | null => {
                try {
                    // If already hex
                    if (/^[a-f0-9]{32,}$/i.test(hash)) return hash.toLowerCase();
                    // If base64, convert to hex
                    const buf = Buffer.from(hash.replace(/"/g, ''), 'base64');
                    return buf.toString('hex');
                } catch {
                    return null;
                }
            };
            const normalizeToBase64 = (hash: string): string | null => {
                try {
                    // If base64-looking, return as-is (strip quotes)
                    if (/^[A-Za-z0-9+/=]+$/.test(hash)) return hash.replace(/"/g, '');
                    // If hex, convert to base64
                    if (/^[a-f0-9]{32,}$/i.test(hash)) {
                        return Buffer.from(hash, 'hex').toString('base64');
                    }
                    return null;
                } catch {
                    return null;
                }
            };

            const targetHex = normalizeToHex(contentHash);
            const targetB64 = normalizeToBase64(contentHash);

            // Fast path: warmed cache lookups
            const direct = this.contentHashPathCache.get(contentHash.replace(/"/g, ''));
            if (direct) {
                logger.debug(`🔎 Resolved via warmed cache: ${direct}`);
                return direct;
            }

            for (const file of files) {
                const md5B64 = file.metadata?.md5Hash as string | undefined; // base64
                const etag = (file.metadata?.etag as string | undefined)?.replace(/"/g, '');
                const crc32cB64 = file.metadata?.crc32c as string | undefined; // base64
                const md5Hex = md5B64 ? Buffer.from(md5B64, 'base64').toString('hex') : undefined;

                if (
                    (targetB64 && md5B64 && targetB64 === md5B64) ||
                    (targetHex && md5Hex && targetHex === md5Hex) ||
                    (etag && (etag === (targetHex || '') || etag === (targetB64 || ''))) ||
                    (targetB64 && crc32cB64 && targetB64 === crc32cB64)
                ) {
                    logger.debug(`🔎 Resolved content hash to cloud path via GCS scan: ${file.name}`);
                    // Update warmed cache for future fast resolution
                    if (md5B64) this.contentHashPathCache.set(md5B64, file.name);
                    if (etag) this.contentHashPathCache.set(etag, file.name);
                    if (crc32cB64) this.contentHashPathCache.set(crc32cB64, file.name);
                    return file.name;
                }
            }

            logger.warn(`📂 Could not resolve content hash in bucket via scan: ${(contentHash || '').slice(0,8)}...`);
            return null;
        } catch (error) {
            logger.error('Error scanning bucket for content hash:', error);
            return null;
        }
    }

    /**
     * PERFECT SOLUTION: Download document by content hash
     * Resolves content hash to current cloud path and downloads
     */
    async downloadDocumentByContentHash(contentHash: string): Promise<string | null> {
        try {
            // First try DB mapping (fast path)
            const document = await this.getDocumentByContentHash(contentHash);
            if (document && document.metadata.cloudPath) {
                const cloudPath = document.metadata.cloudPath;
                logger.debug(`📥 Downloading by content hash (DB): ${contentHash.substring(0, 8)}... -> ${cloudPath}`);
                return await this.downloadDocumentToCache(cloudPath);
            }

            // Fallback: scan GCS directly for md5/etag match
            const resolvedPath = await this.findCloudFileByContentHash(contentHash);
            if (resolvedPath) {
                logger.debug(`📥 Downloading by content hash (GCS scan): ${contentHash.substring(0, 8)}... -> ${resolvedPath}`);
                return await this.downloadDocumentToCache(resolvedPath);
            }

            logger.warn(`📂 Could not find cloud path for content hash: ${contentHash.substring(0, 8)}...`);
            return null;
        } catch (error) {
            logger.error(`Failed to download document by content hash ${contentHash}:`, error);
            return null;
        }
    }

    /**
     * PUBLIC: Resolve cloud path by content hash without downloading
     * DB-first, then GCS scan (supports md5/etag/crc32c)
     */
    async resolveCloudPathByContentHash(contentHash: string): Promise<string | null> {
        try {
            const document = await this.getDocumentByContentHash(contentHash);
            if (document && document.metadata?.cloudPath) {
                return document.metadata.cloudPath;
            }
            const resolvedPath = await this.findCloudFileByContentHash(contentHash);
            return resolvedPath;
        } catch (error) {
            logger.error(`Failed to resolve cloud path by content hash ${contentHash}:`, error);
            return null;
        }
    }

    /**
     * LEGACY SUPPORT: Find cloud path for filename (fallback method)
     * This method is kept for backward compatibility but should be avoided
     */
    private async findCloudPathForFilename(filename: string): Promise<string | null> {
        try {
            // First try to find by filename in database (faster)
            const document = await SystemDocument.findOne({
                where: {
                    'metadata.filename': filename,
                    isSystemDocument: true
                }
            });
            
            if (document && document.metadata.cloudPath) {
                logger.debug(`📂 Found by filename in DB: ${filename} -> ${document.metadata.cloudPath}`);
                return document.metadata.cloudPath;
            }
            
            // Fallback to scanning bucket (slower)
            const bucket = this.storage.bucket(this.bucketName);
            const [files] = await bucket.getFiles();
            
            const matchingFile = files.find(file => path.basename(file.name) === filename);
            
            if (matchingFile) {
                logger.debug(`📂 Found by scanning bucket: ${filename} -> ${matchingFile.name}`);
                return matchingFile.name;
            } else {
                logger.warn(`📂 Could not find cloud path for filename: ${filename}`);
                return null;
            }
        } catch (error) {
            logger.error(`Failed to find cloud path for ${filename}:`, error);
            return null;
        }
    }

    /**
     * LEGACY SUPPORT: Download document by filename (for backward compatibility)
     */
    async downloadDocumentByFilename(filename: string): Promise<string | null> {
        try {
            const cloudPath = await this.findCloudPathForFilename(filename);
            if (!cloudPath) {
                return null;
            }
            return await this.downloadDocumentToCache(cloudPath);
        } catch (error) {
            logger.error(`Failed to download document by filename ${filename}:`, error);
            return null;
        }
    }

    /**
     * Retry operation with exponential backoff
     */
    private async retryOperation<T>(operation: () => Promise<T>, maxRetries: number = 3): Promise<T> {
        let lastError: Error;
        
        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                return await operation();
            } catch (error) {
                lastError = error as Error;
                
                if (attempt === maxRetries) break;
                
                const delay = Math.pow(2, attempt) * 1000; // Exponential backoff
                await new Promise(resolve => setTimeout(resolve, delay));
                
                logger.warn(`Retry attempt ${attempt}/${maxRetries} after ${delay}ms`);
            }
        }
        
        throw lastError!;
    }

    /**
     * Clean up old cached files
     */
    async cleanupCache(maxAgeHours: number = 48): Promise<void> {
        try {
            if (!await this.pathExists(this.localCacheDir)) return;
            
            const files = await this.getFilesRecursively(this.localCacheDir);
            let cleanedCount = 0;
            
            for (const filePath of files) {
                try {
                    const stats = await fs.stat(filePath);
                    const ageHours = (Date.now() - stats.mtime.getTime()) / (1000 * 60 * 60);
                    
                    if (ageHours > maxAgeHours) {
                        await fs.unlink(filePath);
                        cleanedCount++;
                    }
                } catch (error) {
                    // File might have been deleted by another process
                }
            }
            
            if (cleanedCount > 0) {
                logger.info(`🧹 Cleaned up ${cleanedCount} cached files older than ${maxAgeHours} hours`);
            }
        } catch (error) {
            logger.error('Failed to cleanup cache:', error);
        }
    }

    /**
     * Update health metrics for monitoring
     */
    private async updateHealthMetrics(summary: any): Promise<void> {
        try {
            // Update application health metrics
            const healthData = {
                lastInitialization: new Date(),
                totalDocuments: summary.total,
                processedDocuments: summary.processed,
                failedDocuments: summary.failed,
                successRate: summary.total > 0 ? (summary.processed / summary.total) * 100 : 0,
            };
            
            // This could be stored in database or sent to monitoring service
            logger.info('📊 Health metrics updated', healthData);
            
        } catch (error) {
            logger.error('Failed to update health metrics:', error);
        }
    }

    /**
     * Get processing statistics for monitoring
     */
    async getProcessingStats(): Promise<any> {
        try {
            const totalDocs = await SystemDocument.count();
            const processedDocs = await SystemDocument.count({
                where: { ragProcessingStatus: 'completed' }
            });
            const failedDocs = await SystemDocument.count({
                where: { ragProcessingStatus: 'failed' }
            });
            const cloudDocs = await this.listCloudDocuments();
            
            return {
                totalInDatabase: totalDocs,
                processedSuccessfully: processedDocs,
                processingFailed: failedDocs,
                totalInCloudStorage: cloudDocs.length,
                successRate: (totalDocs && totalDocs > 0) ? ((processedDocs || 0) / totalDocs) * 100 : 0,
                estimatedMonthlyCost: (cloudDocs.length * 0.00001).toFixed(6),
                lastUpdated: new Date()
            };
        } catch (error) {
            logger.error('Failed to get processing stats:', error);
            return null;
        }
    }

    /**
     * Public stats for ops: fetch counts from cloud bucket and DB.
     */
    async getCloudVsDbCounts(): Promise<{ cloudTotal: number; dbTotal: number } | null> {
        try {
            const bucket = this.storage.bucket(this.bucketName);
            const [files] = await bucket.getFiles({ autoPaginate: true });
            const cloudTotal = files.filter(f => this.isDocumentFile(f.name)).length;
            const dbTotal = await SystemDocument.count({ where: { isSystemDocument: true } });
            return { cloudTotal, dbTotal };
        } catch (error) {
            logger.error('Failed to compute cloud vs db counts:', error);
            return null;
        }
    }

    // Utility methods
    private async pathExists(path: string): Promise<boolean> {
        try {
            await fs.access(path);
            return true;
        } catch {
            return false;
        }
    }

    private async getFilesRecursively(dir: string): Promise<string[]> {
        const files: string[] = [];
        try {
            const entries = await fs.readdir(dir, { withFileTypes: true });
            
            for (const entry of entries) {
                const fullPath = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    const subFiles = await this.getFilesRecursively(fullPath);
                    files.push(...subFiles);
                } else {
                    files.push(fullPath);
                }
            }
        } catch (error) {
            // Directory might not exist or be accessible
        }
        return files;
    }

    private isDocumentFile(filename: string): boolean {
        const lower = filename.toLowerCase();
        const match = lower.endsWith('.pdf') || lower.endsWith('.docx') || lower.endsWith('.doc');
        if (!match) {
            logger.debug(`Skipping unsupported file type in bucket: ${filename}`);
        }
        return match;
    }

    private getContentType(filePath: string): string {
        const ext = path.extname(filePath).toLowerCase();
        switch (ext) {
            case '.pdf': return 'application/pdf';
            case '.docx': return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
            case '.doc': return 'application/msword';
            default: return 'application/octet-stream';
        }
    }
}

// Export singleton instance
export const enterpriseCloudSystemDocumentService = new EnterpriseCloudSystemDocumentService();