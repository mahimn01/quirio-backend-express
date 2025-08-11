// services/ai/tools/statusCheckCache.ts
// Intelligent caching system for AI tool status checks

import logger from '../../../lib/logger';

interface CacheEntry {
    value: any;
    timestamp: number;
    ttlMs: number;
    hits: number;
    lastAccess: number;
}

export interface CacheStats {
    totalRequests: number;
    cacheHits: number;
    cacheMisses: number;
    hitRate: number;
    entries: number;
    memoryUsage: number;
}

/**
 * INTELLIGENT STATUS CHECK CACHE
 * 
 * Provides high-performance caching for AI tool status checks with:
 * - Dynamic TTL based on status type (system loading vs document status)
 * - Memory-efficient LRU eviction
 * - Performance monitoring and metrics
 * - Fail-safe behavior (returns null on cache errors)
 */
export class StatusCheckCache {
    private cache = new Map<string, CacheEntry>();
    private maxEntries: number;
    private stats = {
        totalRequests: 0,
        cacheHits: 0,
        cacheMisses: 0
    };

    // Default TTL values optimized for different status types
    private readonly DEFAULT_TTL = {
        SYSTEM_LOADING: 10000,      // 10 seconds - system loading changes frequently
        DOCUMENT_RAG_STATUS: 30000, // 30 seconds - document status changes less frequently
        SERVICE_STATUS: 5000,       // 5 seconds - service status can change quickly
        DEFAULT: 15000              // 15 seconds - general fallback
    };

    constructor(maxEntries: number = 1000) {
        this.maxEntries = maxEntries;
        
        // Periodic cleanup of expired entries every 2 minutes
        setInterval(() => this.cleanupExpired(), 120000);
        
        logger.info('[STATUS_CHECK_CACHE] Cache initialized', {
            maxEntries: this.maxEntries,
            ttlConfig: this.DEFAULT_TTL
        });
    }

    /**
     * Get cached status check result
     */
    get(key: string): any | null {
        this.stats.totalRequests++;
        
        try {
            const entry = this.cache.get(key);
            
            if (!entry) {
                this.stats.cacheMisses++;
                logger.debug('[STATUS_CHECK_CACHE] Cache miss', { key });
                return null;
            }
            
            // Check if entry has expired
            if (Date.now() - entry.timestamp > entry.ttlMs) {
                this.cache.delete(key);
                this.stats.cacheMisses++;
                logger.debug('[STATUS_CHECK_CACHE] Cache expired', { 
                    key, 
                    age: Date.now() - entry.timestamp,
                    ttl: entry.ttlMs
                });
                return null;
            }
            
            // Update access tracking for LRU
            entry.hits++;
            entry.lastAccess = Date.now();
            
            this.stats.cacheHits++;
            logger.debug('[STATUS_CHECK_CACHE] Cache hit', { 
                key, 
                hits: entry.hits,
                age: Date.now() - entry.timestamp
            });
            
            return entry.value;
            
        } catch (error) {
            logger.error('[STATUS_CHECK_CACHE] Error retrieving from cache', {
                key,
                error: error instanceof Error ? error.message : String(error)
            });
            // Fail-safe: return null to allow normal processing
            return null;
        }
    }

    /**
     * Set cache entry with intelligent TTL selection
     */
    set(key: string, value: any, customTtlMs?: number): void {
        try {
            // Determine appropriate TTL based on key pattern
            let ttlMs = customTtlMs;
            
            if (!ttlMs) {
                if (key.includes('system-loading') || key.includes('system-documents')) {
                    ttlMs = this.DEFAULT_TTL.SYSTEM_LOADING;
                } else if (key.includes('rag-status') || key.includes('document-status')) {
                    ttlMs = this.DEFAULT_TTL.DOCUMENT_RAG_STATUS;
                } else if (key.includes('service-status')) {
                    ttlMs = this.DEFAULT_TTL.SERVICE_STATUS;
                } else {
                    ttlMs = this.DEFAULT_TTL.DEFAULT;
                }
            }

            // Enforce cache size limit with LRU eviction
            if (this.cache.size >= this.maxEntries) {
                this.evictLeastRecentlyUsed();
            }

            const entry: CacheEntry = {
                value,
                timestamp: Date.now(),
                ttlMs,
                hits: 0,
                lastAccess: Date.now()
            };

            this.cache.set(key, entry);
            
            logger.debug('[STATUS_CHECK_CACHE] Cache entry stored', {
                key,
                ttlMs,
                cacheSize: this.cache.size
            });
            
        } catch (error) {
            logger.error('[STATUS_CHECK_CACHE] Error storing in cache', {
                key,
                error: error instanceof Error ? error.message : String(error)
            });
            // Fail-safe: continue without caching
        }
    }

