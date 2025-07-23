/**
 * @file aiMonitoringIntegration.ts
 * AI Monitoring Integration Service - Central coordinator for all monitoring components
 * Implements requirements 4.1, 4.2, 4.3, 4.4
 */

import { AIError, AIErrorType, aiErrorHandler } from './aiErrorHandler';
import { aiLogger, AIOperationType, AILogLevel } from './aiLogger';
import { aiMetricsCollector, SystemHealthMetrics, UserActivityMetrics } from './aiMetricsCollector';
import { aiErrorAggregator } from './aiErrorAggregator';
import { aiMonitoringDashboard } from './aiMonitoringDashboard';
import { aiAlertingSystem } from './aiAlertingSystem';

/**
 * Monitoring Event Types
 */
export enum MonitoringEventType {
  AI_REQUEST_START = 'ai_request_start',
  AI_REQUEST_COMPLETE = 'ai_request_complete',
  AI_ERROR_OCCURRED = 'ai_error_occurred',
  RATE_LIMIT_HIT = 'rate_limit_hit',
  SYSTEM_HEALTH_UPDATE = 'system_health_update',
  USER_ACTIVITY = 'user_activity'
}

/**
 * Monitoring Event interface
 */
export interface MonitoringEvent {
  type: MonitoringEventType;
  timestamp: Date;
  requestId?: string;
  userId?: string;
  operation?: AIOperationType;
  data: Record<string, any>;
}

/**
 * AI Request Context for tracking
 */
export interface AIRequestContext {
  requestId: string;
  userId?: string;
  operation: AIOperationType;
  startTime: Date;
  contextSize?: number;
  tokenCount?: number;
  toolCallCount?: number;
  retryCount?: number;
}

/**
 * Monitoring Configuration
 */
export interface MonitoringConfig {
  enabled: boolean;
  logLevel: AILogLevel;
  metricsCollection: {
    enabled: boolean;
    batchSize: number;
    flushInterval: number;
  };
  errorAggregation: {
    enabled: boolean;
    patternDetection: boolean;
    reportGeneration: boolean;
  };
  alerting: {
    enabled: boolean;
    realTimeAlerts: boolean;
    escalation: boolean;
  };
  dashboard: {
    enabled: boolean;
    realTimeUpdates: boolean;
    dataRetention: number; // hours
  };
}

/**
 * AI Monitoring Integration class - Central coordinator for all monitoring
 */
export class AIMonitoringIntegration {
  private static instance: AIMonitoringIntegration;
  private activeRequests: Map<string, AIRequestContext> = new Map();
  private eventQueue: MonitoringEvent[] = [];
  private config: MonitoringConfig;
  
  private readonly maxEventQueueSize = 1000;
  private readonly eventProcessingInterval = 5000; // 5 seconds
  private eventProcessor!: NodeJS.Timeout;
  private healthCheckInterval!: NodeJS.Timeout;

  private constructor() {
    this.config = this.getDefaultConfig();
    this.startEventProcessing();
    this.startHealthChecking();
  }

  /**
   * Singleton pattern for consistent monitoring integration
   */
  public static getInstance(): AIMonitoringIntegration {
    if (!AIMonitoringIntegration.instance) {
      AIMonitoringIntegration.instance = new AIMonitoringIntegration();
    }
    return AIMonitoringIntegration.instance;
  }

  /**
   * Start tracking an AI request
   */
  public startAIRequest(context: Omit<AIRequestContext, 'startTime'>): string {
    const requestContext: AIRequestContext = {
      ...context,
      startTime: new Date()
    };

    this.activeRequests.set(context.requestId, requestContext);

    // Queue monitoring event
    this.queueEvent({
      type: MonitoringEventType.AI_REQUEST_START,
      timestamp: requestContext.startTime,
      requestId: context.requestId,
      userId: context.userId,
      operation: context.operation,
      data: {
        contextSize: context.contextSize,
        tokenCount: context.tokenCount
      }
    });

    // Log request start
    aiLogger.logOperation({
      level: AILogLevel.DEBUG,
      operation: context.operation,
      message: 'AI request started',
      requestId: context.requestId,
      userId: context.userId,
      context: {
        contextSize: context.contextSize,
        tokenCount: context.tokenCount
      },
      tags: ['request-start']
    });

    return context.requestId;
  }

