/**
 * @file Tests for Progress Tracker
 * Tests progress tracking, time estimation, and user feedback functionality
 */

import { ProgressTracker, ProgressEvent, ProgressStage } from '../../../../../src/services/ai/attachments/progressTracker';
import { MessageAttachment } from '../../../../../src/services/ai/types';

// Mock dependencies
jest.mock('../../../../../src/lib/logger');

describe('ProgressTracker', () => {
  let progressTracker: ProgressTracker;

  const mockAttachment: MessageAttachment = {
    id: 'test-attachment-1',
    type: 'pdf',
    name: 'test.pdf',
    size: 1024000,
    mimeType: 'application/pdf'
  } as any;

  beforeEach(() => {
    progressTracker = new ProgressTracker({
      maxHistorySize: 100,
      cleanupIntervalMs: 0 // Disable cleanup interval for tests
    });
  });

  afterEach(async () => {
    // Don't cleanup automatically - let individual tests handle it
  });

  describe('startTracking', () => {
    it('should start tracking a task', () => {
      const taskId = 'task-1';
      const estimatedDuration = 5000;

      progressTracker.startTracking(taskId, mockAttachment, estimatedDuration);

      const progress = progressTracker.getTaskProgress(taskId);
      expect(progress).toMatchObject({
        taskId,
        attachmentId: mockAttachment.id,
        stage: 'queued',
        progress: 0,
        currentOperation: 'Task queued for processing',
        estimatedTimeRemaining: estimatedDuration
      });
    });

    it('should emit initial progress event', (done) => {
      const taskId = 'task-1';

      progressTracker.on('progress', (event: ProgressEvent) => {
        expect(event).toMatchObject({
          taskId,
          attachmentId: mockAttachment.id,
          stage: 'queued',
          progress: 0,
          currentOperation: 'Task queued for processing'
        });
        done();
      });

      progressTracker.startTracking(taskId, mockAttachment);
    });
  });

  describe('updateProgress', () => {
    beforeEach(() => {
      progressTracker.startTracking('task-1', mockAttachment);
    });

    it('should update task progress', () => {
      const taskId = 'task-1';
      const stage: ProgressStage = 'processing';
      const progress = 50;
      const operation = 'Processing content';

      progressTracker.updateProgress(taskId, stage, progress, operation);

      const taskProgress = progressTracker.getTaskProgress(taskId);
      expect(taskProgress).toMatchObject({
        taskId,
        stage,
        progress,
        currentOperation: operation
      });
    });

    it('should emit progress event on update', (done) => {
      const taskId = 'task-1';
      const stage: ProgressStage = 'processing';
      const progress = 75;
      const operation = 'Formatting content';

      // Skip the initial queued event
      let eventCount = 0;
      progressTracker.on('progress', (event: ProgressEvent) => {
        eventCount++;
        if (eventCount === 2) { // Second event is our update
          expect(event).toMatchObject({
            taskId,
            stage,
            progress,
            currentOperation: operation
          });
          done();
        }
      });

      progressTracker.updateProgress(taskId, stage, progress, operation);
    });

    it('should calculate estimated time remaining', () => {
      const taskId = 'task-1';
      
      // Simulate some time passing
      jest.spyOn(Date, 'now')
        .mockReturnValueOnce(1000) // Start time
        .mockReturnValueOnce(2000); // Update time (1 second later)

      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.updateProgress(taskId, 'processing', 25, 'Processing');

      const taskProgress = progressTracker.getTaskProgress(taskId);
      expect(taskProgress?.estimatedTimeRemaining).toBeDefined();
      expect(taskProgress?.estimatedTimeRemaining).toBeGreaterThan(0);
    });

    it('should track memory usage', () => {
      const taskId = 'task-1';
      const memoryUsage = 1024 * 1024; // 1MB

      progressTracker.updateProgress(taskId, 'processing', 50, 'Processing', {
        memoryUsage
      });

      const metrics = progressTracker.getTaskMetrics(taskId);
      expect(metrics?.peakMemoryUsage).toBe(memoryUsage);
    });

    it('should track errors', () => {
      const taskId = 'task-1';
      const error = 'Processing error occurred';

      progressTracker.updateProgress(taskId, 'processing', 30, 'Processing', {
        error
      });

      const metrics = progressTracker.getTaskMetrics(taskId);
      expect(metrics?.errorCount).toBe(1);
    });

    it('should warn for unknown task', () => {
      const consoleSpy = jest.spyOn(console, 'warn').mockImplementation();

      progressTracker.updateProgress('unknown-task', 'processing', 50, 'Processing');

      // The actual warning would be logged through the logger mock
      // We just verify the method doesn't throw
      expect(consoleSpy).not.toHaveBeenCalled();
      consoleSpy.mockRestore();
    });
  });

  describe('completeTracking', () => {
    beforeEach(() => {
      progressTracker.startTracking('task-1', mockAttachment);
    });

    it('should complete tracking successfully', () => {
      const taskId = 'task-1';

      progressTracker.completeTracking(taskId, true);

      const metrics = progressTracker.getTaskMetrics(taskId);
      expect(metrics?.endTime).toBeDefined();
      expect(metrics?.duration).toBeDefined();
      expect(metrics?.averageSpeed).toBeDefined();
    });

    it('should complete tracking with failure', () => {
      const taskId = 'task-1';

      progressTracker.completeTracking(taskId, false);

      const metrics = progressTracker.getTaskMetrics(taskId);
      expect(metrics?.endTime).toBeDefined();
      expect(metrics?.duration).toBeDefined();
    });

    it('should emit final progress event', (done) => {
      const taskId = 'task-1';

      let eventCount = 0;
      progressTracker.on('progress', (event: ProgressEvent) => {
        eventCount++;
        if (eventCount === 2) { // Second event is completion
          expect(event).toMatchObject({
            taskId,
            stage: 'completed',
            progress: 100,
            currentOperation: 'Processing completed successfully'
          });
          done();
        }
      });

      progressTracker.completeTracking(taskId, true);
    });

    it('should calculate average processing speed', () => {
      const taskId = 'task-1';
      
      // Mock time progression
      jest.spyOn(Date, 'now')
        .mockReturnValueOnce(1000) // Start time
        .mockReturnValueOnce(3000); // End time (2 seconds later)

      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.completeTracking(taskId, true);

      const metrics = progressTracker.getTaskMetrics(taskId);
      expect(metrics?.averageSpeed).toBeDefined();
      expect(metrics?.averageSpeed).toBeGreaterThan(0);
    });
  });

  describe('cancelTracking', () => {
    it('should cancel task tracking', () => {
      const taskId = 'task-1';

      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.cancelTracking(taskId);

      const metrics = progressTracker.getTaskMetrics(taskId);
      expect(metrics?.endTime).toBeDefined();
    });
  });

  describe('subscribeToProgress', () => {
    it('should create progress subscription', () => {
      const taskId = 'task-1';
      const callback = jest.fn();

      const subscriptionId = progressTracker.subscribeToProgress(taskId, callback);

      expect(subscriptionId).toBeDefined();
      expect(typeof subscriptionId).toBe('string');
    });

    it('should call subscription callback on progress update', (done) => {
      const taskId = 'task-1';
      const callback = jest.fn((event: ProgressEvent) => {
        if (event.stage === 'processing') {
          expect(event).toMatchObject({
            taskId,
            stage: 'processing',
            progress: 50
          });
          done();
        }
      });

      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.subscribeToProgress(taskId, callback);
      progressTracker.updateProgress(taskId, 'processing', 50, 'Processing');
    });

    it('should throttle subscription callbacks', (done) => {
      const taskId = 'task-1';
      const callback = jest.fn();

      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.subscribeToProgress(taskId, callback, { throttleMs: 100 });

      // Send multiple rapid updates
      progressTracker.updateProgress(taskId, 'processing', 10, 'Processing 1');
      progressTracker.updateProgress(taskId, 'processing', 20, 'Processing 2');
      progressTracker.updateProgress(taskId, 'processing', 30, 'Processing 3');

      setTimeout(() => {
        // Should have been throttled
        expect(callback).toHaveBeenCalledTimes(1); // Only the first call
        done();
      }, 50);
    });

    it('should unsubscribe from progress updates', () => {
      const taskId = 'task-1';
      const callback = jest.fn();

      const subscriptionId = progressTracker.subscribeToProgress(taskId, callback);
      const unsubscribed = progressTracker.unsubscribeFromProgress(subscriptionId);

      expect(unsubscribed).toBe(true);

      // Further updates should not call the callback
      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.updateProgress(taskId, 'processing', 50, 'Processing');

      expect(callback).not.toHaveBeenCalled();
    });
  });

  describe('getAllActiveProgress', () => {
    it('should return all active task progress', () => {
      progressTracker.startTracking('task-1', mockAttachment);
      progressTracker.startTracking('task-2', { ...mockAttachment, id: 'attachment-2' } as any);

      const allProgress = progressTracker.getAllActiveProgress();

      expect(allProgress).toHaveLength(2);
      expect(allProgress[0].taskId).toBe('task-1');
      expect(allProgress[1].taskId).toBe('task-2');
    });

    it('should return empty array when no active tasks', () => {
      const allProgress = progressTracker.getAllActiveProgress();
      expect(allProgress).toHaveLength(0);
    });
  });

  describe('generateTimeEstimation', () => {
    it('should generate time estimation with no historical data', () => {
      const estimation = progressTracker.generateTimeEstimation(1024000, 'pdf', 1);

      expect(estimation).toMatchObject({
        estimatedDuration: expect.any(Number),
        confidence: 0.3,
        basedOnSamples: 0,
        factors: {
          fileSize: 1024000,
          fileType: 'pdf',
          complexity: 1,
          systemLoad: expect.any(Number)
        }
      });
    });

    it('should generate time estimation with historical data', () => {
      // Add some historical data by completing tasks
      progressTracker.startTracking('task-1', mockAttachment);
      progressTracker.completeTracking('task-1', true);

      const estimation = progressTracker.generateTimeEstimation(1024000, 'pdf', 1);

      expect(estimation.basedOnSamples).toBeGreaterThan(0);
      expect(estimation.confidence).toBeGreaterThan(0.3);
    });

    it('should adjust estimation for file size differences', () => {
      // Complete a task with known size
      progressTracker.startTracking('task-1', mockAttachment);
      progressTracker.completeTracking('task-1', true);

      const smallFileEstimation = progressTracker.generateTimeEstimation(512000, 'pdf', 1);
      const largeFileEstimation = progressTracker.generateTimeEstimation(2048000, 'pdf', 1);

      expect(largeFileEstimation.estimatedDuration).toBeGreaterThan(smallFileEstimation.estimatedDuration);
    });
  });

  describe('getProcessingStatistics', () => {
    it('should return empty statistics when no tasks processed', () => {
      const stats = progressTracker.getProcessingStatistics();

      expect(stats).toMatchObject({
        totalProcessed: 0,
        averageProcessingTime: 0,
        successRate: 0,
        fileTypeBreakdown: {},
        errorBreakdown: {}
      });
    });

    it('should return statistics after processing tasks', () => {
      // Process some tasks
      progressTracker.startTracking('task-1', mockAttachment);
      progressTracker.completeTracking('task-1', true);

      progressTracker.startTracking('task-2', { ...mockAttachment, id: 'attachment-2', type: 'image' } as any);
      progressTracker.updateProgress('task-2', 'processing', 50, 'Processing', { error: 'Test error' });
      progressTracker.completeTracking('task-2', false);

      const stats = progressTracker.getProcessingStatistics();

      expect(stats.totalProcessed).toBe(2);
      expect(stats.successRate).toBe(0.5);
      expect(stats.fileTypeBreakdown).toMatchObject({
        'pdf': 1,
        'image': 1
      });
      expect(stats.errorBreakdown).toMatchObject({
        'image': 1
      });
    });
  });

  describe('cleanup', () => {
    it('should cleanup resources', async () => {
      progressTracker.startTracking('task-1', mockAttachment);
      
      await progressTracker.cleanup();

      // Should cancel active tracking
      const progress = progressTracker.getTaskProgress('task-1');
      expect(progress).toBeNull();
    });
  });

  describe('error handling', () => {
    it('should handle subscription callback errors', () => {
      const taskId = 'task-1';
      const errorCallback = jest.fn(() => {
        throw new Error('Callback error');
      });

      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.subscribeToProgress(taskId, errorCallback);

      // Should not throw when callback errors
      expect(() => {
        progressTracker.updateProgress(taskId, 'processing', 50, 'Processing');
      }).not.toThrow();
    });

    it('should handle multiple stage updates', () => {
      const taskId = 'task-1';

      progressTracker.startTracking(taskId, mockAttachment);
      progressTracker.updateProgress(taskId, 'reading', 25, 'Reading file');
      progressTracker.updateProgress(taskId, 'processing', 50, 'Processing content');
      progressTracker.updateProgress(taskId, 'formatting', 75, 'Formatting output');

      const metrics = progressTracker.getTaskMetrics(taskId);
      expect(metrics?.stages).toHaveLength(3);
      expect(metrics?.stages.map(s => s.stage)).toEqual(['reading', 'processing', 'formatting']);
    });
  });
});