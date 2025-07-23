/**
 * @file aiRateLimit.ts
 * Express middleware for AI rate limiting
 * Implements comprehensive rate limiting with admin bypass and proper HTTP headers
 */

import { Request, Response, NextFunction } from 'express';
import { aiRateLimiter, RateLimitError, RateLimitStatus } from '../services/ai/aiRateLimiter';
import { RATE_LIMIT_OPTIONS } from '../config/aiRateLimit.config';
import { isUserAdmin } from './adminAuth';
import logger from '../lib/logger';

// Extend Request interface to include user information and rate limit status
interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    userId?: string; // Support both id and userId for compatibility
    role?: string;
    email?: string;
    isAdmin?: boolean;
  };
  rateLimitStatus?: RateLimitStatus;
  isSystemOperation?: boolean; // Flag for system operations that should bypass rate limits
}

/**
 * Helper function to determine if a user should bypass rate limits
 */
const shouldBypassRateLimit = async (req: AuthenticatedRequest): Promise<boolean> => {
  try {
    // Check if this is marked as a system operation
    if (req.isSystemOperation) {
      logger.debug('[AI_RATE_LIMIT] Bypassing rate limit for system operation');
      return true;
    }

    // Check if user is admin
    const userId = req.user?.id || req.user?.userId;
    if (userId && req.user?.role === 'admin') {
      const isAdmin = await isUserAdmin(userId);
      if (isAdmin) {
        logger.debug(`[AI_RATE_LIMIT] Bypassing rate limit for admin user: ${userId}`);
        return true;
      }
    }

    // Check for specific bypass headers (for system integrations)
    const bypassHeader = req.headers['x-bypass-rate-limit'];
    if (bypassHeader === 'system' && req.headers['x-system-key']) {
      // In a real implementation, you'd validate the system key
      logger.debug('[AI_RATE_LIMIT] Bypassing rate limit for system integration');
      return true;
    }

    return false;
  } catch (error) {
    logger.error('[AI_RATE_LIMIT] Error checking bypass conditions:', error);
    return false;
  }
};

/**
 * Helper function to add comprehensive rate limit headers
 */
const addRateLimitHeaders = (res: Response, rateLimitStatus: RateLimitStatus): void => {
  // Standard rate limit headers
  res.set({
    // Current limits (what the user can do)
    'X-RateLimit-Limit': rateLimitStatus.remaining.hour.toString(),
    'X-RateLimit-Remaining': rateLimitStatus.remaining.hour.toString(),
    'X-RateLimit-Reset': Math.ceil(rateLimitStatus.resetTime.hour.getTime() / 1000).toString(),
    
    // Detailed breakdown by time window
    'X-RateLimit-Limit-Hour': rateLimitStatus.remaining.hour.toString(),
    'X-RateLimit-Limit-Day': rateLimitStatus.remaining.day.toString(),
    'X-RateLimit-Limit-Month': rateLimitStatus.remaining.month.toString(),
    'X-RateLimit-Limit-Burst': rateLimitStatus.remaining.burst.toString(),
    
    'X-RateLimit-Remaining-Hour': rateLimitStatus.remaining.hour.toString(),
    'X-RateLimit-Remaining-Day': rateLimitStatus.remaining.day.toString(),
    'X-RateLimit-Remaining-Month': rateLimitStatus.remaining.month.toString(),
    'X-RateLimit-Remaining-Burst': rateLimitStatus.remaining.burst.toString(),
    
    'X-RateLimit-Reset-Hour': Math.ceil(rateLimitStatus.resetTime.hour.getTime() / 1000).toString(),
    'X-RateLimit-Reset-Day': Math.ceil(rateLimitStatus.resetTime.day.getTime() / 1000).toString(),
    'X-RateLimit-Reset-Month': Math.ceil(rateLimitStatus.resetTime.month.getTime() / 1000).toString(),
    'X-RateLimit-Reset-Burst': Math.ceil(rateLimitStatus.resetTime.burst.getTime() / 1000).toString(),
    
    // Additional metadata
    'X-RateLimit-Tier': rateLimitStatus.tier,
    'X-RateLimit-Policy': 'user-tier-based'
  });
};

/**
 * Helper function to calculate the appropriate retry-after time
 */
const calculateRetryAfter = (rateLimitStatus: RateLimitStatus): number => {
  const now = Date.now();
  const retryTimes = [
    Math.ceil((rateLimitStatus.resetTime.burst.getTime() - now) / 1000),
    Math.ceil((rateLimitStatus.resetTime.hour.getTime() - now) / 1000),
    Math.ceil((rateLimitStatus.resetTime.day.getTime() - now) / 1000),
    Math.ceil((rateLimitStatus.resetTime.month.getTime() - now) / 1000)
  ].filter(time => time > 0);

  return Math.min(...retryTimes, 3600); // Cap at 1 hour max
};