  /**
   * Complete tracking an AI request
   */
  public completeAIRequest(requestId: string, result: {
    success: boolean;
    error?: AIError;
    responseTokenCount?: number;
    toolCallCount?: number;
    retryCount?: number;
  }): void {
    const context = this.activeRequests.get(requestId);
    if (!context) {
      aiLogger.logOperation({
        level: AILogLevel.WARN,
        operation: AIOperationType.ERROR_HANDLING,
        message: 'Attempted to complete unknown AI request',
        requestId,
        tags: ['unknown-request']
      });
      return;
    }

    const endTime = new Date();
    const duration = endTime.getTime() - context.startTime.getTime();

    // Remove from active requests
    this.activeRequests.delete(requestId);

    // Queue completion event
    this.queueEvent({
      type: MonitoringEventType.AI_REQUEST_COMPLETE,
      timestamp: endTime,
      requestId,
      userId: context.userId,
      operation: context.operation,
      data: {
        success: result.success,
        duration,
        responseTokenCount: result.responseTokenCount,
        toolCallCount: result.toolCallCount,
        retryCount: result.retryCount,
        error: result.error
      }
    });

    // Record user activity metrics
    if (context.userId) {
      const userTier = this.getUserTier(context.userId);
      aiMetricsCollector.recordUserActivity({
        userId: context.userId,
        timestamp: endTime,
        operation: context.operation,
        duration,
        success: result.success,
        tokenCount: (context.tokenCount || 0) + (result.responseTokenCount || 0),
        contextSize: context.contextSize,
        tier: userTier
      });
    }

    // Process error if present
    if (result.error) {
      this.processAIError(result.error, {
        operation: context.operation,
        requestId,
        userId: context.userId,
        duration
      });
    }

    // Log request completion
    aiLogger.logOperation({
      level: result.success ? AILogLevel.INFO : AILogLevel.ERROR,
      operation: context.operation,
      message: `AI request ${result.success ? 'completed successfully' : 'failed'}`,
      requestId,
      userId: context.userId,
      duration,
      context: {
        success: result.success,
        responseTokenCount: result.responseTokenCount,
        toolCallCount: result.toolCallCount,
        retryCount: result.retryCount,
        error: result.error
      },
      tags: [result.success ? 'request-success' : 'request-failure']
    });
  }

  /**
   * Process an AI error through all monitoring systems
   */
  public processAIError(error: AIError, context?: {
    operation?: AIOperationType;
    requestId?: string;
    userId?: string;
    duration?: number;
  }): void {
    // Queue error event
    this.queueEvent({
      type: MonitoringEventType.AI_ERROR_OCCURRED,
      timestamp: error.timestamp,
      requestId: context?.requestId || error.requestId,
      userId: context?.userId || error.userId,
      operation: context?.operation,
      data: {
        errorType: error.type,
        errorCode: error.code,
        message: error.message,
        retryable: error.retryable,
        duration: context?.duration
      }
    });

    // Process through error aggregator
    if (this.config.errorAggregation.enabled) {
      aiErrorAggregator.processError(error, {
        operation: context?.operation,
        additionalContext: {
          duration: context?.duration,
          requestId: context?.requestId
        }
      });
    }

    // Process through alerting system
    if (this.config.alerting.enabled) {
      aiAlertingSystem.processAIError(error);
    }

    // Log the error processing
    aiLogger.logError(error, {
      operation: context?.operation,
      requestId: context?.requestId,
      userId: context?.userId,
      additionalContext: {
        duration: context?.duration,
        processedBy: 'monitoring-integration'
      }
    });
  }

