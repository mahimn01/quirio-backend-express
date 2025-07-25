/**
 * @file Basic Image Processor Tests
 * Isolated tests for image processor functionality
 * Requirements: 5.1, 5.2, 5.3, 5.4
 */

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

// Import only what we need to test
import { ImageProcessor } from '../../../../../../src/services/ai/attachments/processors/imageProcessor';

// Mock the logger to avoid dependencies
jest.mock('../../../../../../src/lib/logger', () => ({
  info: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn()
}));

// Mock file storage
jest.mock('../../../../../../src/lib/fileStorage', () => ({
  default: {
    getFilePath: jest.fn()
  }
}));

describe('ImageProcessor - Basic Functionality', () => {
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
      const requiredFormats = ['jpeg', 'png', 'gif', 'webp', 'tiff', 'svg'];
      
      requiredFormats.forEach(format => {
        expect(supportedFormats).toContain(format);
      });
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

    it('should convert to JPEG with quality setting', async () => {
      const convertedPath = await processor.convertFormat(testImagePath, 'jpeg', { quality: 90 });
      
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

  describe('WebP Support', () => {
    it('should create WebP images', async () => {
      // Create a WebP test image
      const webpPath = path.join(tempDir, 'test.webp');
      await sharp(testImagePath).webp({ quality: 80 }).toFile(webpPath);

      expect(fs.existsSync(webpPath)).toBe(true);
      
      const metadata = await sharp(webpPath).metadata();
      expect(metadata.format).toBe('webp');
    });

    it('should convert WebP to other formats', async () => {
      // Create a WebP test image
      const webpPath = path.join(tempDir, 'test.webp');
      await sharp(testImagePath).webp({ quality: 80 }).toFile(webpPath);

      const convertedPath = await processor.convertFormat(webpPath, 'png');
      
      expect(fs.existsSync(convertedPath)).toBe(true);
      
      const metadata = await sharp(convertedPath).metadata();
      expect(metadata.format).toBe('png');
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

  describe('Error Handling', () => {
    it('should handle non-existent files gracefully', async () => {
      const nonExistentPath = path.join(tempDir, 'non-existent.jpg');
      
      await expect(processor.convertFormat(nonExistentPath, 'png')).rejects.toThrow();
    });

    it('should handle invalid conversion parameters', async () => {
      await expect(processor.convertFormat(testImagePath, 'jpeg', { quality: 150 })).rejects.toThrow();
    });
  });

  describe('Format Support Verification', () => {
    it('should support JPEG format', () => {
      expect(processor.supportedMimeTypes).toContain('image/jpeg');
    });

    it('should support PNG format', () => {
      expect(processor.supportedMimeTypes).toContain('image/png');
    });

    it('should support WebP format', () => {
      expect(processor.supportedMimeTypes).toContain('image/webp');
    });

    it('should support TIFF format', () => {
      expect(processor.supportedMimeTypes).toContain('image/tiff');
    });

    it('should support SVG format', () => {
      expect(processor.supportedMimeTypes).toContain('image/svg+xml');
    });

    it('should support GIF format', () => {
      expect(processor.supportedMimeTypes).toContain('image/gif');
    });

    it('should support BMP format', () => {
      expect(processor.supportedMimeTypes).toContain('image/bmp');
    });
  });
});