/**
 * AI Rate Limiting Middleware
 * Comprehensive rate limiting with admin bypass and proper HTTP headers
 */
export const aiRateLimitMiddleware = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // Extract user information from request (support both id and userId)
    const userId = req.user?.id || req.user?.userId;
    const userRole = req.user?.role;

    // If no user ID, reject the request
    if (!userId) {
      res.status(401).json({
        error: 'Authentication required',
        message: 'User must be authenticated to make AI requests',
        code: 'AUTH_REQUIRED'
      });
      return;
    }

    // Check if user should bypass rate limits
    const shouldBypass = await shouldBypassRateLimit(req);
    
    if (shouldBypass) {
      // Still get rate limit status for headers, but don't enforce
      try {
        const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId, userRole);
        addRateLimitHeaders(res, rateLimitStatus);
        res.set('X-RateLimit-Bypassed', 'true');
        req.rateLimitStatus = rateLimitStatus;
      } catch (error) {
        logger.warn('[AI_RATE_LIMIT] Error getting rate limit status for bypassed user:', error);
      }
      
      logger.info(`[AI_RATE_LIMIT] Rate limit bypassed for user: ${userId}`);
      next();
      return;
    }

    // Check rate limits for regular users
    const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId, userRole);

    // Always add rate limit headers
    addRateLimitHeaders(res, rateLimitStatus);

    // If rate limit exceeded, return 429 with detailed information
    if (!rateLimitStatus.allowed) {
      const retryAfter = calculateRetryAfter(rateLimitStatus);
      
      res.set('Retry-After', retryAfter.toString());
      
      // Determine which limit was exceeded for better error messaging
      let limitType = 'general';
      let specificMessage = RATE_LIMIT_OPTIONS.MESSAGES.RATE_LIMIT_EXCEEDED;
      
      if (rateLimitStatus.remaining.burst === 0) {
        limitType = 'burst';
        specificMessage = RATE_LIMIT_OPTIONS.MESSAGES.BURST_LIMIT_EXCEEDED;
      } else if (rateLimitStatus.remaining.hour === 0) {
        limitType = 'hourly';
        specificMessage = RATE_LIMIT_OPTIONS.MESSAGES.HOUR_LIMIT_EXCEEDED;
      } else if (rateLimitStatus.remaining.day === 0) {
        limitType = 'daily';
        specificMessage = RATE_LIMIT_OPTIONS.MESSAGES.DAY_LIMIT_EXCEEDED;
      } else if (rateLimitStatus.remaining.month === 0) {
        limitType = 'monthly';
        specificMessage = RATE_LIMIT_OPTIONS.MESSAGES.MONTH_LIMIT_EXCEEDED;
      }

      logger.warn(`[AI_RATE_LIMIT] Rate limit exceeded for user ${userId} (${limitType})`);
      
      res.status(429).json({
        error: 'Rate limit exceeded',
        message: specificMessage,
        code: 'RATE_LIMIT_EXCEEDED',
        limitType,
        rateLimitStatus: {
          tier: rateLimitStatus.tier,
          remaining: rateLimitStatus.remaining,
          resetTime: rateLimitStatus.resetTime
        },
        retryAfter,
        retryAfterHuman: `${Math.ceil(retryAfter / 60)} minutes`
      });
      return;
    }

    // Store rate limit status in request for later use
    req.rateLimitStatus = rateLimitStatus;

    logger.debug(`[AI_RATE_LIMIT] Rate limit check passed for user: ${userId} (${rateLimitStatus.tier})`);
    
    // Continue to next middleware
    next();
  } catch (error) {
    logger.error('[AI_RATE_LIMIT_MIDDLEWARE] Error checking rate limits:', error);
    
    // On error, allow the request but log the issue and add warning header
    res.set('X-RateLimit-Error', 'true');
    logger.warn('[AI_RATE_LIMIT_MIDDLEWARE] Allowing request due to rate limit check error');
    next();
  }
};

/**
 * Middleware to increment usage after successful AI request
 * Should be called after the AI request is completed successfully
 * Respects bypass logic - doesn't increment for bypassed users
 */
