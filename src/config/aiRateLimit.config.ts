/**
 * @file aiRateLimit.config.ts
 * Configuration for AI rate limiting service
 */

import { UserTier, RateLimitConfig } from './rateLimitTiers.config';

// Default rate limit configurations by tier
// Adjusted for agentic system: single user message can generate up to 10 API calls
export const DEFAULT_RATE_LIMITS: Record<UserTier, RateLimitConfig> = {
  [UserTier.FREE]: {
    requestsPerHour: 200, // Increased by 4x from 50 to accommodate ~20 user messages with tool iterations
    requestsPerDay: 800, // Increased by 4x from 200 to accommodate more daily usage
    requestsPerMonth: 8000, // Increased by 4x from 2000 accordingly
    burstLimit: 60 // Increased by 4x from 15 to allow higher burst capacity
  },
  [UserTier.PREMIUM]: {
    requestsPerHour: 100,
    requestsPerDay: 500,
    requestsPerMonth: 10000,
    burstLimit: 10
  },
  [UserTier.ENTERPRISE]: {
    requestsPerHour: 1000,
    requestsPerDay: 5000,
    requestsPerMonth: 100000,
    burstLimit: 50
  }
};

// Rate limiting configuration options
export const RATE_LIMIT_OPTIONS = {
  // Redis key prefixes
  KEY_PREFIX: 'ai_rate_limit',
  
  // TTL values in seconds
  TTL: {
    HOUR: 3600,
    DAY: 86400,
    MONTH: 2592000, // 30 days
    BURST: 60 // 1 minute
  },
  
  // Error messages
  MESSAGES: {
    RATE_LIMIT_EXCEEDED: 'AI request rate limit exceeded',
    HOUR_LIMIT_EXCEEDED: 'Hourly AI request limit exceeded',
    DAY_LIMIT_EXCEEDED: 'Daily AI request limit exceeded',
    MONTH_LIMIT_EXCEEDED: 'Monthly AI request limit exceeded',
    BURST_LIMIT_EXCEEDED: 'Too many AI requests in a short time'
  },
  
  // Retry after times in seconds
  RETRY_AFTER: {
    HOUR: 3600,
    DAY: 86400,
    MONTH: 2592000,
    BURST: 60
  }
};

export default {
  DEFAULT_RATE_LIMITS,
  RATE_LIMIT_OPTIONS
};