  /**
   * Record rate limit event
   */
  public recordRateLimitEvent(event: {
    userId: string;
    operation: AIOperationType;
    allowed: boolean;
    remaining: number;
    resetTime: Date;
    requestId?: string;
  }): void {
    // Queue rate limit event
    this.queueEvent({
      type: MonitoringEventType.RATE_LIMIT_HIT,
      timestamp: new Date(),
      requestId: event.requestId,
      userId: event.userId,
      operation: event.operation,
      data: {
        allowed: event.allowed,
        remaining: event.remaining,
        resetTime: event.resetTime
      }
    });

    // Record in metrics collector
    const userTier = this.getUserTier(event.userId);
    aiMetricsCollector.recordRateLimitMetric({
      userId: event.userId,
      operation: event.operation,
      timestamp: new Date(),
      allowed: event.allowed,
      remaining: event.remaining,
      resetTime: event.resetTime,
      tier: userTier,
      requestId: event.requestId
    });

    // Log rate limit event
    aiLogger.logRateLimit(event);
  }

  /**
   * Update system health metrics
   */
  public updateSystemHealth(metrics: SystemHealthMetrics): void {
    // Queue system health event
    this.queueEvent({
      type: MonitoringEventType.SYSTEM_HEALTH_UPDATE,
      timestamp: metrics.timestamp,
      data: {
        activeUsers: metrics.activeUsers,
        totalRequests: metrics.totalRequests,
        successfulRequests: metrics.successfulRequests,
        failedRequests: metrics.failedRequests,
        averageResponseTime: metrics.averageResponseTime,
        errorRate: metrics.errorRate,
        rateLimitHits: metrics.rateLimitHits,
        systemLoad: metrics.systemLoad
      }
    });

    // Record in metrics collector
    aiMetricsCollector.recordSystemHealth(metrics);

    // Process through alerting system
    if (this.config.alerting.enabled) {
      aiAlertingSystem.processSystemHealth(metrics);
    }
  }

  /**
   * Get comprehensive monitoring status
   */
  public getMonitoringStatus(): {
    config: MonitoringConfig;
    activeRequests: number;
    eventQueueSize: number;
    systemHealth: SystemHealthMetrics | null;
    recentErrors: number;
    alertsSummary: any;
    dashboardStatus: any;
  } {
    const systemHealth = aiMetricsCollector.getCurrentSystemHealth();
    const errorRate = aiMetricsCollector.getErrorRate(60);
    const alertsStats = aiAlertingSystem.getAlertStatistics({
      start: new Date(Date.now() - 24 * 60 * 60 * 1000),
      end: new Date()
    });
    const dashboardData = aiMonitoringDashboard.getDashboardData();

    return {
      config: this.config,
      activeRequests: this.activeRequests.size,
      eventQueueSize: this.eventQueue.length,
      systemHealth,
      recentErrors: Math.round(errorRate),
      alertsSummary: {
        total: alertsStats.total,
        unresolved: alertsStats.total - alertsStats.resolved,
        critical: alertsStats.bySeverity.critical
      },
      dashboardStatus: {
        widgetCount: dashboardData.widgets.length,
        lastUpdate: dashboardData.realTimeMetrics.timestamp,
        serviceHealth: dashboardData.serviceHealth.length
      }
    };
  }

