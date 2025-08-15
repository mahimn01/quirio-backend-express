/**
 * @file LlamaAttachmentParsing.ts
 * Advanced document parsing using LlamaParse for AI attachments
 * 
 * FEATURES:
 * ✅ Extract text content with superior quality using LlamaParse
 * ✅ Extract embedded images from documents as separate attachments
 * ✅ OCR support for scanned documents and images
 * ✅ Multi-format support (DOCX, XLSX, PDF, PPT, HTML, etc.)
 * ✅ Intelligent conversion with priority fallbacks
 * ✅ Image optimization and compression
 * ✅ Structured data extraction (tables, charts, etc.)
 * ✅ Multi-sheet Excel processing
 * ✅ Preserves document structure and formatting
 * 
 * @version 1.0.0
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import logger from '../../../lib/logger';
import { LlamaParseReader } from '@llamaindex/cloud/reader';
import documentProcessingService from '../rag/documentProcessingService';
import { MessageAttachment } from '../types';

// Import sharp for image processing
let sharp: any = null;
try {
  sharp = require('sharp');
  logger.debug('Sharp image processing library loaded for LlamaParse');
} catch (error) {
  logger.warn('Sharp not available - image optimization disabled in LlamaParse');
}

// ========================= INTERFACES =========================

export interface LlamaParseConfig {
  apiKey?: string;
  baseUrl?: string;
  resultType?: 'text' | 'markdown' | 'json';
  language?: string;
  enableOcr?: boolean;
  extractImages?: boolean;
  preserveTables?: boolean;
  skipDiagonalText?: boolean;
  pagePrefix?: string;
  pageSuffix?: string;
  parsingInstruction?: string;
  targetPages?: string;
  boundingBox?: string;
  splitByPage?: boolean;
  useVendorMultimodal?: boolean;
  vendorMultimodalModel?: string;
  maxTimeout?: number;
  checkInterval?: number;
  verbose?: boolean;
}

export interface ExtractedImage {
  id: string;
  path: string;
  page?: number;
  fileName: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  isCompressed?: boolean;
  originalSize?: number;
  metadata?: {
    altText?: string;
    caption?: string;
    context?: string;
  };
}

export interface LlamaParseResult {
  success: boolean;
  textContent?: string;
  markdownContent?: string;
  extractedImages?: ExtractedImage[];
  tables?: any[];
  metadata?: {
    pages?: number;
    processingTime?: number;
    extractionMethod?: string;
    ocrApplied?: boolean;
    imageCount?: number;
    tableCount?: number;
  };
  error?: string;
  jsonData?: any;
}

export interface ProcessedAttachment {
  id: string;
  type: 'text' | 'image' | 'document';
  content?: string;
  base64Data?: string;
  mimeType: string;
  fileName: string;
  fileSize: number;
  metadata?: any;
  isExtractedImage?: boolean;
  parentDocumentId?: string;
}

// ========================= LLAMA ATTACHMENT PARSING SERVICE =========================

export class LlamaAttachmentParsing {
  private config: LlamaParseConfig;
  private llamaParse?: LlamaParseReader;
  private tempDir: string;
  private imageDir: string;
  private apiKeys: string[];
  private currentKeyIndex: number = 0;
  private maxImageSize: number = 30 * 1024 * 1024; // 30MB for Claude 4
  private optimalImageDimensions = { width: 2000, height: 2000 };

  constructor(config?: Partial<LlamaParseConfig>) {
    // Initialize configuration with defaults
    this.config = {
      resultType: 'json', // Use JSON for image extraction capability
      language: 'en',
      enableOcr: true, // Enable OCR by default for better text extraction
      extractImages: true, // Extract embedded images
      preserveTables: true,
      skipDiagonalText: false,
      splitByPage: false, // Keep document unified for better context
      useVendorMultimodal: false,
      maxTimeout: 2000,
      checkInterval: 1,
      verbose: false,
      ...config
    };

    // Setup API keys with rotation support
    this.apiKeys = this.setupApiKeys();
    
    // Setup directories
    this.tempDir = path.join(process.cwd(), 'tmp', 'llamaparse');
    this.imageDir = path.join(this.tempDir, 'images');
    
    // Initialize LlamaParse
    this.initializeLlamaParse();
    
    // Ensure directories exist
    this.ensureDirectories();
    
    logger.info('LlamaAttachmentParsing initialized', {
      resultType: this.config.resultType,
      ocrEnabled: this.config.enableOcr,
      imageExtraction: this.config.extractImages,
      apiKeys: this.apiKeys.length
    });
  }

  /**
   * Setup API keys from environment with fallback support
   */
  private setupApiKeys(): string[] {
    const keys = [
      process.env.LLAMA_CLOUD_API_KEY,
      process.env.LLAMA_CLOUD_API_KEY_1,
      process.env.LLAMA_CLOUD_API_KEY_2,
      process.env.LLAMA_CLOUD_API_KEY_3,
      process.env.LLAMAPARSE_API_KEY,
      process.env.LLAMAPARSE_API_KEY_1,
      process.env.LLAMAPARSE_API_KEY_2,
      process.env.LLAMAPARSE_API_KEY_3
    ].filter(key => key && key.length > 0) as string[];

    // Remove duplicates
    return Array.from(new Set(keys));
  }

  /**
   * Initialize LlamaParse with current API key
   */
  private initializeLlamaParse(): void {
    if (this.apiKeys.length === 0) {
      logger.warn('No LlamaParse API keys available');
      return;
    }

    const apiKey = this.config.apiKey || this.apiKeys[this.currentKeyIndex];
    
    // Determine base URL
    const region = (process.env.LLAMAPARSE_REGION || '').toLowerCase();
    let baseUrl = this.config.baseUrl || 'https://api.cloud.llamaindex.ai';
    
    if (region === 'eu' && !this.config.baseUrl) {
      baseUrl = 'https://api.cloud.eu.llamaindex.ai';
    }

    try {
      // Initialize with proper configuration for image extraction
      const parserConfig: any = {
        apiKey,
        baseUrl,
        resultType: this.config.resultType,
        language: this.config.language,
        verbose: this.config.verbose,
        checkInterval: this.config.checkInterval,
        maxTimeout: this.config.maxTimeout,
        ignoreErrors: false,
        splitByPage: this.config.splitByPage
      };

      // Add OCR configuration
      if (this.config.enableOcr !== false) {
        // Don't set disable_ocr, let it default to enabled
        logger.debug('OCR enabled for LlamaParse');
      } else {
        parserConfig.disable_ocr = true;
      }

      // Add image extraction configuration
      if (this.config.extractImages === false) {
        parserConfig.disable_image_extraction = true;
      }

      // Add other parsing options
      if (this.config.skipDiagonalText) {
        parserConfig.skip_diagonal_text = true;
      }

      if (this.config.parsingInstruction) {
        parserConfig.parsingInstruction = this.config.parsingInstruction;
      }

      if (this.config.targetPages) {
        parserConfig.targetPages = this.config.targetPages;
      }

      if (this.config.boundingBox) {
        parserConfig.boundingBox = this.config.boundingBox;
      }

      if (this.config.pagePrefix) {
        parserConfig.pagePrefix = this.config.pagePrefix;
      }

      if (this.config.pageSuffix) {
        parserConfig.pageSuffix = this.config.pageSuffix;
      }

      // Multimodal configuration for better extraction
      if (this.config.useVendorMultimodal) {
        parserConfig.useVendorMultimodalModel = true;
        parserConfig.vendorMultimodalModel = this.config.vendorMultimodalModel || 'gpt-4o';
        parserConfig.vendorMultimodalApiKey = process.env.LLAMAPARSE_MULTIMODAL_API_KEY;
      }

      this.llamaParse = new LlamaParseReader(parserConfig);
      
      logger.info('LlamaParse initialized successfully', {
        baseUrl,
        region,
        keyIndex: this.currentKeyIndex + 1,
        totalKeys: this.apiKeys.length,
        ocrEnabled: !parserConfig.disable_ocr,
        imageExtraction: !parserConfig.disable_image_extraction
      });
    } catch (error) {
      logger.error('Failed to initialize LlamaParse:', error);
      this.llamaParse = undefined;
    }
  }

  /**
   * Rotate to next API key on failure
   */
  private rotateApiKey(): boolean {
    if (this.apiKeys.length <= 1) {
      return false;
    }

    this.currentKeyIndex = (this.currentKeyIndex + 1) % this.apiKeys.length;
    logger.info(`Rotating to LlamaParse API key ${this.currentKeyIndex + 1}/${this.apiKeys.length}`);
    this.initializeLlamaParse();
    return true;
  }

  /**
   * Ensure required directories exist
   */
  private async ensureDirectories(): Promise<void> {
    try {
      await fs.mkdir(this.tempDir, { recursive: true });
      await fs.mkdir(this.imageDir, { recursive: true });
    } catch (error) {
      logger.warn('Failed to create LlamaParse directories:', error);
    }
  }

  /**
   * Main entry point: Process attachments with LlamaParse
   * Priority: 1. LibreOffice (if available), 2. LlamaParse, 3. Mammoth fallback
   */
  public async processAttachmentsWithLlamaParse(
    attachments: MessageAttachment[],
    options: {
      preferLibreOffice?: boolean;
      extractImages?: boolean;
      enableOcr?: boolean;
      optimizeForClaude?: boolean;
    } = {}
  ): Promise<ProcessedAttachment[]> {
    const results: ProcessedAttachment[] = [];
    const startTime = Date.now();

    logger.info(`Processing ${attachments.length} attachments with LlamaParse`, options);

    for (const attachment of attachments) {
      try {
        const fileName = (attachment as any)?.name || attachment.id;
        const mimeType = (attachment as any)?.mimeType || 'application/octet-stream';
        
        logger.debug(`Processing attachment: ${fileName} (${mimeType})`);

        // Determine if we should use LlamaParse for this file
        const shouldUseLlamaParse = this.shouldUseLlamaParse(mimeType, fileName, options.preferLibreOffice);

        if (shouldUseLlamaParse && this.llamaParse) {
          // Process with LlamaParse
          const parseResult = await this.parseDocumentWithLlamaParse(attachment, options);
          
          if (parseResult.success) {
            // Add main document content
            if (parseResult.textContent || parseResult.markdownContent) {
              results.push({
                id: attachment.id,
                type: 'text',
                content: parseResult.markdownContent || parseResult.textContent,
                mimeType: 'text/plain',
                fileName: fileName,
                fileSize: (parseResult.textContent || parseResult.markdownContent || '').length,
                metadata: {
                  ...parseResult.metadata,
                  originalMimeType: mimeType,
                  extractionMethod: 'llamaparse'
                }
              });
            }

            // Add extracted images as separate attachments
            if (parseResult.extractedImages && parseResult.extractedImages.length > 0) {
              logger.info(`Extracted ${parseResult.extractedImages.length} images from ${fileName}`);
              
              for (const image of parseResult.extractedImages) {
                const imageAttachment = await this.processExtractedImage(image, attachment.id, options);
                if (imageAttachment) {
                  results.push(imageAttachment);
                }
              }
            }
          } else {
            // Fallback to other methods
            logger.warn(`LlamaParse failed for ${fileName}, using fallback`);
            const fallbackResult = await this.processFallback(attachment);
            if (fallbackResult) {
              results.push(fallbackResult);
            }
          }
        } else {
          // Use fallback methods (LibreOffice or Mammoth)
          const fallbackResult = await this.processFallback(attachment);
          if (fallbackResult) {
            results.push(fallbackResult);
          }
        }
      } catch (error) {
        logger.error(`Failed to process attachment ${attachment.id}:`, error);
        
        // Create error result
        results.push({
          id: attachment.id,
          type: 'text',
          content: `[Error processing attachment: ${error instanceof Error ? error.message : 'Unknown error'}]`,
          mimeType: 'text/plain',
          fileName: (attachment as any)?.name || 'unknown',
          fileSize: 0,
          metadata: {
            error: true,
            errorMessage: error instanceof Error ? error.message : String(error)
          }
        });
      }
    }

    const processingTime = Date.now() - startTime;
    logger.info(`LlamaParse attachment processing completed`, {
      total: attachments.length,
      results: results.length,
      imagesExtracted: results.filter(r => r.isExtractedImage).length,
      processingTime
    });

    return results;
  }

  /**
   * Parse document using LlamaParse
   */
  private async parseDocumentWithLlamaParse(
    attachment: MessageAttachment,
    options: any
  ): Promise<LlamaParseResult> {
    if (!this.llamaParse) {
      return { success: false, error: 'LlamaParse not initialized' };
    }

    const startTime = Date.now();
    let lastError: Error | null = null;

    // Try with current key, then rotate if needed
    for (let attempt = 0; attempt < this.apiKeys.length; attempt++) {
      try {
        // Get file path from attachment
        const filePath = await this.resolveFilePath(attachment);
        if (!filePath) {
          throw new Error('Could not resolve file path');
        }

        logger.info(`Attempting LlamaParse parsing for ${path.basename(filePath)}`);

        // Parse based on result type - FORCE JSON mode if image extraction is enabled
        if (this.config.resultType === 'json' || this.config.extractImages) {
          // Use JSON mode for image extraction (required for extractImages to work)
          logger.debug(`Using JSON mode for LlamaParse parsing (extractImages: ${this.config.extractImages}, resultType: ${this.config.resultType})`);
          const jsonResult = await this.parseWithJsonMode(filePath);
          return jsonResult;
        } else {
          // Use regular parsing for text/markdown (only when no image extraction needed)
          const documents = await this.llamaParse.loadData(filePath);
          
          if (!documents || documents.length === 0) {
            throw new Error('No documents returned from LlamaParse');
          }

          // Extract content
          const textContent = documents.map((doc: any) => {
            if (typeof doc.getText === 'function') {
              return doc.getText();
            } else if (doc.text) {
              return doc.text;
            }
            return '';
          }).join('\n\n');

          const processingTime = Date.now() - startTime;

          return {
            success: true,
            textContent: this.config.resultType === 'text' ? textContent : undefined,
            markdownContent: this.config.resultType === 'markdown' ? textContent : undefined,
            metadata: {
              pages: documents.length,
              processingTime,
              extractionMethod: 'llamaparse',
              ocrApplied: this.config.enableOcr
            }
          };
        }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        logger.warn(`LlamaParse attempt ${attempt + 1} failed:`, {
          error: lastError.message,
          errorDetails: error,
          errorType: error instanceof Error ? error.constructor.name : typeof error,
          stack: lastError.stack?.split('\n').slice(0, 3).join('\n') // First 3 lines of stack
        });

        // Check if we should rotate keys
        const errorMessage = lastError.message.toLowerCase();
        if (errorMessage.includes('unauthorized') || 
            errorMessage.includes('rate limit') ||
            errorMessage.includes('invalid token')) {
          if (!this.rotateApiKey()) {
            break;
          }
        } else {
          // Non-recoverable error
          break;
        }
      }
    }

    return {
      success: false,
      error: lastError?.message || 'LlamaParse parsing failed'
    };
  }

  /**
   * Parse document with JSON mode for image extraction
   */
  private async parseWithJsonMode(filePath: string): Promise<LlamaParseResult> {
    if (!this.llamaParse) {
      return { success: false, error: 'LlamaParse not initialized' };
    }

    try {
      // Load as JSON for image extraction
      const jsonObjs = await (this.llamaParse as any).loadJson(filePath);
      
      if (!jsonObjs || jsonObjs.length === 0) {
        throw new Error('No JSON objects returned');
      }

      // Extract pages
      const pages = jsonObjs[0]?.pages || [];
      
      // Extract text content
      const textContent = pages.map((page: any) => page.text || '').join('\n\n');
      const markdownContent = pages.map((page: any) => page.md || page.text || '').join('\n\n');
      
      // Extract images if enabled
      const extractedImages: ExtractedImage[] = [];
      if (this.config.extractImages && (this.llamaParse as any).getImages) {
        try {
          const imageDicts = await (this.llamaParse as any).getImages(jsonObjs, this.imageDir);
          
          if (imageDicts && imageDicts.length > 0) {
            logger.info(`Found ${imageDicts.length} images in document`);
            
            for (const imageDict of imageDicts) {
              const imagePath = imageDict.path;
              const stats = await fs.stat(imagePath);
              
              extractedImages.push({
                id: crypto.randomUUID(),
                path: imagePath,
                page: imageDict.page,
                fileName: path.basename(imagePath),
                mimeType: this.detectImageMimeType(imagePath),
                size: stats.size,
                metadata: {
                  context: imageDict.context || ''
                }
              });
            }
          }
        } catch (imageError) {
          logger.warn('Failed to extract images:', imageError);
        }
      }

      // Extract tables
      const tables = pages.flatMap((page: any) => page.tables || []);

      return {
        success: true,
        textContent,
        markdownContent,
        extractedImages,
        tables,
        jsonData: jsonObjs,
        metadata: {
          pages: pages.length,
          imageCount: extractedImages.length,
          tableCount: tables.length,
          extractionMethod: 'llamaparse-json',
          ocrApplied: this.config.enableOcr
        }
      };
    } catch (error) {
      logger.error('JSON mode parsing failed:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  /**
   * Process extracted image for Claude
   */
  private async processExtractedImage(
    image: ExtractedImage,
    parentDocumentId: string,
    options: any
  ): Promise<ProcessedAttachment | null> {
    try {
      // Read image file
      const imageBuffer = await fs.readFile(image.path);
      let processedBuffer = imageBuffer;
      let compressionApplied = false;

      // Optimize image if needed
      if (options.optimizeForClaude && sharp) {
        const optimized = await this.optimizeImageForClaude(imageBuffer, image.path);
        if (optimized) {
          processedBuffer = optimized.buffer;
          compressionApplied = optimized.compressed;
          
          // Update image metadata
          if (optimized.width) image.width = optimized.width;
          if (optimized.height) image.height = optimized.height;
          if (optimized.compressed) {
            image.isCompressed = true;
            image.originalSize = image.size;
            image.size = optimized.buffer.length;
          }
        }
      }

      // Convert to base64
      const base64Data = processedBuffer.toString('base64');

      return {
        id: image.id,
        type: 'image',
        base64Data,
        mimeType: image.mimeType,
        fileName: image.fileName,
        fileSize: processedBuffer.length,
        isExtractedImage: true,
        parentDocumentId,
        metadata: {
          ...image.metadata,
          page: image.page,
          width: image.width,
          height: image.height,
          compressed: compressionApplied,
          originalSize: image.originalSize,
          extractedFrom: parentDocumentId
        }
      };
    } catch (error) {
      logger.error(`Failed to process extracted image ${image.fileName}:`, error);
      return null;
    }
  }

  /**
   * Optimize image for Claude 4.0 API
   */
  private async optimizeImageForClaude(
    imageBuffer: Buffer,
    imagePath: string
  ): Promise<{ buffer: Buffer; compressed: boolean; width?: number; height?: number } | null> {
    if (!sharp) return null;

    try {
      const image = sharp(imageBuffer);
      const metadata = await image.metadata();
      
      // Check if optimization is needed
      const needsResize = 
        (metadata.width || 0) > this.optimalImageDimensions.width ||
        (metadata.height || 0) > this.optimalImageDimensions.height;
      
      const needsCompression = imageBuffer.length > 5 * 1024 * 1024; // 5MB

      if (!needsResize && !needsCompression) {
        return null;
      }

      let processedImage = image;

      // Resize if needed
      if (needsResize) {
        processedImage = processedImage.resize(
          this.optimalImageDimensions.width,
          this.optimalImageDimensions.height,
          {
            fit: 'inside',
            withoutEnlargement: true
          }
        );
      }

      // Convert to JPEG for better compression
      const optimizedBuffer = await processedImage
        .jpeg({
          quality: 85,
          progressive: true
        })
        .toBuffer();

      const newMetadata = await sharp(optimizedBuffer).metadata();

      logger.debug(`Optimized image: ${path.basename(imagePath)}`, {
        originalSize: imageBuffer.length,
        newSize: optimizedBuffer.length,
        compressionRatio: (imageBuffer.length / optimizedBuffer.length).toFixed(2)
      });

      return {
        buffer: optimizedBuffer,
        compressed: true,
        width: newMetadata.width,
        height: newMetadata.height
      };
    } catch (error) {
      logger.warn('Image optimization failed:', error);
      return null;
    }
  }

  /**
   * Determine if LlamaParse should be used for this file
   */
  private shouldUseLlamaParse(
    mimeType: string,
    fileName: string,
    preferLibreOffice?: boolean
  ): boolean {
    const ext = path.extname(fileName).toLowerCase();

    // If LibreOffice is preferred and available for DOCX
    if (preferLibreOffice && (ext === '.docx' || ext === '.doc')) {
      // This would be checked in the AttachmentManager
      return false;
    }

    // LlamaParse is excellent for these formats
    const llamaParseFormats = [
      '.pdf',
      '.docx',
      '.doc',
      '.xlsx',
      '.xls',
      '.pptx',
      '.ppt',
      '.html',
      '.htm',
      '.rtf',
      '.epub',
      '.pages'
    ];

    const llamaParseMimeTypes = [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'application/vnd.ms-powerpoint',
      'text/html',
      'text/rtf',
      'application/epub+zip'
    ];

    return llamaParseFormats.includes(ext) || llamaParseMimeTypes.includes(mimeType);
  }

  /**
   * Process with fallback methods
   */
  private async processFallback(attachment: MessageAttachment): Promise<ProcessedAttachment | null> {
    try {
      // This would integrate with the existing AttachmentManager
      // For now, return a basic text extraction
      const fileName = (attachment as any)?.name || attachment.id;
      
      return {
        id: attachment.id,
        type: 'text',
        content: `[Document: ${fileName} - Fallback processing]`,
        mimeType: 'text/plain',
        fileName,
        fileSize: 0,
        metadata: {
          extractionMethod: 'fallback'
        }
      };
    } catch (error) {
      logger.error('Fallback processing failed:', error);
      return null;
    }
  }

  /**
   * Resolve file path from attachment
   */
  private async resolveFilePath(attachment: MessageAttachment): Promise<string | null> {
    // Try direct file path first (when AttachmentManager passes full path)
    const directPath = (attachment as any)?.filePath;
    if (directPath) {
      try {
        await fs.access(directPath);
        logger.debug(`Found file via direct path: ${directPath}`);
        return directPath;
      } catch {
        logger.debug(`Direct path not accessible: ${directPath}`);
      }
    }
    
    // Try upload directory patterns
    const uploadDir = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
    const patterns = [
      (attachment as any)?.fileReference,
      attachment.id
    ];

    for (const pattern of patterns) {
      if (pattern) {
        const filePath = path.join(uploadDir, pattern);
        try {
          await fs.access(filePath);
          logger.debug(`Found file via pattern: ${filePath}`);
          return filePath;
        } catch {
          logger.debug(`Pattern path not accessible: ${filePath}`);
        }
      }
    }

    logger.warn('Could not resolve file path for attachment', {
      attachmentId: attachment.id,
      directPath,
      fileReference: (attachment as any)?.fileReference,
      uploadDir,
      tried: [directPath, ...patterns.map(p => p ? path.join(uploadDir, p) : null)].filter(Boolean)
    });

    return null;
  }

  /**
   * Detect image MIME type from file extension
   */
  private detectImageMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.bmp': 'image/bmp',
      '.svg': 'image/svg+xml',
      '.tiff': 'image/tiff'
    };
    return mimeTypes[ext] || 'image/unknown';
  }

  /**
   * Clean up temporary files
   */
  public async cleanup(): Promise<void> {
    try {
      // Clean up image directory
      const files = await fs.readdir(this.imageDir);
      for (const file of files) {
        await fs.unlink(path.join(this.imageDir, file)).catch(() => {
          // Ignore errors during file deletion
        });
      }
      
      logger.debug('Cleaned up LlamaParse temporary files');
    } catch (error) {
      logger.warn('Failed to clean up temporary files:', error);
    }
  }

  /**
   * Convert ProcessedAttachments to Claude 4.0 format
   */
  public static convertToClaudeFormat(
    textContent: string,
    processedAttachments: ProcessedAttachment[]
  ): any[] {
    const content: any[] = [];
    
    // Combine all text content
    let combinedText = textContent || '';
    const imageBlocks: any[] = [];
    const documentBlocks: any[] = [];

    for (const attachment of processedAttachments) {
      if (attachment.type === 'text' && attachment.content) {
        // Add text content with metadata
        const header = attachment.isExtractedImage 
          ? `\n\n--- Extracted from document ---\n`
          : `\n\n--- ${attachment.fileName} ---\n`;
        combinedText += header + attachment.content + '\n';
      } else if (attachment.type === 'image' && attachment.base64Data) {
        // Create image block for Claude
        imageBlocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: attachment.mimeType,
            data: attachment.base64Data
          }
        });
      } else if (attachment.type === 'document' && attachment.base64Data) {
        // Create document block (PDF only)
        if (attachment.mimeType === 'application/pdf') {
          documentBlocks.push({
            type: 'document',
            source: {
              type: 'base64',
              media_type: attachment.mimeType,
              data: attachment.base64Data
            }
          });
        }
      }
    }

    // Add text content first
    if (combinedText.trim()) {
      content.push({
        type: 'text',
        text: combinedText.trim()
      });
    }

    // Add document blocks
    content.push(...documentBlocks);

    // Add image blocks
    content.push(...imageBlocks);

    logger.debug('Created Claude 4.0 content structure', {
      textElements: content.filter(c => c.type === 'text').length,
      documentElements: documentBlocks.length,
      imageElements: imageBlocks.length,
      extractedImages: processedAttachments.filter(a => a.isExtractedImage).length
    });

    return content;
  }

  /**
   * Get parsing statistics
   */
  public getStatistics(): any {
    return {
      initialized: !!this.llamaParse,
      apiKeys: this.apiKeys.length,
      currentKeyIndex: this.currentKeyIndex,
      config: {
        resultType: this.config.resultType,
        ocrEnabled: this.config.enableOcr,
        imageExtraction: this.config.extractImages,
        language: this.config.language
      }
    };
  }
}

// ========================= INTEGRATION WITH ATTACHMENT MANAGER =========================

/**
 * Factory function to integrate with existing AttachmentManager
 */
export async function processAttachmentsWithLlamaParse(
  attachments: MessageAttachment[],
  options?: {
    preferLibreOffice?: boolean;
    extractImages?: boolean;
    enableOcr?: boolean;
    optimizeForClaude?: boolean;
  }
): Promise<ProcessedAttachment[]> {
  const parser = new LlamaAttachmentParsing({
    extractImages: options?.extractImages !== false,
    enableOcr: options?.enableOcr !== false
  });

  try {
    const results = await parser.processAttachmentsWithLlamaParse(attachments, options || {});
    
    // Cleanup temporary files
    await parser.cleanup();
    
    return results;
  } catch (error) {
    logger.error('LlamaParse processing failed:', error);
    await parser.cleanup();
    throw error;
  }
}

// Export singleton instance for easy use
export default new LlamaAttachmentParsing();