    /**
     * Invalidate specific cache entries (useful when status changes are detected)
     */
    invalidate(keyPattern: string): number {
        try {
            let deletedCount = 0;
            const keysToDelete: string[] = [];
            
            for (const key of this.cache.keys()) {
                if (key.includes(keyPattern)) {
                    keysToDelete.push(key);
                }
            }
            
            keysToDelete.forEach(key => {
                this.cache.delete(key);
                deletedCount++;
            });
            
            logger.info('[STATUS_CHECK_CACHE] Cache invalidation completed', {
                pattern: keyPattern,
                deletedCount,
                remainingEntries: this.cache.size
            });
            
            return deletedCount;
            
        } catch (error) {
            logger.error('[STATUS_CHECK_CACHE] Error during cache invalidation', {
                keyPattern,
                error: error instanceof Error ? error.message : String(error)
            });
            return 0;
        }
    }

    /**
     * Clear all cache entries
     */
    clear(): void {
        try {
            const entriesCleared = this.cache.size;
            this.cache.clear();
            
            logger.info('[STATUS_CHECK_CACHE] Cache cleared', {
                entriesCleared
            });
            
        } catch (error) {
            logger.error('[STATUS_CHECK_CACHE] Error clearing cache', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    /**
     * Get comprehensive cache statistics
     */
    getStats(): CacheStats {
        const hitRate = this.stats.totalRequests > 0 
            ? Math.round((this.stats.cacheHits / this.stats.totalRequests) * 100) / 100
            : 0;

        // Estimate memory usage (rough calculation)
        const memoryUsage = this.estimateMemoryUsage();

        return {
            totalRequests: this.stats.totalRequests,
            cacheHits: this.stats.cacheHits,
            cacheMisses: this.stats.cacheMisses,
            hitRate,
            entries: this.cache.size,
            memoryUsage
        };
    }

    /**
     * Evict least recently used entries when cache is full
     */
    private evictLeastRecentlyUsed(): void {
        let oldestKey = '';
        let oldestAccess = Date.now();

        for (const [key, entry] of this.cache.entries()) {
            if (entry.lastAccess < oldestAccess) {
                oldestAccess = entry.lastAccess;
                oldestKey = key;
            }
        }

        if (oldestKey) {
            this.cache.delete(oldestKey);
            logger.debug('[STATUS_CHECK_CACHE] LRU eviction', {
                evictedKey: oldestKey,
                age: Date.now() - oldestAccess
            });
        }
    }

    /**
     * Remove expired entries from cache
     */
    private cleanupExpired(): void {
        try {
            const keysToDelete: string[] = [];
            const now = Date.now();

            for (const [key, entry] of this.cache.entries()) {
                if (now - entry.timestamp > entry.ttlMs) {
                    keysToDelete.push(key);
                }
            }

            keysToDelete.forEach(key => this.cache.delete(key));

            if (keysToDelete.length > 0) {
                logger.debug('[STATUS_CHECK_CACHE] Cleanup completed', {
                    expiredEntries: keysToDelete.length,
                    remainingEntries: this.cache.size
                });
            }

        } catch (error) {
            logger.error('[STATUS_CHECK_CACHE] Error during cleanup', {
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }

    /**
     * Estimate memory usage of cache
     */
    private estimateMemoryUsage(): number {
        try {
            let totalSize = 0;
            
            for (const [key, entry] of this.cache.entries()) {
                // Rough estimation: key length + JSON string length + metadata
                totalSize += key.length * 2; // UTF-16 characters
                totalSize += JSON.stringify(entry.value).length * 2;
                totalSize += 40; // Approximate overhead for entry metadata
            }
            
            return totalSize;
            
        } catch (error) {
            logger.error('[STATUS_CHECK_CACHE] Error estimating memory usage', {
                error: error instanceof Error ? error.message : String(error)
            });
            return 0;
        }
    }
}

// Export singleton instance
export const statusCheckCache = new StatusCheckCache(1000);

/**
 * Cached wrapper for status check functions
 * Provides transparent caching with fallback to original function
 */
export async function cachedStatusCheck<T>(
    cacheKey: string,
    statusCheckFn: () => Promise<T>,
    customTtlMs?: number
): Promise<T> {
    const startTime = Date.now();
    
    try {
        // Try to get from cache first
        const cached = statusCheckCache.get(cacheKey);
        if (cached !== null) {
            const duration = Date.now() - startTime;
            logger.debug('[CACHED_STATUS_CHECK] Cache hit', {
                cacheKey,
                duration,
                source: 'cache'
            });
            return cached;
        }
        
        // Cache miss - execute original function
        const result = await statusCheckFn();
        const duration = Date.now() - startTime;
        
        // Store in cache for future requests
        statusCheckCache.set(cacheKey, result, customTtlMs);
        
        logger.debug('[CACHED_STATUS_CHECK] Function executed and cached', {
            cacheKey,
            duration,
            source: 'function'
        });
        
        return result;
        
    } catch (error) {
        const duration = Date.now() - startTime;
        
        logger.error('[CACHED_STATUS_CHECK] Status check failed', {
            cacheKey,
            duration,
            error: error instanceof Error ? error.message : String(error)
        });
        
        throw error; // Re-throw to maintain original error handling
    }
}