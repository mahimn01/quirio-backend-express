/**
 * @file Tests for Cancellation Manager
 * Tests cancellation support for long-running attachment processing operations
 */

import { 
  CancellationManager, 
  CancellationError, 
  checkCancellation, 
  cancellableDelay, 
  cancellablePromise 
} from '../../../../../src/services/ai/attachments/cancellationManager';

// Mock dependencies
jest.mock('../../../../../src/lib/logger');

describe('CancellationManager', () => {
  let cancellationManager: CancellationManager;

  beforeEach(() => {
    cancellationManager = new CancellationManager({
      maxCompletedOperations: 10,
      cleanupIntervalMs: 0 // Disable cleanup interval for tests
    });
  });

  afterEach(async () => {
    await cancellationManager.cleanup();
  });

  describe('createToken', () => {
    it('should create a cancellation token', () => {
      const token = cancellationManager.createToken();

      expect(token).toMatchObject({
        id: expect.any(String),
        isCancelled: false,
        onCancelled: expect.any(Function),
        throwIfCancelled: expect.any(Function)
      });
    });

    it('should create token with custom ID', () => {
      const customId = 'custom-operation-id';
      const token = cancellationManager.createToken(customId);

      expect(token.id).toBe(customId);
    });

    it('should not be cancelled initially', () => {
      const token = cancellationManager.createToken();

      expect(token.isCancelled).toBe(false);
      expect(() => token.throwIfCancelled()).not.toThrow();
    });
  });

  describe('registerOperation', () => {
    it('should register an operation', () => {
      const token = cancellationManager.createToken();
      const operationName = 'Test Operation';
      const metadata = { fileSize: 1024 };

      const operationId = cancellationManager.registerOperation(operationName, token, metadata);

      expect(operationId).toBe(token.id);

      const operation = cancellationManager.getOperationStatus(operationId);
      expect(operation).toMatchObject({
        id: token.id,
        name: operationName,
        status: 'running',
        progress: 0,
        metadata
      });
    });

    it('should emit operationRegistered event', (done) => {
      const token = cancellationManager.createToken();
      const operationName = 'Test Operation';

      cancellationManager.on('operationRegistered', (operation) => {
        expect(operation).toMatchObject({
          name: operationName,
          status: 'running'
        });
        done();
      });

      cancellationManager.registerOperation(operationName, token);
    });

    it('should update statistics', () => {
      const token = cancellationManager.createToken();
      
      const statsBefore = cancellationManager.getCancellationStats();
      cancellationManager.registerOperation('Test Operation', token);
      const statsAfter = cancellationManager.getCancellationStats();

      expect(statsAfter.totalOperations).toBe(statsBefore.totalOperations + 1);
      expect(statsAfter.activeOperations).toBe(statsBefore.activeOperations + 1);
    });
  });

  describe('updateOperationProgress', () => {
    it('should update operation progress', () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.updateOperationProgress(operationId, 50);

      const operation = cancellationManager.getOperationStatus(operationId);
      expect(operation?.progress).toBe(50);
    });

    it('should emit operationProgress event', (done) => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.on('operationProgress', (operation) => {
        expect(operation.progress).toBe(75);
        done();
      });

      cancellationManager.updateOperationProgress(operationId, 75);
    });

    it('should clamp progress to 0-100 range', () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.updateOperationProgress(operationId, -10);
      let operation = cancellationManager.getOperationStatus(operationId);
      expect(operation?.progress).toBe(0);

      cancellationManager.updateOperationProgress(operationId, 150);
      operation = cancellationManager.getOperationStatus(operationId);
      expect(operation?.progress).toBe(100);
    });
  });

  describe('cancelOperation', () => {
    it('should cancel an operation', async () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      const cancelled = await cancellationManager.cancelOperation(operationId, 'Test cancellation');

      expect(cancelled).toBe(true);
      expect(token.isCancelled).toBe(true);
      expect(token.reason).toBe('Test cancellation');
      expect(token.cancelledAt).toBeDefined();

      const operation = cancellationManager.getOperationStatus(operationId);
      expect(operation?.status).toBe('cancelled');
    });

    it('should emit cancellation events', (done) => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      let eventsReceived = 0;
      const checkDone = () => {
        eventsReceived++;
        if (eventsReceived === 2) done();
      };

      cancellationManager.on(`cancelled:${operationId}`, (reason) => {
        expect(reason).toBe('Test cancellation');
        checkDone();
      });

      cancellationManager.on('operationCancelled', (operation) => {
        expect(operation.status).toBe('cancelled');
        checkDone();
      });

      cancellationManager.cancelOperation(operationId, 'Test cancellation');
    });

    it('should update statistics on cancellation', async () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      const statsBefore = cancellationManager.getCancellationStats();
      await cancellationManager.cancelOperation(operationId);
      const statsAfter = cancellationManager.getCancellationStats();

      expect(statsAfter.activeOperations).toBe(statsBefore.activeOperations - 1);
      expect(statsAfter.cancelledOperations).toBe(statsBefore.cancelledOperations + 1);
    });

    it('should not cancel already cancelled operation', async () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      await cancellationManager.cancelOperation(operationId);
      const secondCancel = await cancellationManager.cancelOperation(operationId);

      expect(secondCancel).toBe(false);
    });

    it('should not cancel completed operation', async () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.completeOperation(operationId, true);
      const cancelled = await cancellationManager.cancelOperation(operationId);

      expect(cancelled).toBe(false);
    });

    it('should return false for unknown operation', async () => {
      const cancelled = await cancellationManager.cancelOperation('unknown-id');
      expect(cancelled).toBe(false);
    });
  });

  describe('cancelOperations', () => {
    it('should cancel multiple operations', async () => {
      const token1 = cancellationManager.createToken();
      const token2 = cancellationManager.createToken();
      const token3 = cancellationManager.createToken();

      const op1 = cancellationManager.registerOperation('Operation 1', token1);
      const op2 = cancellationManager.registerOperation('Operation 2', token2);
      const op3 = cancellationManager.registerOperation('Operation 3', token3);

      const cancelledCount = await cancellationManager.cancelOperations([op1, op2, op3]);

      expect(cancelledCount).toBe(3);
      expect(token1.isCancelled).toBe(true);
      expect(token2.isCancelled).toBe(true);
      expect(token3.isCancelled).toBe(true);
    });

    it('should handle partial cancellation', async () => {
      const token1 = cancellationManager.createToken();
      const token2 = cancellationManager.createToken();

      const op1 = cancellationManager.registerOperation('Operation 1', token1);
      const op2 = cancellationManager.registerOperation('Operation 2', token2);

      // Complete one operation
      cancellationManager.completeOperation(op1, true);

      const cancelledCount = await cancellationManager.cancelOperations([op1, op2, 'unknown']);

      expect(cancelledCount).toBe(1); // Only op2 should be cancelled
      expect(token2.isCancelled).toBe(true);
    });
  });

  describe('cancelAllOperations', () => {
    it('should cancel all active operations', async () => {
      const token1 = cancellationManager.createToken();
      const token2 = cancellationManager.createToken();
      const token3 = cancellationManager.createToken();

      cancellationManager.registerOperation('Operation 1', token1);
      cancellationManager.registerOperation('Operation 2', token2);
      cancellationManager.registerOperation('Operation 3', token3);

      // Complete one operation
      cancellationManager.completeOperation(token1.id, true);

      const cancelledCount = await cancellationManager.cancelAllOperations();

      expect(cancelledCount).toBe(2); // Only active operations should be cancelled
      expect(token2.isCancelled).toBe(true);
      expect(token3.isCancelled).toBe(true);
    });
  });

  describe('completeOperation', () => {
    it('should complete operation successfully', () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.completeOperation(operationId, true);

      const operation = cancellationManager.getOperationStatus(operationId);
      expect(operation?.status).toBe('completed');
      expect(operation?.progress).toBe(100);
      expect(operation?.completedAt).toBeDefined();
    });

    it('should complete operation with failure', () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.completeOperation(operationId, false);

      const operation = cancellationManager.getOperationStatus(operationId);
      expect(operation?.status).toBe('failed');
      expect(operation?.completedAt).toBeDefined();
    });

    it('should emit operationCompleted event', (done) => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.on('operationCompleted', (operation) => {
        expect(operation.status).toBe('completed');
        done();
      });

      cancellationManager.completeOperation(operationId, true);
    });

    it('should update statistics on completion', () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      const statsBefore = cancellationManager.getCancellationStats();
      cancellationManager.completeOperation(operationId, true);
      const statsAfter = cancellationManager.getCancellationStats();

      expect(statsAfter.activeOperations).toBe(statsBefore.activeOperations - 1);
      expect(statsAfter.completedOperations).toBe(statsBefore.completedOperations + 1);
    });

    it('should not complete non-running operation', () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      cancellationManager.completeOperation(operationId, true);
      
      // Try to complete again
      const consoleSpy = jest.spyOn(console, 'debug').mockImplementation();
      cancellationManager.completeOperation(operationId, true);
      
      consoleSpy.mockRestore();
    });
  });

  describe('isCancelled', () => {
    it('should return cancellation status', async () => {
      const token = cancellationManager.createToken();
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      expect(cancellationManager.isCancelled(operationId)).toBe(false);

      await cancellationManager.cancelOperation(operationId);

      expect(cancellationManager.isCancelled(operationId)).toBe(true);
    });

    it('should return false for unknown operation', () => {
      expect(cancellationManager.isCancelled('unknown-id')).toBe(false);
    });
  });

  describe('getActiveOperations', () => {
    it('should return active operations', () => {
      const token1 = cancellationManager.createToken();
      const token2 = cancellationManager.createToken();
      const token3 = cancellationManager.createToken();

      cancellationManager.registerOperation('Operation 1', token1);
      cancellationManager.registerOperation('Operation 2', token2);
      cancellationManager.registerOperation('Operation 3', token3);

      // Complete one operation
      cancellationManager.completeOperation(token1.id, true);

      const activeOps = cancellationManager.getActiveOperations();

      expect(activeOps).toHaveLength(2);
      expect(activeOps.map(op => op.name)).toEqual(['Operation 2', 'Operation 3']);
    });
  });

  describe('withCancellation', () => {
    it('should execute operation with cancellation support', async () => {
      const result = await cancellationManager.withCancellation(
        'Test Operation',
        async (token) => {
          expect(token.isCancelled).toBe(false);
          return 'success';
        }
      );

      expect(result).toBe('success');
    });

    it('should handle operation failure', async () => {
      await expect(
        cancellationManager.withCancellation(
          'Failing Operation',
          async (token) => {
            throw new Error('Operation failed');
          }
        )
      ).rejects.toThrow('Operation failed');
    });

    it('should handle cancellation during operation', async () => {
      const operationPromise = cancellationManager.withCancellation(
        'Long Operation',
        async (token) => {
          // Simulate long-running operation
          await new Promise(resolve => setTimeout(resolve, 100));
          token.throwIfCancelled();
          return 'completed';
        }
      );

      // Cancel after a short delay
      setTimeout(async () => {
        const activeOps = cancellationManager.getActiveOperations();
        if (activeOps.length > 0) {
          await cancellationManager.cancelOperation(activeOps[0].id);
        }
      }, 50);

      await expect(operationPromise).rejects.toThrow(CancellationError);
    });
  });

  describe('createTimeoutToken', () => {
    it('should create token that cancels after timeout', (done) => {
      const token = cancellationManager.createTimeoutToken(100);
      const operationId = cancellationManager.registerOperation('Timeout Test', token);

      token.onCancelled((reason) => {
        expect(reason).toContain('timed out after 100ms');
        done();
      });

      expect(token.isCancelled).toBe(false);
    }, 10000); // Increase timeout for this test

    it('should not cancel if operation completes before timeout', (done) => {
      const token = cancellationManager.createTimeoutToken(100);
      const operationId = cancellationManager.registerOperation('Test Operation', token);

      // Complete before timeout
      setTimeout(() => {
        cancellationManager.completeOperation(operationId, true);
      }, 50);

      // Check after timeout period
      setTimeout(() => {
        expect(token.isCancelled).toBe(false);
        done();
      }, 150);
    });
  });

  describe('getCancellationStats', () => {
    it('should return cancellation statistics', () => {
      const stats = cancellationManager.getCancellationStats();

      expect(stats).toMatchObject({
        totalOperations: expect.any(Number),
        activeOperations: expect.any(Number),
        completedOperations: expect.any(Number),
        cancelledOperations: expect.any(Number),
        failedOperations: expect.any(Number),
        cancellationRate: expect.any(Number),
        averageOperationTime: expect.any(Number),
        averageCancellationTime: expect.any(Number),
        lastUpdated: expect.any(Date)
      });
    });

    it('should calculate cancellation rate correctly', async () => {
      const token1 = cancellationManager.createToken();
      const token2 = cancellationManager.createToken();
      const token3 = cancellationManager.createToken();

      const op1 = cancellationManager.registerOperation('Operation 1', token1);
      const op2 = cancellationManager.registerOperation('Operation 2', token2);
      const op3 = cancellationManager.registerOperation('Operation 3', token3);

      cancellationManager.completeOperation(op1, true);
      await cancellationManager.cancelOperation(op2);
      cancellationManager.completeOperation(op3, false);

      const stats = cancellationManager.getCancellationStats();

      expect(stats.cancellationRate).toBeCloseTo(1/3); // 1 cancelled out of 3 finished
    });
  });

  describe('cleanup', () => {
    it('should cleanup all resources', async () => {
      const token1 = cancellationManager.createToken();
      const token2 = cancellationManager.createToken();

      cancellationManager.registerOperation('Operation 1', token1);
      cancellationManager.registerOperation('Operation 2', token2);

      await cancellationManager.cleanup();

      expect(cancellationManager.getActiveOperations()).toHaveLength(0);
      expect(token1.isCancelled).toBe(true);
      expect(token2.isCancelled).toBe(true);
    });
  });
});

