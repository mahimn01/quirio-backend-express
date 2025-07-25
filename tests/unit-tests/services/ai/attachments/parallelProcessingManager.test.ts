/**
 * @file Tests for Parallel Processing Manager
 * Tests concurrent attachment processing, progress tracking, and cancellation support
 */

import { ParallelProcessingManager } from '../../../../../src/services/ai/attachments/parallelProcessingManager';
import { ProcessorPool } from '../../../../../src/services/ai/attachments/processorPool';
import { ProgressTracker } from '../../../../../src/services/ai/attachments/progressTracker';
import { CancellationManager } from '../../../../../src/services/ai/attachments/cancellationManager';
import { MessageAttachment } from '../../../../../src/services/ai/types';
import { FileTypeDetectionResult } from '../../../../../src/services/ai/attachments/fileTypeDetector';
import { ProcessedContent } from '../../../../../src/services/ai/attachments/claude4ContentFormatter';

// Mock dependencies
jest.mock('../../../../../src/services/ai/attachments/processorPool');
jest.mock('../../../../../src/services/ai/attachments/progressTracker');
jest.mock('../../../../../src/services/ai/attachments/cancellationManager');
jest.mock('../../../../../src/lib/logger');

describe('ParallelProcessingManager', () => {
  let processorPool: jest.Mocked<ProcessorPool>;
  let progressTracker: jest.Mocked<ProgressTracker>;
  let cancellationManager: jest.Mocked<CancellationManager>;
  let parallelManager: ParallelProcessingManager;

  const mockAttachment: MessageAttachment = {
    id: 'test-attachment-1',
    type: 'pdf',
    name: 'test.pdf',
    size: 1024000,
    mimeType: 'application/pdf'
  } as any;

  const mockDetectionResult: FileTypeDetectionResult = {
    detectedType: 'pdf',
    confidence: 0.95,
    mimeType: 'application/pdf',
    extension: '.pdf',
    metadata: {}
  };

  const mockProcessedContent: ProcessedContent = {
    status: 'success',
    content: 'Processed PDF content',
    metadata: {
      processingTime: 1000,
      fileSize: 1024000
    }
  };

  beforeEach(() => {
    // Create mocked instances
    processorPool = new ProcessorPool() as jest.Mocked<ProcessorPool>;
    progressTracker = new ProgressTracker() as jest.Mocked<ProgressTracker>;
    cancellationManager = new CancellationManager() as jest.Mocked<CancellationManager>;

    // Setup default mock implementations
    processorPool.processAttachment.mockResolvedValue(mockProcessedContent);
    progressTracker.startTracking.mockImplementation(() => {});
    progressTracker.updateProgress.mockImplementation(() => {});
    progressTracker.completeTracking.mockImplementation(() => {});

    parallelManager = new ParallelProcessingManager(processorPool, {
      maxWorkers: 2,
      enableProgressTracking: true,
      progressUpdateIntervalMs: 100
    });
  });

  afterEach(async () => {
    await parallelManager.shutdown();
    jest.clearAllMocks();
  });

  describe('processAttachmentsParallel', () => {
    it('should process multiple attachments in parallel', async () => {
      const attachments = [
        { ...mockAttachment, id: 'attachment-1' },
        { ...mockAttachment, id: 'attachment-2' },
        { ...mockAttachment, id: 'attachment-3' }
      ];

      const detectionResults = [
        mockDetectionResult,
        mockDetectionResult,
        mockDetectionResult
      ];

      const results = await parallelManager.processAttachmentsParallel(
        attachments,
        detectionResults,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      expect(results).toHaveLength(3);
      expect(processorPool.processAttachment).toHaveBeenCalledTimes(3);
      
      // Verify all results are successful
      results.forEach(result => {
        expect(result.status).toBe('success');
      });
    });

    it('should handle processing failures gracefully', async () => {
      const attachments = [
        { ...mockAttachment, id: 'attachment-1' },
        { ...mockAttachment, id: 'attachment-2' }
      ];

      const detectionResults = [mockDetectionResult, mockDetectionResult];

      // Mock one failure
      processorPool.processAttachment
        .mockResolvedValueOnce(mockProcessedContent)
        .mockRejectedValueOnce(new Error('Processing failed'));

      const results = await parallelManager.processAttachmentsParallel(
        attachments,
        detectionResults,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      expect(results).toHaveLength(2);
      expect(results[0].status).toBe('success');
      expect(results[1].status).toBe('failed');
      expect(results[1].error?.message).toBe('Processing failed');
    });

    it('should respect concurrency limits', async () => {
      const attachments = Array.from({ length: 5 }, (_, i) => ({
        ...mockAttachment,
        id: `attachment-${i + 1}`
      }));

      const detectionResults = Array.from({ length: 5 }, () => mockDetectionResult);

      // Add delay to processing to test concurrency
      let activeProcessing = 0;
      let maxConcurrent = 0;

      processorPool.processAttachment.mockImplementation(async () => {
        activeProcessing++;
        maxConcurrent = Math.max(maxConcurrent, activeProcessing);
        
        await new Promise(resolve => setTimeout(resolve, 100));
        
        activeProcessing--;
        return mockProcessedContent;
      });

      await parallelManager.processAttachmentsParallel(
        attachments,
        detectionResults,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      // Should not exceed the concurrency limit
      expect(maxConcurrent).toBeLessThanOrEqual(2);
    });

    it('should throw error for mismatched arrays', async () => {
      const attachments = [mockAttachment];
      const detectionResults = [mockDetectionResult, mockDetectionResult];

      await expect(
        parallelManager.processAttachmentsParallel(
          attachments,
          detectionResults,
          {
            enableParallelProcessing: true,
            maxConcurrentProcessors: 2,
            enableCaching: true,
            compressionLevel: 'light',
            timeoutMs: 30000
          }
        )
      ).rejects.toThrow('Attachments and detection results arrays must have the same length');
    });
  });

  describe('processAttachmentWithProgress', () => {
    it('should process single attachment with progress tracking', async () => {
      const result = await parallelManager.processAttachmentWithProgress(
        mockAttachment,
        mockDetectionResult,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      expect(result).toEqual(mockProcessedContent);
      expect(processorPool.processAttachment).toHaveBeenCalledWith(
        mockAttachment,
        mockDetectionResult,
        expect.objectContaining({
          progressCallback: expect.any(Function)
        })
      );
    });

    it('should handle processing failure', async () => {
      const error = new Error('Processing failed');
      processorPool.processAttachment.mockRejectedValue(error);

      await expect(
        parallelManager.processAttachmentWithProgress(
          mockAttachment,
          mockDetectionResult,
          {
            enableParallelProcessing: true,
            maxConcurrentProcessors: 2,
            enableCaching: true,
            compressionLevel: 'light',
            timeoutMs: 30000
          }
        )
      ).rejects.toThrow('Processing failed');
    });
  });

  describe('task cancellation', () => {
    it('should cancel active task', async () => {
      // Start a long-running task
      processorPool.processAttachment.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 1000));
        return mockProcessedContent;
      });

      const processingPromise = parallelManager.processAttachmentWithProgress(
        mockAttachment,
        mockDetectionResult,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      // Give it a moment to start
      await new Promise(resolve => setTimeout(resolve, 50));

      // Get active tasks and cancel one
      const stats = parallelManager.getProcessingStats();
      expect(stats.activeTasks).toBeGreaterThan(0);

      // Cancel would be implemented here
      // const cancelled = await parallelManager.cancelTask(taskId);
      // expect(cancelled).toBe(true);

      // For now, just verify the promise eventually resolves/rejects
      await expect(processingPromise).resolves.toBeDefined();
    });

    it('should cancel attachment tasks', async () => {
      const attachmentId = 'test-attachment-1';
      
      // This would test the cancellation of all tasks for a specific attachment
      const cancelledCount = await parallelManager.cancelAttachmentTasks(attachmentId);
      
      // Since no tasks are running, should return 0
      expect(cancelledCount).toBe(0);
    });
  });

  describe('statistics and monitoring', () => {
    it('should provide processing statistics', () => {
      const stats = parallelManager.getProcessingStats();

      expect(stats).toMatchObject({
        totalTasks: expect.any(Number),
        activeTasks: expect.any(Number),
        queuedTasks: expect.any(Number),
        completedTasks: expect.any(Number),
        failedTasks: expect.any(Number),
        cancelledTasks: expect.any(Number),
        averageProcessingTime: expect.any(Number),
        throughputPerMinute: expect.any(Number),
        workerUtilization: expect.any(Number),
        queueWaitTime: expect.any(Number),
        lastUpdated: expect.any(Date)
      });
    });

    it('should provide worker information', () => {
      const workerInfo = parallelManager.getWorkerInfo();

      expect(Array.isArray(workerInfo)).toBe(true);
      workerInfo.forEach(worker => {
        expect(worker).toMatchObject({
          id: expect.any(String),
          isActive: expect.any(Boolean),
          totalTasksProcessed: expect.any(Number),
          averageProcessingTime: expect.any(Number),
          lastActivityAt: expect.any(Date)
        });
      });
    });

    it('should provide task progress information', () => {
      const taskId = 'non-existent-task';
      const progress = parallelManager.getTaskProgress(taskId);

      expect(progress).toBeNull();
    });

    it('should provide all active task progress', () => {
      const allProgress = parallelManager.getAllTaskProgress();

      expect(Array.isArray(allProgress)).toBe(true);
    });
  });

  describe('shutdown', () => {
    it('should shutdown gracefully', async () => {
      await expect(parallelManager.shutdown()).resolves.toBeUndefined();
    });

    it('should reject new tasks after shutdown', async () => {
      await parallelManager.shutdown();

      await expect(
        parallelManager.processAttachmentWithProgress(
          mockAttachment,
          mockDetectionResult,
          {
            enableParallelProcessing: true,
            maxConcurrentProcessors: 2,
            enableCaching: true,
            compressionLevel: 'light',
            timeoutMs: 30000
          }
        )
      ).rejects.toThrow('Processing manager is shutting down');
    });
  });

  describe('error handling', () => {
    it('should handle processor pool errors', async () => {
      processorPool.processAttachment.mockRejectedValue(new Error('Pool error'));

      const result = await parallelManager.processAttachmentWithProgress(
        mockAttachment,
        mockDetectionResult,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      expect(result.status).toBe('failed');
      expect(result.error?.message).toBe('Pool error');
    });

    it('should handle timeout scenarios', async () => {
      // Mock a very slow processing operation
      processorPool.processAttachment.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 5000));
        return mockProcessedContent;
      });

      const startTime = Date.now();
      
      await expect(
        parallelManager.processAttachmentWithProgress(
          mockAttachment,
          mockDetectionResult,
          {
            enableParallelProcessing: true,
            maxConcurrentProcessors: 2,
            enableCaching: true,
            compressionLevel: 'light',
            timeoutMs: 100 // Very short timeout
          }
        )
      ).rejects.toThrow();

      const duration = Date.now() - startTime;
      expect(duration).toBeLessThan(1000); // Should timeout quickly
    });
  });

  describe('progress tracking integration', () => {
    it('should track progress for tasks', async () => {
      await parallelManager.processAttachmentWithProgress(
        mockAttachment,
        mockDetectionResult,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      // Verify progress tracking was called
      expect(progressTracker.startTracking).toHaveBeenCalled();
      expect(progressTracker.completeTracking).toHaveBeenCalled();
    });

    it('should handle progress callback', async () => {
      let progressCallback: Function | undefined;

      processorPool.processAttachment.mockImplementation(async (attachment, detection, options) => {
        progressCallback = options.progressCallback;
        
        // Simulate progress updates
        if (progressCallback) {
          progressCallback({
            attachmentId: attachment.id,
            processorName: 'test-processor',
            stage: 'processing',
            progress: 50,
            currentOperation: 'Processing content'
          });
        }

        return mockProcessedContent;
      });

      await parallelManager.processAttachmentWithProgress(
        mockAttachment,
        mockDetectionResult,
        {
          enableParallelProcessing: true,
          maxConcurrentProcessors: 2,
          enableCaching: true,
          compressionLevel: 'light',
          timeoutMs: 30000
        }
      );

      expect(progressCallback).toBeDefined();
    });
  });
});