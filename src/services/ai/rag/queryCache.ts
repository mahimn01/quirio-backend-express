/**
 * High-performance in-memory cache for RAG queries
 * Dramatically reduces repeated expensive vector database queries
 */

import logger from '../../../lib/logger';
import { createHash } from 'crypto';

interface CacheEntry<T> {
    data: T;
    timestamp: number;
    accessCount: number;
    lastAccessed: number;
}

class QueryCache {
    private cache = new Map<string, CacheEntry<any>>();
    private readonly maxSize = 1000; // Maximum cache entries
    private readonly defaultTtl = 5 * 60 * 1000; // 5 minutes default TTL
    private readonly maxTtl = 30 * 60 * 1000; // 30 minutes max TTL
    private cleanupInterval: NodeJS.Timeout;

    constructor() {
        // Run cleanup every 2 minutes
        this.cleanupInterval = setInterval(() => {
            this.cleanup();
        }, 2 * 60 * 1000);
        
        logger.info('QueryCache initialized with TTL management');
    }

    /**
     * Generate cache key from query parameters
     */
    private generateKey(query: string, userId: string, additionalParams?: any): string {
        const keyData = {
            query: query.toLowerCase().trim(),
            userId,
            ...additionalParams
        };
        
        return createHash('sha256')
            .update(JSON.stringify(keyData))
            .digest('hex')
            .substring(0, 16); // First 16 chars for readability
    }

    /**
     * Get cached result
     */
    get<T>(query: string, userId: string, additionalParams?: any): T | null {
        const key = this.generateKey(query, userId, additionalParams);
        const entry = this.cache.get(key);
        
        if (!entry) {
            return null;
        }

        const now = Date.now();
        const age = now - entry.timestamp;
        
        // Check if expired
        if (age > this.defaultTtl) {
            this.cache.delete(key);
            logger.debug(`Cache expired for key: ${key} (age: ${age}ms)`);
            return null;
        }

        // Update access stats
        entry.accessCount++;
        entry.lastAccessed = now;
        
        logger.debug(`Cache HIT for key: ${key} (age: ${age}ms, access: ${entry.accessCount})`);
        return entry.data;
    }

    /**
     * Set cached result
     */
    set<T>(query: string, userId: string, data: T, additionalParams?: any): void {
        const key = this.generateKey(query, userId, additionalParams);
        const now = Date.now();

        // Check cache size limit
        if (this.cache.size >= this.maxSize) {
            this.evictLeastUsed();
        }

        this.cache.set(key, {
            data,
            timestamp: now,
            accessCount: 1,
            lastAccessed: now
        });

        logger.debug(`Cache SET for key: ${key} (size: ${this.cache.size})`);
    }

    /**
     * Evict least recently used entries
     */
    private evictLeastUsed(): void {
        if (this.cache.size === 0) return;

        // Sort by last accessed time and access count
        const entries = Array.from(this.cache.entries()).sort((a, b) => {
            const [keyA, entryA] = a;
            const [keyB, entryB] = b;
            
            // Primary sort: last accessed (older first)
            const timeDiff = entryA.lastAccessed - entryB.lastAccessed;
            if (timeDiff !== 0) return timeDiff;
            
            // Secondary sort: access count (less used first)
            return entryA.accessCount - entryB.accessCount;
        });

        // Remove 20% of least used entries
        const evictCount = Math.max(1, Math.floor(this.cache.size * 0.2));
        
        for (let i = 0; i < evictCount; i++) {
            const [key] = entries[i];
            this.cache.delete(key);
        }

        logger.debug(`Cache evicted ${evictCount} entries (size now: ${this.cache.size})`);
    }

    /**
     * Clean up expired entries
     */
    private cleanup(): void {
        const now = Date.now();
        let cleanedCount = 0;

        for (const [key, entry] of this.cache.entries()) {
            const age = now - entry.timestamp;
            
            if (age > this.defaultTtl) {
                this.cache.delete(key);
                cleanedCount++;
            }
        }

        if (cleanedCount > 0) {
            logger.debug(`Cache cleanup removed ${cleanedCount} expired entries (size: ${this.cache.size})`);
        }
    }

    /**
     * Clear all cache entries
     */
    clear(): void {
        this.cache.clear();
        logger.info('Cache cleared');
    }

    /**
     * Get cache statistics
     */
    getStats(): { size: number; maxSize: number; hitRate?: number } {
        return {
            size: this.cache.size,
            maxSize: this.maxSize
        };
    }

    /**
     * Cleanup resources
     */
    destroy(): void {
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval);
        }
        this.cache.clear();
        logger.info('QueryCache destroyed');
    }
}

// Export singleton instance
export default new QueryCache();