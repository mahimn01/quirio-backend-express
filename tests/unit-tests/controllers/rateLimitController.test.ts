/**
 * @file rateLimitController.test.ts
 * Unit tests for rate limit controller
 */

import { Request, Response } from 'express';
import rateLimitController from '../../../src/controllers/rateLimitController';
import { aiRateLimiter } from '../../../src/services/ai/aiRateLimiter';
import { rateLimitConfigManager, UserTier } from '../../../src/config/rateLimitTiers.config';

// Mock the dependencies
jest.mock('../../../src/services/ai/aiRateLimiter');
jest.mock('../../../src/config/rateLimitTiers.config');
jest.mock('../../../src/lib/logger');

// Interface for authenticated requests in tests
interface TestAuthenticatedRequest extends Request {
  user?: {
    userId: string;
    role?: string;
    isAdmin?: boolean;
  };
}

describe('Rate Limit Controller', () => {
  let mockRequest: Partial<TestAuthenticatedRequest>;
  let mockResponse: Partial<Response>;
  let mockJson: jest.Mock;
  let mockStatus: jest.Mock;

  beforeEach(() => {
    mockJson = jest.fn();
    mockStatus = jest.fn().mockReturnValue({ json: mockJson });
    
    mockRequest = {
      user: {
        userId: 'test-user-id',
        role: 'admin',
        isAdmin: true
      },
      params: {},
      body: {},
      query: {}
    };

    mockResponse = {
      json: mockJson,
      status: mockStatus
    };

    // Reset mocks
    jest.clearAllMocks();
  });

  describe('getRateLimitConfig', () => {
    it('should return current configuration successfully', async () => {
      const mockConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 10,
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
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

      const mockOverrides = {};

      (aiRateLimiter.getCurrentConfig as jest.Mock).mockReturnValue(mockConfig);
      (aiRateLimiter.getRuntimeOverrides as jest.Mock).mockReturnValue(mockOverrides);

      await rateLimitController.getRateLimitConfig(mockRequest as any, mockResponse as any);

      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        data: {
          currentConfig: mockConfig,
          runtimeOverrides: mockOverrides,
          hasRuntimeOverrides: false
        }
      });
    });

    it('should handle errors gracefully', async () => {
      (aiRateLimiter.getCurrentConfig as jest.Mock).mockImplementation(() => {
        throw new Error('Test error');
      });

      await rateLimitController.getRateLimitConfig(mockRequest as any, mockResponse as any);

      expect(mockStatus).toHaveBeenCalledWith(500);
      expect(mockJson).toHaveBeenCalledWith({
        success: false,
        error: 'Failed to get rate limit configuration',
        details: 'Test error'
      });
    });
  });

  describe('getTierConfig', () => {
    it('should return tier configuration successfully', async () => {
      mockRequest.params = { tier: UserTier.FREE };
      
      const mockTierConfig = {
        requestsPerHour: 10,
        requestsPerDay: 50,
        requestsPerMonth: 1000,
        burstLimit: 3
      };

      (aiRateLimiter.getTierConfig as jest.Mock).mockReturnValue(mockTierConfig);

      await rateLimitController.getTierConfig(mockRequest as any, mockResponse as any);

      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        data: {
          tier: UserTier.FREE,
          config: mockTierConfig
        }
      });
    });

    it('should reject invalid tier', async () => {
      mockRequest.params = { tier: 'invalid-tier' };

      await rateLimitController.getTierConfig(mockRequest as any, mockResponse as any);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        success: false,
        error: 'Invalid tier',
        validTiers: Object.values(UserTier)
      });
    });
  });

  describe('updateRateLimitConfig', () => {
    it('should update configuration successfully', async () => {
      const updates = {
        [UserTier.FREE]: {
          requestsPerHour: 15,
          requestsPerDay: 75,
          requestsPerMonth: 1500,
          burstLimit: 5
        }
      };

      mockRequest.body = updates;

      const mockResult = {
        success: true,
        warnings: []
      };

      const mockNewConfig = {
        [UserTier.FREE]: updates[UserTier.FREE],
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

      (aiRateLimiter.updateConfig as jest.Mock).mockReturnValue(mockResult);
      (aiRateLimiter.getCurrentConfig as jest.Mock).mockReturnValue(mockNewConfig);

      await rateLimitController.updateRateLimitConfig(mockRequest as any, mockResponse as any);

      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        message: 'Rate limit configuration updated successfully',
        data: {
          updatedConfig: mockNewConfig,
          warnings: []
        }
      });
    });

    it('should reject invalid configuration', async () => {
      const invalidUpdates = {
        [UserTier.FREE]: {
          requestsPerHour: -1,
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
        }
      };

      mockRequest.body = invalidUpdates;

      const mockResult = {
        success: false,
        errors: ['free: requestsPerHour must be a positive number'],
        warnings: []
      };

      (aiRateLimiter.updateConfig as jest.Mock).mockReturnValue(mockResult);

      await rateLimitController.updateRateLimitConfig(mockRequest as any, mockResponse as any);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        success: false,
        error: 'Configuration validation failed',
        details: {
          errors: mockResult.errors,
          warnings: mockResult.warnings
        }
      });
    });

    it('should reject empty request body', async () => {
      mockRequest.body = null;

      await rateLimitController.updateRateLimitConfig(mockRequest as any, mockResponse as any);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        success: false,
        error: 'Invalid request body. Expected configuration object.'
      });
    });
  });

  describe('updateTierConfig', () => {
    it('should update tier configuration successfully', async () => {
      mockRequest.params = { tier: UserTier.PREMIUM };
      mockRequest.body = {
        requestsPerHour: 150,
        requestsPerDay: 750,
        requestsPerMonth: 15000,
        burstLimit: 15
      };

      const mockResult = {
        success: true,
        warnings: []
      };

      const mockNewTierConfig = mockRequest.body;

      (aiRateLimiter.updateConfig as jest.Mock).mockReturnValue(mockResult);
      (aiRateLimiter.getTierConfig as jest.Mock).mockReturnValue(mockNewTierConfig);

      await rateLimitController.updateTierConfig(mockRequest as any, mockResponse as any);

      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        message: 'Rate limit configuration for premium tier updated successfully',
        data: {
          tier: UserTier.PREMIUM,
          updatedConfig: mockNewTierConfig,
          warnings: []
        }
      });
    });

    it('should reject invalid tier', async () => {
      mockRequest.params = { tier: 'invalid-tier' };
      mockRequest.body = {
        requestsPerHour: 150,
        requestsPerDay: 750,
        requestsPerMonth: 15000,
        burstLimit: 15
      };

      await rateLimitController.updateTierConfig(mockRequest as any, mockResponse as any);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        success: false,
        error: 'Invalid tier',
        validTiers: Object.values(UserTier)
      });
    });
  });

  describe('resetRateLimitConfig', () => {
    it('should reset configuration successfully', async () => {
      const mockResetConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 10,
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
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

      (aiRateLimiter.resetConfig as jest.Mock).mockImplementation(() => {});
      (aiRateLimiter.getCurrentConfig as jest.Mock).mockReturnValue(mockResetConfig);

      await rateLimitController.resetRateLimitConfig(mockRequest as any, mockResponse as any);

      expect(aiRateLimiter.resetConfig).toHaveBeenCalled();
      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        message: 'Rate limit configuration reset to defaults',
        data: {
          config: mockResetConfig
        }
      });
    });
  });

  describe('getUserRateLimitStatus', () => {
    it('should return user rate limit status successfully', async () => {
      mockRequest.params = { userId: 'test-user-123' };
      mockRequest.query = { userRole: 'premium' };

      const mockStatus = {
        allowed: true,
        remaining: {
          hour: 95,
          day: 450,
          month: 9500,
          burst: 8
        },
        resetTime: {
          hour: new Date(),
          day: new Date(),
          month: new Date(),
          burst: new Date()
        },
        tier: UserTier.PREMIUM
      };

      (aiRateLimiter.getRemainingQuota as jest.Mock).mockResolvedValue(mockStatus);

      await rateLimitController.getUserRateLimitStatus(mockRequest as any, mockResponse as any);

      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        data: {
          userId: 'test-user-123',
          status: mockStatus
        }
      });
    });

    it('should reject missing user ID', async () => {
      mockRequest.params = {};

      await rateLimitController.getUserRateLimitStatus(mockRequest as any, mockResponse as any);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        success: false,
        error: 'User ID is required'
      });
    });
  });

  describe('resetUserRateLimits', () => {
    it('should reset user rate limits successfully', async () => {
      mockRequest.params = { userId: 'test-user-123' };

      (aiRateLimiter.resetUserLimits as jest.Mock).mockResolvedValue(undefined);

      await rateLimitController.resetUserRateLimits(mockRequest as any, mockResponse as any);

      expect(aiRateLimiter.resetUserLimits).toHaveBeenCalledWith('test-user-123');
      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        message: 'Rate limits reset for user test-user-123'
      });
    });

    it('should reject missing user ID', async () => {
      mockRequest.params = {};

      await rateLimitController.resetUserRateLimits(mockRequest as any, mockResponse as any);

      expect(mockStatus).toHaveBeenCalledWith(400);
      expect(mockJson).toHaveBeenCalledWith({
        success: false,
        error: 'User ID is required'
      });
    });
  });

  describe('getHealthStatus', () => {
    it('should return health status successfully', async () => {
      const mockHealth = {
        status: 'ok',
        redis: true
      };

      const mockConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 10,
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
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

      const mockOverrides = {
        [UserTier.FREE]: {
          requestsPerHour: 15,
          requestsPerDay: 75,
          requestsPerMonth: 1500,
          burstLimit: 5
        }
      };

      (aiRateLimiter.healthCheck as jest.Mock).mockResolvedValue(mockHealth);
      (aiRateLimiter.getCurrentConfig as jest.Mock).mockReturnValue(mockConfig);
      (aiRateLimiter.getRuntimeOverrides as jest.Mock).mockReturnValue(mockOverrides);

      await rateLimitController.getHealthStatus(mockRequest as any, mockResponse as any);

      expect(mockJson).toHaveBeenCalledWith({
        success: true,
        data: {
          health: mockHealth,
          configStatus: {
            hasRuntimeOverrides: true,
            tierCount: 3
          }
        }
      });
    });
  });
});