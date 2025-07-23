/**
 * @file aiMetricsCollector.ts
 * AI Metrics Collection Service for rate limiting and error tracking
 * Implements requirements 4.1, 4.2, 4.3
 */

import { AIError, AIErrorType, AIErrorCode } from './aiErrorHandler';
import { aiLogger, AIOperationType, AILogLevel } from './aiLogger';

/**
 * Rate Limiting Metrics interface
 */
export interface RateLimitMetrics {
  userId: string;
  operation: AIOperationType;
  timestamp: Date;
  allowed: boolean;
  remaining: number;
  resetTime: Date;
  tier: 'free' | 'premium' | 'enterprise';
  requestId?: string;
}

/**
 * Error Rate Metrics interface
 */
export interface ErrorRateMetrics {
  errorType: AIErrorType;
  errorCode: AIErrorCode;
  timestamp: Date;
  userId?: string;
  operation: AIOperationType;
  retryable: boolean;
  resolved: boolean;
  resolutionTime?: number;
  requestId?: string;
}

/**
 * System Health Metrics interface
 */
export interface SystemHealthMetrics {
  timestamp: Date;
  activeUsers: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  averageResponseTime: number;
  errorRate: number;
  rateLimitHits: number;
  systemLoad: number;
}

/**
 * User Activity Metrics interface
 */
export interface UserActivityMetrics {
  userId: string;
  timestamp: Date;
  operation: AIOperationType;
  duration: number;
  success: boolean;
  tokenCount?: number;
  contextSize?: number;
  tier: 'free' | 'premium' | 'enterprise';
}

/**
 * Aggregated Metrics interface for reporting
 */
export interface AggregatedMetrics {
  timeRange: { start: Date; end: Date };
  totalOperations: number;
  successRate: number;
  errorRate: number;
  averageResponseTime: number;
  rateLimitHitRate: number;
  topErrors: Array<{ type: AIErrorType; count: number; percentage: number }>;
  userTierBreakdown: Record<string, number>;
  operationBreakdown: Record<string, number>;
  hourlyTrends: Array<{ hour: number; operations: number; errors: number }>;
}

/**
 * AI Metrics Collector class for comprehensive metrics tracking
 */
export class AIMetricsCollector {
  private static instance: AIMetricsCollector;
  private rateLimitMetrics: RateLimitMetrics[] = [];
  private errorMetrics: ErrorRateMetrics[] = [];
  private systemHealthHistory: SystemHealthMetrics[] = [];
  private userActivityMetrics: UserActivityMetrics[] = [];
  
  private readonly maxMetricsHistory = 10000;
  private readonly metricsRetentionHours = 24;
  private cleanupInterval!: NodeJS.Timeout;

  private constructor() {
    this.startCleanupProcess();
  }

  /**
   * Singleton pattern for consistent metrics collection
   */
  public static getInstance(): AIMetricsCollector {
    if (!AIMetricsCollector.instance) {
      AIMetricsCollector.instance = new AIMetricsCollector();
    }
    return AIMetricsCollector.instance;
  }

  /**
   * Record rate limiting metrics
   */
  public recordRateLimitMetric(metric: RateLimitMetrics): void {
    this.rateLimitMetrics.push(metric);
    this.trimMetricsArray(this.rateLimitMetrics);

    // Log the rate limit event
    aiLogger.logRateLimit({
      userId: metric.userId,
      operation: metric.operation,
      allowed: metric.allowed,
      remaining: metric.remaining,
      resetTime: metric.resetTime,
      requestId: metric.requestId
    });

    // Check for rate limit abuse patterns
    this.checkRateLimitPatterns(metric);
  }

  /**
   * Record error rate metrics
   */
  public recordErrorMetric(error: AIError, context?: {
    operation?: AIOperationType;
    resolved?: boolean;
    resolutionTime?: number;
  }): void {
    const metric: ErrorRateMetrics = {
      errorType: error.type,
      errorCode: error.code,
      timestamp: error.timestamp,
      userId: error.userId,
      operation: context?.operation || AIOperationType.ERROR_HANDLING,
      retryable: error.retryable,
      resolved: context?.resolved || false,
      resolutionTime: context?.resolutionTime,
      requestId: error.requestId
    };

    this.errorMetrics.push(metric);
    this.trimMetricsArray(this.errorMetrics);

    // Log the error metric
    aiLogger.logError(error, {
      operation: context?.operation,
      requestId: error.requestId,
      userId: error.userId,
      additionalContext: {
        resolved: context?.resolved,
        resolutionTime: context?.resolutionTime
      }
    });

    // Check for critical error patterns
    this.checkErrorPatterns(metric);
  }

