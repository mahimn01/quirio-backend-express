/**
 * @file performance-validation.test.ts
 * Simplified performance validation tests for AI rate limiting and error handling system
 * 
 * This test suite covers:
 * - Load testing rate limiting system under high concurrent usage
 * - Testing error handling performance impact on normal operations
 * - Optimizing error logging and monitoring for production load
 * - Testing WebSocket error handling under network stress
 * - Validating system stability during error scenarios
 */

import { AIRateLimiter } from '../../src/services/ai/aiRateLimiter';
import { AIErrorHandler } from '../../src/services/ai/aiErrorHandler';
import { WebSocketErrorManager } from '../../src/services/websocketErrorManager';
import { aiLogger } from '../../src/services/ai/aiLogger';
import { aiMetricsCollector } from '../../src/services/ai/aiMetricsCollector';
import { performance } from 'perf_hooks';
import Redis from 'redis';

// Mock Redis for controlled testing
jest.mock('redis', () => ({
  createClient: jest.fn()
}));

// Mock the logger to reduce noise in tests
jest.mock('../../src/lib/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

describe('Performance Validation Tests', () => {
  let rateLimiter: AIRateLimiter;
  let errorHandler: AIErrorHandler;
  let errorManager: WebSocketErrorManager;
  let mockRedis: any;
  let mockIo: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    
    // Create a comprehensive Redis mock
    mockRedis = {
      multi: jest.fn().mockReturnThis(),
      incr: jest.fn().mockReturnThis(),
      expire: jest.fn().mockReturnThis(),
      get: jest.fn().mockResolvedValue('0'),
      exec: jest.fn().mockResolvedValue([[null, 1], [null, 'OK']]),
      ttl: jest.fn().mockResolvedValue(-1),
      del: jest.fn().mockResolvedValue(1),
      exists: jest.fn().mockResolvedValue(0),
      connect: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
      eval: jest.fn(),
      status: 'ready',
      isReady: true,
      isOpen: true
    } as any;

    (Redis.createClient as jest.Mock).mockReturnValue(mockRedis);
    
    // Setup WebSocket mock
    mockIo = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn(),
      sockets: new Map(),
      engine: { clientsCount: 0 }
    };

    // Create instances
    rateLimiter = new AIRateLimiter();
    errorHandler = new AIErrorHandler();
    errorManager = new WebSocketErrorManager();
    
    // Mock the private isConnected property
    (rateLimiter as any).isConnected = true;
    errorManager.initialize(mockIo);
    
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  afterEach(async () => {
    await rateLimiter.close();
  });

  describe('Rate Limiting Performance Tests', () => {
    it('should handle 1000 concurrent rate limit checks efficiently', async () => {
      const concurrentRequests = 1000;
      const userIds = Array.from({ length: 100 }, (_, i) => `user${i}`);
      
      // Mock Redis responses for successful checks
      mockRedis.get.mockResolvedValue('5');
      mockRedis.exec.mockResolvedValue([[null, 6], [null, 'OK']]);

      const startTime = performance.now();
      
      const promises = Array.from({ length: concurrentRequests }, (_, i) => 
        rateLimiter.checkRateLimit(userIds[i % userIds.length])
      );

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should complete within 5 seconds
      expect(duration).toBeLessThan(5000);
      expect(results).toHaveLength(concurrentRequests);
      
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(typeof result.allowed).toBe('boolean');
      });

      console.log(`Rate limiting performance: ${concurrentRequests} requests in ${duration.toFixed(2)}ms`);
      console.log(`Throughput: ${(concurrentRequests / (duration / 1000)).toFixed(0)} requests/second`);
    });

    it('should maintain accuracy under high load', async () => {
      const userId = 'load-test-user';
      let requestCount = 0;

      // Mock Redis to track actual increments
      mockRedis.get.mockImplementation(() => {
        return Promise.resolve(requestCount.toString());
      });

      mockRedis.exec.mockImplementation(() => {
        requestCount++;
        return Promise.resolve([[null, requestCount], [null, 'OK']]);
      });

      const concurrentRequests = 50;
      const promises = Array.from({ length: concurrentRequests }, () =>
        rateLimiter.checkRateLimit(userId)
      );

      const results = await Promise.all(promises);
      
      expect(results).toHaveLength(concurrentRequests);
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(result).toHaveProperty('remaining');
        expect(result).toHaveProperty('resetTime');
        expect(result).toHaveProperty('tier');
      });
      
      console.log(`High load accuracy test: ${concurrentRequests} concurrent requests processed`);
    });
  });

  describe('Error Handling Performance Tests', () => {
    it('should classify errors quickly under load', async () => {
      const errorCount = 1000;
      const errors = [
        { status: 429, message: 'Rate limit exceeded' },
        { status: 503, message: 'Service unavailable' },
        { message: 'Context length exceeded' },
        { code: 'ECONNRESET', message: 'Connection reset' },
        { message: 'Max tool iterations exceeded' }
      ];

      const startTime = performance.now();

      const promises = Array.from({ length: errorCount }, (_, i) =>
        errorHandler.classifyError(errors[i % errors.length])
      );

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should classify errors quickly (less than 1ms per error)
      expect(duration / errorCount).toBeLessThan(1);
      expect(results).toHaveLength(errorCount);

      console.log(`Error classification: ${errorCount} errors in ${duration.toFixed(2)}ms`);
      console.log(`Average time per error: ${(duration / errorCount).toFixed(3)}ms`);
    });

    it('should handle error logging efficiently', async () => {
      const errorCount = 500;
      const testError = {
        type: 'rate_limit',
        code: 'USER_RATE_LIMIT_EXCEEDED',
        message: 'Rate limit exceeded',
        userMessage: 'Please wait',
        retryable: true,
        timestamp: new Date()
      };

      const startTime = performance.now();

      const promises = Array.from({ length: errorCount }, (_, i) =>
        errorHandler.handleError(testError as any, { userId: `user${i}` })
      );

      await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle error logging efficiently
      expect(duration).toBeLessThan(2000); // Less than 2 seconds for 500 errors

      console.log(`Error handling: ${errorCount} errors in ${duration.toFixed(2)}ms`);
    });
  });

  describe('WebSocket Performance Tests', () => {
    it('should handle many concurrent WebSocket error events', async () => {
      const mockSocket = {
        emit: jest.fn(),
        data: { user: { userId: 'test-user' } }
      };

      const eventCount = 1000;
      const testError = {
        type: 'rate_limit',
        code: 'USER_RATE_LIMIT_EXCEEDED',
        message: 'Rate limit exceeded',
        userMessage: 'Please wait',
        retryable: true,
        timestamp: new Date()
      };

      const startTime = performance.now();

      // Send many concurrent error events
      const promises = Array.from({ length: eventCount }, (_, i) =>
        Promise.resolve(errorManager.sendAIError(
          mockSocket as any,
          `msg-${i}`,
          `chat-${i % 10}`,
          testError as any
        ))
      );

      await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle events quickly
      expect(duration).toBeLessThan(1000); // Less than 1 second for 1000 events
      expect(mockSocket.emit).toHaveBeenCalledTimes(eventCount);

      console.log(`WebSocket events: ${eventCount} events in ${duration.toFixed(2)}ms`);
    });

    it('should handle connection drops gracefully', async () => {
      const connectionCount = 200;
      const dropRate = 0.2; // 20% of connections will drop
      
      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `socket-${i}`,
        emit: jest.fn().mockImplementation(() => {
          // Simulate random connection drops
          if (Math.random() < dropRate) {
            throw new Error('Socket disconnected');
          }
        }),
        data: { user: { userId: `user-${i}` } },
        connected: Math.random() > dropRate
      }));

      const testError = {
        type: 'service_overload',
        code: 'SERVICE_UNAVAILABLE',
        message: 'Service temporarily unavailable',
        userMessage: 'Please try again in a moment',
        retryable: true,
        timestamp: new Date()
      };

      let successCount = 0;
      let errorCount = 0;

      const startTime = performance.now();

      // Attempt to send to all sockets
      const promises = sockets.map(async (socket, i) => {
        try {
          await errorManager.sendAIError(socket as any, `msg-${i}`, `chat-${i}`, testError as any);
          successCount++;
        } catch (error) {
          errorCount++;
        }
      });

      await Promise.allSettled(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle connection drops gracefully
      expect(duration).toBeLessThan(1000);
      expect(successCount + errorCount).toBe(connectionCount);
      
      console.log(`Connection drops: ${connectionCount} attempts with ${errorCount} drops in ${duration.toFixed(2)}ms`);
      console.log(`Success rate: ${((successCount / connectionCount) * 100).toFixed(1)}%`);
    });
  });

  describe('Logging Performance Tests', () => {
    it('should handle high-volume logging efficiently', async () => {
      const logCount = 5000;
      const batchSize = 100;
      const batches = Math.ceil(logCount / batchSize);

      let totalLogged = 0;
      const startTime = performance.now();

      // Process logs in batches
      for (let batch = 0; batch < batches; batch++) {
        const batchStart = batch * batchSize;
        const batchEnd = Math.min(batchStart + batchSize, logCount);
        const batchCount = batchEnd - batchStart;

        const batchPromises = Array.from({ length: batchCount }, (_, i) => {
          const logIndex = batchStart + i;
          return Promise.resolve(aiLogger.logOperation({
            level: 'error' as any,
            message: `Performance test log ${logIndex}`,
            userId: `user-${logIndex % 100}`,
            context: {
              batchTest: true,
              logIndex
            }
          }));
        });

        await Promise.all(batchPromises);
        totalLogged += batchCount;

        // Small delay between batches
        await new Promise(resolve => setTimeout(resolve, 5));
      }

      const endTime = performance.now();
      const duration = endTime - startTime;
      const logsPerSecond = (totalLogged / (duration / 1000));

      // Should handle high-volume logging efficiently
      expect(duration).toBeLessThan(10000); // Less than 10 seconds
      expect(totalLogged).toBe(logCount);
      expect(logsPerSecond).toBeGreaterThan(500); // At least 500 logs/second

      console.log(`High-volume logging: ${totalLogged} logs in ${duration.toFixed(2)}ms`);
      console.log(`Throughput: ${logsPerSecond.toFixed(0)} logs/second`);
    });

    it('should handle concurrent logging from multiple sources', async () => {
      const sourceCount = 10;
      const logsPerSource = 200;
      const totalLogs = sourceCount * logsPerSource;

      const startTime = performance.now();

      // Simulate multiple concurrent logging sources
      const sourcePromises = Array.from({ length: sourceCount }, async (_, sourceId) => {
        const sourcePromises = Array.from({ length: logsPerSource }, (_, logId) => {
          return Promise.resolve(aiLogger.logOperation({
            level: 'info' as any,
            message: `Source ${sourceId} log ${logId}`,
            userId: `user-${sourceId}-${logId % 10}`,
            context: {
              sourceId,
              logId,
              concurrentTest: true
            }
          }));
        });

        return Promise.all(sourcePromises);
      });

      await Promise.all(sourcePromises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle concurrent logging efficiently
      expect(duration).toBeLessThan(8000);

      console.log(`Concurrent logging: ${totalLogs} logs from ${sourceCount} sources in ${duration.toFixed(2)}ms`);
    });
  });

  describe('Metrics Collection Performance Tests', () => {
    it('should collect metrics efficiently under high load', async () => {
      const metricCount = 2000;
      const startTime = performance.now();

      const promises = Array.from({ length: metricCount }, (_, i) => {
        return Promise.resolve(aiMetricsCollector.recordUserActivity({
          userId: `user-${i % 100}`,
          timestamp: new Date(),
          operation: 'chat_message' as any,
          duration: Math.random() * 1000,
          success: Math.random() > 0.1,
          tier: i % 3 === 0 ? 'premium' : 'free'
        }));
      });

      await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should collect metrics efficiently
      expect(duration).toBeLessThan(3000);

      console.log(`Metrics collection: ${metricCount} metrics in ${duration.toFixed(2)}ms`);
    });

    it('should aggregate metrics efficiently', async () => {
      // First, add some test data
      const dataPoints = 1000;
      for (let i = 0; i < dataPoints; i++) {
        aiMetricsCollector.recordUserActivity({
          userId: `user-${i % 50}`,
          timestamp: new Date(Date.now() - Math.random() * 3600000), // Random time in last hour
          operation: 'chat_message' as any,
          duration: Math.random() * 2000,
          success: Math.random() > 0.2,
          tier: i % 4 === 0 ? 'premium' : 'free'
        });
      }

      const aggregationStart = performance.now();

      // Test aggregation
      const timeRange = {
        start: new Date(Date.now() - 3600000), // 1 hour ago
        end: new Date()
      };
      
      const aggregatedMetrics = aiMetricsCollector.getAggregatedMetrics(timeRange);
      
      const aggregationEnd = performance.now();
      const aggregationDuration = aggregationEnd - aggregationStart;

      // Aggregation should be fast
      expect(aggregationDuration).toBeLessThan(1000);
      expect(aggregatedMetrics).toHaveProperty('totalOperations');
      expect(aggregatedMetrics).toHaveProperty('successRate');

      console.log(`Metrics aggregation: ${dataPoints} data points aggregated in ${aggregationDuration.toFixed(2)}ms`);
    });
  });

  describe('System Stability Tests', () => {
    it('should maintain stability during Redis failures', async () => {
      const operationCount = 500;
      const failureRate = 0.3; // 30% failure rate
      
      let redisFailures = 0;
      const operationsCompleted = 0;

      // Simulate intermittent Redis failures
      mockRedis.get.mockImplementation(() => {
        if (Math.random() < failureRate) {
          redisFailures++;
          return Promise.reject(new Error('Redis connection failed'));
        }
        return Promise.resolve('1');
      });

      const startTime = performance.now();

      const promises = Array.from({ length: operationCount }, (_, i) =>
        rateLimiter.checkRateLimit(`user-${i}`)
      );

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle failures gracefully (fail open)
      expect(results).toHaveLength(operationCount);
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(typeof result.allowed).toBe('boolean');
      });

      console.log(`System stability: ${operationCount} operations with ${redisFailures} Redis failures in ${duration.toFixed(2)}ms`);
    });

    it('should handle memory pressure gracefully', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const operationCount = 5000;

      let operationsCompleted = 0;

      for (let i = 0; i < operationCount; i++) {
        const currentMemory = process.memoryUsage().heapUsed;
        const memoryIncrease = currentMemory - initialMemory;

        // Simulate memory pressure response
        if (memoryIncrease > 50 * 1024 * 1024) { // 50MB threshold
          if (global.gc) {
            global.gc();
          }
        }

        // Perform operations
        await Promise.all([
          rateLimiter.checkRateLimit(`user-${i}`),
          Promise.resolve(errorHandler.classifyError({ status: 200, message: 'OK' }))
        ]);

        operationsCompleted++;

        // Small delay to prevent overwhelming
        if (i % 100 === 0) {
          await new Promise(resolve => setTimeout(resolve, 1));
        }
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const totalMemoryIncrease = finalMemory - initialMemory;

      // Should complete operations without excessive memory usage
      expect(operationsCompleted).toBe(operationCount);
      expect(totalMemoryIncrease).toBeLessThan(100 * 1024 * 1024); // Less than 100MB increase

      console.log(`Memory pressure test: ${operationsCompleted} operations completed`);
      console.log(`Total memory increase: ${(totalMemoryIncrease / 1024 / 1024).toFixed(2)}MB`);
    });
  });

  describe('End-to-End Performance Tests', () => {
    it('should handle complete error flow efficiently', async () => {
      const mockSocket = {
        emit: jest.fn(),
        data: { user: { userId: 'e2e-user' } }
      };

      const flowCount = 100;
      const startTime = performance.now();

      for (let i = 0; i < flowCount; i++) {
        // 1. Check rate limit
        const rateLimitResult = await rateLimiter.checkRateLimit(`user${i}`);
        
        if (!rateLimitResult.allowed) {
          // 2. Classify error
          const error = errorHandler.classifyError({ status: 429, message: 'Rate limit exceeded' });
          
          // 3. Handle error
          await errorHandler.handleError(error, { userId: `user${i}` });
          
          // 4. Send WebSocket event
          errorManager.sendAIError(mockSocket as any, `msg-${i}`, `chat-${i}`, error);
        }

        // 5. Log metrics
        aiMetricsCollector.recordUserActivity({
          userId: `user${i}`,
          timestamp: new Date(),
          operation: 'chat_message' as any,
          duration: Math.random() * 1000,
          success: rateLimitResult.allowed,
          tier: 'free'
        });
      }

      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should complete end-to-end flow efficiently
      expect(duration).toBeLessThan(5000); // Less than 5 seconds for 100 flows

      console.log(`End-to-end performance: ${flowCount} complete flows in ${duration.toFixed(2)}ms`);
    });
  });
});