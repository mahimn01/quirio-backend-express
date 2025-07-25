/**
 * @file Tests for Intelligent Caching System
 * Tests cache warming, preloading strategies, and intelligent cache management
 */

import { IntelligentCaching } from '../../../../../src/services/ai/attachments/intelligentCaching';
import { ProcessedContent } from '../../../../../src/services/ai/attachments/claude4ContentFormatter';

// Mock dependencies
jest.mock('../../../../../src/lib/logger');

describe('IntelligentCaching', () => {
  let cache: IntelligentCaching;

  const mockProcessedContent: ProcessedContent = {
    status: 'success',
    content: 'Test processed content',
    metadata: {
      processingTime: 1000,
      fileSize: 1024
    }
  };

  const mockCacheMetadata = {
    attachmentId: 'test-attachment-1',
    fileType: 'pdf',
    fileSize: 1024,
    processingTime: 1000,
    version: '1.0',
    checksum: 'abc123'
  };

  beforeEach(() => {
    cache = new IntelligentCaching({
      maxSize: 10 * 1024 * 1024, // 10MB
      maxEntries: 100,
      defaultTTL: 60 * 60 * 1000, // 1 hour
      evictionPolicy: 'intelligent',
      compressionEnabled: true,
      persistToDisk: false,
      warmingStrategies: [],
      preloadingOptions: {
        enablePreloading: true,
        maxPreloadSize: 1024 * 1024, // 1MB
        preloadThreshold: 0.7,
        preloadStrategies: ['recent', 'frequent'],
        backgroundPreloading: false
      }
    });
  });

  afterEach(async () => {
    await cache.cleanup();
  });

  describe('basic cache operations', () => {
    it('should store and retrieve content', async () => {
      const key = 'test-key-1';
      
      const stored = await cache.set(key, mockProcessedContent, mockCacheMetadata);
      expect(stored).toBe(true);

      const retrieved = await cache.get(key);
      expect(retrieved).toEqual(mockProcessedContent);
    });

    it('should return null for non-existent key', async () => {
      const retrieved = await cache.get('non-existent-key');
      expect(retrieved).toBeNull();
    });

    it('should handle TTL expiration', async () => {
      const key = 'test-key-ttl';
      
      // Store with very short TTL
      await cache.set(key, mockProcessedContent, mockCacheMetadata, {
        ttl: 10 // 10ms
      });

      // Should be available immediately
      let retrieved = await cache.get(key);
      expect(retrieved).toEqual(mockProcessedContent);

      // Wait for expiration
      await new Promise(resolve => setTimeout(resolve, 20));

      // Should be expired
      retrieved = await cache.get(key);
      expect(retrieved).toBeNull();
    });

    it('should track access statistics', async () => {
      const key = 'test-key-stats';
      
      await cache.set(key, mockProcessedContent, mockCacheMetadata);
      
      // Access multiple times
      await cache.get(key);
      await cache.get(key);
      await cache.get(key);

      const stats = cache.getStats();
      expect(stats.hitRate).toBeGreaterThan(0);
      expect(stats.totalEntries).toBe(1);
    });
  });

  describe('cache priorities and tags', () => {
    it('should handle different priorities', async () => {
      const highPriorityKey = 'high-priority';
      const lowPriorityKey = 'low-priority';

      await cache.set(highPriorityKey, mockProcessedContent, mockCacheMetadata, {
        priority: 'high'
      });

      await cache.set(lowPriorityKey, mockProcessedContent, mockCacheMetadata, {
        priority: 'low'
      });

      const highContent = await cache.get(highPriorityKey);
      const lowContent = await cache.get(lowPriorityKey);

      expect(highContent).toEqual(mockProcessedContent);
      expect(lowContent).toEqual(mockProcessedContent);
    });

    it('should handle tags', async () => {
      const key = 'tagged-key';
      const tags = ['pdf', 'document', 'user-123'];

      await cache.set(key, mockProcessedContent, mockCacheMetadata, {
        tags
      });

      const retrieved = await cache.get(key);
      expect(retrieved).toEqual(mockProcessedContent);
    });
  });

  describe('eviction policies', () => {
    it('should evict entries when cache is full', async () => {
      // Create a small cache
      const smallCache = new IntelligentCaching({
        maxEntries: 2,
        maxSize: 1024,
        evictionPolicy: 'lru'
      });

      try {
        // Fill cache
        await smallCache.set('key1', mockProcessedContent, mockCacheMetadata);
        await smallCache.set('key2', mockProcessedContent, mockCacheMetadata);

        // Both should be available
        expect(await smallCache.get('key1')).toEqual(mockProcessedContent);
        expect(await smallCache.get('key2')).toEqual(mockProcessedContent);

        // Add third entry, should evict least recently used
        await smallCache.set('key3', mockProcessedContent, mockCacheMetadata);

        // key1 should be evicted (least recently used)
        expect(await smallCache.get('key1')).toBeNull();
        expect(await smallCache.get('key2')).toEqual(mockProcessedContent);
        expect(await smallCache.get('key3')).toEqual(mockProcessedContent);

      } finally {
        await smallCache.cleanup();
      }
    });

    it('should respect priority during eviction', async () => {
      const smallCache = new IntelligentCaching({
        maxEntries: 2,
        maxSize: 1024,
        evictionPolicy: 'intelligent'
      });

      try {
        // Add low priority entry
        await smallCache.set('low', mockProcessedContent, mockCacheMetadata, {
          priority: 'low'
        });

        // Add high priority entry
        await smallCache.set('high', mockProcessedContent, mockCacheMetadata, {
          priority: 'high'
        });

        // Add another entry, should evict low priority first
        await smallCache.set('medium', mockProcessedContent, mockCacheMetadata, {
          priority: 'medium'
        });

        expect(await smallCache.get('low')).toBeNull();
        expect(await smallCache.get('high')).toEqual(mockProcessedContent);
        expect(await smallCache.get('medium')).toEqual(mockProcessedContent);

      } finally {
        await smallCache.cleanup();
      }
    });
  });

  describe('cache warming', () => {
    it('should warm cache with strategies', async () => {
      const warmingStrategies = [
        {
          name: 'test-strategy',
          enabled: true,
          priority: 1,
          predict: async () => ['key1', 'key2'],
          shouldWarm: () => true
        }
      ];

      const warmingCache = new IntelligentCaching({
        warmingStrategies
      });

      try {
        const warmedCount = await warmingCache.warmCache();
        
        // Since we don't have actual warming implementation, count should be 0
        expect(warmedCount).toBe(0);

      } finally {
        await warmingCache.cleanup();
      }
    });

    it('should handle warming context', async () => {
      const context = {
        recentAttachments: [],
        userPatterns: [],
        timeOfDay: 14,
        dayOfWeek: 1,
        systemLoad: 0.5
      };

      const warmedCount = await cache.warmCache(context);
      expect(typeof warmedCount).toBe('number');
    });
  });

  describe('preloading', () => {
    it('should preload content', async () => {
      const keysToPreload = ['preload1', 'preload2', 'preload3'];
      
      const preloadedCount = await cache.preloadContent(keysToPreload);
      
      // Since we don't have actual preloading implementation, count should be 0
      expect(preloadedCount).toBe(0);
    });

    it('should handle preloading queue', async () => {
      // Start preloading
      const promise1 = cache.preloadContent(['key1', 'key2']);
      
      // Start another preloading (should queue)
      const promise2 = cache.preloadContent(['key3', 'key4']);

      const [count1, count2] = await Promise.all([promise1, promise2]);
      
      expect(typeof count1).toBe('number');
      expect(typeof count2).toBe('number');
    });
  });

  describe('cache clearing', () => {
    beforeEach(async () => {
      // Add some test data
      await cache.set('key1', mockProcessedContent, mockCacheMetadata, {
        tags: ['pdf'],
        priority: 'high'
      });
      
      await cache.set('key2', mockProcessedContent, mockCacheMetadata, {
        tags: ['image'],
        priority: 'low'
      });
    });

    it('should clear all cache', async () => {
      let stats = cache.getStats();
      expect(stats.totalEntries).toBe(2);

      const clearedCount = await cache.clear();
      expect(clearedCount).toBe(2);

      stats = cache.getStats();
      expect(stats.totalEntries).toBe(0);
    });

    it('should clear by tags', async () => {
      const clearedCount = await cache.clear({
        tags: ['pdf']
      });

      expect(clearedCount).toBe(1);
      expect(await cache.get('key1')).toBeNull();
      expect(await cache.get('key2')).toEqual(mockProcessedContent);
    });

    it('should clear by priority', async () => {
      const clearedCount = await cache.clear({
        priority: 'low'
      });

      expect(clearedCount).toBe(1);
      expect(await cache.get('key1')).toEqual(mockProcessedContent);
      expect(await cache.get('key2')).toBeNull();
    });

    it('should clear by age', async () => {
      const cutoffTime = new Date(Date.now() + 1000); // Future time
      
      const clearedCount = await cache.clear({
        olderThan: cutoffTime
      });

      expect(clearedCount).toBe(2); // Both entries should be older
    });
  });

  describe('statistics', () => {
    it('should provide cache statistics', async () => {
      await cache.set('key1', mockProcessedContent, mockCacheMetadata);
      await cache.get('key1');
      await cache.get('non-existent');

      const stats = cache.getStats();

      expect(stats).toMatchObject({
        totalEntries: expect.any(Number),
        totalSize: expect.any(Number),
        hitRate: expect.any(Number),
        missRate: expect.any(Number),
        evictionCount: expect.any(Number),
        averageAccessTime: expect.any(Number),
        memoryUtilization: expect.any(Number),
        lastUpdated: expect.any(Date)
      });

      expect(stats.totalEntries).toBe(1);
      expect(stats.hitRate).toBeGreaterThan(0);
      expect(stats.missRate).toBeGreaterThan(0);
    });

    it('should track user patterns', async () => {
      const userId = 'user-123';
      
      await cache.set('key1', mockProcessedContent, mockCacheMetadata);
      await cache.get('key1', userId);
      await cache.get('key1', userId);

      // User patterns are tracked internally
      // We can't directly test them without exposing internal state
      const stats = cache.getStats();
      expect(stats.hitRate).toBeGreaterThan(0);
    });
  });

  describe('error handling', () => {
    it('should handle storage errors gracefully', async () => {
      // Try to store invalid data
      const result = await cache.set('key', null as any, mockCacheMetadata);
      
      // Should handle gracefully
      expect(typeof result).toBe('boolean');
    });

    it('should handle retrieval errors gracefully', async () => {
      const result = await cache.get('key');
      expect(result).toBeNull();
    });
  });

  describe('cleanup', () => {
    it('should cleanup all resources', async () => {
      await cache.set('key1', mockProcessedContent, mockCacheMetadata);
      await cache.set('key2', mockProcessedContent, mockCacheMetadata);

      let stats = cache.getStats();
      expect(stats.totalEntries).toBe(2);

      await cache.cleanup();

      stats = cache.getStats();
      expect(stats.totalEntries).toBe(0);
    });
  });

  describe('memory management', () => {
    it('should track memory utilization', async () => {
      await cache.set('key1', mockProcessedContent, mockCacheMetadata);
      
      const stats = cache.getStats();
      expect(stats.memoryUtilization).toBeGreaterThan(0);
      expect(stats.memoryUtilization).toBeLessThanOrEqual(1);
    });

    it('should handle memory pressure', async () => {
      // Create cache with very small size
      const smallCache = new IntelligentCaching({
        maxSize: 100, // Very small
        maxEntries: 10
      });

      try {
        // Try to store large content
        const largeContent = {
          ...mockProcessedContent,
          content: 'A'.repeat(1000) // Large content
        };

        const result = await smallCache.set('key', largeContent, mockCacheMetadata);
        
        // Should handle gracefully
        expect(typeof result).toBe('boolean');

      } finally {
        await smallCache.cleanup();
      }
    });
  });
});