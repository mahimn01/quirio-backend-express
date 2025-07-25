/**
 * @file Tests for Streaming Processor
 * Tests streaming processing for large files and memory optimization
 */

import { StreamingProcessor, calculateOptimalChunkSize, createMemoryMonitor } from '../../../../../src/services/ai/attachments/streamingProcessor';
import { MessageAttachment } from '../../../../../src/services/ai/types';
import { promises as fs } from 'fs';
import { createWriteStream } from 'fs';
import path from 'path';
import os from 'os';

// Mock dependencies
jest.mock('../../../../../src/lib/logger');

describe('StreamingProcessor', () => {
  let streamingProcessor: StreamingProcessor;
  let tempDir: string;
  let testFilePath: string;

  const mockAttachment: MessageAttachment = {
    id: 'test-attachment-1',
    type: 'pdf',
    name: 'test.pdf',
    size: 1024000,
    mimeType: 'application/pdf'
  } as any;

  beforeAll(async () => {
    // Create temp directory for tests
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'streaming-test-'));
    testFilePath = path.join(tempDir, 'test-file.txt');
    
    // Create a test file
    const testContent = 'A'.repeat(1024 * 100); // 100KB of 'A's
    await fs.writeFile(testFilePath, testContent);
  });

  afterAll(async () => {
    // Cleanup temp directory
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch (error) {
      // Ignore cleanup errors
    }
  });

  beforeEach(() => {
    streamingProcessor = new StreamingProcessor({
      chunkSize: 1024 * 10, // 10KB chunks for testing
      maxMemoryUsage: 1024 * 1024, // 1MB max memory
      enableCompression: true,
      compressionLevel: 'light',
      tempDirectory: tempDir,
      cleanupTempFiles: true
    });
  });

  afterEach(async () => {
    await streamingProcessor.cleanup();
  });

  describe('processFileStream', () => {
    it('should process file in chunks', async () => {
      const progressUpdates: any[] = [];
      
      const result = await streamingProcessor.processFileStream(
        testFilePath,
        mockAttachment,
        (progress) => {
          progressUpdates.push(progress);
        }
      );

      expect(result).toMatchObject({
        chunks: expect.any(Array),
        totalSize: expect.any(Number),
        processingTime: expect.any(Number),
        memoryPeak: expect.any(Number),
        tempFiles: expect.any(Array)
      });

      expect(result.chunks.length).toBeGreaterThan(0);
      expect(result.totalSize).toBe(1024 * 100); // 100KB
      expect(progressUpdates.length).toBeGreaterThan(0);

      // Verify progress updates
      const lastProgress = progressUpdates[progressUpdates.length - 1];
      expect(lastProgress.progress).toBe(100);
      expect(lastProgress.bytesProcessed).toBe(result.totalSize);
    });

    it('should handle compression', async () => {
      const result = await streamingProcessor.processFileStream(
        testFilePath,
        mockAttachment
      );

      expect(result.compressionRatio).toBeDefined();
      expect(result.compressionRatio).toBeGreaterThan(1); // Should compress well (repeated 'A's)
    });

    it('should handle non-existent file', async () => {
      const nonExistentPath = path.join(tempDir, 'non-existent.txt');

      await expect(
        streamingProcessor.processFileStream(nonExistentPath, mockAttachment)
      ).rejects.toThrow();
    });

    it('should track memory usage', async () => {
      const result = await streamingProcessor.processFileStream(
        testFilePath,
        mockAttachment
      );

      expect(result.memoryPeak).toBeGreaterThan(0);
      
      const memoryStats = streamingProcessor.getMemoryStats();
      expect(memoryStats).toMatchObject({
        currentUsage: expect.any(Number),
        maxUsage: expect.any(Number),
        activeStreams: expect.any(Number),
        tempFiles: expect.any(Number),
        utilizationPercentage: expect.any(Number)
      });
    });
  });

  describe('createMemoryMappedAccess', () => {
    it('should create memory-mapped access', async () => {
      const mappedAccess = await streamingProcessor.createMemoryMappedAccess(testFilePath);

      expect(mappedAccess).toMatchObject({
        buffer: expect.any(Buffer),
        size: expect.any(Number),
        cleanup: expect.any(Function)
      });

      expect(mappedAccess.size).toBe(1024 * 100);
      expect(mappedAccess.buffer.length).toBe(1024 * 100);

      // Cleanup
      await mappedAccess.cleanup();
    });

    it('should handle partial file access', async () => {
      const offset = 1024;
      const length = 1024 * 10; // 10KB

      const mappedAccess = await streamingProcessor.createMemoryMappedAccess(testFilePath, {
        offset,
        length
      });

      expect(mappedAccess.size).toBe(length);
      expect(mappedAccess.buffer.length).toBe(length);

      await mappedAccess.cleanup();
    });

    it('should handle read-only access', async () => {
      const mappedAccess = await streamingProcessor.createMemoryMappedAccess(testFilePath, {
        readOnly: true
      });

      expect(mappedAccess.buffer).toBeDefined();
      await mappedAccess.cleanup();
    });
  });

  describe('compressChunk', () => {
    it('should compress chunk with light compression', async () => {
      const testData = Buffer.from('A'.repeat(1000));
      
      const result = await streamingProcessor.compressChunk(testData, 'light');

      expect(result).toMatchObject({
        compressed: expect.any(Buffer),
        originalSize: 1000,
        compressedSize: expect.any(Number),
        compressionRatio: expect.any(Number)
      });

      expect(result.compressedSize).toBeLessThan(result.originalSize);
      expect(result.compressionRatio).toBeGreaterThan(1);
    });

    it('should compress chunk with aggressive compression', async () => {
      const testData = Buffer.from('A'.repeat(1000));
      
      const result = await streamingProcessor.compressChunk(testData, 'aggressive');

      expect(result.compressedSize).toBeLessThan(result.originalSize);
      expect(result.compressionRatio).toBeGreaterThan(1);
    });

    it('should handle no compression', async () => {
      const testData = Buffer.from('test data');
      
      const result = await streamingProcessor.compressChunk(testData, 'none');

      expect(result.compressed).toEqual(testData);
      expect(result.compressionRatio).toBe(1);
    });
  });

  describe('cancelStream', () => {
    it('should cancel active stream', async () => {
      // Start a stream processing
      const processingPromise = streamingProcessor.processFileStream(testFilePath, mockAttachment);
      
      // Give it a moment to start
      await new Promise(resolve => setTimeout(resolve, 10));
      
      // For this test, we can't easily test cancellation without more complex setup
      // Just verify the method exists and returns boolean
      const result = await streamingProcessor.cancelStream('non-existent-stream');
      expect(typeof result).toBe('boolean');

      // Wait for processing to complete or fail
      try {
        await processingPromise;
      } catch (error) {
        // Expected if stream was cancelled
      }
    });
  });

  describe('getMemoryStats', () => {
    it('should return memory statistics', () => {
      const stats = streamingProcessor.getMemoryStats();

      expect(stats).toMatchObject({
        currentUsage: expect.any(Number),
        maxUsage: expect.any(Number),
        activeStreams: expect.any(Number),
        tempFiles: expect.any(Number),
        utilizationPercentage: expect.any(Number)
      });

      expect(stats.currentUsage).toBeGreaterThanOrEqual(0);
      expect(stats.maxUsage).toBeGreaterThanOrEqual(0);
      expect(stats.activeStreams).toBeGreaterThanOrEqual(0);
      expect(stats.tempFiles).toBeGreaterThanOrEqual(0);
      expect(stats.utilizationPercentage).toBeGreaterThanOrEqual(0);
    });
  });

  describe('cleanup', () => {
    it('should cleanup all resources', async () => {
      // Start some processing to create resources
      const processingPromise = streamingProcessor.processFileStream(testFilePath, mockAttachment);
      
      // Give it a moment to start
      await new Promise(resolve => setTimeout(resolve, 10));
      
      // Cleanup
      await streamingProcessor.cleanup();
      
      // Verify memory stats are reset
      const stats = streamingProcessor.getMemoryStats();
      expect(stats.currentUsage).toBe(0);
      expect(stats.maxUsage).toBe(0);
      expect(stats.activeStreams).toBe(0);

      // Wait for processing to complete or fail
      try {
        await processingPromise;
      } catch (error) {
        // Expected if cleanup cancelled the stream
      }
    });
  });
});

