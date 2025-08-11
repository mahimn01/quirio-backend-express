// lib/fileStorage.ts - Enhanced File Storage Service with Database Integration
import multer, { StorageEngine, Multer } from 'multer';
import { RequestHandler } from 'express';
import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';
import environment from '../config/environment';
import logger from './logger';
import * as crypto from 'crypto';
import SystemDocument from '../models/systemDocument.model';
import * as mime from 'mime-types';
import { Storage } from '@google-cloud/storage';

interface FileInfo {
  filename: string;
  path: string;
  mimetype: string;
  size: number;
  checksum?: string;
  originalName?: string;
}

interface StorageStats {
  totalFiles: number;
  totalSize: number;
  systemDocuments: number;
  userUploads: number;
  orphanedFiles: number;
}

interface FileValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * CRITICAL FIX: Circuit breaker for GCS operations
 */
interface CircuitBreakerState {
  failures: number;
  lastFailure: number;
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
}

/**
 * CRITICAL FIX: Rate limiter for GCS operations
 */
class RateLimiter {
  private requests: number = 0;
  private windowStart: number = Date.now();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  async checkLimit(): Promise<boolean> {
    const now = Date.now();
    
    // Reset window if needed
    if (now - this.windowStart >= this.windowMs) {
      this.requests = 0;
      this.windowStart = now;
    }

    if (this.requests >= this.maxRequests) {
      // Wait for next window
      const waitTime = this.windowMs - (now - this.windowStart);
      if (waitTime > 0) {
        await new Promise(resolve => setTimeout(resolve, Math.min(waitTime, 1000)));
        return this.checkLimit();
      }
    }

    this.requests++;
    return true;
  }
}

/**
 * Enhanced File Storage Service with Database Integration
 * CRITICAL FIX: Added circuit breaker and rate limiting to prevent memory exhaustion
 */
class EnhancedFileStorageService {
  /**
   * List user-uploaded files from GCS with a short-lived cache (5s)
   */
  private userUploadsCache: { files: string[]; ts: number } | null = null;
  private readonly userUploadsCacheMs = 30000; // 30 seconds

  /**
   * List user-uploaded files from GCS with pagination
   * @param page Page number (1-based)
   * @param pageSize Number of files per page
   */
  async listUserUploadFiles(page: number = 1, pageSize: number = 20): Promise<{ files: string[]; total: number }> {
    if (this.storageProvider === 'gcs') {
      const now = Date.now();
      if (this.userUploadsCache && now - this.userUploadsCache.ts < this.userUploadsCacheMs) {
        const start = (page - 1) * pageSize;
        const end = start + pageSize;
        return { files: this.userUploadsCache.files.slice(start, end), total: this.userUploadsCache.files.length };
      }
      if (!this.gcs || !this.gcsBucketName) return { files: [], total: 0 };
      const bucket = this.gcs.bucket(this.gcsBucketName);
      const [files] = await bucket.getFiles();
      const fileNames = files.map(f => f.name);
      this.userUploadsCache = { files: fileNames, ts: now };
      const start = (page - 1) * pageSize;
      const end = start + pageSize;
      return { files: fileNames.slice(start, end), total: fileNames.length };
    } else {
      // Local: scan uploads dir
      const uploadFiles = await this.scanDirectory(this.uploadPath);
      const fileNames = uploadFiles.map(f => f.name);
      const start = (page - 1) * pageSize;
      const end = start + pageSize;
      return { files: fileNames.slice(start, end), total: fileNames.length };
    }
  }
  private storageProvider: string;
  private uploadPath: string;
  private systemDocumentsPath: string;
  private storage: StorageEngine | undefined;
  public upload: Multer | undefined;
  private readonly maxFileSize: number;
  private readonly allowedMimeTypes: string[];
  // GCS specific
  private gcs?: Storage;
  private gcsBucketName?: string;
  private systemDocsBucketName?: string;
  
  // CRITICAL FIX: Circuit breaker and rate limiting
  private circuitBreaker: CircuitBreakerState = {
    failures: 0,
    lastFailure: 0,
    state: 'CLOSED'
  };
  private rateLimiter = new RateLimiter(50, 60000); // 50 requests per minute
  private readonly maxFailures = 10;
  private readonly timeout = 30000; // 30 seconds

  constructor() {
    this.storageProvider = environment.FILE_STORAGE_PROVIDER || 'local';
    // Use a single, consistent base uploads directory across environments
    // Priority: UPLOADS_DIR env -> process.cwd()/uploads
    const configuredUploadsDir = process.env.UPLOADS_DIR
      ? path.resolve(process.env.UPLOADS_DIR)
      : path.resolve(process.cwd(), 'uploads');
    this.uploadPath = configuredUploadsDir;
    this.systemDocumentsPath = process.env.SYSTEM_DOCUMENTS_DIR || 
      path.join(process.cwd(), 'assets', 'system-documents');
    
    // Configuration
    this.maxFileSize = parseInt(process.env.MAX_FILE_SIZE || '100') * 1024 * 1024; // Default 100MB
    this.allowedMimeTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/jpeg',
      'image/png',
      'image/gif'
    ];

