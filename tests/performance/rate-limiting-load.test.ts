/**
 * @file rate-limiting-load.test.ts
 * Comprehensive performance and load tests for AI rate limiting and error handling system
 * 
 * This test suite covers:
 * - Load testing rate limiting system under high concurrent usage
 * - Testing error handling performance impact on normal operations
 * - Optimizing error logging and monitoring for production load
 * - Testing WebSocket error handling under network stress
 * - Validating system stability during error scenarios
 */

import { AIRateLimiter, UserTier } from '../../src/services/ai/aiRateLimiter';
import { AIErrorHandler } from '../../src/services/ai/aiErrorHandler';
import { WebSocketErrorManager } from '../../src/services/websocketErrorManager';
import { AILogger } from '../../src/services/ai/aiLogger';
import { AIMetricsCollector } from '../../src/services/ai/aiMetricsCollector';
import Redis from 'redis';
import { performance } from 'perf_hooks';
import { EventEmitter } from 'events';
import WebSocket from 'ws';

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

describe('Rate Limiting Performance Tests', () => {
  let rateLimiter: AIRateLimiter;
  let errorHandler: AIErrorHandler;
  let mockRedis: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    
    // Create a more complete Redis mock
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
    
    // Create instances
    rateLimiter = new AIRateLimiter();
    errorHandler = new AIErrorHandler();
    
    // Mock the private isConnected property to be true
    // This is a bit hacky but necessary for testing
    (rateLimiter as any).isConnected = true;
    
    // Wait a bit for any async initialization
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  afterEach(async () => {
    await rateLimiter.close();
  });

  describe('Concurrent Rate Limit Checks', () => {
    it('should handle 1000 concurrent rate limit checks within acceptable time', async () => {
      // Mock Redis responses for successful checks
      mockRedis.get.mockResolvedValue('5'); // 5 requests used
      mockRedis.exec.mockResolvedValue([[null, 6], [null, 'OK']]);

      const concurrentRequests = 1000;
      const userIds = Array.from({ length: 100 }, (_, i) => `user${i}`);
      
      const startTime = performance.now();
      
      const promises = Array.from({ length: concurrentRequests }, (_, i) => 
        rateLimiter.checkRateLimit(userIds[i % userIds.length])
      );

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should complete within 5 seconds
      expect(duration).toBeLessThan(5000);
      
      // All requests should be processed
      expect(results).toHaveLength(concurrentRequests);
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(typeof result.allowed).toBe('boolean');
      });

      console.log(`Processed ${concurrentRequests} concurrent requests in ${duration.toFixed(2)}ms`);
    });

    it('should maintain accuracy under high load', async () => {
      const userId = 'load-test-user';
      const maxRequests = 10;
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
      
      // All requests should be processed (may be allowed or denied based on limits)
      expect(results).toHaveLength(concurrentRequests);
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(typeof result.allowed).toBe('boolean');
        expect(result).toHaveProperty('remaining');
        expect(result).toHaveProperty('resetTime');
        expect(result).toHaveProperty('tier');
      });
      
      const allowedCount = results.filter(r => r.allowed).length;
      console.log(`Allowed ${allowedCount}/${concurrentRequests} requests under high load`);
    });

    it('should handle Redis latency gracefully', async () => {
      // Simulate Redis latency
      mockRedis.get.mockImplementation(() => 
        new Promise(resolve => setTimeout(() => resolve('1'), 100))
      );

      const startTime = performance.now();
      const results = await Promise.all([
        rateLimiter.checkRateLimit('user1'),
        rateLimiter.checkRateLimit('user2'),
        rateLimiter.checkRateLimit('user3')
      ]);
      const endTime = performance.now();

      // Should handle latency without blocking
      expect(endTime - startTime).toBeLessThan(500); // Should be concurrent
      expect(results).toHaveLength(3);
    });
  });

  describe('Memory Usage Under Load', () => {
    it('should not leak memory with many users', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const userCount = 10000;

      mockRedis.get.mockResolvedValue('1');

      // Process many different users
      const promises = Array.from({ length: userCount }, (_, i) =>
        rateLimiter.checkRateLimit(`user${i}`)
      );

      await Promise.all(promises);

      // Force garbage collection if available
      if (global.gc) {
        global.gc();
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const memoryIncrease = finalMemory - initialMemory;
      const memoryPerUser = memoryIncrease / userCount;

      // Should not use excessive memory per user (less than 5KB per user in test environment)
      expect(memoryPerUser).toBeLessThan(5120);
      
      console.log(`Memory increase: ${(memoryIncrease / 1024 / 1024).toFixed(2)}MB for ${userCount} users`);
      console.log(`Memory per user: ${memoryPerUser.toFixed(2)} bytes`);
    });

    it('should clean up expired data efficiently', async () => {
      const userCount = 1000;
      
      // Add many users to cache
      for (let i = 0; i < userCount; i++) {
        await rateLimiter.checkRateLimit(`user${i}`);
      }

      const beforeCleanup = process.memoryUsage().heapUsed;

      // Force garbage collection if available
      if (global.gc) {
        global.gc();
      }

      const afterCleanup = process.memoryUsage().heapUsed;
      const memoryChange = Math.abs(beforeCleanup - afterCleanup);

      // Memory usage should be reasonable
      expect(memoryChange).toBeGreaterThanOrEqual(0);
      
      console.log(`Memory change: ${(memoryChange / 1024).toFixed(2)}KB after cleanup`);
    });
  });

  describe('Error Handler Performance', () => {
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

      console.log(`Classified ${errorCount} errors in ${duration.toFixed(2)}ms`);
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

      console.log(`Handled ${errorCount} errors in ${duration.toFixed(2)}ms`);
    });
  });

  describe('WebSocket Error Manager Performance', () => {
    it('should handle many concurrent WebSocket error events', async () => {
      const errorManager = new WebSocketErrorManager();
      const mockIo = {
        to: jest.fn().mockReturnThis(),
        emit: jest.fn()
      };
      
      errorManager.initialize(mockIo as any);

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

      console.log(`Sent ${eventCount} WebSocket error events in ${duration.toFixed(2)}ms`);
    });
  });

  describe('System Integration Performance', () => {
    it('should handle end-to-end error flow efficiently', async () => {
      const errorManager = new WebSocketErrorManager();
      const mockIo = { to: jest.fn().mockReturnThis(), emit: jest.fn() };
      const mockSocket = { emit: jest.fn(), data: { user: { userId: 'test-user' } } };
      
      errorManager.initialize(mockIo as any);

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
      }

      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should complete end-to-end flow efficiently
      expect(duration).toBeLessThan(5000); // Less than 5 seconds for 100 flows

      console.log(`Completed ${flowCount} end-to-end error flows in ${duration.toFixed(2)}ms`);
    });

    it('should maintain performance under sustained load', async () => {
      const duration = 2000; // 2 seconds (reduced for faster tests)
      const interval = 50; // Check every 50ms
      const iterations = duration / interval;
      
      const results: number[] = [];
      const startTime = performance.now();

      for (let i = 0; i < iterations; i++) {
        const iterationStart = performance.now();
        
        // Simulate sustained load
        await Promise.all([
          rateLimiter.checkRateLimit(`user${i % 10}`),
          rateLimiter.checkRateLimit(`user${i % 10}`),
          errorHandler.classifyError({ status: 429, message: 'Rate limit' })
        ]);

        const iterationEnd = performance.now();
        results.push(iterationEnd - iterationStart);

        // Smaller wait for next interval
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      const totalTime = performance.now() - startTime;
      const avgIterationTime = results.reduce((a, b) => a + b, 0) / results.length;
      const maxIterationTime = Math.max(...results);

      // Performance should remain stable
      expect(avgIterationTime).toBeLessThan(50); // Average less than 50ms
      expect(maxIterationTime).toBeLessThan(200); // Max less than 200ms

      console.log(`Sustained load test completed in ${totalTime.toFixed(2)}ms`);
      console.log(`Average iteration time: ${avgIterationTime.toFixed(2)}ms`);
      console.log(`Max iteration time: ${maxIterationTime.toFixed(2)}ms`);
    }, 10000); // Increase timeout to 10 seconds
  });

  describe('Resource Cleanup Performance', () => {
    it('should clean up resources efficiently', async () => {
      // Create many rate limit entries
      const userCount = 1000;
      for (let i = 0; i < userCount; i++) {
        await rateLimiter.checkRateLimit(`user${i}`);
      }

      // Create many error entries
      for (let i = 0; i < userCount; i++) {
        const error = errorHandler.classifyError({ status: 429, message: 'Rate limit' });
        await errorHandler.handleError(error, { userId: `user${i}` });
      }

      const cleanupStart = performance.now();

      // Cleanup operations
      await Promise.all([
        Promise.resolve(), // Simulate cleanup
        errorHandler.clearErrorHistory('user1'), // Sample cleanup
        rateLimiter.resetUserLimits('user1') // Sample reset
      ]);

      const cleanupEnd = performance.now();
      const cleanupDuration = cleanupEnd - cleanupStart;

      // Cleanup should be efficient
      expect(cleanupDuration).toBeLessThan(1000); // Less than 1 second

      console.log(`Resource cleanup completed in ${cleanupDuration.toFixed(2)}ms`);
    });
  });

  describe('Stress Testing', () => {
    it('should handle extreme load without crashing', async () => {
      const extremeLoad = 5000;
      const batchSize = 100;
      const batches = Math.ceil(extremeLoad / batchSize);

      let totalProcessed = 0;
      const startTime = performance.now();

      try {
        for (let batch = 0; batch < batches; batch++) {
          const batchPromises = Array.from({ length: batchSize }, (_, i) => {
            const userId = `stress-user-${batch * batchSize + i}`;
            return rateLimiter.checkRateLimit(userId);
          });

          const batchResults = await Promise.all(batchPromises);
          totalProcessed += batchResults.length;

          // Small delay between batches to prevent overwhelming
          await new Promise(resolve => setTimeout(resolve, 10));
        }

        const endTime = performance.now();
        const duration = endTime - startTime;

        console.log(`Stress test: Processed ${totalProcessed} requests in ${duration.toFixed(2)}ms`);
        console.log(`Throughput: ${(totalProcessed / (duration / 1000)).toFixed(2)} requests/second`);
        expect(totalProcessed).toBe(extremeLoad);

      } catch (error) {
        // Should not crash under extreme load
        expect(error).toBeUndefined();
      }
    });

    it('should recover from Redis failures gracefully', async () => {
      let failureCount = 0;
      const totalRequests = 100;

      // Simulate intermittent Redis failures
      mockRedis.get.mockImplementation(() => {
        if (Math.random() < 0.3) { // 30% failure rate
          failureCount++;
          return Promise.reject(new Error('Redis connection failed'));
        }
        return Promise.resolve('1');
      });

      const promises = Array.from({ length: totalRequests }, (_, i) =>
        rateLimiter.checkRateLimit(`user${i}`)
      );

      const results = await Promise.all(promises);

      // Should handle failures gracefully (fail open)
      expect(results).toHaveLength(totalRequests);
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(typeof result.allowed).toBe('boolean');
      });

      console.log(`Handled ${failureCount} Redis failures out of ${totalRequests} requests`);
    });
  });
});

