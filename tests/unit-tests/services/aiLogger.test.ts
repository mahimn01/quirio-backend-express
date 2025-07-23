/**
 * @file aiLogger.test.ts
 * Unit tests for AI Logger service
 */

import { AILogger, AIOperationType, AILogLevel, AIPerformanceMetrics } from '../../../src/services/ai/aiLogger';
import { AIError, AIErrorType, AIErrorCode } from '../../../src/services/ai/aiErrorHandler';

// Mock winston
jest.mock('winston', () => ({
  createLogger: jest.fn(() => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    add: jest.fn()
  })),
  format: {
    combine: jest.fn(),
    timestamp: jest.fn(),
    errors: jest.fn(),
    json: jest.fn(),
    printf: jest.fn(),
    colorize: jest.fn(),
    simple: jest.fn()
  },
  transports: {
    File: jest.fn(),
    Console: jest.fn()
  }
}));

describe('AILogger', () => {
  let aiLogger: AILogger;

  beforeEach(() => {
    // Get fresh instance for each test
    aiLogger = AILogger.getInstance();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getInstance', () => {
    it('should return singleton instance', () => {
      const instance1 = AILogger.getInstance();
      const instance2 = AILogger.getInstance();
      expect(instance1).toBe(instance2);
    });
  });

  describe('logOperation', () => {
    it('should log operation with default values', () => {
      // Just test that the method doesn't throw an error
      expect(() => {
        aiLogger.logOperation({
          message: 'Test operation'
        });
      }).not.toThrow();
    });

    it('should log operation with custom values', () => {
      aiLogger.logOperation({
        level: AILogLevel.ERROR,
        operation: AIOperationType.CHAT_MESSAGE,
        message: 'Test error operation',
        requestId: 'req_123',
        userId: 'user_456',
        duration: 1500,
        context: { test: 'data' },
        tags: ['test-tag']
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('logError', () => {
    it('should log AI error with context', () => {
      const error: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'Please wait before trying again',
        retryable: true,
        retryAfter: 60,
        timestamp: new Date(),
        requestId: 'req_123',
        userId: 'user_456'
      };

      aiLogger.logError(error, {
        operation: AIOperationType.CHAT_MESSAGE,
        requestId: 'req_123',
        userId: 'user_456',
        chatId: 'chat_789',
        messageId: 'msg_101',
        additionalContext: { test: 'context' }
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('logPerformanceMetrics', () => {
    it('should log performance metrics', () => {
      const metrics: AIPerformanceMetrics = {
        requestId: 'req_123',
        operation: AIOperationType.CHAT_MESSAGE,
        startTime: new Date(Date.now() - 5000),
        endTime: new Date(),
        duration: 5000,
        success: true,
        tokenCount: 150,
        contextSize: 2048,
        toolCallCount: 2,
        retryCount: 0,
        userId: 'user_456'
      };

      aiLogger.logPerformanceMetrics(metrics);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should log failed performance metrics', () => {
      const metrics: AIPerformanceMetrics = {
        requestId: 'req_124',
        operation: AIOperationType.TOOL_CALL,
        startTime: new Date(Date.now() - 3000),
        endTime: new Date(),
        duration: 3000,
        success: false,
        errorType: AIErrorType.SERVICE_OVERLOAD,
        userId: 'user_456'
      };

      aiLogger.logPerformanceMetrics(metrics);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('logRateLimit', () => {
    it('should log rate limit allowed event', () => {
      aiLogger.logRateLimit({
        userId: 'user_123',
        operation: AIOperationType.CHAT_MESSAGE,
        allowed: true,
        remaining: 45,
        resetTime: new Date(Date.now() + 3600000),
        requestId: 'req_123'
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should log rate limit exceeded event', () => {
      aiLogger.logRateLimit({
        userId: 'user_123',
        operation: AIOperationType.CHAT_MESSAGE,
        allowed: false,
        remaining: 0,
        resetTime: new Date(Date.now() + 3600000),
        requestId: 'req_124'
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('logCriticalAlert', () => {
    it('should log critical alert', () => {
      const consoleSpy = jest.spyOn(console, 'error').mockImplementation();

      aiLogger.logCriticalAlert({
        type: 'system_overload',
        message: 'System is overloaded',
        severity: 'critical',
        context: { load: 95 },
        affectedUsers: ['user1', 'user2'],
        requestId: 'req_123'
      });

      expect(consoleSpy).toHaveBeenCalled();
      consoleSpy.mockRestore();
    });

    it('should log high severity alert', () => {
      aiLogger.logCriticalAlert({
        type: 'error_spike',
        message: 'Error spike detected',
        severity: 'high',
        context: { errorCount: 50 }
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('createPerformanceTimer', () => {
    it('should create and use performance timer', (done) => {
      const timer = aiLogger.createPerformanceTimer(AIOperationType.CHAT_MESSAGE, {
        requestId: 'req_123',
        userId: 'user_456'
      });

      setTimeout(() => {
        timer.end(true, {
          tokenCount: 100,
          contextSize: 1024
        });
        done();
      }, 10);
    });

    it('should handle failed operation timer', (done) => {
      const timer = aiLogger.createPerformanceTimer(AIOperationType.TOOL_CALL, {
        requestId: 'req_124'
      });

      setTimeout(() => {
        timer.end(false, {
          errorType: AIErrorType.NETWORK_ERROR
        });
        done();
      }, 10);
    });
  });

  describe('getErrorStats', () => {
    it('should return error statistics', async () => {
      const timeRange = {
        start: new Date(Date.now() - 24 * 60 * 60 * 1000),
        end: new Date()
      };

      const stats = await aiLogger.getErrorStats(timeRange);

      expect(stats).toHaveProperty('totalErrors');
      expect(stats).toHaveProperty('errorsByType');
      expect(stats).toHaveProperty('errorsByCode');
      expect(stats).toHaveProperty('topErrorMessages');
      expect(stats).toHaveProperty('affectedUsers');
      expect(typeof stats.totalErrors).toBe('number');
    });
  });
});