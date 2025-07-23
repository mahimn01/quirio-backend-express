import 'jest';
import { Request, Response, NextFunction } from 'express';
import { aiRateLimitMiddleware, incrementAIUsage, withRateLimit, isUserRateLimited, getUserQuota } from '../../../src/middleware/aiRateLimit';
import { aiRateLimiter, RateLimitError, UserTier } from '../../../src/services/ai/aiRateLimiter';
import { isUserAdmin } from '../../../src/middleware/adminAuth';
import logger from '../../../src/lib/logger';

// Mock dependencies
jest.mock('../../../src/services/ai/aiRateLimiter');
jest.mock('../../../src/middleware/adminAuth');
jest.mock('../../../src/lib/logger');

const mockAiRateLimiter = aiRateLimiter as jest.Mocked<typeof aiRateLimiter>;
const mockIsUserAdmin = isUserAdmin as jest.MockedFunction<typeof isUserAdmin>;
const mockLogger = logger as jest.Mocked<typeof logger>;

// Define the authenticated request interface for testing
interface TestAuthenticatedRequest extends Request {
  user?: {
    id?: string;
    userId?: string;
    role?: string;
    email?: string;
    isAdmin?: boolean;
  };
  rateLimitStatus?: any;
  isSystemOperation?: boolean;
}

