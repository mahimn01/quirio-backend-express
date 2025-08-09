/**
 * Streaming File Upload Middleware
 * Handles large file uploads efficiently using streams instead of loading into memory
 */

import { Request, Response, NextFunction } from 'express';
import { Readable } from 'stream';
import { createWriteStream, createReadStream, promises as fs } from 'fs';
import { pipeline } from 'stream/promises';
import path from 'path';
import crypto from 'crypto';
import mimeTypes from 'mime-types';
import logger from '../lib/logger';
import fileStorage from '../lib/fileStorage';
import { circuitBreakerManager, CIRCUIT_BREAKER_CONFIGS } from '../services/circuitBreaker';

// File type validation (same as original)
const ALLOWED_FILE_TYPES = {
  // Documents
  'application/pdf': ['.pdf'],
  'application/msword': ['.doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'text/plain': ['.txt'],
  'text/csv': ['.csv'],
  
  // Spreadsheets
  'application/vnd.ms-excel': ['.xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  
  // Images
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  
  // Archives
  'application/zip': ['.zip'],
  'application/x-zip-compressed': ['.zip']
};

// Maximum file sizes by type (in bytes)
const FILE_SIZE_LIMITS = {
  'image/*': 10 * 1024 * 1024,      // 10MB for images
  'application/pdf': 50 * 1024 * 1024,  // 50MB for PDFs
  'text/*': 5 * 1024 * 1024,       // 5MB for text files
  'application/*': 100 * 1024 * 1024, // 100MB for other documents
  'default': 25 * 1024 * 1024       // 25MB default
};

interface StreamingUploadOptions {
  maxFileSize?: number;
  allowedTypes?: string[];
  uploadDir?: string;
  tempDir?: string;
  enableVirusScanning?: boolean;
  enableCompression?: boolean;
}

interface UploadedFile {
  filename: string;
  originalname: string;
  mimetype: string;
  size: number;
  path: string;
  hash: string;
}

/**
 * Streaming file upload class
 */
export class StreamingUploadHandler {
  private uploadDir: string;
  private tempDir: string;
  private options: StreamingUploadOptions;
  private circuitBreaker;

  constructor(options: StreamingUploadOptions = {}) {
    // Use shared fileStorage path for consistency, but allow explicit override via options
    const baseUploads = fileStorage.getUploadDirectorySync();
    this.uploadDir = options.uploadDir || baseUploads;
    this.tempDir = options.tempDir || path.join(baseUploads, 'temp');
    this.options = options;
    this.circuitBreaker = circuitBreakerManager.getBreaker('FILE_UPLOAD', {
      failureThreshold: 3,
      recoveryTimeout: 30000,
      monitoringWindow: 180000,
      successThreshold: 2,
      timeout: 300000 // 5 minutes for large file uploads
    });
    
    this.ensureDirectories();
  }

  /**
   * Ensure upload directories exist
   */
  private async ensureDirectories(): Promise<void> {
    try {
      await fs.mkdir(this.uploadDir, { recursive: true, mode: 0o755 });
      await fs.mkdir(this.tempDir, { recursive: true, mode: 0o755 });
    } catch (error) {
      logger.error('Failed to create upload directories:', error);
    }
  }

  /**
   * Validate file type and extension
   */
  private validateFileType(filename: string, mimeType: string): boolean {
    const extension = path.extname(filename).toLowerCase();
    const type = mimeType.toLowerCase();
    
    if (!ALLOWED_FILE_TYPES[type as keyof typeof ALLOWED_FILE_TYPES]) {
      return false;
    }
    
    const allowedExtensions = ALLOWED_FILE_TYPES[type as keyof typeof ALLOWED_FILE_TYPES];
    return allowedExtensions.includes(extension);
  }

  /**
   * Get file size limit based on MIME type
   */
  private getFileSizeLimit(mimeType: string): number {
    if (FILE_SIZE_LIMITS[mimeType as keyof typeof FILE_SIZE_LIMITS]) {
      return FILE_SIZE_LIMITS[mimeType as keyof typeof FILE_SIZE_LIMITS];
    }
    
    const generalType = mimeType.split('/')[0] + '/*';
    if (FILE_SIZE_LIMITS[generalType as keyof typeof FILE_SIZE_LIMITS]) {
      return FILE_SIZE_LIMITS[generalType as keyof typeof FILE_SIZE_LIMITS];
    }
    
    return FILE_SIZE_LIMITS.default;
  }

  /**
   * Generate secure filename
   */
  private generateSecureFilename(originalname: string): string {
    const extension = path.extname(originalname).toLowerCase();
    const timestamp = Date.now();
    const randomBytes = crypto.randomBytes(8).toString('hex');
    return `${timestamp}_${randomBytes}${extension}`;
  }

  /**
   * Validate filename for security
   */
  private validateFileName(filename: string): boolean {
    // eslint-disable-next-line no-control-regex
    const dangerousChars = /[<>:"/\\|?*\x00-\x1f]/;
    if (dangerousChars.test(filename)) {
      return false;
    }
    
    const reservedNames = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i;
    if (reservedNames.test(filename)) {
      return false;
    }
    
    if (filename.length > 255) {
      return false;
    }
    
    return true;
  }

  /**
   * Create a hash of the file content during streaming
   */
  private createHashTransform(): crypto.Hash {
    return crypto.createHash('sha256');
  }

  /**
   * Create a size-limiting transform stream
   */
  private createSizeLimitTransform(maxSize: number): NodeJS.ReadWriteStream {
    let totalSize = 0;
    
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return new (require('stream').Transform)({
      // eslint-disable-next-line @typescript-eslint/ban-types
      transform(chunk: Buffer, encoding: string, callback: Function) {
        totalSize += chunk.length;
        
        if (totalSize > maxSize) {
          return callback(new Error(`File size exceeds maximum allowed size of ${maxSize} bytes`));
        }
        
        callback(null, chunk);
      }
    });
  }

  /**
   * Stream file upload with validation and security checks
   */
  async streamFileUpload(req: Request): Promise<UploadedFile> {
    return await this.circuitBreaker.execute(async () => {
      const contentType = req.headers['content-type'] || '';
      const contentLength = parseInt(req.headers['content-length'] || '0');
      const originalFilename = req.headers['x-filename'] as string || 'unknown';
      
      // Validate content type
      if (!this.validateFileType(originalFilename, contentType)) {
        throw new Error(`File type not allowed: ${contentType}`);
      }
      
      // Validate filename
      if (!this.validateFileName(originalFilename)) {
        throw new Error('Invalid filename');
      }
      
      // Get size limit
      const sizeLimit = this.getFileSizeLimit(contentType);
      
      // Check content length header
      if (contentLength > sizeLimit) {
        throw new Error(`File size ${contentLength} exceeds limit ${sizeLimit}`);
      }
      
      // Generate secure filename
      const secureFilename = this.generateSecureFilename(originalFilename);
      const tempPath = path.join(this.tempDir, `temp_${secureFilename}`);
      const finalPath = path.join(this.uploadDir, secureFilename);
      
      // Create streams
      const writeStream = createWriteStream(tempPath);
      const hashStream = this.createHashTransform();
      const sizeLimitStream = this.createSizeLimitTransform(sizeLimit);
      
      let uploadedSize = 0;
      
      try {
        // Monitor upload progress
        req.on('data', (chunk) => {
          uploadedSize += chunk.length;
          
          // Log progress for large files
          if (uploadedSize % (1024 * 1024) === 0) { // Every MB
            logger.debug(`Upload progress: ${uploadedSize} bytes for ${secureFilename}`);
          }
        });
        
        // Stream pipeline: Request -> SizeLimit -> Hash -> FileWrite
        await pipeline(
          req as Readable,
          sizeLimitStream,
          hashStream,
          writeStream
        );
        
        // Get file hash
        const fileHash = hashStream.digest('hex');
        
        // Move from temp to final location
        await fs.rename(tempPath, finalPath);
        
        // Get file stats
        const stats = await fs.stat(finalPath);
        
        const uploadedFile: UploadedFile = {
          filename: secureFilename,
          originalname: originalFilename,
          mimetype: contentType,
          size: stats.size,
          path: finalPath,
          hash: fileHash
        };
        
        logger.info(`File uploaded successfully: ${secureFilename} (${stats.size} bytes)`);
        
        return uploadedFile;
        
      } catch (error) {
        // Clean up temp file on error
        try {
          await fs.unlink(tempPath);
        } catch (cleanupError) {
          logger.warn('Failed to cleanup temp file:', cleanupError);
        }
        
        throw error;
      }
    });
  }

  /**
   * Virus scanning (placeholder for future implementation)
   */
  private async scanFileForViruses(filePath: string): Promise<boolean> {
    // Placeholder for virus scanning integration
    // In production, integrate with ClamAV or similar
    logger.debug(`Virus scan placeholder for: ${filePath}`);
    return true; // Assume clean for now
  }

  /**
   * Compress file if enabled
   */
  private async compressFile(filePath: string): Promise<string> {
    // Placeholder for compression logic
    // Could use gzip, brotli, or specific image/document compression
    logger.debug(`Compression placeholder for: ${filePath}`);
    return filePath; // Return original path for now
  }
}

/**
 * Express middleware factory for streaming uploads
 */
export const createStreamingUploadMiddleware = (options?: StreamingUploadOptions) => {
  const handler = new StreamingUploadHandler(options);
  
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      // Only handle multipart uploads or specific content types
      const contentType = req.headers['content-type'] || '';
      
      if (!contentType.includes('application/') && !contentType.includes('image/') && !contentType.includes('text/')) {
        return next();
      }
      
      // Check if this is a file upload request
      if (!req.headers['x-filename']) {
        return next();
      }
      
      const uploadedFile = await handler.streamFileUpload(req);
      
      // Attach file info to request
      (req as any).uploadedFile = uploadedFile;
      
      next();
      
    } catch (error) {
      logger.error('Streaming upload error:', error);
      
      res.status(400).json({
        error: 'File upload failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  };
};

/**
 * Cleanup middleware for uploaded files
 */
export const cleanupUploadedFiles = async (filePaths: string[]): Promise<void> => {
  for (const filePath of filePaths) {
    try {
      await fs.unlink(filePath);
      logger.debug(`Cleaned up uploaded file: ${filePath}`);
    } catch (error) {
      logger.warn(`Failed to cleanup file ${filePath}:`, error);
    }
  }
};

/**
 * Get file info without reading entire file into memory
 */
export const getFileInfo = async (filePath: string): Promise<{
  size: number;
  mtime: Date;
  hash: string;
}> => {
  const stats = await fs.stat(filePath);
  
  // Calculate hash by streaming
  const hash = crypto.createHash('sha256');
  const stream = createReadStream(filePath);
  
  await pipeline(stream, hash);
  
  return {
    size: stats.size,
    mtime: stats.mtime,
    hash: hash.digest('hex')
  };
};

// Export the default streaming upload middleware
export default createStreamingUploadMiddleware();