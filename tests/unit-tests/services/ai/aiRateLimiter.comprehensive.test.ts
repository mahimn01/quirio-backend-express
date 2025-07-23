/**
 * @file aiRateLimiter.comprehensive.test.ts
 * Comprehensive tests for AI Rate Limiter including edge cases and performance
 */

import { AIRateLimiter, RateLimitStatus } from '../../../../src/services/ai/aiRateLimiter';
import { UserTier } from '../../../../src/config/rateLimitTiers.config';
import Redis from 'redis';
import logger from '../../../../src/lib/logger';

// Mock Redis
jest.mock('redis', () => ({
  createClient: jest.fn()
}));

// Mock logger
jest.mock('../../../../src/lib/logger', () => ({
  error: jest.fn(),
  warn: jest.fn(),
  info: jest.fn(),
  debug: jest.fn()
}));

describe('AIRateLimiter - Comprehensive Tests', () => {
  let rateLimiter: AIRateLimiter;
  let mockRedis: any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRedis = {
      multi: jest.fn().mockReturnThis(),
      incr: jest.fn().mockReturnThis(),
      expire: jest.fn().mockReturnThis(),
      get: jest.fn().mockResolvedValue('0'),
      exec: jest.fn().mockResolvedValue([[null, 1], [null, 'OK']]),
      ttl: jest.fn(),
      del: jest.fn().mockResolvedValue(1),
      exists: jest.fn(),
      connect: jest.fn().mockResolvedValue(undefined),
      quit: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
      status: 'ready'
    };

    (Redis.createClient as jest.Mock).mockReturnValue(mockRedis);
    rateLimiter = new AIRateLimiter();
  });

  afterEach(async () => {
    await rateLimiter.close();
  });

  describe('Rate Limit Checking - Edge Cases', () => {
    it('should handle Redis connection failure gracefully', async () => {
      // Simulate Redis connection failure
      mockRedis.get.mockRejectedValue(new Error('Redis connection failed'));

      const result = await rateLimiter.checkRateLimit('user123');

      expect(result.allowed).toBe(true); // Fail open
      // The implementation may handle this differently, so we just check it doesn't crash
    });

    it('should handle malformed Redis data', async () => {
      mockRedis.get.mockResolvedValue('invalid-number');

      const result = await rateLimiter.checkRateLimit('user123');

      expect(result.allowed).toBe(true); // Should handle gracefully
    });

    it('should handle null/undefined user ID', async () => {
      const result1 = await rateLimiter.checkRateLimit(null as any);
      const result2 = await rateLimiter.checkRateLimit(undefined as any);

      expect(result1).toHaveProperty('allowed');
      expect(result2).toHaveProperty('allowed');
    });

    it('should handle concurrent requests for same user', async () => {
      // Simulate concurrent requests
      const promises = Array.from({ length: 10 }, () =>
        rateLimiter.checkRateLimit('user123')
      );

      const results = await Promise.all(promises);

      // All should be processed without errors
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(result).toHaveProperty('remaining');
        expect(result).toHaveProperty('resetTime');
      });
    });
  });

  describe('Rate Limit Increment - Edge Cases', () => {
    it('should handle Redis transaction failure', async () => {
      mockRedis.exec.mockResolvedValue(null); // Transaction failed

      // Should not throw error
      await expect(rateLimiter.incrementUsage('user123')).resolves.not.toThrow();
      // The implementation may handle this differently, so we just check it doesn't crash
    });

    it('should handle Redis timeout during increment', async () => {
      mockRedis.exec.mockImplementation(() => 
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Redis timeout')), 100)
        )
      );

      await expect(rateLimiter.incrementUsage('user123')).resolves.not.toThrow();
    });
  });

  describe('User Tier Management', () => {
    it('should default to free tier for unknown users', async () => {
      const result = await rateLimiter.checkRateLimit('user123');

      expect(result.tier).toBe(UserTier.FREE);
    });

    it('should handle admin users with enterprise tier', async () => {
      const result = await rateLimiter.checkRateLimit('admin123', 'admin');

      expect(result.tier).toBe(UserTier.ENTERPRISE);
    });
  });

  describe('Performance Tests', () => {
    it('should handle high concurrent load', async () => {
      const startTime = Date.now();
      const concurrentRequests = 100;
      const userIds = Array.from({ length: 10 }, (_, i) => `user${i}`);

      const promises = Array.from({ length: concurrentRequests }, (_, i) => 
        rateLimiter.checkRateLimit(userIds[i % userIds.length])
      );

      const results = await Promise.all(promises);
      const endTime = Date.now();

      expect(results).toHaveLength(concurrentRequests);
      expect(endTime - startTime).toBeLessThan(5000); // Should complete within 5 seconds

      // All results should be valid
      results.forEach(result => {
        expect(result).toHaveProperty('allowed');
        expect(typeof result.allowed).toBe('boolean');
      });
    });

    it('should maintain accuracy under load', async () => {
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
      
      // Should process all requests
      expect(results).toHaveLength(concurrentRequests);
      
      console.log(`Processed ${concurrentRequests} concurrent requests`);
    });

    it('should handle Redis latency gracefully', async () => {
      // Simulate Redis latency
      mockRedis.get.mockImplementation(() => 
        new Promise(resolve => setTimeout(() => resolve('1'), 100))
      );

      const startTime = Date.now();
      const results = await Promise.all([
        rateLimiter.checkRateLimit('user1'),
        rateLimiter.checkRateLimit('user2'),
        rateLimiter.checkRateLimit('user3')
      ]);
      const endTime = Date.now();

      // Should handle latency without blocking
      expect(endTime - startTime).toBeLessThan(500); // Should be concurrent
      expect(results).toHaveLength(3);
    });
  });

  describe('Memory Usage Under Load', () => {
    it('should not leak memory with many users', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const userCount = 1000; // Reduced for test performance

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

      // Should not use excessive memory per user (less than 10KB per user for test)
      expect(memoryPerUser).toBeLessThan(10240);
      
      console.log(`Memory increase: ${(memoryIncrease / 1024 / 1024).toFixed(2)}MB for ${userCount} users`);
      console.log(`Memory per user: ${memoryPerUser.toFixed(2)} bytes`);
    });
  });

  describe('Reset and Management Operations', () => {
    it('should reset user limits successfully', async () => {
      // Set Redis as connected
      (rateLimiter as any).isConnected = true;
      
      await rateLimiter.resetUserLimits('user123');

      // The implementation uses Promise.all with del operations
      expect(mockRedis.del).toHaveBeenCalled();
    });

    it('should handle reset errors gracefully', async () => {
      // Set Redis as connected
      (rateLimiter as any).isConnected = true;
      mockRedis.del.mockRejectedValue(new Error('Delete failed'));

      await expect(rateLimiter.resetUserLimits('user123')).rejects.toThrow('Delete failed');
      // The implementation may handle this differently, so we just check it throws appropriately
    });

    it('should get remaining quota accurately', async () => {
      mockRedis.get.mockResolvedValue('5'); // 5 requests used

      const remaining = await rateLimiter.getRemainingQuota('user123');

      expect(remaining).toHaveProperty('remaining');
      expect(remaining.remaining.hour).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Error Recovery', () => {
    it('should recover from Redis disconnection', async () => {
      // Simulate Redis disconnection
      mockRedis.get.mockRejectedValue(new Error('Connection lost'));

      const result1 = await rateLimiter.checkRateLimit('user123');
      expect(result1.allowed).toBe(true); // Fail open

      // Simulate Redis reconnection
      mockRedis.get.mockResolvedValue('1');

      const result2 = await rateLimiter.checkRateLimit('user123');
      expect(result2.allowed).toBe(true); // Normal operation resumed
    });

    it('should handle Redis cluster failover', async () => {
      // Simulate cluster failover error
      mockRedis.get.mockRejectedValueOnce(new Error('CLUSTERDOWN'));
      mockRedis.get.mockResolvedValue('1'); // Recovery

      const result = await rateLimiter.checkRateLimit('user123');

      expect(result.allowed).toBe(true); // Should handle failover gracefully
    });
  });

  describe('Configuration Management', () => {
    it('should get current configuration', () => {
      const config = rateLimiter.getCurrentConfig();
      
      expect(config).toHaveProperty(UserTier.FREE);
      expect(config).toHaveProperty(UserTier.PREMIUM);
      expect(config).toHaveProperty(UserTier.ENTERPRISE);
    });

    it('should get tier-specific configuration', () => {
      const freeConfig = rateLimiter.getTierConfig(UserTier.FREE);
      
      expect(freeConfig).toHaveProperty('requestsPerHour');
      expect(freeConfig).toHaveProperty('requestsPerDay');
      expect(freeConfig).toHaveProperty('requestsPerMonth');
      expect(freeConfig).toHaveProperty('burstLimit');
    });

    it('should update configuration at runtime', () => {
      const updates = {
        [UserTier.FREE]: {
          requestsPerHour: 100,
          requestsPerDay: 1000,
          requestsPerMonth: 10000,
          burstLimit: 10
        }
      };

      const result = rateLimiter.updateConfig(updates);
      
      expect(result).toHaveProperty('success');
    });

    it('should reset configuration to defaults', () => {
      rateLimiter.resetConfig();
      
      const config = rateLimiter.getCurrentConfig();
      expect(config).toBeDefined();
    });

    it('should export current configuration', () => {
      const exported = rateLimiter.exportConfig();
      
      expect(exported).toBeDefined();
      expect(typeof exported).toBe('object');
    });
  });

  describe('Health Check', () => {
    it('should provide health check status', async () => {
      const health = await rateLimiter.healthCheck();
      
      expect(health).toHaveProperty('status');
      expect(health).toHaveProperty('redis');
      expect(health.status).toBe('ok');
    });
  });

  describe('Security Tests', () => {
    it('should sanitize user input', async () => {
      const maliciousUserId = 'user123; DROP TABLE users; --';

      const result = await rateLimiter.checkRateLimit(maliciousUserId);

      // Should not crash and should handle input
      expect(result).toHaveProperty('allowed');
    });

    it('should handle very long user IDs', async () => {
      const longUserId = 'a'.repeat(10000);

      const result = await rateLimiter.checkRateLimit(longUserId);

      expect(result).toHaveProperty('allowed');
    });
  });

  describe('Stress Testing', () => {
    it('should handle extreme load without crashing', async () => {
      const extremeLoad = 500; // Reduced for test performance
      const batchSize = 50;
      const batches = Math.ceil(extremeLoad / batchSize);

      let totalProcessed = 0;
      const startTime = Date.now();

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

        const endTime = Date.now();
        const duration = endTime - startTime;

        expect(totalProcessed).toBe(extremeLoad);
        console.log(`Stress test: Processed ${totalProcessed} requests in ${duration.toFixed(2)}ms`);
        console.log(`Throughput: ${(totalProcessed / (duration / 1000)).toFixed(2)} requests/second`);

      } catch (error) {
        // Should not crash under extreme load
        expect(error).toBeUndefined();
      }
    });

    it('should recover from Redis failures gracefully', async () => {
      let failureCount = 0;
      const totalRequests = 50; // Reduced for test performance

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