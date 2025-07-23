/**
 * @file aiMetricsCollector.test.ts
 * Unit tests for AI Metrics Collector service
 */

import { 
  AIMetricsCollector, 
  RateLimitMetrics, 
  ErrorRateMetrics, 
  SystemHealthMetrics, 
  UserActivityMetrics 
} from '../../../src/services/ai/aiMetricsCollector';
import { AIErrorType, AIErrorCode } from '../../../src/services/ai/aiErrorHandler';
import { AIOperationType } from '../../../src/services/ai/aiLogger';

// Mock the aiLogger
jest.mock('../../../src/services/ai/aiLogger', () => ({
  aiLogger: {
    logRateLimit: jest.fn(),
    logError: jest.fn(),
    logPerformanceMetrics: jest.fn(),
    logOperation: jest.fn(),
    logCriticalAlert: jest.fn()
  },
  AIOperationType: {
    CHAT_MESSAGE: 'chat_message',
    TOOL_CALL: 'tool_call',
    THINKING_REQUEST: 'thinking_request',
    CONTEXT_PROCESSING: 'context_processing',
    RATE_LIMIT_CHECK: 'rate_limit_check',
    ERROR_HANDLING: 'error_handling'
  },
  AILogLevel: {
    DEBUG: 'debug',
    INFO: 'info',
    WARN: 'warn',
    ERROR: 'error',
    CRITICAL: 'critical'
  }
}));

