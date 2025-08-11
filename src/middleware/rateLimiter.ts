/**
 * @file rateLimiter.ts
 * Rate limiting middleware for controlling API request frequency.
 * Prevents exceeding Tavily API quotas by enforcing request limits.
 * 
 * --- VERSION: 2025-05-04 ---
 */

import logger from '../lib/logger'; // Adjust path as needed
import rateLimit from 'express-rate-limit';

// Type for the rate limiter configuration
interface RateLimiterConfig {
  queue: {
    resolve: (value: any) => void;
    reject: (reason?: any) => void;
    fn: () => Promise<any>;
  }[];
  lastCall: number;
  callsInWindow: number;
  maxCallsPerMinute: number;
  windowStart: number;
  processing: boolean;
}

// Map to track rate limits for different API endpoints
const rateLimiters: Record<string, RateLimiterConfig> = {};

/**
 * Process the next item in the rate limit queue
 * @param key - Identifier for the rate limited endpoint
 */
async function processQueue(key: string): Promise<void> {
  const limiter = rateLimiters[key];
  
  // If already processing or queue is empty, do nothing
  if (!limiter || limiter.processing || limiter.queue.length === 0) {
    return;
  }
  
  limiter.processing = true;
  
  // Reset window if necessary (window is 60 seconds)
  const now = Date.now();
  if (now - limiter.windowStart >= 60000) {
    limiter.windowStart = now;
    limiter.callsInWindow = 0;
  }
  
  // Check if we're under rate limit
  if (limiter.callsInWindow < limiter.maxCallsPerMinute) {
    // Get next item from queue
    const next = limiter.queue.shift();
    if (!next) {
      limiter.processing = false;
      return;
    }
    
    limiter.callsInWindow++;
    limiter.lastCall = now;
    
    try {
      // Execute the function
      const result = await next.fn();
      next.resolve(result);
    } catch (error) {
      next.reject(error);
    } finally {
      limiter.processing = false;
      // Continue processing queue
      processQueue(key);
    }
  } else {
    // Calculate time until window resets
    const timeUntilReset = 60000 - (now - limiter.windowStart);
    logger.warn(`[RATE LIMITER] Rate limit reached for ${key}. Waiting ${timeUntilReset}ms before next call.`);
    
    // Wait until window resets
    setTimeout(() => {
      limiter.windowStart = Date.now();
      limiter.callsInWindow = 0;
      limiter.processing = false;
      processQueue(key);
    }, timeUntilReset + 50); // Add 50ms buffer
  }
}

/**
 * Rate-limit a function call based on a key and max calls per minute
 * @param fn - Async function to rate limit
 * @param key - Identifier for the rate limited endpoint
 * @param maxCallsPerMinute - Maximum calls allowed per minute
 * @returns Promise resolving to the function's result
 */
export async function rateLimit_2<T>(
  fn: () => Promise<T>,
  key: string,
  maxCallsPerMinute: number
): Promise<T> {
  // Initialize rate limiter for this key if not exists
  if (!rateLimiters[key]) {
    rateLimiters[key] = {
      queue: [],
      lastCall: 0,
      callsInWindow: 0,
      maxCallsPerMinute,
      windowStart: Date.now(),
      processing: false
    };
  }
  
  const limiter = rateLimiters[key];
  
  // Return a promise that resolves when the function executes
  return new Promise<T>((resolve, reject) => {
    // Add to queue
    limiter.queue.push({ resolve, reject, fn });
    
    // Start processing if not already
    if (!limiter.processing) {
      processQueue(key);
    }
  });
}

/**
 * Reset all rate limiters (useful for testing)
 */
export function resetRateLimiters(): void {
  Object.keys(rateLimiters).forEach(key => {
    const limiter = rateLimiters[key];
    limiter.queue = [];
    limiter.callsInWindow = 0;
    limiter.windowStart = Date.now();
    limiter.processing = false;
  });
}

/**
 * Get current rate limiter status
 * @param key - Identifier for the rate limiter
 * @returns Status object or null if limiter doesn't exist
 */
export function getRateLimiterStatus(key: string): {
  callsInWindow: number;
  maxCallsPerMinute: number;
  queueLength: number;
  timeToReset: number;
} | null {
  const limiter = rateLimiters[key];
  if (!limiter) {
    return null;
  }
  
  const now = Date.now();
  const timeToReset = Math.max(0, 60000 - (now - limiter.windowStart));
  
  return {
    callsInWindow: limiter.callsInWindow,
    maxCallsPerMinute: limiter.maxCallsPerMinute,
    queueLength: limiter.queue.length,
    timeToReset
  };
}

const apiLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 500, // Allow 500 requests per IP per windowMs
	standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
	legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  // Ensure we use Express's resolved IP (respects trust proxy setting of 1)
  keyGenerator: (req) => {
    // Exclude health checks and static assets from rate limiting
    if (req.url.startsWith('/api/health') || req.url.startsWith('/health') || req.url.startsWith('/favicon.ico') || req.url.startsWith('/assets/') || req.url.startsWith('/public/')) {
      return 'health-static';
    }
    return (req.ip || (req.socket && (req.socket as any).remoteAddress) || 'unknown') as string;
  },
  handler: (req, res, next) => {
    logger.warn(`[RATE LIMIT] Blocked IP: ${req.ip} for URL: ${req.url}`);
    res.status(429).json({ error: 'Too many requests from this IP, please try again after 5 minutes' });
  },
});


export { apiLimiter };