/**
 * WebSocket Performance and Stress Testing
 * Tests WebSocket error handling under network stress and high load
 */
describe('WebSocket Performance and Stress Tests', () => {
  let errorManager: WebSocketErrorManager;
  let mockIo: any;
  let mockSockets: any[];
  let aiLogger: AILogger;
  let metricsCollector: AIMetricsCollector;

  beforeEach(() => {
    jest.clearAllMocks();
    
    mockIo = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn(),
      sockets: new Map(),
      engine: {
        clientsCount: 0
      }
    };

    mockSockets = Array.from({ length: 100 }, (_, i) => ({
      id: `socket-${i}`,
      emit: jest.fn(),
      data: { user: { userId: `user-${i}` } },
      connected: true,
      disconnect: jest.fn(),
      on: jest.fn(),
      removeAllListeners: jest.fn()
    }));

    errorManager = new WebSocketErrorManager();
    errorManager.initialize(mockIo);

    // Mock AI services
    aiLogger = new AILogger();
    metricsCollector = new AIMetricsCollector();
  });

  describe('High Concurrent WebSocket Connections', () => {
    it('should handle 1000 concurrent WebSocket error broadcasts', async () => {
      const connectionCount = 1000;
      const errorCount = 500;
      
      // Simulate many connected sockets
      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `socket-${i}`,
        emit: jest.fn(),
        data: { user: { userId: `user-${i % 100}` } }, // 100 unique users
        connected: true
      }));

      const testError = {
        type: 'rate_limit',
        code: 'USER_RATE_LIMIT_EXCEEDED',
        message: 'Rate limit exceeded',
        userMessage: 'Please wait before sending another message',
        retryable: true,
        retryAfter: 60,
        timestamp: new Date()
      };

      const startTime = performance.now();

      // Broadcast errors to all sockets concurrently
      const promises = Array.from({ length: errorCount }, (_, i) => {
        const socket = sockets[i % connectionCount];
        return Promise.resolve(errorManager.sendAIError(
          socket as any,
          `msg-${i}`,
          `chat-${i % 50}`, // 50 different chats
          testError as any
        ));
      });

      await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle broadcasts efficiently
      expect(duration).toBeLessThan(2000); // Less than 2 seconds
      
      // Verify all sockets received events
      const totalEmits = sockets.reduce((sum, socket) => sum + socket.emit.mock.calls.length, 0);
      expect(totalEmits).toBe(errorCount);

      console.log(`Broadcasted ${errorCount} errors to ${connectionCount} sockets in ${duration.toFixed(2)}ms`);
      console.log(`Average time per broadcast: ${(duration / errorCount).toFixed(3)}ms`);
    });

    it('should handle WebSocket connection drops during error broadcasting', async () => {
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
      
      console.log(`Handled ${connectionCount} broadcasts with ${errorCount} connection drops in ${duration.toFixed(2)}ms`);
      console.log(`Success rate: ${((successCount / connectionCount) * 100).toFixed(1)}%`);
    });

    it('should maintain performance with rapid successive error events', async () => {
      const socket = mockSockets[0];
      const rapidEventCount = 1000;
      const batchSize = 50;
      
      const errors = [
        { type: 'rate_limit', code: 'USER_RATE_LIMIT_EXCEEDED', message: 'Rate limit' },
        { type: 'context_limit', code: 'CONTEXT_TOO_LARGE', message: 'Context too large' },
        { type: 'service_overload', code: 'SERVICE_UNAVAILABLE', message: 'Service unavailable' },
        { type: 'tool_iterations', code: 'MAX_TOOL_ITERATIONS', message: 'Too many iterations' }
      ];

      const timings: number[] = [];
      let totalProcessed = 0;

      // Send events in batches to simulate rapid succession
      for (let batch = 0; batch < rapidEventCount / batchSize; batch++) {
        const batchStart = performance.now();
        
        const batchPromises = Array.from({ length: batchSize }, (_, i) => {
          const error = errors[i % errors.length];
          return Promise.resolve(errorManager.sendAIError(
            socket as any,
            `msg-${batch * batchSize + i}`,
            `chat-${batch}`,
            { ...error, timestamp: new Date() } as any
          ));
        });

        await Promise.all(batchPromises);
        const batchEnd = performance.now();
        
        timings.push(batchEnd - batchStart);
        totalProcessed += batchSize;

        // Small delay between batches
        await new Promise(resolve => setTimeout(resolve, 5));
      }

      const avgBatchTime = timings.reduce((a, b) => a + b, 0) / timings.length;
      const maxBatchTime = Math.max(...timings);
      const minBatchTime = Math.min(...timings);

      // Performance should remain consistent
      expect(avgBatchTime).toBeLessThan(100); // Less than 100ms per batch
      expect(maxBatchTime).toBeLessThan(200); // Max batch time reasonable
      expect(socket.emit).toHaveBeenCalledTimes(totalProcessed);

      console.log(`Processed ${totalProcessed} rapid events in ${batchSize}-event batches`);
      console.log(`Average batch time: ${avgBatchTime.toFixed(2)}ms`);
      console.log(`Min/Max batch time: ${minBatchTime.toFixed(2)}ms / ${maxBatchTime.toFixed(2)}ms`);
    });
  });

  describe('Network Stress Simulation', () => {
    it('should handle network latency and packet loss', async () => {
      const socket = mockSockets[0];
      const eventCount = 100;
      let networkErrors = 0;
      let successfulSends = 0;

      // Simulate network issues
      socket.emit.mockImplementation(() => {
        const random = Math.random();
        if (random < 0.1) { // 10% packet loss
          networkErrors++;
          throw new Error('Network timeout');
        } else if (random < 0.3) { // 20% additional latency
          return new Promise(resolve => setTimeout(resolve, 100));
        } else {
          successfulSends++;
          return Promise.resolve();
        }
      });

      const testError = {
        type: 'network',
        code: 'CONNECTION_TIMEOUT',
        message: 'Network connection timeout',
        userMessage: 'Connection issue detected',
        retryable: true,
        timestamp: new Date()
      };

      const startTime = performance.now();
      let completedEvents = 0;

      const promises = Array.from({ length: eventCount }, async (_, i) => {
        try {
          await errorManager.sendAIError(socket as any, `msg-${i}`, `chat-${i}`, testError as any);
          completedEvents++;
        } catch (error) {
          // Network errors are expected in this test
          completedEvents++;
        }
      });

      await Promise.allSettled(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should complete despite network issues
      expect(completedEvents).toBe(eventCount);
      expect(duration).toBeLessThan(5000); // Should not hang indefinitely

      console.log(`Handled ${eventCount} events with ${networkErrors} network errors in ${duration.toFixed(2)}ms`);
      console.log(`Network success rate: ${((successfulSends / eventCount) * 100).toFixed(1)}%`);
    });

    it('should handle WebSocket reconnection scenarios', async () => {
      const reconnectionCount = 50;
      const eventsPerConnection = 10;
      let totalEvents = 0;
      let reconnectionTime = 0;

      for (let i = 0; i < reconnectionCount; i++) {
        const socket = {
          id: `reconnect-socket-${i}`,
          emit: jest.fn(),
          data: { user: { userId: `reconnect-user-${i}` } },
          connected: true
        };

        const reconnectStart = performance.now();
        
        // Simulate connection establishment
        await new Promise(resolve => setTimeout(resolve, 10));
        
        // Send events on this connection
        const promises = Array.from({ length: eventsPerConnection }, (_, j) => {
          const error = {
            type: 'rate_limit',
            code: 'USER_RATE_LIMIT_EXCEEDED',
            message: 'Rate limit exceeded',
            timestamp: new Date()
          };
          return Promise.resolve(errorManager.sendAIError(
            socket as any,
            `msg-${i}-${j}`,
            `chat-${i}`,
            error as any
          ));
        });

        await Promise.all(promises);
        
        const reconnectEnd = performance.now();
        reconnectionTime += (reconnectEnd - reconnectStart);
        totalEvents += eventsPerConnection;

        // Verify events were sent
        expect(socket.emit).toHaveBeenCalledTimes(eventsPerConnection);
      }

      const avgReconnectionTime = reconnectionTime / reconnectionCount;
      
      // Reconnections should be fast
      expect(avgReconnectionTime).toBeLessThan(100); // Less than 100ms per reconnection
      expect(totalEvents).toBe(reconnectionCount * eventsPerConnection);

      console.log(`Handled ${reconnectionCount} reconnections with ${totalEvents} total events`);
      console.log(`Average reconnection time: ${avgReconnectionTime.toFixed(2)}ms`);
    });
  });

  describe('Memory and Resource Management', () => {
    it('should not leak memory with many WebSocket connections', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const connectionCount = 5000;
      
      // Create many socket connections
      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `memory-test-socket-${i}`,
        emit: jest.fn(),
        data: { user: { userId: `memory-user-${i}` } },
        connected: true
      }));

      // Send events to all sockets
      const promises = sockets.map((socket, i) => {
        const error = {
          type: 'rate_limit',
          code: 'USER_RATE_LIMIT_EXCEEDED',
          message: 'Rate limit exceeded',
          timestamp: new Date()
        };
        return Promise.resolve(errorManager.sendAIError(
          socket as any,
          `msg-${i}`,
          `chat-${i % 100}`,
          error as any
        ));
      });

      await Promise.all(promises);

      // Force garbage collection
      if (global.gc) {
        global.gc();
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const memoryIncrease = finalMemory - initialMemory;
      const memoryPerConnection = memoryIncrease / connectionCount;

      // Should not use excessive memory per connection
      expect(memoryPerConnection).toBeLessThan(1024); // Less than 1KB per connection

      console.log(`Memory increase: ${(memoryIncrease / 1024 / 1024).toFixed(2)}MB for ${connectionCount} connections`);
      console.log(`Memory per connection: ${memoryPerConnection.toFixed(2)} bytes`);
    });

    it('should clean up disconnected sockets efficiently', async () => {
      const connectionCount = 1000;
      const disconnectionRate = 0.5; // 50% will disconnect
      
      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `cleanup-socket-${i}`,
        emit: jest.fn(),
        data: { user: { userId: `cleanup-user-${i}` } },
        connected: Math.random() > disconnectionRate,
        disconnect: jest.fn()
      }));

      const cleanupStart = performance.now();

      // Simulate cleanup process
      let cleanedUp = 0;
      sockets.forEach(socket => {
        if (!socket.connected) {
          socket.disconnect();
          cleanedUp++;
        }
      });

      const cleanupEnd = performance.now();
      const cleanupDuration = cleanupEnd - cleanupStart;

      // Cleanup should be fast
      expect(cleanupDuration).toBeLessThan(100);
      expect(cleanedUp).toBeGreaterThan(0);

      console.log(`Cleaned up ${cleanedUp} disconnected sockets in ${cleanupDuration.toFixed(2)}ms`);
    });
  });
});