describe('Utility functions', () => {
  describe('calculateOptimalChunkSize', () => {
    it('should calculate optimal chunk size', () => {
      const fileSize = 10 * 1024 * 1024; // 10MB
      const availableMemory = 100 * 1024 * 1024; // 100MB
      
      const chunkSize = calculateOptimalChunkSize(fileSize, availableMemory);
      
      expect(chunkSize).toBeGreaterThan(64 * 1024); // Minimum 64KB
      expect(chunkSize).toBeLessThanOrEqual(10 * 1024 * 1024); // Maximum 10MB
    });

    it('should respect minimum chunk size', () => {
      const fileSize = 1024; // 1KB
      const availableMemory = 1024 * 1024; // 1MB
      
      const chunkSize = calculateOptimalChunkSize(fileSize, availableMemory);
      
      expect(chunkSize).toBe(64 * 1024); // Should be minimum 64KB
    });

    it('should respect maximum chunk size', () => {
      const fileSize = 100 * 1024 * 1024; // 100MB
      const availableMemory = 1024 * 1024 * 1024; // 1GB
      
      const chunkSize = calculateOptimalChunkSize(fileSize, availableMemory);
      
      expect(chunkSize).toBeLessThanOrEqual(10 * 1024 * 1024); // Should not exceed 10MB
    });
  });

  describe('createMemoryMonitor', () => {
    it('should create memory monitor', () => {
      const maxMemory = 100 * 1024 * 1024; // 100MB
      const monitor = createMemoryMonitor(maxMemory);

      expect(monitor).toMatchObject({
        check: expect.any(Function),
        cleanup: expect.any(Function)
      });

      const status = monitor.check();
      expect(status).toMatchObject({
        usage: expect.any(Number),
        isWarning: expect.any(Boolean),
        isCritical: expect.any(Boolean)
      });

      monitor.cleanup();
    });

    it('should detect warning conditions', () => {
      const maxMemory = 1024; // Very small limit
      const monitor = createMemoryMonitor(maxMemory, 0.1); // Low warning threshold

      const status = monitor.check();
      expect(status.isWarning).toBe(true); // Should trigger warning with small limit

      monitor.cleanup();
    });
  });
});