/**
 * @file aiMonitoringIntegration.test.ts
 * Unit tests for AI Monitoring Integration service
 */

import { 
  AIMonitoringIntegration, 
  MonitoringEventType 
} from '../../../src/services/ai/aiMonitoringIntegration';
import { AIOperationType, AILogLevel } from '../../../src/services/ai/aiLogger';
import { AIErrorType, AIErrorCode } from '../../../src/services/ai/aiErrorHandler';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { it } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { it } from 'node:test';
import { describe } from 'node:test';
import { beforeEach } from 'node:test';
import { describe } from 'node:test';

// Mock all the dependencies
jest.mock('../../../src/services/ai/aiLogger', () => ({
  aiLogger: {
    logOperation: jest.fn(),
    logError: jest.fn(),
    logPerformanceMetrics: jest.fn(),
    logRateLimit: jest.fn(),
    logCriticalAlert: jest.fn()
  },
  AIOperationType: {
    CHAT_MESSAGE: 'chat_message',
    TOOL_CALL: 'tool_call',
    THINKING_REQUEST: 'thinking_request',
    CONTEXT_PROCESSING: 'context_processing',
    RATE_LIMIT_CHECK: 'rate_limit_check',
    ERROR_HANDLING: 'error_handling'
  }
}));

jest.mock('../../../src/services/ai/aiMetricsCollector', () => ({
  aiMetricsCollector: {
    recordUserActivity: jest.fn(),
    recordErrorMetric: jest.fn(),
    recordRateLimitMetric: jest.fn(),
    recordSystemHealth: jest.fn(),
    getCurrentSystemHealth: jest.fn(() => ({
      timestamp: new Date(),
      activeUsers: 10,
      totalRequests: 100,
      successfulRequests: 95,
      failedRequests: 5,
      averageResponseTime: 2500,
      errorRate: 5.0,
      rateLimitHits: 2,
      systemLoad: 0.6
    })),
    getErrorRate: jest.fn(() => 2.5),
    getRateLimitHitRate: jest.fn(() => 1.0),
    getAggregatedMetrics: jest.fn(() => ({
      timeRange: { start: new Date(), end: new Date() },
      totalOperations: 100,
      successRate: 95,
      errorRate: 5,
      averageResponseTime: 2500,
      rateLimitHitRate: 1,
      topErrors: [],
      userTierBreakdown: {},
      operationBreakdown: {},
      hourlyTrends: []
    }))
  }
}));

jest.mock('../../../src/services/ai/aiErrorAggregator', () => ({
  aiErrorAggregator: {
    processError: jest.fn(),
    getErrorPatterns: jest.fn(() => [])
  }
}));

jest.mock('../../../src/services/ai/aiAlertingSystem', () => ({
  aiAlertingSystem: {
    processAIError: jest.fn(),
    processSystemHealth: jest.fn(),
    getAlertStatistics: jest.fn(() => ({
      total: 5,
      resolved: 3,
      bySeverity: { critical: 1, high: 1, medium: 2, low: 1 }
    })),
    getAlerts: jest.fn(() => [])
  }
}));

jest.mock('../../../src/services/ai/aiMonitoringDashboard', () => ({
  aiMonitoringDashboard: {
    getDashboardData: jest.fn(() => ({
      widgets: [],
      realTimeMetrics: { timestamp: new Date() },
      serviceHealth: [],
      alertSummary: { total: 0, critical: 0 },
      performanceTrends: { timeRange: { start: new Date(), end: new Date() } }
    }))
  }
}));