describe('AI Rate Limiting Middleware', () => {
  let mockReq: Partial<TestAuthenticatedRequest>;
  let mockRes: Partial<Response>;
  let mockNext: NextFunction;
  let mockSetHeaders: jest.Mock;
  let mockStatus: jest.Mock;
  let mockJson: jest.Mock;
  let mockGet: jest.Mock;

  beforeEach(() => {
    // Reset all mocks
    jest.clearAllMocks();

    // Setup response mocks
    mockSetHeaders = jest.fn();
    mockStatus = jest.fn().mockReturnThis();
    mockJson = jest.fn();
    mockGet = jest.fn();

    mockReq = {
      user: {
        id: 'test-user-id',
        role: 'user',
        email: 'test@example.com'
      },
      headers: {}
    };

    mockRes = {
      set: mockSetHeaders,
      status: mockStatus,
      json: mockJson,
      get: mockGet
    };

    mockNext = jest.fn();

    // Default mock implementations
    const defaultRateLimitStatus = {
      allowed: true,
      remaining: {
        hour: 10,
        day: 50,
        month: 1000,
        burst: 3
      },
      resetTime: {
        hour: new Date(Date.now() + 3600000),
        day: new Date(Date.now() + 86400000),
        month: new Date(Date.now() + 2592000000),
        burst: new Date(Date.now() + 60000)
      },
      tier: UserTier.FREE
    };

    mockAiRateLimiter.checkRateLimit.mockResolvedValue(defaultRateLimitStatus);
    mockAiRateLimiter.getRemainingQuota.mockResolvedValue(defaultRateLimitStatus);
    mockAiRateLimiter.incrementUsage.mockResolvedValue(undefined);

    mockIsUserAdmin.mockResolvedValue(false);
  });

  describe('aiRateLimitMiddleware', () => {
    test('should reject requests without user authentication', async () => {
      mockReq.user = undefined;

      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockStatus).toHaveBeenCalledWith(401);
      expect(mockJson).toHaveBeenCalledWith({
        error: 'Authentication required',
        message: 'User must be authenticated to make AI requests',
        code: 'AUTH_REQUIRED'
      });
      expect(mockNext).not.toHaveBeenCalled();
    });

    test('should allow requests within rate limits', async () => {
      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockAiRateLimiter.checkRateLimit).toHaveBeenCalledWith('test-user-id', 'user');
      expect(mockSetHeaders).toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalled();
      expect(mockStatus).not.toHaveBeenCalled();
    });

    test('should reject requests that exceed rate limits', async () => {
      mockAiRateLimiter.checkRateLimit.mockResolvedValue({
        allowed: false,
        remaining: {
          hour: 0,
          day: 50,
          month: 1000,
          burst: 3
        },
        resetTime: {
          hour: new Date(Date.now() + 3600000),
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 60000)
        },
        tier: UserTier.FREE
      });

      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockStatus).toHaveBeenCalledWith(429);
      expect(mockJson).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Rate limit exceeded',
          code: 'RATE_LIMIT_EXCEEDED',
          limitType: 'hourly'
        })
      );
      expect(mockNext).not.toHaveBeenCalled();
    });

    test('should bypass rate limits for admin users', async () => {
      mockReq.user!.role = 'admin';
      mockIsUserAdmin.mockResolvedValue(true);

      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockSetHeaders).toHaveBeenCalledWith('X-RateLimit-Bypassed', 'true');
      expect(mockNext).toHaveBeenCalled();
      expect(mockStatus).not.toHaveBeenCalled();
    });

    test('should bypass rate limits for system operations', async () => {
      (mockReq as any).isSystemOperation = true;

      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockSetHeaders).toHaveBeenCalledWith('X-RateLimit-Bypassed', 'true');
      expect(mockNext).toHaveBeenCalled();
    });

    test('should add comprehensive rate limit headers', async () => {
      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockSetHeaders).toHaveBeenCalledWith(
        expect.objectContaining({
          'X-RateLimit-Limit': '10',
          'X-RateLimit-Remaining': '10',
          'X-RateLimit-Tier': UserTier.FREE,
          'X-RateLimit-Policy': 'user-tier-based'
        })
      );
    });

    test('should handle errors gracefully and allow request', async () => {
      mockAiRateLimiter.checkRateLimit.mockRejectedValue(new Error('Redis error'));

      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockLogger.error).toHaveBeenCalled();
      expect(mockSetHeaders).toHaveBeenCalledWith('X-RateLimit-Error', 'true');
      expect(mockNext).toHaveBeenCalled();
    });

    test('should support both id and userId fields', async () => {
      mockReq.user = {
        userId: 'test-user-id-2',
        role: 'user'
      };

      await aiRateLimitMiddleware(mockReq as any, mockRes as any, mockNext);

      expect(mockAiRateLimiter.checkRateLimit).toHaveBeenCalledWith('test-user-id-2', 'user');
    });
  });

  describe('incrementAIUsage', () => {
    test('should increment usage for regular users', async () => {
      await incrementAIUsage(mockReq as any, mockRes as any, mockNext);

      expect(mockAiRateLimiter.incrementUsage).toHaveBeenCalledWith('test-user-id');
      expect(mockNext).toHaveBeenCalled();
    });

    test('should skip increment for bypassed users', async () => {
      mockGet.mockReturnValue('true');

      await incrementAIUsage(mockReq as any, mockRes as any, mockNext);

      expect(mockAiRateLimiter.incrementUsage).not.toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalled();
    });

    test('should handle missing user gracefully', async () => {
      mockReq.user = undefined;

      await incrementAIUsage(mockReq as any, mockRes as any, mockNext);

      expect(mockAiRateLimiter.incrementUsage).not.toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalled();
    });

    test('should handle errors gracefully', async () => {
      mockAiRateLimiter.incrementUsage.mockRejectedValue(new Error('Redis error'));

      await incrementAIUsage(mockReq as any, mockRes as any, mockNext);

      expect(mockLogger.error).toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalled();
    });
  });

  describe('withRateLimit', () => {
    const mockAiFunction = jest.fn().mockResolvedValue('success');

    beforeEach(() => {
      mockAiFunction.mockClear();
    });

    test('should execute function when within rate limits', async () => {
      const result = await withRateLimit('test-user-id', 'user', mockAiFunction);

      expect(mockAiRateLimiter.checkRateLimit).toHaveBeenCalledWith('test-user-id', 'user');
      expect(mockAiFunction).toHaveBeenCalled();
      expect(mockAiRateLimiter.incrementUsage).toHaveBeenCalledWith('test-user-id');
      expect(result).toBe('success');
    });

    test('should throw RateLimitError when rate limited', async () => {
      // Reset the mocks to ensure they're not affected by other tests
      mockAiRateLimiter.checkRateLimit.mockReset();
      mockIsUserAdmin.mockReset();
      
      // Ensure admin check returns false
      mockIsUserAdmin.mockResolvedValue(false);
      
      // Set up rate limit exceeded scenario
      mockAiRateLimiter.checkRateLimit.mockResolvedValue({
        allowed: false,
        remaining: { hour: 0, day: 50, month: 1000, burst: 3 },
        resetTime: {
          hour: new Date(Date.now() + 3600000),
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 60000)
        },
        tier: UserTier.FREE
      });

      try {
        await withRateLimit('test-user-id', 'user', mockAiFunction);
        throw new Error('Expected RateLimitError to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(RateLimitError);
      }

      expect(mockAiFunction).not.toHaveBeenCalled();
      expect(mockAiRateLimiter.incrementUsage).not.toHaveBeenCalled();
    });

    test('should bypass rate limits for admin users', async () => {
      mockIsUserAdmin.mockResolvedValue(true);

      const result = await withRateLimit('test-user-id', 'admin', mockAiFunction);

      expect(mockAiRateLimiter.checkRateLimit).not.toHaveBeenCalled();
      expect(mockAiFunction).toHaveBeenCalled();
      expect(mockAiRateLimiter.incrementUsage).not.toHaveBeenCalled();
      expect(result).toBe('success');
    });

    test('should bypass rate limits for system operations', async () => {
      const result = await withRateLimit('test-user-id', 'user', mockAiFunction, {
        isSystemOperation: true
      });

      expect(mockAiRateLimiter.checkRateLimit).not.toHaveBeenCalled();
      expect(mockAiFunction).toHaveBeenCalled();
      expect(mockAiRateLimiter.incrementUsage).not.toHaveBeenCalled();
      expect(result).toBe('success');
    });

    test('should not bypass admin when bypassAdmin is false', async () => {
      mockIsUserAdmin.mockResolvedValue(true);

      const result = await withRateLimit('test-user-id', 'admin', mockAiFunction, {
        bypassAdmin: false
      });

      expect(mockAiRateLimiter.checkRateLimit).toHaveBeenCalled();
      expect(mockAiFunction).toHaveBeenCalled();
      expect(mockAiRateLimiter.incrementUsage).toHaveBeenCalled();
      expect(result).toBe('success');
    });
  });

  describe('isUserRateLimited', () => {
    test('should return rate limit status', async () => {
      const result = await isUserRateLimited('test-user-id', 'user');

      expect(result).toEqual({
        isLimited: false,
        status: expect.objectContaining({
          allowed: true,
          tier: UserTier.FREE
        })
      });
    });

    test('should handle errors gracefully', async () => {
      mockAiRateLimiter.checkRateLimit.mockRejectedValue(new Error('Redis error'));

      const result = await isUserRateLimited('test-user-id', 'user');

      expect(result).toEqual({
        isLimited: false,
        status: null
      });
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('getUserQuota', () => {
    test('should return user quota', async () => {
      const result = await getUserQuota('test-user-id', 'user');

      expect(mockAiRateLimiter.getRemainingQuota).toHaveBeenCalledWith('test-user-id', 'user');
      expect(result).toEqual(expect.objectContaining({
        allowed: true,
        tier: UserTier.FREE
      }));
    });

    test('should handle errors gracefully', async () => {
      mockAiRateLimiter.getRemainingQuota.mockRejectedValue(new Error('Redis error'));

      const result = await getUserQuota('test-user-id', 'user');

      expect(result).toBeNull();
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });
});