  /**
   * Update monitoring configuration
   */
  public updateConfig(newConfig: Partial<MonitoringConfig>): void {
    this.config = { ...this.config, ...newConfig };

    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.CONTEXT_PROCESSING,
      message: 'Monitoring configuration updated',
      context: {
        newConfig,
        previousConfig: this.config
      },
      tags: ['config-update']
    });
  }

  /**
   * Export monitoring data for external systems
   */
  public exportMonitoringData(format: 'json' | 'prometheus' = 'json', timeRange?: {
    start: Date;
    end: Date;
  }): string {
    const exportData = {
      timestamp: new Date(),
      timeRange: timeRange || {
        start: new Date(Date.now() - 24 * 60 * 60 * 1000),
        end: new Date()
      },
      metrics: aiMetricsCollector.getAggregatedMetrics(timeRange || {
        start: new Date(Date.now() - 24 * 60 * 60 * 1000),
        end: new Date()
      }),
      errors: aiErrorAggregator.getErrorPatterns(),
      alerts: aiAlertingSystem.getAlerts({ timeRange }),
      dashboard: aiMonitoringDashboard.getDashboardData(),
      systemStatus: this.getMonitoringStatus()
    };

    if (format === 'prometheus') {
      return this.formatPrometheusExport(exportData);
    }

    return JSON.stringify(exportData, null, 2);
  }

  /**
   * Generate monitoring health report
   */
  public generateHealthReport(): {
    overall: 'healthy' | 'warning' | 'critical';
    components: Array<{
      name: string;
      status: 'healthy' | 'warning' | 'critical';
      details: string;
    }>;
    recommendations: string[];
    summary: {
      errorRate: number;
      responseTime: number;
      uptime: number;
      activeAlerts: number;
    };
  } {
    const systemHealth = aiMetricsCollector.getCurrentSystemHealth();
    const errorRate = aiMetricsCollector.getErrorRate(60);
    const alertsStats = aiAlertingSystem.getAlertStatistics();
    const dashboardOverview = aiMonitoringDashboard.getSystemHealthOverview();

    const components = [
      {
        name: 'Error Rate',
        status: errorRate < 2 ? 'healthy' : errorRate < 5 ? 'warning' : 'critical' as 'healthy' | 'warning' | 'critical',
        details: `Current error rate: ${errorRate.toFixed(2)}%`
      },
      {
        name: 'Response Time',
        status: !systemHealth ? 'warning' : systemHealth.averageResponseTime < 5000 ? 'healthy' : systemHealth.averageResponseTime < 15000 ? 'warning' : 'critical' as 'healthy' | 'warning' | 'critical',
        details: `Average response time: ${systemHealth ? (systemHealth.averageResponseTime / 1000).toFixed(2) : 'N/A'} seconds`
      },
      {
        name: 'System Load',
        status: !systemHealth ? 'warning' : systemHealth.systemLoad < 0.7 ? 'healthy' : systemHealth.systemLoad < 0.9 ? 'warning' : 'critical' as 'healthy' | 'warning' | 'critical',
        details: `System load: ${systemHealth ? (systemHealth.systemLoad * 100).toFixed(1) : 'N/A'}%`
      },
      {
        name: 'Active Alerts',
        status: alertsStats.total - alertsStats.resolved === 0 ? 'healthy' : alertsStats.bySeverity.critical > 0 ? 'critical' : 'warning' as 'healthy' | 'warning' | 'critical',
        details: `${alertsStats.total - alertsStats.resolved} unresolved alerts (${alertsStats.bySeverity.critical} critical)`
      }
    ];

    const criticalComponents = components.filter(c => c.status === 'critical').length;
    const warningComponents = components.filter(c => c.status === 'warning').length;

    const overall: 'healthy' | 'warning' | 'critical' = 
      criticalComponents > 0 ? 'critical' : 
      warningComponents > 0 ? 'warning' : 'healthy';

    const recommendations: string[] = [];
    if (errorRate > 5) {
      recommendations.push('High error rate detected. Review error patterns and implement fixes.');
    }
    if (systemHealth && systemHealth.averageResponseTime > 10000) {
      recommendations.push('Response times are slow. Consider optimizing AI processing or scaling resources.');
    }
    if (systemHealth && systemHealth.systemLoad > 0.8) {
      recommendations.push('System load is high. Consider scaling infrastructure.');
    }
    if (alertsStats.bySeverity.critical > 0) {
      recommendations.push(`${alertsStats.bySeverity.critical} critical alerts require immediate attention.`);
    }

    return {
      overall,
      components,
      recommendations,
      summary: {
        errorRate,
        responseTime: systemHealth?.averageResponseTime || 0,
        uptime: dashboardOverview.uptime,
        activeAlerts: alertsStats.total - alertsStats.resolved
      }
    };
  }

  // Private helper methods

  private getDefaultConfig(): MonitoringConfig {
    return {
      enabled: true,
      logLevel: 'info' as AILogLevel,
      metricsCollection: {
        enabled: true,
        batchSize: 100,
        flushInterval: 30000
      },
      errorAggregation: {
        enabled: true,
        patternDetection: true,
        reportGeneration: true
      },
      alerting: {
        enabled: true,
        realTimeAlerts: true,
        escalation: true
      },
      dashboard: {
        enabled: true,
        realTimeUpdates: true,
        dataRetention: 24
      }
    };
  }

  private queueEvent(event: MonitoringEvent): void {
    this.eventQueue.push(event);

    // Trim queue if too large
    if (this.eventQueue.length > this.maxEventQueueSize) {
      this.eventQueue = this.eventQueue.slice(-this.maxEventQueueSize);
    }
  }

  private startEventProcessing(): void {
    this.eventProcessor = setInterval(() => {
      this.processEventQueue();
    }, this.eventProcessingInterval);
  }

  private startHealthChecking(): void {
    this.healthCheckInterval = setInterval(() => {
      this.performHealthCheck();
    }, 60000); // Every minute
  }

  private processEventQueue(): void {
    if (this.eventQueue.length === 0) return;

    const eventsToProcess = [...this.eventQueue];
    this.eventQueue = [];

    // Process events in batches
    const batchSize = this.config.metricsCollection.batchSize;
    for (let i = 0; i < eventsToProcess.length; i += batchSize) {
      const batch = eventsToProcess.slice(i, i + batchSize);
      this.processBatch(batch);
    }
  }

  private processBatch(events: MonitoringEvent[]): void {
    // Log batch processing
    aiLogger.logOperation({
      level: AILogLevel.DEBUG,
      operation: AIOperationType.CONTEXT_PROCESSING,
      message: 'Processing monitoring event batch',
      context: {
        batchSize: events.length,
        eventTypes: events.reduce((acc, event) => {
          acc[event.type] = (acc[event.type] || 0) + 1;
          return acc;
        }, {} as Record<string, number>)
      },
      tags: ['batch-processing']
    });

    // Additional batch processing logic would go here
    // For now, events are already processed when queued
  }

  private performHealthCheck(): void {
    const status = this.getMonitoringStatus();
    
    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.CONTEXT_PROCESSING,
      message: 'Monitoring system health check',
      context: {
        activeRequests: status.activeRequests,
        eventQueueSize: status.eventQueueSize,
        recentErrors: status.recentErrors,
        criticalAlerts: status.alertsSummary.critical
      },
      tags: ['health-check']
    });

    // Check for system issues
    if (status.activeRequests > 1000) {
      aiLogger.logOperation({
        level: AILogLevel.WARN,
        operation: AIOperationType.ERROR_HANDLING,
        message: 'High number of active AI requests detected',
        context: { activeRequests: status.activeRequests },
        tags: ['high-load-warning']
      });
    }

    if (status.eventQueueSize > this.maxEventQueueSize * 0.8) {
      aiLogger.logOperation({
        level: AILogLevel.WARN,
        operation: AIOperationType.ERROR_HANDLING,
        message: 'Monitoring event queue is nearly full',
        context: { eventQueueSize: status.eventQueueSize },
        tags: ['queue-warning']
      });
    }
  }

  private getUserTier(userId: string): 'free' | 'premium' | 'enterprise' {
    // Simplified user tier detection
    // In reality, this would query the user database
    return 'free';
  }

  private formatPrometheusExport(data: any): string {
    const lines: string[] = [];
    
    // Add basic metrics
    lines.push(`# HELP ai_monitoring_active_requests Number of active AI requests`);
    lines.push(`# TYPE ai_monitoring_active_requests gauge`);
    lines.push(`ai_monitoring_active_requests ${this.activeRequests.size}`);
    
    lines.push(`# HELP ai_monitoring_event_queue_size Size of monitoring event queue`);
    lines.push(`# TYPE ai_monitoring_event_queue_size gauge`);
    lines.push(`ai_monitoring_event_queue_size ${this.eventQueue.length}`);

    return lines.join('\n');
  }

  /**
   * Cleanup resources
   */
  public destroy(): void {
    if (this.eventProcessor) {
      clearInterval(this.eventProcessor);
    }
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
    }

    // Clear active requests
    this.activeRequests.clear();
    this.eventQueue = [];
  }
}

// Export singleton instance
export const aiMonitoringIntegration = AIMonitoringIntegration.getInstance();