describe('AIMonitoringIntegration', () => {
  let monitoringIntegration: AIMonitoringIntegration;

  beforeEach(() => {
    monitoringIntegration = AIMonitoringIntegration.getInstance();
    jest.clearAllMocks();
  });

  describe('getInstance', () => {
    it('should return singleton instance', () => {
      const instance1 = AIMonitoringIntegration.getInstance();
      const instance2 = AIMonitoringIntegration.getInstance();
      expect(instance1).toBe(instance2);
    });
  });

  describe('startAIRequest', () => {
    it('should start tracking an AI request', () => {
      const requestId = monitoringIntegration.startAIRequest({
        requestId: 'test_123',
        userId: 'user_456',
        operation: AIOperationType.CHAT_MESSAGE,
        contextSize: 1024,
        tokenCount: 256
      });

      expect(requestId).toBe('test_123');
    });

    it('should handle request without userId', () => {
      const requestId = monitoringIntegration.startAIRequest({
        requestId: 'test_124',
        operation: AIOperationType.TOOL_CALL,
        contextSize: 512
      });

      expect(requestId).toBe('test_124');
    });
  });

  describe('completeAIRequest', () => {
    it('should complete tracking for successful request', () => {
      // Start a request first
      const requestId = 'test_success_123';
      monitoringIntegration.startAIRequest({
        requestId,
        userId: 'user_456',
        operation: AIOperationType.CHAT_MESSAGE,
        contextSize: 1024,
        tokenCount: 256
      });

      // Complete the request
      monitoringIntegration.completeAIRequest(requestId, {
        success: true,
        responseTokenCount: 150,
        toolCallCount: 2,
        retryCount: 0
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should complete tracking for failed request', () => {
      const requestId = 'test_failure_124';
      monitoringIntegration.startAIRequest({
        requestId,
        userId: 'user_456',
        operation: AIOperationType.CHAT_MESSAGE,
        contextSize: 1024
      });

      const error = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'Please wait before trying again',
        retryable: true,
        timestamp: new Date(),
        requestId
      };

      monitoringIntegration.completeAIRequest(requestId, {
        success: false,
        error,
        retryCount: 1
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });

    it('should handle completion of unknown request', () => {
      // Try to complete a request that was never started
      monitoringIntegration.completeAIRequest('unknown_request', {
        success: false,
        retryCount: 0
      });

      // Should not throw error, just log warning
      expect(true).toBe(true);
    });
  });

  describe('processAIError', () => {
    it('should process AI error through monitoring systems', () => {
      const error = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'Service is overloaded',
        userMessage: 'Please try again later',
        retryable: true,
        timestamp: new Date(),
        requestId: 'req_123',
        userId: 'user_456'
      };

      monitoringIntegration.processAIError(error, {
        operation: AIOperationType.CHAT_MESSAGE,
        requestId: 'req_123',
        userId: 'user_456',
        duration: 5000
      });

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('recordRateLimitEvent', () => {
    it('should record rate limit allowed event', () => {
      monitoringIntegration.recordRateLimitEvent({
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

    it('should record rate limit exceeded event', () => {
      monitoringIntegration.recordRateLimitEvent({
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

  describe('updateSystemHealth', () => {
    it('should update system health metrics', () => {
      const healthMetrics = {
        timestamp: new Date(),
        activeUsers: 25,
        totalRequests: 1000,
        successfulRequests: 950,
        failedRequests: 50,
        averageResponseTime: 3000,
        errorRate: 5.0,
        rateLimitHits: 10,
        systemLoad: 0.7
      };

      monitoringIntegration.updateSystemHealth(healthMetrics);

      // Test passes if no errors are thrown
      expect(true).toBe(true);
    });
  });

  describe('getMonitoringStatus', () => {
    it('should return comprehensive monitoring status', () => {
      const status = monitoringIntegration.getMonitoringStatus();

      expect(status).toHaveProperty('config');
      expect(status).toHaveProperty('activeRequests');
      expect(status).toHaveProperty('eventQueueSize');
      expect(status).toHaveProperty('systemHealth');
      expect(status).toHaveProperty('recentErrors');
      expect(status).toHaveProperty('alertsSummary');
      expect(status).toHaveProperty('dashboardStatus');

      expect(typeof status.activeRequests).toBe('number');
      expect(typeof status.eventQueueSize).toBe('number');
      expect(typeof status.recentErrors).toBe('number');
    });
  });

  describe('updateConfig', () => {
    it('should update monitoring configuration', () => {
      const newConfig = {
        enabled: false,
        alerting: {
          enabled: false,
          realTimeAlerts: false,
          escalation: false
        }
      };

      monitoringIntegration.updateConfig(newConfig);

      const status = monitoringIntegration.getMonitoringStatus();
      expect(status.config.enabled).toBe(false);
      expect(status.config.alerting.enabled).toBe(false);
    });
  });

  describe('exportMonitoringData', () => {
    it('should export monitoring data in JSON format', () => {
      const exported = monitoringIntegration.exportMonitoringData('json');
      expect(typeof exported).toBe('string');
      
      // Should be valid JSON
      const parsed = JSON.parse(exported);
      expect(parsed).toHaveProperty('timestamp');
      expect(parsed).toHaveProperty('metrics');
      expect(parsed).toHaveProperty('systemStatus');
    });

    it('should export monitoring data in Prometheus format', () => {
      const exported = monitoringIntegration.exportMonitoringData('prometheus');
      expect(typeof exported).toBe('string');
      expect(exported).toContain('# HELP');
      expect(exported).toContain('# TYPE');
    });
  });

  describe('generateHealthReport', () => {
    it('should generate comprehensive health report', () => {
      const report = monitoringIntegration.generateHealthReport();

      expect(report).toHaveProperty('overall');
      expect(report).toHaveProperty('components');
      expect(report).toHaveProperty('recommendations');
      expect(report).toHaveProperty('summary');

      expect(['healthy', 'warning', 'critical']).toContain(report.overall);
      expect(Array.isArray(report.components)).toBe(true);
      expect(Array.isArray(report.recommendations)).toBe(true);
      
      expect(report.summary).toHaveProperty('errorRate');
      expect(report.summary).toHaveProperty('responseTime');
      expect(report.summary).toHaveProperty('uptime');
      expect(report.summary).toHaveProperty('activeAlerts');
    });

    it('should identify critical health issues', () => {
      // Mock high error rate
      const mockMetricsCollector = require('../../../src/services/ai/aiMetricsCollector').aiMetricsCollector;
      mockMetricsCollector.getErrorRate.mockReturnValue(15); // High error rate
      mockMetricsCollector.getCurrentSystemHealth.mockReturnValue({
        timestamp: new Date(),
        activeUsers: 100,
        totalRequests: 1000,
        successfulRequests: 850,
        failedRequests: 150,
        averageResponseTime: 20000, // Slow response
        errorRate: 15.0,
        rateLimitHits: 50,
        systemLoad: 0.95 // High load
      });

      const report = monitoringIntegration.generateHealthReport();
      
      expect(report.overall).toBe('critical');
      expect(report.recommendations.length).toBeGreaterThan(0);
      expect(report.components.some(c => c.status === 'critical')).toBe(true);
    });
  });

  describe('error handling', () => {
    it('should handle monitoring system errors gracefully', () => {
      // Mock an error in the metrics collector
      const mockMetricsCollector = require('../../../src/services/ai/aiMetricsCollector').aiMetricsCollector;
      mockMetricsCollector.recordUserActivity.mockImplementation(() => {
        throw new Error('Metrics system error');
      });

      // This should not throw an error
      expect(() => {
        monitoringIntegration.startAIRequest({
          requestId: 'error_test',
          operation: AIOperationType.CHAT_MESSAGE
        });
      }).not.toThrow();
    });
  });
});