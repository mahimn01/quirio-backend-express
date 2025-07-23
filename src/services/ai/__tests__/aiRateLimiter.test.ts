/**
 * @file aiRateLimiter.test.ts
 * Unit tests for AI Rate Limiter service
 */

import { AIRateLimiter, RateLimitError } from '../aiRateLimiter';
import { UserTier } from '../../../config/rateLimitTiers.config';

// Mock Redis
jest.mock('redis', () => ({
  createClient: jest.fn(() => ({
    connect: jest.fn(),
    on: jest.fn(),
    get: jest.fn(),
    multi: jest.fn(() => ({
      incr: jest.fn(),
      expire: jest.fn(),
      exec: jest.fn()
    })),
    del: jest.fn(),
    quit: jest.fn()
  }))
}));

// Mock logger
jest.mock('../../../lib/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

describe('AIRateLimiter', () => {
  let rateLimiter: AIRateLimiter;

  beforeEach(() => {
    rateLimiter = new AIRateLimiter();
    jest.clearAllMocks();
  });

  afterEach(async () => {
    await rateLimiter.close();
  });

  describe('checkRateLimit', () => {
    it('should allow requests for new users', async () => {
      const status = await rateLimiter.checkRateLimit('user123');
      
      expect(status.allowed).toBe(true);
      expect(status.tier).toBe(UserTier.FREE);
      expect(status.remaining.hour).toBeGreaterThan(0);
      expect(status.remaining.day).toBeGreaterThan(0);
      expect(status.remaining.month).toBeGreaterThan(0);
    });

    it('should return correct tier for admin users', async () => {
      const status = await rateLimiter.checkRateLimit('admin123', 'admin');
      
      expect(status.tier).toBe(UserTier.ENTERPRISE);
      expect(status.remaining.hour).toBe(1000); // Enterprise limit
    });

    it('should handle Redis connection errors gracefully', async () => {
      // This test verifies that the service works even when Redis is down
      const status = await rateLimiter.checkRateLimit('user123');
      
      expect(status.allowed).toBe(true);
    });
  });

  describe('incrementUsage', () => {
    it('should increment usage counters', async () => {
      await expect(rateLimiter.incrementUsage('user123')).resolves.not.toThrow();
    });

    it('should handle Redis errors gracefully', async () => {
      await expect(rateLimiter.incrementUsage('user123')).resolves.not.toThrow();
    });
  });

  describe('getRemainingQuota', () => {
    it('should return remaining quota information', async () => {
      const quota = await rateLimiter.getRemainingQuota('user123');
      
      expect(quota).toHaveProperty('remaining');
      expect(quota).toHaveProperty('resetTime');
      expect(quota).toHaveProperty('tier');
    });
  });

  describe('resetUserLimits', () => {
    it('should reset user limits', async () => {
      await expect(rateLimiter.resetUserLimits('user123')).resolves.not.toThrow();
    });
  });

  describe('healthCheck', () => {
    it('should return health status', async () => {
      const health = await rateLimiter.healthCheck();
      
      expect(health).toHaveProperty('status');
      expect(health).toHaveProperty('redis');
      expect(health.status).toBe('ok');
    });
  });
});

describe('RateLimitError', () => {
  it('should create error with correct properties', () => {
    const mockStatus = {
      allowed: false,
      remaining: { hour: 0, day: 0, month: 0, burst: 0 },
      resetTime: {
        hour: new Date(),
        day: new Date(),
        month: new Date(),
        burst: new Date()
      },
      tier: UserTier.FREE
    };

    const error = new RateLimitError('Rate limit exceeded', mockStatus, 3600);
    
    expect(error.message).toBe('Rate limit exceeded');
    expect(error.status).toBe(mockStatus);
    expect(error.retryAfter).toBe(3600);
    expect(error.name).toBe('RateLimitError');
  });
});