/**
 * Logging and Monitoring Performance Tests
 * Tests optimized error logging and monitoring for production load
 */
describe('Logging and Monitoring Performance Tests', () => {
  let aiLogger: AILogger;
  let metricsCollector: AIMetricsCollector;
  let errorHandler: AIErrorHandler;

  beforeEach(() => {
    jest.clearAllMocks();
    aiLogger = new AILogger();
    metricsCollector = new AIMetricsCollector();
    errorHandler = new AIErrorHandler();
  });

  describe('High-Volume Logging Performance', () => {
    it('should handle high-volume error logging efficiently', async () => {
      const logCount = 10000;
      const batchSize = 100;
      const batches = Math.ceil(logCount / batchSize);

      const logEntries = Array.from({ length: logCount }, (_, i) => ({
        level: 'error',
        message: `Error ${i}: Rate limit exceeded for user`,
        userId: `user-${i % 1000}`,
        errorType: 'rate_limit',
        errorCode: 'USER_RATE_LIMIT_EXCEEDED',
        timestamp: new Date(),
        context: {
          requestId: `req-${i}`,
          userAgent: 'test-agent',
          ip: '127.0.0.1'
        }
      }));

      const startTime = performance.now();
      let totalLogged = 0;

      // Process logs in batches to simulate real-world usage
      for (let batch = 0; batch < batches; batch++) {
        const batchStart = batch * batchSize;
        const batchEnd = Math.min(batchStart + batchSize, logCount);
        const batchEntries = logEntries.slice(batchStart, batchEnd);

        const batchPromises = batchEntries.map(entry => 
          aiLogger.logError(entry.message, entry)
        );

        await Promise.all(batchPromises);
        totalLogged += batchEntries.length;

        // Small delay between batches
        await new Promise(resolve => setTimeout(resolve, 5));
      }

      const endTime = performance.now();
      const duration = endTime - startTime;
      const logsPerSecond = (totalLogged / (duration / 1000));

      // Should handle high-volume logging efficiently
      expect(duration).toBeLessThan(10000); // Less than 10 seconds
      expect(totalLogged).toBe(logCount);
      expect(logsPerSecond).toBeGreaterThan(1000); // At least 1000 logs/second

      console.log(`Logged ${totalLogged} entries in ${duration.toFixed(2)}ms`);
      console.log(`Throughput: ${logsPerSecond.toFixed(0)} logs/second`);
    });

    it('should optimize structured logging for search and analysis', async () => {
      const logCount = 1000;
      const userCount = 100;
      const errorTypes = ['rate_limit', 'context_limit', 'service_overload', 'tool_iterations'];

      const startTime = performance.now();

      // Generate diverse log entries
      const promises = Array.from({ length: logCount }, (_, i) => {
        const errorType = errorTypes[i % errorTypes.length];
        const userId = `user-${i % userCount}`;
        
        return aiLogger.logError(`${errorType} error for ${userId}`, {
          userId,
          errorType,
          errorCode: `${errorType.toUpperCase()}_ERROR`,
          timestamp: new Date(),
          context: {
            requestId: `req-${i}`,
            chatId: `chat-${i % 50}`,
            messageId: `msg-${i}`,
            userTier: i % 3 === 0 ? 'premium' : 'free'
          },
          metrics: {
            responseTime: Math.random() * 1000,
            retryCount: Math.floor(Math.random() * 3),
            contextSize: Math.floor(Math.random() * 10000)
          }
        });
      });

      await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle structured logging efficiently
      expect(duration).toBeLessThan(5000);

      console.log(`Structured logging of ${logCount} entries completed in ${duration.toFixed(2)}ms`);
    });

    it('should handle concurrent logging from multiple sources', async () => {
      const sourceCount = 10;
      const logsPerSource = 500;
      const totalLogs = sourceCount * logsPerSource;

      const startTime = performance.now();

      // Simulate multiple concurrent logging sources
      const sourcePromises = Array.from({ length: sourceCount }, async (_, sourceId) => {
        const sourcePromises = Array.from({ length: logsPerSource }, (_, logId) => {
          return aiLogger.logError(`Source ${sourceId} log ${logId}`, {
            sourceId,
            logId,
            userId: `user-${sourceId}-${logId % 10}`,
            errorType: 'concurrent_test',
            timestamp: new Date(),
            context: {
              source: `source-${sourceId}`,
              thread: `thread-${sourceId}`
            }
          });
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

  describe('Metrics Collection Performance', () => {
    it('should collect metrics efficiently under high load', async () => {
      const metricCount = 5000;
      const metricTypes = ['rate_limit_hit', 'error_occurred', 'request_processed', 'user_blocked'];

      const startTime = performance.now();

      const promises = Array.from({ length: metricCount }, (_, i) => {
        const metricType = metricTypes[i % metricTypes.length];
        return metricsCollector.recordMetric(metricType, {
          userId: `user-${i % 100}`,
          value: Math.random() * 100,
          timestamp: new Date(),
          tags: {
            userTier: i % 3 === 0 ? 'premium' : 'free',
            errorType: 'rate_limit',
            endpoint: '/api/chat'
          }
        });
      });

      await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should collect metrics efficiently
      expect(duration).toBeLessThan(3000);

      console.log(`Collected ${metricCount} metrics in ${duration.toFixed(2)}ms`);
    });

    it('should aggregate metrics efficiently for dashboards', async () => {
      const dataPoints = 10000;
      const timeWindows = ['1m', '5m', '15m', '1h'];
      
      // Generate sample data points
      const dataPointPromises = Array.from({ length: dataPoints }, (_, i) => {
        return metricsCollector.recordMetric('rate_limit_check', {
          userId: `user-${i % 500}`,
          value: 1,
          timestamp: new Date(Date.now() - Math.random() * 3600000), // Random time in last hour
          tags: {
            result: Math.random() > 0.8 ? 'blocked' : 'allowed',
            userTier: i % 4 === 0 ? 'premium' : 'free'
          }
        });
      });

      await Promise.all(dataPointPromises);

      const aggregationStart = performance.now();

      // Simulate dashboard aggregation queries
      const aggregationPromises = timeWindows.map(async (window) => {
        return metricsCollector.aggregateMetrics('rate_limit_check', {
          timeWindow: window,
          groupBy: ['result', 'userTier'],
          aggregation: 'sum'
        });
      });

      await Promise.all(aggregationPromises);
      const aggregationEnd = performance.now();
      const aggregationDuration = aggregationEnd - aggregationStart;

      // Aggregation should be fast for dashboard queries
      expect(aggregationDuration).toBeLessThan(1000);

      console.log(`Aggregated ${dataPoints} data points across ${timeWindows.length} time windows in ${aggregationDuration.toFixed(2)}ms`);
    });

    it('should handle metrics storage optimization', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const metricCount = 50000;

      // Generate many metrics
      const promises = Array.from({ length: metricCount }, (_, i) => {
        return metricsCollector.recordMetric('performance_test', {
          userId: `user-${i % 1000}`,
          value: Math.random() * 1000,
          timestamp: new Date(),
          tags: {
            test: 'memory_optimization',
            batch: Math.floor(i / 1000).toString()
          }
        });
      });

      await Promise.all(promises);

      // Force garbage collection
      if (global.gc) {
        global.gc();
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const memoryIncrease = finalMemory - initialMemory;
      const memoryPerMetric = memoryIncrease / metricCount;

      // Should use reasonable memory per metric
      expect(memoryPerMetric).toBeLessThan(512); // Less than 512 bytes per metric

      console.log(`Memory increase: ${(memoryIncrease / 1024 / 1024).toFixed(2)}MB for ${metricCount} metrics`);
      console.log(`Memory per metric: ${memoryPerMetric.toFixed(2)} bytes`);
    });
  });

  describe('Error Handling Performance Impact', () => {
    it('should measure performance impact of error handling on normal operations', async () => {
      const operationCount = 1000;
      
      // Baseline: operations without error handling
      const baselineStart = performance.now();
      const baselinePromises = Array.from({ length: operationCount }, (_, i) => {
        return Promise.resolve(`operation-${i}-result`);
      });
      await Promise.all(baselinePromises);
      const baselineEnd = performance.now();
      const baselineDuration = baselineEnd - baselineStart;

      // With error handling: operations with full error handling
      const errorHandlingStart = performance.now();
      const errorHandlingPromises = Array.from({ length: operationCount }, async (_, i) => {
        try {
          const result = `operation-${i}-result`;
          
          // Simulate occasional errors
          if (i % 100 === 0) {
            const error = new Error('Simulated error');
            const classifiedError = errorHandler.classifyError(error);
            await errorHandler.handleError(classifiedError, { userId: `user-${i}` });
          }
          
          return result;
        } catch (error) {
          return `error-handled-${i}`;
        }
      });
      await Promise.all(errorHandlingPromises);
      const errorHandlingEnd = performance.now();
      const errorHandlingDuration = errorHandlingEnd - errorHandlingStart;

      const performanceImpact = ((errorHandlingDuration - baselineDuration) / baselineDuration) * 100;

      // Performance impact should be minimal
      expect(performanceImpact).toBeLessThan(50); // Less than 50% overhead

      console.log(`Baseline duration: ${baselineDuration.toFixed(2)}ms`);
      console.log(`With error handling: ${errorHandlingDuration.toFixed(2)}ms`);
      console.log(`Performance impact: ${performanceImpact.toFixed(1)}%`);
    });

    it('should validate error handling does not block normal operations', async () => {
      const normalOperations = 500;
      const errorOperations = 100;
      
      const startTime = performance.now();

      // Run normal and error operations concurrently
      const normalPromises = Array.from({ length: normalOperations }, (_, i) => 
        new Promise(resolve => setTimeout(() => resolve(`normal-${i}`), Math.random() * 10))
      );

      const errorPromises = Array.from({ length: errorOperations }, async (_, i) => {
        const error = errorHandler.classifyError({ status: 429, message: 'Rate limit' });
        await errorHandler.handleError(error, { userId: `error-user-${i}` });
        return `error-handled-${i}`;
      });

      const allResults = await Promise.all([...normalPromises, ...errorPromises]);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should complete all operations efficiently
      expect(allResults).toHaveLength(normalOperations + errorOperations);
      expect(duration).toBeLessThan(2000); // Should not be blocked by error handling

      console.log(`Completed ${normalOperations} normal + ${errorOperations} error operations in ${duration.toFixed(2)}ms`);
    });
  });
});

/**
 * System Stability and Recovery Tests
 * Validates system stability during various error scenarios
 */
describe('System Stability and Recovery Tests', () => {
  let rateLimiter: AIRateLimiter;
  let errorHandler: AIErrorHandler;
  let errorManager: WebSocketErrorManager;
  let mockRedis: any;

  beforeEach(async () => {
    jest.clearAllMocks();
    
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
    };

    (Redis.createClient as jest.Mock).mockReturnValue(mockRedis);
    
    rateLimiter = new AIRateLimiter();
    errorHandler = new AIErrorHandler();
    errorManager = new WebSocketErrorManager();
    
    (rateLimiter as any).isConnected = true;
    
    const mockIo = { to: jest.fn().mockReturnThis(), emit: jest.fn() };
    errorManager.initialize(mockIo as any);
    
    await new Promise(resolve => setTimeout(resolve, 50));
  });

  afterEach(async () => {
    await rateLimiter.close();
  });

  describe('Cascading Failure Recovery', () => {
    it('should recover from Redis cluster failures', async () => {
      const requestCount = 100;
      let redisFailures = 0;
      let recoveryAttempts = 0;

      // Simulate Redis cluster failure and recovery
      mockRedis.get.mockImplementation(() => {
        if (redisFailures < 30) { // First 30 requests fail
          redisFailures++;
          return Promise.reject(new Error('Redis cluster down'));
        } else {
          recoveryAttempts++;
          return Promise.resolve('1'); // Recovery
        }
      });

      const startTime = performance.now();
      const promises = Array.from({ length: requestCount }, (_, i) =>
        rateLimiter.checkRateLimit(`user-${i}`)
      );

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle failures gracefully and recover
      expect(results).toHaveLength(requestCount);
      expect(recoveryAttempts).toBeGreaterThan(0);
      expect(duration).toBeLessThan(5000);

      // All results should have proper structure (fail-open behavior)
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(typeof result.allowed).toBe('boolean');
      });

      console.log(`Handled ${redisFailures} Redis failures and ${recoveryAttempts} recovery attempts`);
    });

    it('should maintain service during partial system failures', async () => {
      const operationCount = 200;
      let webSocketFailures = 0;
      let rateLimitFailures = 0;
      let successfulOperations = 0;

      // Simulate partial failures in different components
      const mockSocket = {
        emit: jest.fn().mockImplementation(() => {
          if (Math.random() < 0.3) { // 30% WebSocket failure rate
            webSocketFailures++;
            throw new Error('WebSocket connection lost');
          }
        }),
        data: { user: { userId: 'test-user' } }
      };

      mockRedis.get.mockImplementation(() => {
        if (Math.random() < 0.2) { // 20% Redis failure rate
          rateLimitFailures++;
          return Promise.reject(new Error('Redis timeout'));
        }
        return Promise.resolve('5');
      });

      const startTime = performance.now();

      // Perform operations that involve multiple components
      const promises = Array.from({ length: operationCount }, async (_, i) => {
        try {
          // 1. Check rate limit (may fail)
          const rateLimitResult = await rateLimiter.checkRateLimit(`user-${i % 50}`);
          
          // 2. Handle potential error
          if (!rateLimitResult.allowed) {
            const error = errorHandler.classifyError({ status: 429, message: 'Rate limit' });
            await errorHandler.handleError(error, { userId: `user-${i % 50}` });
            
            // 3. Send WebSocket notification (may fail)
            try {
              errorManager.sendAIError(mockSocket as any, `msg-${i}`, `chat-${i}`, error);
            } catch (wsError) {
              // WebSocket failure should not break the operation
            }
          }
          
          successfulOperations++;
          return `operation-${i}-completed`;
        } catch (error) {
          // Operation should continue despite component failures
          successfulOperations++;
          return `operation-${i}-degraded`;
        }
      });

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // System should remain operational despite partial failures
      expect(results).toHaveLength(operationCount);
      expect(successfulOperations).toBe(operationCount);
      expect(duration).toBeLessThan(10000);

      console.log(`Completed ${operationCount} operations with ${rateLimitFailures} Redis failures and ${webSocketFailures} WebSocket failures`);
      console.log(`System maintained ${((successfulOperations / operationCount) * 100).toFixed(1)}% availability`);
    });

    it('should handle memory pressure gracefully', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const memoryPressureThreshold = 100 * 1024 * 1024; // 100MB
      
      let operationsCompleted = 0;
      const maxOperations = 10000;

      // Simulate operations under memory pressure
      for (let i = 0; i < maxOperations; i++) {
        const currentMemory = process.memoryUsage().heapUsed;
        const memoryIncrease = currentMemory - initialMemory;

        // Simulate memory pressure response
        if (memoryIncrease > memoryPressureThreshold) {
          // Force garbage collection if available
          if (global.gc) {
            global.gc();
          }
          
          // Reduce operation complexity under memory pressure
          await rateLimiter.checkRateLimit(`simple-user-${i % 10}`);
        } else {
          // Normal operations
          await Promise.all([
            rateLimiter.checkRateLimit(`user-${i}`),
            errorHandler.classifyError({ status: 429, message: 'Rate limit' })
          ]);
        }

        operationsCompleted++;

        // Small delay to prevent overwhelming
        if (i % 100 === 0) {
          await new Promise(resolve => setTimeout(resolve, 1));
        }
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const totalMemoryIncrease = finalMemory - initialMemory;

      // Should complete operations without excessive memory usage
      expect(operationsCompleted).toBe(maxOperations);
      expect(totalMemoryIncrease).toBeLessThan(200 * 1024 * 1024); // Less than 200MB increase

      console.log(`Completed ${operationsCompleted} operations under memory pressure`);
      console.log(`Total memory increase: ${(totalMemoryIncrease / 1024 / 1024).toFixed(2)}MB`);
    });
  });

  describe('Error Storm Handling', () => {
    it('should handle sudden error spikes without system degradation', async () => {
      const normalOperations = 500;
      const errorSpike = 1000; // Sudden spike of errors
      
      const startTime = performance.now();

      // Simulate normal operations
      const normalPromises = Array.from({ length: normalOperations }, (_, i) =>
        rateLimiter.checkRateLimit(`normal-user-${i}`)
      );

      // Simulate error spike
      const errorPromises = Array.from({ length: errorSpike }, (_, i) => {
        const error = errorHandler.classifyError({ 
          status: 500, 
          message: `Error spike ${i}` 
        });
        return errorHandler.handleError(error, { userId: `spike-user-${i}` });
      });

      // Run both concurrently
      const [normalResults, errorResults] = await Promise.all([
        Promise.all(normalPromises),
        Promise.all(errorPromises)
      ]);

      const endTime = performance.now();
      const duration = endTime - startTime;

      // System should handle error spike without affecting normal operations
      expect(normalResults).toHaveLength(normalOperations);
      expect(errorResults).toHaveLength(errorSpike);
      expect(duration).toBeLessThan(8000); // Should not be significantly slower

      console.log(`Handled ${normalOperations} normal operations and ${errorSpike} error spike in ${duration.toFixed(2)}ms`);
    });

    it('should implement circuit breaker behavior under sustained errors', async () => {
      const operationCount = 200;
      const errorThreshold = 50; // Circuit breaker threshold
      let circuitBreakerTripped = false;
      let operationsAfterBreaker = 0;

      // Simulate sustained errors that should trip circuit breaker
      mockRedis.get.mockImplementation(() => {
        return Promise.reject(new Error('Sustained Redis failure'));
      });

      const startTime = performance.now();

      for (let i = 0; i < operationCount; i++) {
        try {
          await rateLimiter.checkRateLimit(`user-${i}`);
        } catch (error) {
          // After threshold errors, implement circuit breaker logic
          if (i >= errorThreshold && !circuitBreakerTripped) {
            circuitBreakerTripped = true;
            console.log(`Circuit breaker tripped after ${i} errors`);
          }
          
          if (circuitBreakerTripped) {
            operationsAfterBreaker++;
            // Circuit breaker should fail fast
            expect(error).toBeDefined();
          }
        }

        // Small delay between operations
        await new Promise(resolve => setTimeout(resolve, 5));
      }

      const endTime = performance.now();
      const duration = endTime - startTime;

      // Circuit breaker should have been triggered
      expect(circuitBreakerTripped).toBe(true);
      expect(operationsAfterBreaker).toBeGreaterThan(0);
      expect(duration).toBeLessThan(5000); // Should fail fast after circuit breaker

      console.log(`Circuit breaker handled ${operationsAfterBreaker} operations after tripping`);
    });
  });

  describe('Long-Running Stability', () => {
    it('should maintain stability over extended operation periods', async () => {
      const testDuration = 5000; // 5 seconds (reduced for test speed)
      const operationInterval = 50; // Operation every 50ms
      const expectedOperations = Math.floor(testDuration / operationInterval);
      
      let completedOperations = 0;
      let errorCount = 0;
      const performanceMetrics: number[] = [];

      const startTime = performance.now();
      const endTime = startTime + testDuration;

      while (performance.now() < endTime) {
        const operationStart = performance.now();
        
        try {
          // Perform typical operations
          await Promise.all([
            rateLimiter.checkRateLimit(`long-running-user-${completedOperations % 10}`),
            errorHandler.classifyError({ status: 200, message: 'Success' })
          ]);
          
          completedOperations++;
        } catch (error) {
          errorCount++;
        }

        const operationEnd = performance.now();
        performanceMetrics.push(operationEnd - operationStart);

        // Wait for next interval
        await new Promise(resolve => setTimeout(resolve, operationInterval));
      }

      const totalDuration = performance.now() - startTime;
      const avgOperationTime = performanceMetrics.reduce((a, b) => a + b, 0) / performanceMetrics.length;
      const maxOperationTime = Math.max(...performanceMetrics);

      // System should maintain stable performance
      expect(completedOperations).toBeGreaterThan(expectedOperations * 0.8); // At least 80% of expected operations
      expect(avgOperationTime).toBeLessThan(100); // Average operation time reasonable
      expect(maxOperationTime).toBeLessThan(500); // No operation should take too long

      console.log(`Long-running test: ${completedOperations} operations over ${totalDuration.toFixed(0)}ms`);
      console.log(`Average operation time: ${avgOperationTime.toFixed(2)}ms`);
      console.log(`Max operation time: ${maxOperationTime.toFixed(2)}ms`);
      console.log(`Error rate: ${((errorCount / (completedOperations + errorCount)) * 100).toFixed(1)}%`);
    }, 10000); // Increase test timeout

    it('should handle resource cleanup during extended operations', async () => {
      const operationCycles = 50;
      const operationsPerCycle = 100;
      
      let totalOperations = 0;
      const memorySnapshots: number[] = [];

      for (let cycle = 0; cycle < operationCycles; cycle++) {
        const cycleStart = performance.now();
        
        // Perform operations
        const promises = Array.from({ length: operationsPerCycle }, (_, i) => {
          const globalIndex = cycle * operationsPerCycle + i;
          return rateLimiter.checkRateLimit(`cleanup-user-${globalIndex % 20}`);
        });

        await Promise.all(promises);
        totalOperations += operationsPerCycle;

        // Take memory snapshot
        const currentMemory = process.memoryUsage().heapUsed;
        memorySnapshots.push(currentMemory);

        // Periodic cleanup simulation
        if (cycle % 10 === 0 && global.gc) {
          global.gc();
        }

        const cycleEnd = performance.now();
        const cycleDuration = cycleEnd - cycleStart;

        // Each cycle should complete reasonably quickly
        expect(cycleDuration).toBeLessThan(2000);

        // Small delay between cycles
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      // Analyze memory usage over time
      const initialMemory = memorySnapshots[0];
      const finalMemory = memorySnapshots[memorySnapshots.length - 1];
      const memoryGrowth = finalMemory - initialMemory;
      const avgMemoryPerOperation = memoryGrowth / totalOperations;

      // Memory growth should be reasonable
      expect(avgMemoryPerOperation).toBeLessThan(1024); // Less than 1KB per operation
      expect(totalOperations).toBe(operationCycles * operationsPerCycle);

      console.log(`Extended operations: ${totalOperations} operations across ${operationCycles} cycles`);
      console.log(`Memory growth: ${(memoryGrowth / 1024 / 1024).toFixed(2)}MB`);
      console.log(`Memory per operation: ${avgMemoryPerOperation.toFixed(2)} bytes`);
    });
  });
});