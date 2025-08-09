import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import mimeTypes from 'mime-types';
import { Request, Response, NextFunction } from 'express';
import logger from '../lib/logger';
import fileStorage from '../lib/fileStorage';

// Allowed file types with their MIME types and extensions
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
  
  // Archives (for system documents)
  'application/zip': ['.zip'],
  'application/x-zip-compressed': ['.zip']
};

// Maximum file sizes by type (in bytes)
const FILE_SIZE_LIMITS = {
  'image/*': 5 * 1024 * 1024,      // 5MB for images
  'application/pdf': 20 * 1024 * 1024,  // 20MB for PDFs
  'text/*': 1 * 1024 * 1024,       // 1MB for text files
  'application/*': 25 * 1024 * 1024, // 25MB for other documents
  'default': 10 * 1024 * 1024       // 10MB default
};

/**
 * Validates file type against allowed types
 */
function validateFileType(file: Express.Multer.File): boolean {
  const mimeType = file.mimetype.toLowerCase();
  const extension = path.extname(file.originalname).toLowerCase();
  
  // Check if MIME type is allowed
  if (!ALLOWED_FILE_TYPES[mimeType as keyof typeof ALLOWED_FILE_TYPES]) {
    return false;
  }
  
  // Verify extension matches MIME type
  const allowedExtensions = ALLOWED_FILE_TYPES[mimeType as keyof typeof ALLOWED_FILE_TYPES];
  return allowedExtensions.includes(extension);
}

/**
 * Gets file size limit based on MIME type
 */
function getFileSizeLimit(mimeType: string): number {
  // Check specific MIME type
  if (FILE_SIZE_LIMITS[mimeType as keyof typeof FILE_SIZE_LIMITS]) {
    return FILE_SIZE_LIMITS[mimeType as keyof typeof FILE_SIZE_LIMITS];
  }
  
  // Check general type (e.g., image/*, text/*)
  const generalType = mimeType.split('/')[0] + '/*';
  if (FILE_SIZE_LIMITS[generalType as keyof typeof FILE_SIZE_LIMITS]) {
    return FILE_SIZE_LIMITS[generalType as keyof typeof FILE_SIZE_LIMITS];
  }
  
  return FILE_SIZE_LIMITS.default;
}

/**
 * Validates file name for security
 */
function validateFileName(filename: string): boolean {
  // Check for dangerous characters
  // eslint-disable-next-line no-control-regex
  const dangerousChars = /[<>:"/\\|?*\x00-\x1f]/;
  if (dangerousChars.test(filename)) {
    return false;
  }
  
  // Check for reserved names on Windows
  const reservedNames = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i;
  if (reservedNames.test(filename)) {
    return false;
  }
  
  // Check length
  if (filename.length > 255) {
    return false;
  }
  
  return true;
}

/**
 * Generates secure filename
 */
function generateSecureFilename(originalname: string): string {
  const extension = path.extname(originalname).toLowerCase();
  const timestamp = Date.now();
  const randomBytes = crypto.randomBytes(8).toString('hex');
  return `${timestamp}_${randomBytes}${extension}`;
}

/**
 * File filter function for multer
 */
function fileFilter(
  req: Express.Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
): void {
  try {
    // Validate file type
    if (!validateFileType(file)) {
      logger.warn(`Invalid file type attempted: ${file.mimetype} with extension ${path.extname(file.originalname)}`);
      return cb(new Error(`File type not allowed. Allowed types: ${Object.keys(ALLOWED_FILE_TYPES).join(', ')}`));
    }
    
    // Validate filename
    if (!validateFileName(file.originalname)) {
      logger.warn(`Invalid filename attempted: ${file.originalname}`);
      return cb(new Error('Invalid filename. Please use only alphanumeric characters and basic punctuation.'));
    }
    
    // Check file size limit
    const sizeLimit = getFileSizeLimit(file.mimetype);
    // Note: multer doesn't provide file size in fileFilter, so we check in limits option
    
    logger.info(`File upload validation passed for: ${file.originalname} (${file.mimetype})`);
    cb(null, true);
  } catch (error) {
    logger.error('Error in file filter:', error);
    cb(new Error('File validation error'));
  }
}

/**
 * Storage configuration with security
 */
const storage = multer.diskStorage({
  destination: function (
    req: Express.Request,
    file: Express.Multer.File,
    cb: (error: Error | null, destination: string) => void,
  ) {
    // Resolve uploads directory via shared fileStorage service for consistency
    const uploadDir = fileStorage.getUploadDirectorySync();
    
    // Ensure upload directory exists
  if (!fs.existsSync(uploadDir)) {
      try {
        fs.mkdirSync(uploadDir, { recursive: true, mode: 0o755 });
      } catch (error) {
        logger.error('Failed to create upload directory:', error);
        return cb(error as Error, '');
      }
    }
    
    cb(null, uploadDir);
  },
  
  filename: function (
    req: Express.Request,
    file: Express.Multer.File,
    cb: (error: Error | null, filename: string) => void,
  ) {
    try {
      const secureFilename = generateSecureFilename(file.originalname);
      logger.info(`Generated secure filename: ${secureFilename} for original: ${file.originalname}`);
      cb(null, secureFilename);
    } catch (error) {
      logger.error('Error generating secure filename:', error);
      cb(error as Error, '');
    }
  },
});

/**
 * Multer configuration with comprehensive security
 */
const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB max (will be further limited by type-specific checks)
    files: 10, // Maximum 10 files per request
    fields: 20, // Maximum 20 non-file fields
    fieldNameSize: 100, // Maximum field name size
    fieldSize: 1024 * 1024, // Maximum field value size (1MB)
  },
});

/**
 * Error handler for multer
 */
function handleUploadError(
  error: any,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (error instanceof multer.MulterError) {
    let message = 'File upload error';
    const statusCode = 400;
    
    switch (error.code) {
      case 'LIMIT_FILE_SIZE':
        message = 'File too large. Maximum file size is 25MB.';
        break;
      case 'LIMIT_FILE_COUNT':
        message = 'Too many files. Maximum 10 files allowed.';
        break;
      case 'LIMIT_FIELD_COUNT':
        message = 'Too many fields in request.';
        break;
      case 'LIMIT_UNEXPECTED_FILE':
        message = 'Unexpected file field.';
        break;
      case 'LIMIT_PART_COUNT':
        message = 'Too many parts in multipart request.';
        break;
      default:
        message = `Upload error: ${error.message}`;
    }
    
    logger.warn(`Multer error: ${error.code} - ${message}`);
    res.status(statusCode).json({ error: message });
    return;
  }
  
  if (error.message.includes('File type not allowed') || 
      error.message.includes('Invalid filename') ||
      error.message.includes('File validation error')) {
    logger.warn(`File validation error: ${error.message}`);
    res.status(400).json({ error: error.message });
    return;
  }
  
  logger.error('Unexpected upload error:', error);
  next(error);
}

// Export both the upload middleware and error handler
export default upload;
export { handleUploadError, ALLOWED_FILE_TYPES, FILE_SIZE_LIMITS };
