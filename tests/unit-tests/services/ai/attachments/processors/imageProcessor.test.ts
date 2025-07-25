/**
 * @file Image Processor Tests
 * Tests for enhanced image processor with format conversion and optimization
 * Requirements: 5.1, 5.2, 5.3, 5.4
 */

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { ImageProcessor, ImageProcessingResult, SupportedImageFormat } from '../../../../../../src/services/ai/attachments/processors/imageProcessor';
import { MessageAttachment } from '../../../../../../src/services/ai/types';
import { FileTypeDetectionResult } from '../../../../../../src/services/ai/attachments/fileTypeDetector';

// Mock dependencies
jest.mock('../../../../../../src/lib/logger');
jest.mock('../../../../../../src/lib/fileStorage');

describe('ImageProcessor', () => {
  let processor: ImageProcessor;
  let tempDir: string;
  let testImagePath: string;

  beforeAll(async () => {
    tempDir = path.join(__dirname, 'temp-test-images');
    await fs.promises.mkdir(tempDir, { recursive: true });
    
    // Create a test image
    testImagePath = path.join(tempDir, 'test-image.png');
    await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 }
      }
    })
    .png()
    .toFile(testImagePath);
  });

  beforeEach(() => {
    processor = new ImageProcessor({ tempDir });
  });

  afterEach(async () => {
    await processor.cleanup();
  });

  afterAll(async () => {
    // Clean up test files
    try {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    } catch (error) {
      // Ignore cleanup errors
    }
  });

  describe('Initialization', () => {
    it('should initialize with correct properties', () => {
      expect(processor.type).toBe('image');
      expect(processor.name).toBe('Enhanced Image Processor');
      expect(processor.version).toBe('2.0.0');
      expect(processor.supportedMimeTypes).toContain('image/jpeg');
      expect(processor.supportedMimeTypes).toContain('image/png');
      expect(processor.supportedMimeTypes).toContain('image/webp');
      expect(processor.supportedMimeTypes).toContain('image/tiff');
      expect(processor.supportedMimeTypes).toContain('image/svg+xml');
    });

    it('should support all required image formats', () => {
      const supportedFormats = processor.getSupportedFormats();
      const requiredFormats: SupportedImageFormat[] = ['jpeg', 'png', 'gif', 'webp', 'tiff', 'svg'];
      
      requiredFormats.forEach(format => {
        expect(supportedFormats).toContain(format);
      });
    });
  });

  describe('canProcess', () => {
    it('should accept valid image attachments', async () => {
      const attachment: MessageAttachment = {
        id: 'test-1',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'test.jpg',
        mimeType: 'image/jpeg',
        size: 1024
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/jpeg',
        fileExtension: '.jpg'
      };

      // Mock file storage
      const fileStorage = require('../../../../../../src/lib/fileStorage').default;
      fileStorage.getFilePath = jest.fn().mockResolvedValue(testImagePath);

      const canProcess = await processor.canProcess(attachment, detectionResult);
      expect(canProcess).toBe(true);
    });

    it('should reject non-image attachments', async () => {
      const attachment: MessageAttachment = {
        id: 'test-1',
        type: 'file',
        createdAt: new Date().toISOString()
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'pdf',
        confidence: 0.9,
        isValid: true,
        mimeType: 'application/pdf',
        fileExtension: '.pdf'
      };

      const canProcess = await processor.canProcess(attachment, detectionResult);
      expect(canProcess).toBe(false);
    });

    it('should reject unsupported MIME types', async () => {
      const attachment: MessageAttachment = {
        id: 'test-1',
        type: 'file',
        createdAt: new Date().toISOString(),
        mimeType: 'image/unsupported'
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/unsupported',
        fileExtension: '.unknown'
      };

      const canProcess = await processor.canProcess(attachment, detectionResult);
      expect(canProcess).toBe(false);
    });

    it('should reject files that are too large', async () => {
      const attachment: MessageAttachment = {
        id: 'test-1',
        type: 'file',
        createdAt: new Date().toISOString(),
        mimeType: 'image/jpeg',
        size: 25 * 1024 * 1024 // 25MB - exceeds 20MB limit
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/jpeg',
        fileExtension: '.jpg'
      };

      const canProcess = await processor.canProcess(attachment, detectionResult);
      expect(canProcess).toBe(false);
    });
  });

  describe('Format Conversion', () => {
    it('should convert TIFF to PNG', async () => {
      // Create a test TIFF image
      const tiffPath = path.join(tempDir, 'test.tiff');
      await sharp(testImagePath).tiff().toFile(tiffPath);

      const convertedPath = await processor.convertFormat(tiffPath, 'png');
      
      expect(fs.existsSync(convertedPath)).toBe(true);
      
      const metadata = await sharp(convertedPath).metadata();
      expect(metadata.format).toBe('png');
    });

    it('should convert BMP to JPEG', async () => {
      // Create a test BMP image (Sharp doesn't support BMP output, so we'll simulate)
      const bmpPath = path.join(tempDir, 'test.bmp');
      await sharp(testImagePath).png().toFile(bmpPath); // Use PNG as BMP substitute for test

      const convertedPath = await processor.convertFormat(bmpPath, 'jpeg', { quality: 90 });
      
      expect(fs.existsSync(convertedPath)).toBe(true);
      
      const metadata = await sharp(convertedPath).metadata();
      expect(metadata.format).toBe('jpeg');
    });

    it('should resize images during conversion', async () => {
      const convertedPath = await processor.convertFormat(testImagePath, 'jpeg', {
        maxWidth: 50,
        maxHeight: 50,
        quality: 85
      });
      
      const metadata = await sharp(convertedPath).metadata();
      expect(metadata.width).toBeLessThanOrEqual(50);
      expect(metadata.height).toBeLessThanOrEqual(50);
    });
  });

  describe('Claude 4.0 Optimization', () => {
    it('should optimize images for Claude processing', async () => {
      // Create a large test image
      const largePath = path.join(tempDir, 'large-test.png');
      await sharp({
        create: {
          width: 2000,
          height: 2000,
          channels: 3,
          background: { r: 0, g: 255, b: 0 }
        }
      })
      .png()
      .toFile(largePath);

      const optimized = await processor.optimizeForClaude(largePath);
      
      expect(optimized.width).toBeLessThanOrEqual(1568);
      expect(optimized.height).toBeLessThanOrEqual(1568);
      expect(optimized.buffer).toBeInstanceOf(Buffer);
      expect(optimized.format).toBeDefined();
    });

    it('should convert PNG without transparency to JPEG', async () => {
      // Create PNG without alpha
      const pngPath = path.join(tempDir, 'no-alpha.png');
      await sharp({
        create: {
          width: 100,
          height: 100,
          channels: 3,
          background: { r: 0, g: 0, b: 255 }
        }
      })
      .png()
      .toFile(pngPath);

      const optimized = await processor.optimizeForClaude(pngPath);
      expect(optimized.format).toBe('jpeg');
    });
  });

  describe('Image Processing', () => {
    it('should process JPEG images successfully', async () => {
      const attachment: MessageAttachment = {
        id: 'test-jpeg',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'test.jpg',
        mimeType: 'image/jpeg',
        size: 1024
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/jpeg',
        fileExtension: '.jpg'
      };

      // Mock file storage
      const fileStorage = require('../../../../../../src/lib/fileStorage').default;
      fileStorage.getFilePath = jest.fn().mockResolvedValue(testImagePath);

      const result = await processor.process(attachment, detectionResult, {
        enableParallelProcessing: false,
        maxConcurrentProcessors: 1,
        enableCaching: false,
        compressionLevel: 'light',
        timeoutMs: 5000
      });

      expect(result.status).toBe('success');
      expect(result.imageData).toBeDefined();
      expect(result.imageFormat).toBe('image/png'); // Our test image is PNG
      expect(result.dimensions.width).toBe(100);
      expect(result.dimensions.height).toBe(100);
      expect(result.metadata.analysisHints).toBeInstanceOf(Array);
    });

    it('should generate appropriate analysis hints', async () => {
      const screenshotAttachment: MessageAttachment = {
        id: 'test-screenshot',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'screenshot-ui.png',
        mimeType: 'image/png',
        size: 1024
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/png',
        fileExtension: '.png'
      };

      const fileStorage = require('../../../../../../src/lib/fileStorage').default;
      fileStorage.getFilePath = jest.fn().mockResolvedValue(testImagePath);

      const result = await processor.process(screenshotAttachment, detectionResult, {
        enableParallelProcessing: false,
        maxConcurrentProcessors: 1,
        enableCaching: false,
        compressionLevel: 'light',
        timeoutMs: 5000,
        generateAnalysisHints: true
      } as any);

      expect(result.status).toBe('success');
      expect(result.metadata.analysisHints).toContain(
        expect.stringContaining('screenshot')
      );
    });

    it('should handle processing errors gracefully', async () => {
      const attachment: MessageAttachment = {
        id: 'test-error',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'nonexistent.jpg',
        mimeType: 'image/jpeg',
        size: 1024
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/jpeg',
        fileExtension: '.jpg'
      };

      // Mock file storage to return non-existent path
      const fileStorage = require('../../../../../../src/lib/fileStorage').default;
      fileStorage.getFilePath = jest.fn().mockRejectedValue(new Error('File not found'));

      const result = await processor.process(attachment, detectionResult, {
        enableParallelProcessing: false,
        maxConcurrentProcessors: 1,
        enableCaching: false,
        compressionLevel: 'light',
        timeoutMs: 5000
      });

      expect(result.status).toBe('failed');
      expect(result.error).toBeDefined();
      expect(result.error.code).toBe('IMAGE_PROCESSING_FAILED');
    });
  });

  describe('WebP Support', () => {
    it('should process WebP images', async () => {
      // Create a WebP test image
      const webpPath = path.join(tempDir, 'test.webp');
      await sharp(testImagePath).webp({ quality: 80 }).toFile(webpPath);

      const attachment: MessageAttachment = {
        id: 'test-webp',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'test.webp',
        mimeType: 'image/webp',
        size: 1024
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/webp',
        fileExtension: '.webp'
      };

      const fileStorage = require('../../../../../../src/lib/fileStorage').default;
      fileStorage.getFilePath = jest.fn().mockResolvedValue(webpPath);

      const result = await processor.process(attachment, detectionResult, {
        enableParallelProcessing: false,
        maxConcurrentProcessors: 1,
        enableCaching: false,
        compressionLevel: 'light',
        timeoutMs: 5000
      });

      expect(result.status).toBe('success');
      expect(result.originalFormat).toBe('image/webp');
    });
  });

  describe('SVG Support', () => {
    it('should handle SVG conversion requirement', async () => {
      const attachment: MessageAttachment = {
        id: 'test-svg',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'test.svg',
        mimeType: 'image/svg+xml',
        size: 1024
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/svg+xml',
        fileExtension: '.svg'
      };

      // SVG processing would require conversion to PNG
      // For this test, we'll verify the processor recognizes SVG format
      const canProcess = await processor.canProcess(attachment, detectionResult);
      expect(canProcess).toBe(true);
      expect(processor.supportedMimeTypes).toContain('image/svg+xml');
    });
  });

  describe('Health Status', () => {
    it('should provide health status information', async () => {
      const healthStatus = await processor.getHealthStatus();
      
      expect(healthStatus).toHaveProperty('isHealthy');
      expect(healthStatus).toHaveProperty('totalProcessed');
      expect(healthStatus).toHaveProperty('averageProcessingTime');
      expect(healthStatus).toHaveProperty('errorRate');
      expect(healthStatus).toHaveProperty('activeJobs');
      expect(healthStatus.isHealthy).toBe(true);
    });
  });

  describe('Metadata Generation', () => {
    it('should generate comprehensive metadata', async () => {
      const attachment: MessageAttachment = {
        id: 'test-metadata',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'chart-data.png',
        mimeType: 'image/png',
        size: 2048
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/png',
        fileExtension: '.png'
      };

      const fileStorage = require('../../../../../../src/lib/fileStorage').default;
      fileStorage.getFilePath = jest.fn().mockResolvedValue(testImagePath);

      const result = await processor.process(attachment, detectionResult, {
        enableParallelProcessing: false,
        maxConcurrentProcessors: 1,
        enableCaching: false,
        compressionLevel: 'light',
        timeoutMs: 5000
      });

      expect(result.metadata).toHaveProperty('originalFileName');
      expect(result.metadata).toHaveProperty('originalFormat');
      expect(result.metadata).toHaveProperty('processedFormat');
      expect(result.metadata).toHaveProperty('dimensions');
      expect(result.metadata).toHaveProperty('processingTime');
      expect(result.metadata).toHaveProperty('analysisHints');
      expect(result.metadata.originalFileName).toBe('chart-data.png');
      expect(result.metadata.analysisHints).toContain(
        expect.stringContaining('chart')
      );
    });
  });

  describe('Error Recovery', () => {
    it('should provide meaningful error messages', async () => {
      const attachment: MessageAttachment = {
        id: 'test-error-recovery',
        type: 'file',
        createdAt: new Date().toISOString(),
        documentId: 'doc-1',
        name: 'corrupted.jpg',
        mimeType: 'image/jpeg',
        size: 1024
      } as any;

      const detectionResult: FileTypeDetectionResult = {
        detectedType: 'image',
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/jpeg',
        fileExtension: '.jpg'
      };

      const fileStorage = require('../../../../../../src/lib/fileStorage').default;
      fileStorage.getFilePath = jest.fn().mockRejectedValue(new Error('File not found'));

      const result = await processor.process(attachment, detectionResult, {
        enableParallelProcessing: false,
        maxConcurrentProcessors: 1,
        enableCaching: false,
        compressionLevel: 'light',
        timeoutMs: 5000
      });

      expect(result.status).toBe('failed');
      expect(result.error).toBeDefined();
      expect(result.error.recoverable).toBe(true);
      expect(result.error.suggestedActions).toBeInstanceOf(Array);
      expect(result.error.suggestedActions.length).toBeGreaterThan(0);
    });
  });
});