describe('CancellationError', () => {
  it('should create cancellation error', () => {
    const error = new CancellationError('Operation cancelled', 'User request');

    expect(error.name).toBe('CancellationError');
    expect(error.message).toBe('Operation cancelled');
    expect(error.reason).toBe('User request');
  });
});

describe('Utility functions', () => {
  describe('checkCancellation', () => {
    it('should not throw for non-cancelled token', () => {
      const manager = new CancellationManager();
      const token = manager.createToken();

      expect(() => checkCancellation(token)).not.toThrow();
    });

    it('should throw for cancelled token', async () => {
      const manager = new CancellationManager();
      const token = manager.createToken();
      const operationId = manager.registerOperation('Test', token);

      await manager.cancelOperation(operationId);

      expect(() => checkCancellation(token)).toThrow(CancellationError);
    });
  });

  describe('cancellableDelay', () => {
    it('should complete delay normally', async () => {
      const manager = new CancellationManager();
      const token = manager.createToken();

      const start = Date.now();
      await cancellableDelay(50, token);
      const duration = Date.now() - start;

      expect(duration).toBeGreaterThanOrEqual(45);
    });

    it('should cancel delay', async () => {
      const manager = new CancellationManager();
      const token = manager.createToken();
      const operationId = manager.registerOperation('Test', token);

      const delayPromise = cancellableDelay(100, token);

      setTimeout(() => {
        manager.cancelOperation(operationId);
      }, 25);

      await expect(delayPromise).rejects.toThrow(CancellationError);
    });
  });

  describe('cancellablePromise', () => {
    it('should complete promise normally', async () => {
      const manager = new CancellationManager();
      const token = manager.createToken();

      const promise = Promise.resolve('success');
      const result = await cancellablePromise(promise, token);

      expect(result).toBe('success');
    });

    it('should cancel promise', async () => {
      const manager = new CancellationManager();
      const token = manager.createToken();
      const operationId = manager.registerOperation('Test', token);

      const promise = new Promise(resolve => setTimeout(() => resolve('success'), 100));
      const cancellablePromiseResult = cancellablePromise(promise, token);

      setTimeout(() => {
        manager.cancelOperation(operationId);
      }, 25);

      await expect(cancellablePromiseResult).rejects.toThrow(CancellationError);
    });
  });
});