export const incrementAIUsage = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userId = req.user?.id || req.user?.userId;
    
    if (!userId) {
      next();
      return;
    }

    // Check if rate limiting was bypassed for this request
    const wasBypassed = res.get('X-RateLimit-Bypassed') === 'true';
    
    if (wasBypassed) {
      logger.debug(`[AI_RATE_LIMIT] Skipping usage increment for bypassed user: ${userId}`);
      next();
      return;
    }
    
    // Increment usage for regular users
    await aiRateLimiter.incrementUsage(userId);
    logger.debug(`[AI_RATE_LIMIT] Incremented usage for user: ${userId}`);
    
    next();
  } catch (error) {
    logger.error('[AI_RATE_LIMIT_MIDDLEWARE] Error incrementing usage:', error);
    // Don't block the response, just log the error
    next();
  }
};

/**
 * Enhanced wrapper function to apply rate limiting to AI service calls
 * Supports admin bypass and system operations
 */
export const withRateLimit = async <T>(
  userId: string,
  userRole: string | undefined,
  aiFunction: () => Promise<T>,
  options?: {
    isSystemOperation?: boolean;
    bypassAdmin?: boolean;
  }
): Promise<T> => {
  try {
    const { isSystemOperation = false, bypassAdmin = true } = options || {};
    
    // Check if this should bypass rate limiting
    let shouldBypass = isSystemOperation;
    
    if (bypassAdmin && userRole === 'admin') {
      const isAdmin = await isUserAdmin(userId);
      if (isAdmin) {
        shouldBypass = true;
        logger.debug(`[AI_RATE_LIMIT] Bypassing rate limit for admin user in withRateLimit: ${userId}`);
      }
    }
    
    if (!shouldBypass) {
      // Check rate limits for regular users
      const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId, userRole);
      
      if (!rateLimitStatus.allowed) {
        // Simple retry calculation for withRateLimit function
        const now = Date.now();
        const retryTimes = [
          Math.ceil((rateLimitStatus.resetTime.burst.getTime() - now) / 1000),
          Math.ceil((rateLimitStatus.resetTime.hour.getTime() - now) / 1000),
          Math.ceil((rateLimitStatus.resetTime.day.getTime() - now) / 1000),
          Math.ceil((rateLimitStatus.resetTime.month.getTime() - now) / 1000)
        ].filter(time => time > 0);
        const retryAfter = Math.min(...retryTimes, 3600); // Cap at 1 hour max
        
        throw new RateLimitError(
          RATE_LIMIT_OPTIONS.MESSAGES.RATE_LIMIT_EXCEEDED,
          rateLimitStatus,
          retryAfter
        );
      }
    }

    // Execute the AI function
    const result = await aiFunction();
    
    // Increment usage after successful execution (only for non-bypassed users)
    if (!shouldBypass) {
      await aiRateLimiter.incrementUsage(userId);
    }
    
    return result;
  } catch (error) {
    if (error instanceof RateLimitError) {
      throw error;
    }
    
    logger.error('[AI_RATE_LIMIT] Error in withRateLimit wrapper:', error);
    throw error;
  }
};

/**
 * Utility function to check if a user is currently rate limited
 */
export const isUserRateLimited = async (
  userId: string,
  userRole?: string
): Promise<{ isLimited: boolean; status: RateLimitStatus | null }> => {
  try {
    const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId, userRole);
    return {
      isLimited: !rateLimitStatus.allowed,
      status: rateLimitStatus
    };
  } catch (error) {
    logger.error('[AI_RATE_LIMIT] Error checking if user is rate limited:', error);
    return {
      isLimited: false,
      status: null
    };
  }
};

/**
 * Utility function to get remaining quota for a user
 */
export const getUserQuota = async (
  userId: string,
  userRole?: string
): Promise<RateLimitStatus | null> => {
  try {
    return await aiRateLimiter.getRemainingQuota(userId, userRole);
  } catch (error) {
    logger.error('[AI_RATE_LIMIT] Error getting user quota:', error);
    return null;
  }
};

/**
 * Middleware factory for creating operation-specific rate limiters
 */
export const createOperationRateLimit = (operationType: string) => {
  return async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    // Add operation type to request for logging
    (req as any).operationType = operationType;
    
    // Use the main rate limiting middleware
    await aiRateLimitMiddleware(req, res, next);
  };
};

/**
 * Utility function to mark a request as a system operation
 */
export const markAsSystemOperation = (
  req: AuthenticatedRequest
): void => {
  req.isSystemOperation = true;
};

export default {
  aiRateLimitMiddleware,
  incrementAIUsage,
  withRateLimit,
  isUserRateLimited,
  getUserQuota,
  createOperationRateLimit,
  markAsSystemOperation
};