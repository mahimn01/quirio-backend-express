/**
 * @file Image Processor Integration Tests
 * Tests for image processor integration with processor pool
 * Requirements: 5.1, 5.2, 5.3, 5.4
 */

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

import { ImageProcessor } from '../../../../../../src/services/ai/attachments/processors/imageProcessor';
import { ProcessorPool } from '../../../../../../src/services/ai/attachments/processorPool';
import { FileTypeDetector } from '../../../../../../src/services/ai/attachments/fileTypeDetector';

// Mock dependencies
jest.mock('../../../../../../src/lib/logger', () => ({
  info: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn()
}));

jest.mock('../../../../../../src/lib/fileStorage', () => ({
  default: {
    getUploadDirectory: jest.fn().mockResolvedValue('/mock/upload/dir')
  }
}));

describe('ImageProcessor - Integration Tests', () => {
  let processor: ImageProcessor;
  let processorPool: ProcessorPool;
  let fileTypeDetector: FileTypeDetector;
  let tempDir: string;
  let testImagePath: string;

  beforeAll(async () => {
    tempDir = path.join(__dirname, 'temp-integration-images');
    await fs.promises.mkdir(tempDir, { recursive: true });
    
    // Create test images for different formats
    testImagePath = path.join(tempDir, 'test-image.png');
    await sharp({
      create: {
        width: 200,
        height: 200,
        channels: 3,
        background: { r: 255, g: 0, b: 0 }
      }
    })
    .png()
    .toFile(testImagePath);
  });

  beforeEach(() => {
    processor = new ImageProcessor({ tempDir });
    processorPool = new ProcessorPool();
    fileTypeDetector = new FileTypeDetector();
    
    // Register the image processor with the pool
    processorPool.registerProcessor(processor);
  });

  afterEach(async () => {
    await processor.cleanup();
    await processorPool.cleanup();
  });

  afterAll(async () => {
    // Clean up test files
    try {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    } catch (error) {
      // Ignore cleanup errors
    }
  });

  describe('Processor Pool Integration', () => {
    it('should register successfully with processor pool', () => {
      const metrics = processorPool.getMetrics();
      expect(metrics.totalProcessors).toBe(1);
    });

    it('should be selected for image file types', () => {
      const selectedProcessor = processorPool.getProcessor('image');
      expect(selectedProcessor).toBe(processor);
    });

    it('should not be selected for non-image file types', () => {
      const selectedProcessor = processorPool.getProcessor('pdf');
      expect(selectedProcessor).toBeNull();
    });
  });

  describe('File Type Detection Integration', () => {
    it('should detect JPEG images correctly', async () => {
      const mockAttachment = {
        id: 'test-jpeg',
        type: 'file',
        createdAt: new Date().toISOString(),
        name: 'test.jpg',
        mimeType: 'image/jpeg',
        size: 1024
      } as any;

      const detectionResult = await fileTypeDetector.detectAndValidate(mockAttachment);
      
      expect(detectionResult.detectedType).toBe('image');
      expect(detectionResult.isValid).toBe(true);
      expect(detectionResult.mimeType).toBe('image/jpeg');
    });

    it('should detect PNG images correctly', async () => {
      const mockAttachment = {
        id: 'test-png',
        type: 'file',
        createdAt: new Date().toISOString(),
        name: 'test.png',
        mimeType: 'image/png',
        size: 1024
      } as any;

      const detectionResult = await fileTypeDetector.detectAndValidate(mockAttachment);
      
      expect(detectionResult.detectedType).toBe('image');
      expect(detectionResult.isValid).toBe(true);
      expect(detectionResult.mimeType).toBe('image/png');
    });

    it('should detect WebP images correctly', async () => {
      const mockAttachment = {
        id: 'test-webp',
        type: 'file',
        createdAt: new Date().toISOString(),
        name: 'test.webp',
        mimeType: 'image/webp',
        size: 1024
      } as any;

      const detectionResult = await fileTypeDetector.detectAndValidate(mockAttachment);
      
      expect(detectionResult.detectedType).toBe('image');
      expect(detectionResult.isValid).toBe(true);
      expect(detectionResult.mimeType).toBe('image/webp');
    });

    it('should detect SVG images correctly', async () => {
      const mockAttachment = {
        id: 'test-svg',
        type: 'file',
        createdAt: new Date().toISOString(),
        name: 'test.svg',
        mimeType: 'image/svg+xml',
        size: 1024
      } as any;

      const detectionResult = await fileTypeDetector.detectAndValidate(mockAttachment);
      
      expect(detectionResult.detectedType).toBe('image');
      expect(detectionResult.isValid).toBe(true);
      expect(detectionResult.mimeType).toBe('image/svg+xml');
    });

    it('should detect TIFF images correctly', async () => {
      const mockAttachment = {
        id: 'test-tiff',
        type: 'file',
        createdAt: new Date().toISOString(),
        name: 'test.tiff',
        mimeType: 'image/tiff',
        size: 1024
      } as any;

      const detectionResult = await fileTypeDetector.detectAndValidate(mockAttachment);
      
      expect(detectionResult.detectedType).toBe('image');
      expect(detectionResult.isValid).toBe(true);
      expect(detectionResult.mimeType).toBe('image/tiff');
    });
  });

  describe('Format Conversion Requirements', () => {
    it('should support WebP format conversion (Requirement 5.1)', async () => {
      // Create WebP image
      const webpPath = path.join(tempDir, 'test.webp');
      await sharp(testImagePath).webp({ quality: 80 }).toFile(webpPath);

      // Convert to PNG
      const convertedPath = await processor.convertFormat(webpPath, 'png');
      
      expect(fs.existsSync(convertedPath)).toBe(true);
      
      const metadata = await sharp(convertedPath).metadata();
      expect(metadata.format).toBe('png');
    });

    it('should support TIFF format conversion (Requirement 5.2)', async () => {
      // Create TIFF image
      const tiffPath = path.join(tempDir, 'test.tiff');
      await sharp(testImagePath).tiff().toFile(tiffPath);

      // Convert to PNG
      const convertedPath = await processor.convertFormat(tiffPath, 'png');
      
      expect(fs.existsSync(convertedPath)).toBe(true);
      
      const metadata = await sharp(convertedPath).metadata();
      expect(metadata.format).toBe('png');
    });

    it('should provide enhanced image blocks with context (Requirement 5.3)', async () => {
      // Test that the processor supports context generation through analysis hints
      const supportedFormats = processor.getSupportedFormats();
      
      // Verify all required formats are supported for enhanced processing
      expect(supportedFormats).toContain('jpeg');
      expect(supportedFormats).toContain('png');
      expect(supportedFormats).toContain('webp');
      expect(supportedFormats).toContain('tiff');
      expect(supportedFormats).toContain('svg');
      
      // Verify processor capabilities include analysis hints
      expect(processor.processingCapabilities).toContain('analysis_hints');
      expect(processor.processingCapabilities).toContain('claude4_formatting');
    });

    it('should optimize images for Claude 4.0 processing (Requirement 5.4)', async () => {
      // Create a large image that needs optimization
      const largePath = path.join(tempDir, 'large-image.png');
      await sharp({
        create: {
          width: 3000,
          height: 3000,
          channels: 3,
          background: { r: 0, g: 255, b: 0 }
        }
      })
      .png()
      .toFile(largePath);

      const optimized = await processor.optimizeForClaude(largePath);
      
      // Should be resized to Claude's recommended dimensions
      expect(optimized.width).toBeLessThanOrEqual(1568);
      expect(optimized.height).toBeLessThanOrEqual(1568);
      expect(optimized.buffer).toBeInstanceOf(Buffer);
      expect(optimized.format).toBeDefined();
    });
  });

  describe('Error Handling and Recovery', () => {
    it('should handle unsupported formats gracefully', async () => {
      const mockAttachment = {
        id: 'test-unsupported',
        type: 'file',
        createdAt: new Date().toISOString(),
        name: 'test.xyz',
        mimeType: 'image/xyz',
        size: 1024
      } as any;

      const detectionResult = {
        detectedType: 'image' as const,
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/xyz',
        fileExtension: '.xyz'
      };

      const canProcess = await processor.canProcess(mockAttachment, detectionResult);
      expect(canProcess).toBe(false);
    });

    it('should handle file size limits', async () => {
      const mockAttachment = {
        id: 'test-large',
        type: 'file',
        createdAt: new Date().toISOString(),
        name: 'large.jpg',
        mimeType: 'image/jpeg',
        size: 25 * 1024 * 1024 // 25MB - exceeds 20MB limit
      } as any;

      const detectionResult = {
        detectedType: 'image' as const,
        confidence: 0.9,
        isValid: true,
        mimeType: 'image/jpeg',
        fileExtension: '.jpg'
      };

      const canProcess = await processor.canProcess(mockAttachment, detectionResult);
      expect(canProcess).toBe(false);
    });
  });

  describe('Health Monitoring', () => {
    it('should provide health status through processor pool', async () => {
      const healthStatus = await processorPool.getProcessorHealth();
      
      expect(healthStatus).toHaveProperty('Enhanced Image Processor');
      expect(healthStatus['Enhanced Image Processor'].isHealthy).toBe(true);
    });

    it('should track processing metrics', async () => {
      const initialHealth = await processor.getHealthStatus();
      expect(initialHealth.totalProcessed).toBe(0);
      expect(initialHealth.errorRate).toBe(0);
    });
  });
});