  /**
   * Record user activity metrics
   */
  public recordUserActivity(metric: UserActivityMetrics): void {
    this.userActivityMetrics.push(metric);
    this.trimMetricsArray(this.userActivityMetrics);

    // Log performance metrics
    aiLogger.logPerformanceMetrics({
      requestId: `activity_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      operation: metric.operation,
      startTime: new Date(metric.timestamp.getTime() - metric.duration),
      endTime: metric.timestamp,
      duration: metric.duration,
      success: metric.success,
      tokenCount: metric.tokenCount,
      contextSize: metric.contextSize,
      userId: metric.userId
    });
  }

  /**
   * Record system health snapshot
   */
  public recordSystemHealth(metric: SystemHealthMetrics): void {
    this.systemHealthHistory.push(metric);
    this.trimMetricsArray(this.systemHealthHistory);

    // Log system health
    aiLogger.logOperation({
      level: this.getHealthLogLevel(metric),
      operation: AIOperationType.CONTEXT_PROCESSING,
      message: 'System health snapshot',
      context: {
        activeUsers: metric.activeUsers,
        totalRequests: metric.totalRequests,
        successRate: (metric.successfulRequests / metric.totalRequests) * 100,
        errorRate: metric.errorRate,
        averageResponseTime: metric.averageResponseTime,
        rateLimitHits: metric.rateLimitHits,
        systemLoad: metric.systemLoad
      },
      tags: [
        `health:${this.getHealthStatus(metric)}`,
        `load:${this.getLoadCategory(metric.systemLoad)}`
      ]
    });

    // Check for system health alerts
    this.checkSystemHealthAlerts(metric);
  }

  /**
   * Get aggregated metrics for a time range
   */
  public getAggregatedMetrics(timeRange: { start: Date; end: Date }): AggregatedMetrics {
    const filteredErrors = this.errorMetrics.filter(
      m => m.timestamp >= timeRange.start && m.timestamp <= timeRange.end
    );
    
    const filteredActivity = this.userActivityMetrics.filter(
      m => m.timestamp >= timeRange.start && m.timestamp <= timeRange.end
    );

    const filteredRateLimit = this.rateLimitMetrics.filter(
      m => m.timestamp >= timeRange.start && m.timestamp <= timeRange.end
    );

    const totalOperations = filteredActivity.length;
    const successfulOperations = filteredActivity.filter(m => m.success).length;
    const totalErrors = filteredErrors.length;
    const rateLimitHits = filteredRateLimit.filter(m => !m.allowed).length;

    // Calculate rates
    const successRate = totalOperations > 0 ? (successfulOperations / totalOperations) * 100 : 0;
    const errorRate = totalOperations > 0 ? (totalErrors / totalOperations) * 100 : 0;
    const rateLimitHitRate = filteredRateLimit.length > 0 ? (rateLimitHits / filteredRateLimit.length) * 100 : 0;

    // Calculate average response time
    const totalDuration = filteredActivity.reduce((sum, m) => sum + m.duration, 0);
    const averageResponseTime = totalOperations > 0 ? totalDuration / totalOperations : 0;

    // Get top errors
    const errorCounts = new Map<AIErrorType, number>();
    filteredErrors.forEach(error => {
      errorCounts.set(error.errorType, (errorCounts.get(error.errorType) || 0) + 1);
    });

    const topErrors = Array.from(errorCounts.entries())
      .map(([type, count]) => ({
        type,
        count,
        percentage: totalErrors > 0 ? (count / totalErrors) * 100 : 0
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    // Get user tier breakdown
    const tierCounts = new Map<string, number>();
    filteredActivity.forEach(activity => {
      tierCounts.set(activity.tier, (tierCounts.get(activity.tier) || 0) + 1);
    });
    const userTierBreakdown = Object.fromEntries(tierCounts);

    // Get operation breakdown
    const operationCounts = new Map<AIOperationType, number>();
    filteredActivity.forEach(activity => {
      operationCounts.set(activity.operation, (operationCounts.get(activity.operation) || 0) + 1);
    });
    const operationBreakdown = Object.fromEntries(operationCounts);

    // Get hourly trends
    const hourlyTrends = this.calculateHourlyTrends(filteredActivity, filteredErrors, timeRange);

    return {
      timeRange,
      totalOperations,
      successRate,
      errorRate,
      averageResponseTime,
      rateLimitHitRate,
      topErrors,
      userTierBreakdown,
      operationBreakdown,
      hourlyTrends
    };
  }

  /**
   * Get current system health status
   */
  public getCurrentSystemHealth(): SystemHealthMetrics | null {
    return this.systemHealthHistory.length > 0 
      ? this.systemHealthHistory[this.systemHealthHistory.length - 1]
      : null;
  }

  /**
   * Get error rate for specific time window
   */
  public getErrorRate(windowMinutes: number = 60): number {
    const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000);
    const recentErrors = this.errorMetrics.filter(m => m.timestamp >= cutoff);
    const recentActivity = this.userActivityMetrics.filter(m => m.timestamp >= cutoff);
    
    return recentActivity.length > 0 ? (recentErrors.length / recentActivity.length) * 100 : 0;
  }

  /**
   * Get rate limit hit rate for specific time window
   */
  public getRateLimitHitRate(windowMinutes: number = 60): number {
    const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000);
    const recentRateLimit = this.rateLimitMetrics.filter(m => m.timestamp >= cutoff);
    const rateLimitHits = recentRateLimit.filter(m => !m.allowed);
    
    return recentRateLimit.length > 0 ? (rateLimitHits.length / recentRateLimit.length) * 100 : 0;
  }

  /**
   * Export metrics for external monitoring systems
   */
  public exportMetrics(format: 'json' | 'prometheus' = 'json'): string {
    const metrics = this.getAggregatedMetrics({
      start: new Date(Date.now() - 24 * 60 * 60 * 1000), // Last 24 hours
      end: new Date()
    });

    if (format === 'prometheus') {
      return this.formatPrometheusMetrics(metrics);
    }

    return JSON.stringify(metrics, null, 2);
  }

  // Private helper methods

  private trimMetricsArray<T extends { timestamp: Date }>(array: T[]): void {
    // Remove old entries beyond retention period
    const cutoff = new Date(Date.now() - this.metricsRetentionHours * 60 * 60 * 1000);
    const validEntries = array.filter(entry => entry.timestamp >= cutoff);
    
    // Keep only recent entries if array is too large
    if (validEntries.length > this.maxMetricsHistory) {
      array.splice(0, array.length, ...validEntries.slice(-this.maxMetricsHistory));
    } else {
      array.splice(0, array.length, ...validEntries);
    }
  }

  private checkRateLimitPatterns(metric: RateLimitMetrics): void {
    // Check for suspicious rate limit patterns
    const recentMetrics = this.rateLimitMetrics
      .filter(m => m.userId === metric.userId && m.timestamp >= new Date(Date.now() - 5 * 60 * 1000))
      .slice(-10);

    const hitRate = recentMetrics.filter(m => !m.allowed).length / recentMetrics.length;

    if (hitRate > 0.8 && recentMetrics.length >= 5) {
      aiLogger.logCriticalAlert({
        type: 'rate_limit_abuse',
        message: `User ${metric.userId} hitting rate limits frequently`,
        severity: 'high',
        context: {
          userId: metric.userId,
          hitRate: hitRate * 100,
          recentAttempts: recentMetrics.length,
          tier: metric.tier
        }
      });
    }
  }

  private checkErrorPatterns(metric: ErrorRateMetrics): void {
    // Check for critical error patterns
    const recentErrors = this.errorMetrics
      .filter(m => m.errorType === metric.errorType && m.timestamp >= new Date(Date.now() - 10 * 60 * 1000))
      .slice(-20);

    if (recentErrors.length >= 10) {
      aiLogger.logCriticalAlert({
        type: 'error_spike',
        message: `High frequency of ${metric.errorType} errors detected`,
        severity: 'critical',
        context: {
          errorType: metric.errorType,
          errorCode: metric.errorCode,
          recentCount: recentErrors.length,
          affectedUsers: new Set(recentErrors.map(e => e.userId).filter(Boolean)).size
        }
      });
    }
  }

  private checkSystemHealthAlerts(metric: SystemHealthMetrics): void {
    // Check for system health issues
    if (metric.errorRate > 10) {
      aiLogger.logCriticalAlert({
        type: 'high_error_rate',
        message: `System error rate is ${metric.errorRate.toFixed(2)}%`,
        severity: 'critical',
        context: {
          errorRate: metric.errorRate,
          totalRequests: metric.totalRequests,
          failedRequests: metric.failedRequests
        }
      });
    }

    if (metric.averageResponseTime > 30000) { // 30 seconds
      aiLogger.logCriticalAlert({
        type: 'slow_response_time',
        message: `Average response time is ${(metric.averageResponseTime / 1000).toFixed(2)} seconds`,
        severity: 'high',
        context: {
          averageResponseTime: metric.averageResponseTime,
          systemLoad: metric.systemLoad
        }
      });
    }

    if (metric.systemLoad > 0.9) {
      aiLogger.logCriticalAlert({
        type: 'high_system_load',
        message: `System load is ${(metric.systemLoad * 100).toFixed(1)}%`,
        severity: 'critical',
        context: {
          systemLoad: metric.systemLoad,
          activeUsers: metric.activeUsers
        }
      });
    }
  }

  private getHealthLogLevel(metric: SystemHealthMetrics): AILogLevel {
    if (metric.errorRate > 10 || metric.systemLoad > 0.9) {
      return AILogLevel.ERROR;
    }
    if (metric.errorRate > 5 || metric.systemLoad > 0.7) {
      return AILogLevel.WARN;
    }
    return AILogLevel.INFO;
  }

  private getHealthStatus(metric: SystemHealthMetrics): string {
    if (metric.errorRate > 10 || metric.systemLoad > 0.9) return 'critical';
    if (metric.errorRate > 5 || metric.systemLoad > 0.7) return 'warning';
    return 'healthy';
  }

  private getLoadCategory(load: number): string {
    if (load > 0.9) return 'critical';
    if (load > 0.7) return 'high';
    if (load > 0.5) return 'medium';
    return 'low';
  }

  private calculateHourlyTrends(
    activity: UserActivityMetrics[],
    errors: ErrorRateMetrics[],
    timeRange: { start: Date; end: Date }
  ): Array<{ hour: number; operations: number; errors: number }> {
    const trends: Array<{ hour: number; operations: number; errors: number }> = [];
    
    const startHour = timeRange.start.getHours();
    const endHour = timeRange.end.getHours();
    const hoursToProcess = endHour >= startHour ? endHour - startHour + 1 : 24 - startHour + endHour + 1;

    for (let i = 0; i < hoursToProcess; i++) {
      const hour = (startHour + i) % 24;
      const hourActivity = activity.filter(a => a.timestamp.getHours() === hour);
      const hourErrors = errors.filter(e => e.timestamp.getHours() === hour);

      trends.push({
        hour,
        operations: hourActivity.length,
        errors: hourErrors.length
      });
    }

    return trends;
  }

  private formatPrometheusMetrics(metrics: AggregatedMetrics): string {
    const lines: string[] = [];
    
    // Basic metrics
    lines.push(`# HELP ai_operations_total Total number of AI operations`);
    lines.push(`# TYPE ai_operations_total counter`);
    lines.push(`ai_operations_total ${metrics.totalOperations}`);
    
    lines.push(`# HELP ai_success_rate Success rate percentage`);
    lines.push(`# TYPE ai_success_rate gauge`);
    lines.push(`ai_success_rate ${metrics.successRate}`);
    
    lines.push(`# HELP ai_error_rate Error rate percentage`);
    lines.push(`# TYPE ai_error_rate gauge`);
    lines.push(`ai_error_rate ${metrics.errorRate}`);
    
    lines.push(`# HELP ai_response_time_avg Average response time in milliseconds`);
    lines.push(`# TYPE ai_response_time_avg gauge`);
    lines.push(`ai_response_time_avg ${metrics.averageResponseTime}`);

    // Error breakdown
    lines.push(`# HELP ai_errors_by_type Number of errors by type`);
    lines.push(`# TYPE ai_errors_by_type counter`);
    metrics.topErrors.forEach(error => {
      lines.push(`ai_errors_by_type{type="${error.type}"} ${error.count}`);
    });

    return lines.join('\n');
  }

  private startCleanupProcess(): void {
    // Clean up old metrics every hour
    this.cleanupInterval = setInterval(() => {
      this.trimMetricsArray(this.rateLimitMetrics);
      this.trimMetricsArray(this.errorMetrics);
      this.trimMetricsArray(this.systemHealthHistory);
      this.trimMetricsArray(this.userActivityMetrics);
    }, 60 * 60 * 1000); // 1 hour
  }

  /**
   * Cleanup resources
   */
  public destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
    }
  }
}

// Export singleton instance
export const aiMetricsCollector = AIMetricsCollector.getInstance();