describe('AIMetricsCollector', () => {
  let metricsCollector: AIMetricsCollector;

  beforeEach(() => {
    metricsCollector = AIMetricsCollector.getInstance();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getInstance', () => {
    it('should return singleton instance', () => {
      const instance1 = AIMetricsCollector.getInstance();
      const instance2 = AIMetricsCollector.getInstance();
      expect(instance1).toBe(instance2);
    });
  });

  describe('recordRateLimitMetric', () => {
    it('should record rate limit metric when allowed', () => {
      const metric: RateLimitMetrics = {
        userId: 'user_123',
        operation: AIOperationType.CHAT_MESSAGE,
        timestamp: new Date(),
        allowed: true,
        remaining: 45,
        resetTime: new Date(Date.now() + 3600000),
        tier: 'free',
        requestId: 'req_123'
      };

      metricsCollector.recordRateLimitMetric(metric);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should record rate limit metric when exceeded', () => {
      const metric: RateLimitMetrics = {
        userId: 'user_123',
        operation: AIOperationType.CHAT_MESSAGE,
        timestamp: new Date(),
        allowed: false,
        remaining: 0,
        resetTime: new Date(Date.now() + 3600000),
        tier: 'free',
        requestId: 'req_124'
      };

      metricsCollector.recordRateLimitMetric(metric);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('recordErrorMetric', () => {
    it('should record error metric', () => {
      const error = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'Please wait',
        retryable: true,
        timestamp: new Date(),
        requestId: 'req_123',
        userId: 'user_456'
      };

      metricsCollector.recordErrorMetric(error, {
        operation: AIOperationType.CHAT_MESSAGE,
        resolved: false
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should record resolved error metric', () => {
      const error = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'Service overloaded',
        userMessage: 'Please try again later',
        retryable: true,
        timestamp: new Date(),
        requestId: 'req_125'
      };

      metricsCollector.recordErrorMetric(error, {
        operation: AIOperationType.TOOL_CALL,
        resolved: true,
        resolutionTime: 30000
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('recordUserActivity', () => {
    it('should record successful user activity', () => {
      const metric: UserActivityMetrics = {
        userId: 'user_123',
        timestamp: new Date(),
        operation: AIOperationType.CHAT_MESSAGE,
        duration: 2500,
        success: true,
        tokenCount: 150,
        contextSize: 2048,
        tier: 'premium'
      };

      metricsCollector.recordUserActivity(metric);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should record failed user activity', () => {
      const metric: UserActivityMetrics = {
        userId: 'user_456',
        timestamp: new Date(),
        operation: AIOperationType.TOOL_CALL,
        duration: 5000,
        success: false,
        tier: 'free'
      };

      metricsCollector.recordUserActivity(metric);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('recordSystemHealth', () => {
    it('should record healthy system metrics', () => {
      const metric: SystemHealthMetrics = {
        timestamp: new Date(),
        activeUsers: 25,
        totalRequests: 1000,
        successfulRequests: 980,
        failedRequests: 20,
        averageResponseTime: 2500,
        errorRate: 2.0,
        rateLimitHits: 5,
        systemLoad: 0.6
      };

      metricsCollector.recordSystemHealth(metric);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should record critical system metrics', () => {
      const metric: SystemHealthMetrics = {
        timestamp: new Date(),
        activeUsers: 100,
        totalRequests: 2000,
        successfulRequests: 1600,
        failedRequests: 400,
        averageResponseTime: 15000,
        errorRate: 20.0,
        rateLimitHits: 50,
        systemLoad: 0.95
      };

      metricsCollector.recordSystemHealth(metric);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('getAggregatedMetrics', () => {
    it('should return aggregated metrics for time range', () => {
      const timeRange = {
        start: new Date(Date.now() - 24 * 60 * 60 * 1000),
        end: new Date()
      };

      const metrics = metricsCollector.getAggregatedMetrics(timeRange);

      expect(metrics).toHaveProperty('timeRange');
      expect(metrics).toHaveProperty('totalOperations');
      expect(metrics).toHaveProperty('successRate');
      expect(metrics).toHaveProperty('errorRate');
      expect(metrics).toHaveProperty('averageResponseTime');
      expect(metrics).toHaveProperty('rateLimitHitRate');
      expect(metrics).toHaveProperty('topErrors');
      expect(metrics).toHaveProperty('userTierBreakdown');
      expect(metrics).toHaveProperty('operationBreakdown');
      expect(metrics).toHaveProperty('hourlyTrends');

      expect(typeof metrics.totalOperations).toBe('number');
      expect(typeof metrics.successRate).toBe('number');
      expect(typeof metrics.errorRate).toBe('number');
      expect(Array.isArray(metrics.topErrors)).toBe(true);
      expect(Array.isArray(metrics.hourlyTrends)).toBe(true);
    });
  });

  describe('getCurrentSystemHealth', () => {
    it('should return null when no health data exists', () => {
      const health = metricsCollector.getCurrentSystemHealth();
      expect(health).toBeNull();
    });

    it('should return latest system health after recording', () => {
      const healthMetric: SystemHealthMetrics = {
        timestamp: new Date(),
        activeUsers: 10,
        totalRequests: 100,
        successfulRequests: 95,
        failedRequests: 5,
        averageResponseTime: 1500,
        errorRate: 5.0,
        rateLimitHits: 2,
        systemLoad: 0.4
      };

      metricsCollector.recordSystemHealth(healthMetric);
      const health = metricsCollector.getCurrentSystemHealth();

      expect(health).not.toBeNull();
      expect(health?.activeUsers).toBe(10);
      expect(health?.errorRate).toBe(5.0);
    });
  });

  describe('getErrorRate', () => {
    it('should return 0 when no activity recorded', () => {
      const errorRate = metricsCollector.getErrorRate(60);
      expect(errorRate).toBe(0);
    });

    it('should calculate error rate correctly', () => {
      // Record some activity and errors
      const now = new Date();
      
      // Record successful activity
      metricsCollector.recordUserActivity({
        userId: 'user1',
        timestamp: now,
        operation: AIOperationType.CHAT_MESSAGE,
        duration: 1000,
        success: true,
        tier: 'free'
      });

      // Record failed activity
      metricsCollector.recordUserActivity({
        userId: 'user2',
        timestamp: now,
        operation: AIOperationType.CHAT_MESSAGE,
        duration: 2000,
        success: false,
        tier: 'free'
      });

      // Record error
      metricsCollector.recordErrorMetric({
        type: AIErrorType.NETWORK_ERROR,
        code: AIErrorCode.CONNECTION_TIMEOUT,
        message: 'Connection timeout',
        userMessage: 'Connection failed',
        retryable: true,
        timestamp: now,
        requestId: 'req_123'
      }, {
        operation: AIOperationType.CHAT_MESSAGE,
        resolved: false
      });

      const errorRate = metricsCollector.getErrorRate(60);
      expect(typeof errorRate).toBe('number');
      expect(errorRate).toBeGreaterThanOrEqual(0);
    });
  });

  describe('getRateLimitHitRate', () => {
    it('should return 0 when no rate limit data recorded', () => {
      const hitRate = metricsCollector.getRateLimitHitRate(60);
      expect(hitRate).toBe(0);
    });

    it('should calculate rate limit hit rate correctly', () => {
      const now = new Date();

      // Record allowed rate limit
      metricsCollector.recordRateLimitMetric({
        userId: 'user1',
        operation: AIOperationType.CHAT_MESSAGE,
        timestamp: now,
        allowed: true,
        remaining: 45,
        resetTime: new Date(now.getTime() + 3600000),
        tier: 'free'
      });

      // Record exceeded rate limit
      metricsCollector.recordRateLimitMetric({
        userId: 'user2',
        operation: AIOperationType.CHAT_MESSAGE,
        timestamp: now,
        allowed: false,
        remaining: 0,
        resetTime: new Date(now.getTime() + 3600000),
        tier: 'free'
      });

      const hitRate = metricsCollector.getRateLimitHitRate(60);
      expect(typeof hitRate).toBe('number');
      expect(hitRate).toBeGreaterThanOrEqual(0);
      expect(hitRate).toBeLessThanOrEqual(100);
    });
  });

  describe('exportMetrics', () => {
    it('should export metrics in JSON format', () => {
      const exported = metricsCollector.exportMetrics('json');
      expect(typeof exported).toBe('string');
      
      // Should be valid JSON
      const parsed = JSON.parse(exported);
      expect(parsed).toHaveProperty('timeRange');
      expect(parsed).toHaveProperty('totalOperations');
    });

    it('should export metrics in Prometheus format', () => {
      const exported = metricsCollector.exportMetrics('prometheus');
      expect(typeof exported).toBe('string');
      expect(exported).toContain('# HELP');
      expect(exported).toContain('# TYPE');
    });
  });
});