    // Initialize provider-specific clients
    if (this.storageProvider === 'gcs') {
      this.gcs = new Storage({
        projectId: process.env.GCP_PROJECT_ID || undefined,
      });
      // Separate buckets for user uploads and system documents
      this.gcsBucketName = process.env.GCS_BUCKET_USER_UPLOADS || 'quirio-user-uploads';
      this.systemDocsBucketName = process.env.SYSTEM_DOCS_BUCKET || 'quirio-system-documents';
      logger.info(`FileStorage using GCS buckets - User uploads: ${this.gcsBucketName}, System docs: ${this.systemDocsBucketName}`);
    }

    this.initializeDirectories();
    this.setupMulterStorage();
  }

  /**
   * Initialize required directories
   */
  private initializeDirectories(): void {
  // Only create upload directory - system documents are now in Google Cloud Storage
  const directories = [this.uploadPath];
    // Note: systemDocumentsPath removed as enterprise cloud system uses Google Cloud Storage
    
    directories.forEach(dir => {
      if (!fsSync.existsSync(dir)) {
        fsSync.mkdirSync(dir, { recursive: true });
        logger.info(`Created directory: ${dir}`);
      }
    });
  }

  /**
   * Setup Multer storage configuration
   */
  private setupMulterStorage(): void {
    // Keep disk storage for both providers to support validation and optional local cache
    this.storage = multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, this.uploadPath);
      },
      filename: (req, file, cb) => {
        const timestamp = Date.now();
        const randomSuffix = Math.round(Math.random() * 1e9);
        const extension = path.extname(file.originalname);
        const filename = `${file.fieldname}-${timestamp}-${randomSuffix}${extension}`;
        cb(null, filename);
      },
    });

    this.upload = multer({ 
      storage: this.storage,
      limits: {
        fileSize: this.maxFileSize
      },
      fileFilter: (req, file, cb) => {
        const validation = this.validateFile(file);
        if (validation.isValid) {
          cb(null, true);
        } else {
          cb(new Error(validation.errors.join(', ')));
        }
      }
    });
  }

  /**
   * Validate uploaded file
   */
  private validateFile(file: Express.Multer.File): FileValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    // Check file size
    if (file.size > this.maxFileSize) {
      errors.push(`File size (${this.formatFileSize(file.size)}) exceeds maximum allowed size (${this.formatFileSize(this.maxFileSize)})`);
    }

    // Check MIME type
    if (!this.allowedMimeTypes.includes(file.mimetype)) {
      errors.push(`File type ${file.mimetype} is not allowed`);
    }

    // Check filename
    if (!file.originalname || file.originalname.length === 0) {
      errors.push('Invalid filename');
    }

    // Security check for filename
    if (file.originalname && (file.originalname.includes('..') || file.originalname.includes('/'))) {
      errors.push('Invalid characters in filename');
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings
    };
  }

  /**
   * Get upload middleware for specific field
   */
  getUploadMiddleware(fieldName: string): RequestHandler {
    if (!this.upload) {
      throw new Error('Upload middleware not initialized');
    }
    return this.upload.single(fieldName);
  }

  /**
   * Get multiple files upload middleware
   */
  getMultipleUploadMiddleware(fieldName: string, maxCount: number = 10): RequestHandler {
    if (!this.upload) {
      throw new Error('Upload middleware not initialized');
    }
    return this.upload.array(fieldName, maxCount);
  }

  /**
   * Save uploaded file with database tracking
   */
  async saveFile(file: Express.Multer.File, metadata?: Record<string, any>): Promise<FileInfo> {
    try {
  // Calculate file checksum for integrity verification
  const checksum = await this.calculateFileChecksum(file.path);
      
      // Enhanced MIME type detection
      let detectedMimeType = file.mimetype;
      if (!detectedMimeType || detectedMimeType === 'application/octet-stream') {
        const fileExtension = path.extname(file.originalname || file.filename).toLowerCase();
        detectedMimeType = mime.lookup(fileExtension) || 'application/octet-stream';
      }

      // If using GCS, upload the file to the bucket
      if (this.storageProvider === 'gcs') {
        await this.uploadToGCS(file.path, file.filename, detectedMimeType);
        // Keep the local cached file for now; it may be cleaned up by ops if needed
      }

      const fileInfo: FileInfo = {
        filename: file.filename,
        path: file.path,
        mimetype: detectedMimeType,
        size: file.size,
        checksum,
        originalName: file.originalname
      };

      logger.info('File saved successfully', {
        filename: fileInfo.filename,
        size: this.formatFileSize(fileInfo.size),
        mimetype: fileInfo.mimetype,
        checksum: fileInfo.checksum?.substring(0, 8) + '...'
      });

      return fileInfo;
    } catch (error) {
      logger.error('Error saving file:', error);
      throw error;
    }
  }

  /**
   * Copy system document to uploads directory with proper tracking
   */
  async copySystemDocumentToUploads(sourceFilePath: string, targetFilename?: string): Promise<FileInfo> {
    try {
      // Generate target filename if not provided
      if (!targetFilename) {
        const timestamp = Date.now();
        const randomSuffix = Math.round(Math.random() * 1e9);
        const extension = path.extname(sourceFilePath);
        targetFilename = `system-doc-${timestamp}-${randomSuffix}${extension}`;
      }

      const targetPath = path.join(this.uploadPath, targetFilename);

      // Copy file
      await fs.copyFile(sourceFilePath, targetPath);

      // Get file stats
      const stats = await fs.stat(targetPath);
      
      // Calculate checksum
      const checksum = await this.calculateFileChecksum(targetPath);
      
      // Detect MIME type
      const extension = path.extname(sourceFilePath).toLowerCase();
      const mimetype = mime.lookup(extension) || 'application/octet-stream';

      const fileInfo: FileInfo = {
        filename: targetFilename,
        path: targetPath,
        mimetype,
        size: stats.size,
        checksum,
        originalName: path.basename(sourceFilePath)
      };

      logger.info('System document copied to uploads', {
        source: sourceFilePath,
        target: targetFilename,
        size: this.formatFileSize(fileInfo.size)
      });

      return fileInfo;
    } catch (error) {
      logger.error('Error copying system document:', error);
      throw error;
    }
  }

  /**
   * Get file URL for serving
   */
  async getFileUrl(filename: string): Promise<string> {
    try {
  // Keep internal route stable for clients
  return `/api/files/download/${filename}`;
    } catch (error) {
      logger.error('Error generating file URL:', error);
      throw error;
    }
  }

  /**
   * CRITICAL FIX: Check if file exists with circuit breaker, rate limiting, and enterprise content-hash resolution
   */
  async fileExists(fileReference: string): Promise<boolean> {
    try {
      if (this.storageProvider === 'gcs') {
        // Check circuit breaker state
        if (this.circuitBreaker.state === 'OPEN') {
          const timeSinceLastFailure = Date.now() - this.circuitBreaker.lastFailure;
          if (timeSinceLastFailure < this.timeout) {
            logger.debug(`Circuit breaker OPEN for GCS operations, failing fast for: ${fileReference}`);
            return false; // Fail fast
          } else {
            this.circuitBreaker.state = 'HALF_OPEN';
            logger.info('Circuit breaker moved to HALF_OPEN state');
          }
        }

        // Apply rate limiting
        await this.rateLimiter.checkLimit();

        // ENTERPRISE SOLUTION: Resolve content hash to actual GCS file path
        const actualFilePath = await this.resolveFileReference(fileReference);
        if (!actualFilePath) {
          logger.debug(`Could not resolve file reference to GCS path: ${fileReference}`);
          return false;
        }

        const file = this.getGCSFile(actualFilePath);
        const [exists] = await file.exists();
        
        // Success - reset circuit breaker if needed
        if (this.circuitBreaker.state === 'HALF_OPEN') {
          this.circuitBreaker.state = 'CLOSED';
          this.circuitBreaker.failures = 0;
          logger.info('Circuit breaker reset to CLOSED state');
        }
        
        return exists;
      } else {
        const filePath = path.join(this.uploadPath, fileReference);
        await fs.access(filePath, fsSync.constants.F_OK);
        return true;
      }
    } catch (error) {
      // Handle circuit breaker failure tracking
      if (this.storageProvider === 'gcs') {
        this.circuitBreaker.failures++;
        this.circuitBreaker.lastFailure = Date.now();
        
        if (this.circuitBreaker.failures >= this.maxFailures) {
          this.circuitBreaker.state = 'OPEN';
          logger.warn(`Circuit breaker OPENED due to ${this.circuitBreaker.failures} consecutive failures`);
        }
      }
      
      return false;
    }
  }

  /**
   * ENTERPRISE SOLUTION: Get file information with content-hash resolution
   */
  async getFileInfo(fileReference: string): Promise<FileInfo | null> {
    try {
      if (this.storageProvider === 'gcs') {
        // Resolve content hash to actual GCS file path
        const actualFilePath = await this.resolveFileReference(fileReference);
        if (!actualFilePath) {
          logger.debug(`Could not resolve file reference to GCS path: ${fileReference}`);
          return null;
        }

        const file = this.getGCSFile(actualFilePath);
        const [metadata] = await file.getMetadata();
        const size = parseInt(String(metadata.size ?? '0'), 10);
        const mimetype = metadata.contentType || (mime.lookup(path.extname(actualFilePath)) || 'application/octet-stream');
        return {
          filename: path.basename(actualFilePath),
          path: actualFilePath,
          mimetype: String(mimetype),
          size,
          checksum: metadata.md5Hash || undefined,
        };
      } else {
        const filePath = path.join(this.uploadPath, fileReference);
        const stats = await fs.stat(filePath);
        const checksum = await this.calculateFileChecksum(filePath);
        const extension = path.extname(fileReference).toLowerCase();
        const mimetype = mime.lookup(extension) || 'application/octet-stream';

        return {
          filename: path.basename(fileReference),
          path: filePath,
          mimetype,
          size: stats.size,
          checksum
        };
      }
    } catch (error) {
      logger.error(`Error getting file info for ${fileReference}:`, error);
      return null;
    }
  }

  /**
   * Delete file with database cleanup
   */
  async deleteFile(filename: string, cleanupDatabase: boolean = true): Promise<void> {
    try {
  const filePath = path.join(this.uploadPath, filename);
      
      // Check if file is referenced by any system documents
      if (cleanupDatabase) {
        const referencingDocs = await SystemDocument.findAll({
          where: { fileReference: filename }
        });

        if (referencingDocs.length > 0) {
          logger.warn(`File ${filename} is referenced by ${referencingDocs.length} system documents. Consider updating references first.`);
          // Optionally, you might want to prevent deletion or update the references
        }
      }

      if (this.storageProvider === 'gcs') {
        try {
          await this.getGCSFile(filename).delete();
        } catch (err) {
          // If object not found, continue
          logger.warn(`GCS object not found for deletion: ${filename}`);
        }
        // Best-effort delete local cache
        try { await fs.unlink(filePath); } catch (cacheErr) {
          logger.debug(`Local cache delete failed (safe to ignore): ${filename}`);
        }
      } else {
        // Delete the file
        await fs.unlink(filePath);
      }
      
      logger.info(`File deleted: ${filename}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        logger.warn(`File not found for deletion: ${filename}`);
      } else {
        logger.error(`Error deleting file ${filename}:`, error);
        throw error;
      }
    }
  }

  /**
   * Get upload directory path
   */
  async getUploadDirectory(): Promise<string> {
    return this.uploadPath;
  }

  /**
   * Get upload directory path synchronously (for middleware like multer)
   */
  getUploadDirectorySync(): string {
    return this.uploadPath;
  }

  /**
   * Ensure a local cached copy exists and return its path
   */
  async getLocalFilePath(filename: string): Promise<string> {
    const localPath = path.join(this.uploadPath, filename);
    if (this.storageProvider === 'gcs') {
      try {
        await fs.access(localPath, fsSync.constants.F_OK);
        return localPath;
      } catch {
        await this.downloadFromGCS(filename, localPath);
        // Double-check after download
        try {
          await fs.access(localPath, fsSync.constants.F_OK);
        } catch (err) {
          logger.error(`Downloaded file missing from cache: ${filename}`, err);
          throw err;
        }
        return localPath;
      }
    }
    return localPath;
  }

  /**
   * ENTERPRISE SOLUTION: Create a readable stream with content-hash resolution
   * This method now supports both legacy paths and modern content-hash references
   */
  async openReadStream(fileReference: string): Promise<NodeJS.ReadableStream> {
    if (this.storageProvider === 'gcs') {
      // Resolve content hash to actual GCS file path
      const actualFilePath = await this.resolveFileReference(fileReference);
      if (!actualFilePath) {
        throw new Error(`Could not resolve file reference to GCS path: ${fileReference.substring(0, 12)}...`);
      }
      
      const file = this.getGCSFile(actualFilePath);
      return file.createReadStream();
    } else {
      const localPath = path.join(this.uploadPath, fileReference);
      return fsSync.createReadStream(localPath);
    }
  }

  /**
   * PERFECT SOLUTION: Enhanced method to handle system document file resolution
   * Uses content-based identification instead of filenames
   */
  async openReadStreamResolved(identifier: string): Promise<NodeJS.ReadableStream> {
    if (this.storageProvider === 'gcs') {
      // Import the enterprise service for content-based resolution
      const { enterpriseCloudSystemDocumentService } = await import('../services/enterpriseCloudSystemDocumentService');
      
      // Check if this looks like a content hash (for the new system)
      if (identifier.length > 20 && !identifier.includes('.')) {
        // This is likely a content hash - use the new content-based system
        const localPath = await enterpriseCloudSystemDocumentService.downloadDocumentByContentHash(identifier);
        
        if (localPath) {
          return fsSync.createReadStream(localPath);
        } else {
          throw new Error(`Could not resolve document by content hash: ${identifier.substring(0, 8)}...`);
        }
      } else if (this.isSystemDocumentFilename(identifier)) {
        // Fallback to filename-based resolution for backward compatibility
        const localPath = await enterpriseCloudSystemDocumentService.downloadDocumentByFilename(identifier);
        
        if (localPath) {
          return fsSync.createReadStream(localPath);
        } else {
          throw new Error(`Could not resolve system document by filename: ${identifier}`);
        }
      }
    }
    
    // Default behavior for non-system documents or local storage
    return this.openReadStream(identifier);
  }

  /**
   * PERFECT SOLUTION: Open read stream using content hash (recommended approach)
   */
  async openReadStreamByContentHash(contentHash: string): Promise<NodeJS.ReadableStream> {
    if (this.storageProvider === 'gcs') {
      const { enterpriseCloudSystemDocumentService } = await import('../services/enterpriseCloudSystemDocumentService');
      const localPath = await enterpriseCloudSystemDocumentService.downloadDocumentByContentHash(contentHash);
      
      if (localPath) {
        return fsSync.createReadStream(localPath);
      } else {
        throw new Error(`Could not resolve document by content hash: ${contentHash.substring(0, 8)}...`);
      }
    } else {
      throw new Error('Content hash resolution only available with GCS storage provider');
    }
  }

  /**
   * Get system documents directory path
   */
  async getSystemDocumentsDirectory(): Promise<string> {
    return this.systemDocumentsPath;
  }

  /**
   * Get storage statistics
   */
  async getStorageStats(): Promise<StorageStats> {
    try {
      // Count system documents from DB
      const systemDocs = await SystemDocument.findAll({ where: { isSystemDocument: true } });

      if (this.storageProvider === 'gcs') {
        if (!this.gcs || !this.gcsBucketName) {
          throw new Error('GCS not configured');
        }
        const bucket = this.gcs.bucket(this.gcsBucketName);
        const [files] = await bucket.getFiles();
        // Sum sizes safely; fetch metadata when not present
        const sizes = await Promise.all(
          files.map(async (f) => {
            try {
              const meta = f.metadata?.size !== undefined ? { size: f.metadata.size } : (await f.getMetadata())[0];
              return Number((meta as any).size ?? 0);
            } catch {
              return 0;
            }
          })
        );
        const totalSize = sizes.reduce((a, b) => a + b, 0);
        return {
          totalFiles: files.length,
          totalSize,
          systemDocuments: systemDocs.length,
          // In GCS mode, we treat all bucket objects as user uploads
          userUploads: files.length,
          // We don't attempt orphan detection against DB for user uploads here
          orphanedFiles: 0,
        };
      }

      // Local provider: scan uploads directory
      const uploadFiles = await this.scanDirectory(this.uploadPath);
      const totalSize = uploadFiles.reduce((sum, file) => sum + file.size, 0);
      const referencedFiles = new Set(systemDocs.map(doc => doc.fileReference));
      const userUploadFiles = uploadFiles.filter(file => !referencedFiles.has(file.name));

      return {
        totalFiles: uploadFiles.length,
        totalSize,
        systemDocuments: systemDocs.length,
        userUploads: userUploadFiles.length,
        orphanedFiles: userUploadFiles.length,
      };
    } catch (error) {
      logger.error('Error getting storage stats:', error);
      throw error;
    }
  }

  /**
   * Clean up orphaned files
   */
  async cleanupOrphanedFiles(): Promise<{
    deletedFiles: number;
    freedSpace: number;
    errors: string[];
  }> {
    const result = {
      deletedFiles: 0,
      freedSpace: 0,
      errors: [] as string[]
    };

    try {
      // Get all files in uploads directory
      const uploadFiles = await this.scanDirectory(this.uploadPath);
      
      // Get all referenced files from database
      const systemDocs = await SystemDocument.findAll({
        attributes: ['fileReference']
      });
      
      const referencedFiles = new Set(systemDocs.map(doc => doc.fileReference));
      
      // Find orphaned files
      const orphanedFiles = uploadFiles.filter(file => 
        !referencedFiles.has(file.name) && 
        !file.name.startsWith('.') // Don't delete hidden files
      );

      // Delete orphaned files
      for (const file of orphanedFiles) {
        try {
          await fs.unlink(file.path);
          result.deletedFiles++;
          result.freedSpace += file.size;
          logger.info(`Deleted orphaned file: ${file.name}`);
        } catch (error) {
          const errorMsg = `Failed to delete ${file.name}: ${error}`;
          result.errors.push(errorMsg);
          logger.warn(errorMsg);
        }
      }

      logger.info('Cleanup completed', {
        deletedFiles: result.deletedFiles,
        freedSpace: this.formatFileSize(result.freedSpace),
        errors: result.errors.length
      });

      return result;
    } catch (error) {
      logger.error('Error during cleanup:', error);
      result.errors.push(`Cleanup failed: ${error}`);
      return result;
    }
  }

  /**
   * Verify file integrity using checksum
   */
  async verifyFileIntegrity(filename: string, expectedChecksum: string): Promise<boolean> {
    try {
  // Ensure local copy exists irrespective of provider
  const filePath = await this.getLocalFilePath(filename);
      const actualChecksum = await this.calculateFileChecksum(filePath);
      return actualChecksum === expectedChecksum;
    } catch (error) {
      logger.error(`Error verifying file integrity for ${filename}:`, error);
      return false;
    }
  }

  /**
   * Create a backup of important files
   */
  async createBackup(backupPath?: string): Promise<{
    backupPath: string;
    filesCopied: number;
    totalSize: number;
  }> {
    try {
      if (!backupPath) {
        const timestamp = new Date().toISOString().split('T')[0];
        backupPath = path.join(this.uploadPath, '..', `backup-${timestamp}`);
      }

      // Create backup directory
      await fs.mkdir(backupPath, { recursive: true });

      // Get all system documents
      const systemDocs = await SystemDocument.findAll({
        where: { isSystemDocument: true }
      });

      let filesCopied = 0;
      let totalSize = 0;

      for (const doc of systemDocs) {
        try {
          const sourcePath = path.join(this.uploadPath, doc.fileReference);
          const targetPath = path.join(backupPath, doc.fileReference);
          
          await fs.copyFile(sourcePath, targetPath);
          
          const stats = await fs.stat(sourcePath);
          totalSize += stats.size;
          filesCopied++;
          
        } catch (error) {
          logger.warn(`Failed to backup file ${doc.fileReference}:`, error);
        }
      }

      logger.info('Backup created', {
        backupPath,
        filesCopied,
        totalSize: this.formatFileSize(totalSize)
      });

      return { backupPath, filesCopied, totalSize };
    } catch (error) {
      logger.error('Error creating backup:', error);
      throw error;
    }
  }

  /**
   * Read file content as text
   */
  async readFileContent(filename: string): Promise<string | null> {
    try {
  const filePath = await this.getLocalFilePath(filename);
      
      // Check if file exists
      const exists = await this.fileExists(filename);
      if (!exists) {
        logger.warn(`File not found: ${filename}`);
        return null;
      }

      // Get file info to check type
      const stats = await fs.stat(filePath);
      const extension = path.extname(filename).toLowerCase();
      const mimetype = mime.lookup(extension) || 'application/octet-stream';

      // Only read text-based files and PDFs (for basic text extraction)
      const readableTypes = [
        'text/',
        'application/json',
        'application/xml',
        'application/javascript',
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ];

      const isReadable = readableTypes.some(type => mimetype.startsWith(type));
      if (!isReadable) {
        logger.warn(`File type not readable: ${mimetype} for ${filename}`);
        return `[Binary file - ${mimetype}] Content cannot be displayed as text. File size: ${this.formatFileSize(stats.size)}`;
      }

      // Read file content
  if (mimetype.startsWith('text/') || mimetype === 'application/json' || mimetype === 'application/xml') {
        // Read as text directly
        const content = await fs.readFile(filePath, 'utf-8');
        return content;
      } else if (mimetype === 'application/pdf') {
        // For PDFs, return a placeholder (would need PDF parsing library for full content)
        return `[PDF Document] ${path.basename(filename)}\n\nSize: ${this.formatFileSize(stats.size)}\n\nNote: PDF content extraction requires specialized processing. This document may contain text, images, or formatted content that is not displayed here.`;
      } else {
        // For other document types, return basic info
        return `[Document] ${path.basename(filename)}\n\nType: ${mimetype}\nSize: ${this.formatFileSize(stats.size)}\n\nNote: This document type requires specialized processing to extract content.`;
      }

    } catch (error) {
      logger.error(`Error reading file content for ${filename}:`, error);
      throw error;
    }
  }

  /**
   * Read file content with size limit for performance
   */
  async readFileContentLimited(filename: string, maxBytes: number = 200000): Promise<string | null> {
    try {
  const filePath = await this.getLocalFilePath(filename);
      
      // Check if file exists
      const exists = await this.fileExists(filename);
      if (!exists) {
        return null;
      }

      // Get file stats
      const stats = await fs.stat(filePath);
      if (stats.size > maxBytes) {
        // For large files, read only the beginning
        const buffer = Buffer.alloc(maxBytes);
        const fd = await fs.open(filePath, 'r');
        const { bytesRead } = await fd.read(buffer, 0, maxBytes, 0);
        await fd.close();
        
        const content = buffer.subarray(0, bytesRead).toString('utf-8');
        return content + `\n\n[Content truncated - Full file size: ${this.formatFileSize(stats.size)}]`;
      } else {
        // Read full file if under limit
  return await this.readFileContent(filename);
      }
    } catch (error) {
      logger.error(`Error reading limited file content for ${filename}:`, error);
      return null;
    }
  }

  /**
   * Private utility methods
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

  private async scanDirectory(dirPath: string): Promise<{
    name: string;
    path: string;
    size: number;
    mtime: Date;
  }[]> {
    try {
      const files = await fs.readdir(dirPath);
      const fileStats = await Promise.all(
        files.map(async (file) => {
          const filePath = path.join(dirPath, file);
          const stats = await fs.stat(filePath);
          
          if (stats.isFile()) {
            return {
              name: file,
              path: filePath,
              size: stats.size,
              mtime: stats.mtime
            };
          }
          return null;
        })
      );

      return fileStats.filter(Boolean) as {
        name: string;
        path: string;
        size: number;
        mtime: Date;
      }[];
    } catch (error) {
      logger.error(`Error scanning directory ${dirPath}:`, error);
      return [];
    }
  }

  private formatFileSize(bytes: number): string {
    if (bytes === 0) return '0 Bytes';
    
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  // GCS helpers
  private getGCSFile(filename: string) {
    const { bucketName, cleanFilename } = this.getBucketAndFilename(filename);
    if (!this.gcs || !bucketName) {
      throw new Error('GCS not configured');
    }
    return this.gcs.bucket(bucketName).file(cleanFilename);
  }

  /**
   * CRITICAL FIX: Get circuit breaker status for monitoring
   */
  public getCircuitBreakerStatus(): CircuitBreakerState {
    return { ...this.circuitBreaker };
  }

  /**
   * CRITICAL FIX: Reset circuit breaker manually if needed
   */
  public resetCircuitBreaker(): void {
    this.circuitBreaker = {
      failures: 0,
      lastFailure: 0,
      state: 'CLOSED'
    };
    logger.info('Circuit breaker manually reset');
  }

  /**
   * ENTERPRISE SOLUTION: Resolve file reference (content hash or path) to actual GCS file path
   * This maintains the content-hash approach while providing proper file access
   */
  private async resolveFileReference(fileReference: string): Promise<string | null> {
    try {
      const ref = (fileReference || '').trim();

      // If it's a bare filename (no slash, not a hash, not a system doc), resolve directly for user uploads
      const isBareFilename = !ref.includes('/') && !ref.startsWith('system-documents/') && !/^[a-f0-9]{32,}$/i.test(ref) && !/^[A-Za-z0-9+/=]+$/.test(ref) && ref.includes('.');
      if (isBareFilename) {
        // Direct filename reference; bucket will be chosen by getBucketAndFilename()
        return ref;
      }

      // Heuristic: if ref looks like a hash (base64 or hex) prefer content-hash resolution first
      const looksLikeHex32 = /^[a-f0-9]{32,}$/i.test(ref);
      const looksLikeBase64 = /^[A-Za-z0-9+/=]+$/.test(ref) && ref.length >= 24;
      const isExplicitCloudPath = ref.startsWith('system-documents/') || ref.startsWith('gs://') || ref.startsWith('http') || (ref.includes('/') && /\.[A-Za-z0-9]+$/.test(ref.split('/').pop() || ''));
      const looksLikeFilename = ref.includes('.') && !looksLikeHex32 && !looksLikeBase64 && !isExplicitCloudPath;

      const { enterpriseCloudSystemDocumentService } = await import('../services/enterpriseCloudSystemDocumentService');

      // 1) Hash-first resolution
      if (looksLikeHex32 || looksLikeBase64) {
        const cloudPath = await enterpriseCloudSystemDocumentService.resolveCloudPathByContentHash(ref);
        if (cloudPath) {
          logger.debug(`✅ Resolved hash ${ref.substring(0,12)}... → ${cloudPath}`);
          return cloudPath;
        }
      }

      // 2) If an explicit cloud path, return as-is
      if (isExplicitCloudPath) {
        return ref;
      }

      // 3) If it looks like a filename, prefer direct object name for user uploads.
      //    Only attempt legacy system-doc resolution for filenames that look like system documents.
      if (looksLikeFilename) {
        if (this.isSystemDocumentFilename(ref)) {
          const legacyPath = await this.findLegacyDocumentPath(ref);
          if (legacyPath) {
            logger.debug(`⚠️ Resolved via legacy lookup ${ref} → ${legacyPath}`);
            return legacyPath;
          }
        }
        // Direct filename reference; bucket will be chosen by getBucketAndFilename()
        return ref;
      }

      // 4) Final attempt: try resolving as hash again (in case heuristics misclassified)
      const fallbackCloudPath = await enterpriseCloudSystemDocumentService.resolveCloudPathByContentHash(ref);
      if (fallbackCloudPath) {
        logger.debug(`✅ Resolved via fallback hash lookup ${ref.substring(0,12)}... → ${fallbackCloudPath}`);
        return fallbackCloudPath;
      }

      logger.warn(`❌ Could not resolve file reference: ${ref.substring(0, 12)}...`);
      return null;

    } catch (error) {
      logger.error(`Error resolving file reference ${fileReference.substring(0, 12)}...:`, error);
      return null;
    }
  }

  /**
   * ENTERPRISE FALLBACK: Legacy document path resolution for migration period
   */
  private async findLegacyDocumentPath(fileReference: string): Promise<string | null> {
    try {
      // Check if we have any system document with this content hash in a different field
      // This is for the migration period where some references might be inconsistent
      const SystemDocument = (await import('../models/systemDocument.model')).default;
      const { Op } = await import('sequelize');
      
      const document = await SystemDocument.findOne({
        where: {
          [Op.or]: [
            { 'metadata.checksum': fileReference },
            { 'metadata.etag': fileReference },
            { 'metadata.md5Hash': fileReference },
            { fileReference: fileReference },
            { 'metadata.contentHash': fileReference }
          ],
          isSystemDocument: true
        }
      });
      
      if (document && document.metadata && document.metadata.cloudPath) {
        return document.metadata.cloudPath;
      }
      
      return null;
    } catch (error) {
      logger.debug(`Legacy lookup failed for ${fileReference}:`, error);
      return null;
    }
  }

  private getBucketAndFilename(filename: string): { bucketName: string; cleanFilename: string } {
    // Route ANY path-like name (contains '/') to the system docs bucket.
    // Objects in the system docs bucket may have nested paths; user uploads are flat filenames.
    if (filename.includes('/')) {
      return {
        bucketName: this.systemDocsBucketName || 'quirio-system-documents',
        cleanFilename: filename
      };
    }

    // If explicitly prefixed, also use system docs bucket
    if (filename.startsWith('system-documents/')) {
      return {
        bucketName: this.systemDocsBucketName || 'quirio-system-documents',
        cleanFilename: filename
      };
    }

    // For bare filenames that look like system document PDFs, treat as system docs (legacy support)
    if (this.isSystemDocumentFilename(filename)) {
      return {
        bucketName: this.systemDocsBucketName || 'quirio-system-documents',
        cleanFilename: filename
      };
    }

    // Otherwise, treat as user upload
    return {
      bucketName: this.gcsBucketName || 'quirio-user-uploads',
      cleanFilename: filename
    };
  }

  /**
   * Check if a filename appears to be a system document PDF
   */
  private isSystemDocumentFilename(filename: string): boolean {
    return filename.endsWith('.pdf') && !filename.includes('/') && 
           (filename.includes('-') || filename.includes('_') || !!filename.match(/\d/));
  }

  private async uploadToGCS(localPath: string, destFilename: string, contentType?: string) {
    const { bucketName, cleanFilename } = this.getBucketAndFilename(destFilename);
    if (!this.gcs || !bucketName) {
      throw new Error('GCS not configured');
    }
    const bucket = this.gcs.bucket(bucketName);
    await bucket.upload(localPath, {
      destination: cleanFilename,
      metadata: {
        contentType: contentType || mime.lookup(path.extname(cleanFilename)) || undefined,
      },
      validation: 'md5',
    });
    logger.info(`Uploaded to GCS: ${bucketName}/${cleanFilename}`);
  }

  private async downloadFromGCS(filename: string, localPath: string) {
    const { bucketName, cleanFilename } = this.getBucketAndFilename(filename);
    if (!this.gcs || !bucketName) {
      throw new Error('GCS not configured');
    }
    // Ensure directory exists
    await fs.mkdir(path.dirname(localPath), { recursive: true });
    const file = this.getGCSFile(filename);
    await file.download({ destination: localPath });
    logger.info(`Downloaded from GCS to cache: ${bucketName}/${cleanFilename} -> ${localPath}`);
  }
}

export default new EnhancedFileStorageService();