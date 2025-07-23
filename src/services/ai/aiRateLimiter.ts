/**
 * @file aiRateLimiter.ts
 * AI Rate Limiting Service with Redis integration for distributed rate limiting
 * Implements user tier-based rate limiting with configurable quotas
 */

import { createClient, RedisClientType } from 'redis';
import environment from '../../config/environment';
import logger from '../../lib/logger';
import { 
  rateLimitConfigManager, 
  RateLimitTierConfig, 
  UserTier, 
  RateLimitConfig 
} from '../../config/rateLimitTiers.config';

// Re-export UserTier for convenience
export { UserTier };

// Rate limit status interface
export interface RateLimitStatus {
  allowed: boolean;
  remaining: {
    hour: number;
    day: number;
    month: number;
    burst: number;
  };
  resetTime: {
    hour: Date;
    day: Date;
    month: Date;
    burst: Date;
  };
  tier: UserTier;
}

// Rate limit error class
export class RateLimitError extends Error {
  constructor(
    message: string,
    public status: RateLimitStatus,
    public retryAfter: number
  ) {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class AIRateLimiter {
  private redis!: RedisClientType;
  private isConnected: boolean = false;

  constructor() {
    this.initializeRedis();
    
    // Listen for configuration changes
    rateLimitConfigManager.addConfigChangeListener((newConfig) => {
      logger.info('[AI_RATE_LIMITER] Configuration updated, new limits applied');
    });
  }

  /**
   * Initialize Redis connection
   */
  private async initializeRedis(): Promise<void> {
    try {
      // Create Redis client
      const redisConfig: any = {
        socket: {
          host: environment.REDIS_HOST,
          port: environment.REDIS_PORT,
        },
        password: environment.REDIS_PASSWORD || undefined,
      };

      // Use Redis URL if provided
      if (environment.REDIS_URL) {
        this.redis = createClient({ url: environment.REDIS_URL });
      } else {
        this.redis = createClient(redisConfig);
      }

      // Handle Redis events
      this.redis.on('error', (err) => {
        logger.error('[AI_RATE_LIMITER] Redis connection error:', err);
        this.isConnected = false;
      });

      this.redis.on('connect', () => {
        logger.info('[AI_RATE_LIMITER] Redis connected successfully');
        this.isConnected = true;
      });

      this.redis.on('disconnect', () => {
        logger.warn('[AI_RATE_LIMITER] Redis disconnected');
        this.isConnected = false;
      });

      // Connect to Redis
      await this.redis.connect();
    } catch (error) {
      logger.error('[AI_RATE_LIMITER] Failed to initialize Redis:', error);
      this.isConnected = false;
    }
  }

  /**
   * Get user tier based on role (simplified implementation)
   * In a real implementation, this would check user subscription/payment status
   */
  private getUserTier(userRole?: string): UserTier {
    if (userRole === 'admin') return UserTier.ENTERPRISE;
    // For now, default to FREE tier
    // TODO: Implement proper tier detection based on user subscription
    return UserTier.FREE;
  }

  /**
   * Generate Redis keys for different time windows
   */
  private getRedisKeys(userId: string) {
    const now = new Date();
    const hourKey = `rate_limit:${userId}:hour:${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}`;
    const dayKey = `rate_limit:${userId}:day:${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    const monthKey = `rate_limit:${userId}:month:${now.getFullYear()}-${now.getMonth()}`;
    const burstKey = `rate_limit:${userId}:burst:${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;

    return { hourKey, dayKey, monthKey, burstKey };
  }

  /**
   * Check if user is within rate limits
   */
  async checkRateLimit(userId: string, userRole?: string): Promise<RateLimitStatus> {
    const tier = this.getUserTier(userRole);
    const config = rateLimitConfigManager.getTierConfig(tier);
    const keys = this.getRedisKeys(userId);

    try {
      // If Redis is not connected, allow the request but log warning
      if (!this.isConnected) {
        logger.warn('[AI_RATE_LIMITER] Redis not connected, allowing request');
        return this.createAllowedStatus(tier, config);
      }

      // Get current usage for all time windows
      const [hourCount, dayCount, monthCount, burstCount] = await Promise.all([
        this.getCount(keys.hourKey),
        this.getCount(keys.dayKey),
        this.getCount(keys.monthKey),
        this.getCount(keys.burstKey)
      ]);

      // Check each limit
      const hourExceeded = hourCount >= config.requestsPerHour;
      const dayExceeded = dayCount >= config.requestsPerDay;
      const monthExceeded = monthCount >= config.requestsPerMonth;
      const burstExceeded = burstCount >= config.burstLimit;

      const allowed = !hourExceeded && !dayExceeded && !monthExceeded && !burstExceeded;

      return {
        allowed,
        remaining: {
          hour: Math.max(0, config.requestsPerHour - hourCount),
          day: Math.max(0, config.requestsPerDay - dayCount),
          month: Math.max(0, config.requestsPerMonth - monthCount),
          burst: Math.max(0, config.burstLimit - burstCount)
        },
        resetTime: this.getResetTimes(),
        tier
      };
    } catch (error) {
      logger.error('[AI_RATE_LIMITER] Error checking rate limit:', error);
      // On error, allow the request but log the issue
      return this.createAllowedStatus(tier, config);
    }
  }

  /**
   * Increment usage counters after successful request
   */
  async incrementUsage(userId: string): Promise<void> {
    try {
      if (!this.isConnected) {
        logger.warn('[AI_RATE_LIMITER] Redis not connected, cannot increment usage');
        return;
      }

      const keys = this.getRedisKeys(userId);

      // Increment all counters with appropriate TTL
      await Promise.all([
        this.incrementWithTTL(keys.hourKey, 3600), // 1 hour
        this.incrementWithTTL(keys.dayKey, 86400), // 24 hours
        this.incrementWithTTL(keys.monthKey, 2592000), // 30 days
        this.incrementWithTTL(keys.burstKey, 60) // 1 minute
      ]);
    } catch (error) {
      logger.error('[AI_RATE_LIMITER] Error incrementing usage:', error);
    }
  }

  /**
   * Get remaining quota for a user
   */
  async getRemainingQuota(userId: string, userRole?: string): Promise<RateLimitStatus> {
    return this.checkRateLimit(userId, userRole);
  }

  /**
   * Reset rate limits for a user (admin function)
   */
  async resetUserLimits(userId: string): Promise<void> {
    try {
      if (!this.isConnected) {
        logger.warn('[AI_RATE_LIMITER] Redis not connected, cannot reset limits');
        return;
      }

      const keys = this.getRedisKeys(userId);
      await Promise.all([
        this.redis.del(keys.hourKey),
        this.redis.del(keys.dayKey),
        this.redis.del(keys.monthKey),
        this.redis.del(keys.burstKey)
      ]);

      logger.info(`[AI_RATE_LIMITER] Reset rate limits for user: ${userId}`);
    } catch (error) {
      logger.error('[AI_RATE_LIMITER] Error resetting user limits:', error);
      throw error;
    }
  }

  /**
   * Get current count for a Redis key
   */
  private async getCount(key: string): Promise<number> {
    try {
      const count = await this.redis.get(key);
      return count ? parseInt(count, 10) : 0;
    } catch (error) {
      logger.error(`[AI_RATE_LIMITER] Error getting count for key ${key}:`, error);
      return 0;
    }
  }

  /**
   * Increment counter with TTL
   */
  private async incrementWithTTL(key: string, ttl: number): Promise<void> {
    try {
      const multi = this.redis.multi();
      multi.incr(key);
      multi.expire(key, ttl);
      await multi.exec();
    } catch (error) {
      logger.error(`[AI_RATE_LIMITER] Error incrementing key ${key}:`, error);
    }
  }

  /**
   * Create allowed status for fallback scenarios
   */
  private createAllowedStatus(tier: UserTier, config: RateLimitConfig): RateLimitStatus {
    return {
      allowed: true,
      remaining: {
        hour: config.requestsPerHour,
        day: config.requestsPerDay,
        month: config.requestsPerMonth,
        burst: config.burstLimit
      },
      resetTime: this.getResetTimes(),
      tier
    };
  }

  /**
   * Calculate reset times for different windows
   */
  private getResetTimes() {
    const now = new Date();
    
    // Next hour
    const nextHour = new Date(now);
    nextHour.setHours(now.getHours() + 1, 0, 0, 0);
    
    // Next day
    const nextDay = new Date(now);
    nextDay.setDate(now.getDate() + 1);
    nextDay.setHours(0, 0, 0, 0);
    
    // Next month
    const nextMonth = new Date(now);
    nextMonth.setMonth(now.getMonth() + 1, 1);
    nextMonth.setHours(0, 0, 0, 0);
    
    // Next minute
    const nextMinute = new Date(now);
    nextMinute.setMinutes(now.getMinutes() + 1, 0, 0);

    return {
      hour: nextHour,
      day: nextDay,
      month: nextMonth,
      burst: nextMinute
    };
  }

  /**
   * Close Redis connection
   */
  async close(): Promise<void> {
    try {
      if (this.redis && this.isConnected) {
        await this.redis.quit();
        logger.info('[AI_RATE_LIMITER] Redis connection closed');
      }
    } catch (error) {
      logger.error('[AI_RATE_LIMITER] Error closing Redis connection:', error);
    }
  }

  /**
   * Health check for the rate limiter
   */
  async healthCheck(): Promise<{ status: string; redis: boolean }> {
    return {
      status: 'ok',
      redis: this.isConnected
    };
  }

  /**
   * Get current rate limit configuration
   */
  public getCurrentConfig(): RateLimitTierConfig {
    return rateLimitConfigManager.getConfig();
  }

  /**
   * Get configuration for a specific tier
   */
  public getTierConfig(tier: UserTier): RateLimitConfig {
    return rateLimitConfigManager.getTierConfig(tier);
  }

  /**
   * Update rate limit configuration at runtime
   */
  public updateConfig(updates: Partial<RateLimitTierConfig>): { success: boolean; errors?: string[]; warnings?: string[] } {
    const result = rateLimitConfigManager.updateRuntimeConfig(updates);
    return {
      success: result.isValid,
      errors: result.errors,
      warnings: result.warnings
    };
  }

  /**
   * Reset configuration to defaults
   */
  public resetConfig(): void {
    rateLimitConfigManager.resetRuntimeConfig();
  }

  /**
   * Export current configuration
   */
  public exportConfig(): any {
    return rateLimitConfigManager.exportConfig();
  }

  /**
   * Get runtime configuration overrides
   */
  public getRuntimeOverrides(): Partial<RateLimitTierConfig> {
    return rateLimitConfigManager.getRuntimeOverrides();
  }
}

// Export singleton instance
export const aiRateLimiter = new AIRateLimiter();