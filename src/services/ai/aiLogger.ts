/**
 * @file aiLogger.ts
 * Enhanced AI Logging Service with structured logging and context information
 * Implements requirements 4.1, 4.2, 4.3, 4.4
 */

import winston from 'winston';
import path from 'path';
import { AIError, AIErrorType, AIErrorCode } from './aiErrorHandler';
import environment from '../../config/environment';

/**
 * AI Operation Types for logging
 */
export enum AIOperationType {
  CHAT_MESSAGE = 'chat_message',
  TOOL_CALL = 'tool_call',
  THINKING_REQUEST = 'thinking_request',
  CONTEXT_PROCESSING = 'context_processing',
  RATE_LIMIT_CHECK = 'rate_limit_check',
  ERROR_HANDLING = 'error_handling'
}

/**
 * AI Log Level for categorizing log importance
 */
export enum AILogLevel {
  DEBUG = 'debug',
  INFO = 'info',
  WARN = 'warn',
  ERROR = 'error',
  CRITICAL = 'critical'
}

/**
 * Structured AI Log Entry interface
 */
export interface AILogEntry {
  timestamp: Date;
  level: AILogLevel;
  operation: AIOperationType;
  message: string;
  requestId?: string;
  userId?: string;
  chatId?: string;
  messageId?: string;
  duration?: number;
  context?: Record<string, any>;
  error?: AIError;
  metrics?: Record<string, number>;
  tags?: string[];
}

/**
 * AI Performance Metrics interface
 */
export interface AIPerformanceMetrics {
  requestId: string;
  operation: AIOperationType;
  startTime: Date;
  endTime: Date;
  duration: number;
  success: boolean;
  tokenCount?: number;
  contextSize?: number;
  toolCallCount?: number;
  retryCount?: number;
  userId?: string;
  errorType?: AIErrorType;
}

/**
 * Enhanced AI Logger class with structured logging and metrics collection
 */
export class AILogger {
  private static instance: AILogger;
  private logger!: winston.Logger;
  private metricsBuffer: AIPerformanceMetrics[] = [];
  private readonly maxBufferSize = 1000;
  private readonly flushInterval = 30000; // 30 seconds

  private constructor() {
    this.initializeLogger();
    this.startMetricsFlush();
  }

  /**
   * Singleton pattern for consistent logging across the application
   */
  public static getInstance(): AILogger {
    if (!AILogger.instance) {
      AILogger.instance = new AILogger();
    }
    return AILogger.instance;
  }

  /**
   * Initialize Winston logger with AI-specific configuration
   */
  private initializeLogger(): void {
    const logDir = path.join(__dirname, '../../../logs');
    
    this.logger = winston.createLogger({
      level: environment.NODE_ENV === 'production' ? 'info' : 'debug',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.errors({ stack: true }),
        winston.format.json(),
        winston.format.printf((info) => {
          // Add AI-specific formatting
          const aiInfo = {
            ...info,
            service: 'quirio-ai',
            environment: environment.NODE_ENV,
            version: process.env.npm_package_version || '1.0.0'
          };
          return JSON.stringify(aiInfo);
        })
      ),
      defaultMeta: { 
        service: 'quirio-ai',
        component: 'ai-operations'
      },
      transports: [
        // AI-specific error log
        new winston.transports.File({
          filename: path.join(logDir, 'ai-errors.log'),
          level: 'error',
          maxsize: 10485760, // 10MB
          maxFiles: 5,
          tailable: true
        }),
        
        // AI operations log
        new winston.transports.File({
          filename: path.join(logDir, 'ai-operations.log'),
          maxsize: 10485760, // 10MB
          maxFiles: 10,
          tailable: true
        }),
        
        // AI metrics log
        new winston.transports.File({
          filename: path.join(logDir, 'ai-metrics.log'),
          level: 'info',
          maxsize: 5242880, // 5MB
          maxFiles: 5,
          tailable: true
        })
      ]
    });

    // Add console transport for non-production environments
    if (environment.NODE_ENV !== 'production') {
      this.logger.add(
        new winston.transports.Console({
          format: winston.format.combine(
            winston.format.colorize(),
            winston.format.simple(),
            winston.format.printf((info) => {
              const { timestamp, level, message, operation, requestId, userId, duration } = info;
              let logMessage = `${timestamp} [${level}] ${operation || 'AI'}: ${message}`;
              
              if (requestId) logMessage += ` | RequestID: ${requestId}`;
              if (userId) logMessage += ` | UserID: ${userId}`;
              if (duration) logMessage += ` | Duration: ${duration}ms`;
              
              return logMessage;
            })
          )
        })
      );
    }
  }

  /**
   * Log AI operation with structured context
   */
  public logOperation(entry: Partial<AILogEntry>): void {
    const logEntry: AILogEntry = {
      timestamp: new Date(),
      level: entry.level || AILogLevel.INFO,
      operation: entry.operation || AIOperationType.CHAT_MESSAGE,
      message: entry.message || 'AI operation',
      ...entry
    };

    // Add structured tags for better searchability
    const tags = [
      `operation:${logEntry.operation}`,
      `level:${logEntry.level}`,
      ...(logEntry.tags || [])
    ];

    if (logEntry.userId) tags.push(`user:${logEntry.userId}`);
    if (logEntry.error) tags.push(`error:${logEntry.error.type}`);

    const logData = {
      ...logEntry,
      tags,
      component: 'ai-operations'
    };

    // Log at appropriate level
    switch (logEntry.level) {
      case AILogLevel.DEBUG:
        this.logger.debug(logEntry.message, logData);
        break;
      case AILogLevel.INFO:
        this.logger.info(logEntry.message, logData);
        break;
      case AILogLevel.WARN:
        this.logger.warn(logEntry.message, logData);
        break;
      case AILogLevel.ERROR:
        this.logger.error(logEntry.message, logData);
        break;
      case AILogLevel.CRITICAL:
        this.logger.error(logEntry.message, { ...logData, critical: true });
        break;
    }
  }

  /**
   * Log AI error with comprehensive context
   */
  public logError(error: AIError, context?: {
    operation?: AIOperationType;
    requestId?: string;
    userId?: string;
    chatId?: string;
    messageId?: string;
    additionalContext?: Record<string, any>;
  }): void {
    this.logOperation({
      level: AILogLevel.ERROR,
      operation: context?.operation || AIOperationType.ERROR_HANDLING,
      message: `AI Error: ${error.message}`,
      requestId: context?.requestId || error.requestId,
      userId: context?.userId || error.userId,
      chatId: context?.chatId,
      messageId: context?.messageId,
      error,
      context: {
        errorType: error.type,
        errorCode: error.code,
        retryable: error.retryable,
        retryAfter: error.retryAfter,
        ...context?.additionalContext
      },
      tags: [
        `error-type:${error.type}`,
        `error-code:${error.code}`,
        `retryable:${error.retryable}`
      ]
    });
  }

  /**
   * Log performance metrics for AI operations
   */
  public logPerformanceMetrics(metrics: AIPerformanceMetrics): void {
    // Add to buffer for batch processing
    this.metricsBuffer.push(metrics);

    // Flush if buffer is full
    if (this.metricsBuffer.length >= this.maxBufferSize) {
      this.flushMetrics();
    }

    // Log individual metric for immediate visibility
    this.logOperation({
      level: AILogLevel.INFO,
      operation: metrics.operation,
      message: `AI operation completed`,
      requestId: metrics.requestId,
      userId: metrics.userId,
      duration: metrics.duration,
      metrics: {
        duration: metrics.duration,
        tokenCount: metrics.tokenCount || 0,
        contextSize: metrics.contextSize || 0,
        toolCallCount: metrics.toolCallCount || 0,
        retryCount: metrics.retryCount || 0
      },
      context: {
        success: metrics.success,
        errorType: metrics.errorType
      },
      tags: [
        `success:${metrics.success}`,
        `duration-range:${this.getDurationRange(metrics.duration)}`
      ]
    });
  }

  /**
   * Log rate limiting events
   */
  public logRateLimit(event: {
    userId: string;
    operation: AIOperationType;
    allowed: boolean;
    remaining: number;
    resetTime: Date;
    requestId?: string;
  }): void {
    this.logOperation({
      level: event.allowed ? AILogLevel.INFO : AILogLevel.WARN,
      operation: AIOperationType.RATE_LIMIT_CHECK,
      message: event.allowed ? 'Rate limit check passed' : 'Rate limit exceeded',
      requestId: event.requestId,
      userId: event.userId,
      context: {
        operation: event.operation,
        allowed: event.allowed,
        remaining: event.remaining,
        resetTime: event.resetTime
      },
      tags: [
        `rate-limit:${event.allowed ? 'allowed' : 'exceeded'}`,
        `remaining:${event.remaining}`
      ]
    });
  }

  /**
   * Log critical alerts that require immediate attention
   */
  public logCriticalAlert(alert: {
    type: string;
    message: string;
    severity: 'high' | 'critical';
    context?: Record<string, any>;
    affectedUsers?: string[];
    requestId?: string;
  }): void {
    this.logOperation({
      level: AILogLevel.CRITICAL,
      operation: AIOperationType.ERROR_HANDLING,
      message: `CRITICAL ALERT: ${alert.message}`,
      requestId: alert.requestId,
      context: {
        alertType: alert.type,
        severity: alert.severity,
        affectedUserCount: alert.affectedUsers?.length || 0,
        ...alert.context
      },
      tags: [
        `alert:${alert.type}`,
        `severity:${alert.severity}`,
        'requires-attention'
      ]
    });

    // Also log to console for immediate visibility
    console.error(`🚨 CRITICAL AI ALERT: ${alert.message}`, {
      type: alert.type,
      severity: alert.severity,
      context: alert.context,
      timestamp: new Date().toISOString()
    });
  }

  /**
   * Create a performance timer for measuring operation duration
   */
  public createPerformanceTimer(operation: AIOperationType, context?: {
    requestId?: string;
    userId?: string;
  }): {
    end: (success: boolean, additionalMetrics?: Partial<AIPerformanceMetrics>) => void;
  } {
    const startTime = new Date();
    const requestId = context?.requestId || this.generateRequestId();

    return {
      end: (success: boolean, additionalMetrics?: Partial<AIPerformanceMetrics>) => {
        const endTime = new Date();
        const duration = endTime.getTime() - startTime.getTime();

        const metrics: AIPerformanceMetrics = {
          requestId,
          operation,
          startTime,
          endTime,
          duration,
          success,
          userId: context?.userId,
          ...additionalMetrics
        };

        this.logPerformanceMetrics(metrics);
      }
    };
  }

  /**
   * Get aggregated error statistics
   */
  public getErrorStats(timeRange: { start: Date; end: Date }): Promise<{
    totalErrors: number;
    errorsByType: Record<AIErrorType, number>;
    errorsByCode: Record<AIErrorCode, number>;
    topErrorMessages: Array<{ message: string; count: number }>;
    affectedUsers: number;
  }> {
    // This would typically query a database or log aggregation service
    // For now, return a placeholder structure
    return Promise.resolve({
      totalErrors: 0,
      errorsByType: {} as Record<AIErrorType, number>,
      errorsByCode: {} as Record<AIErrorCode, number>,
      topErrorMessages: [],
      affectedUsers: 0
    });
  }

  /**
   * Flush metrics buffer to persistent storage
   */
  private flushMetrics(): void {
    if (this.metricsBuffer.length === 0) return;

    const metricsToFlush = [...this.metricsBuffer];
    this.metricsBuffer = [];

    // Log aggregated metrics
    this.logger.info('AI Metrics Batch', {
      component: 'ai-metrics',
      batchSize: metricsToFlush.length,
      timestamp: new Date(),
      metrics: metricsToFlush
    });

    // Here you would typically send to a metrics service like Prometheus, DataDog, etc.
    this.sendToMetricsService(metricsToFlush);
  }

  /**
   * Start periodic metrics flushing
   */
  private startMetricsFlush(): void {
    setInterval(() => {
      this.flushMetrics();
    }, this.flushInterval);
  }

  /**
   * Send metrics to external monitoring service
   */
  private sendToMetricsService(metrics: AIPerformanceMetrics[]): void {
    // Placeholder for integration with monitoring services
    // This would send metrics to Prometheus, DataDog, CloudWatch, etc.
    
    // For now, just log the metrics summary
    const summary = this.aggregateMetrics(metrics);
    this.logger.info('Metrics Summary', {
      component: 'ai-metrics-summary',
      timestamp: new Date(),
      summary
    });
  }

  /**
   * Aggregate metrics for summary reporting
   */
  private aggregateMetrics(metrics: AIPerformanceMetrics[]): {
    totalOperations: number;
    successRate: number;
    averageDuration: number;
    operationCounts: Record<AIOperationType, number>;
    errorCounts: Record<AIErrorType, number>;
  } {
    const total = metrics.length;
    const successful = metrics.filter(m => m.success).length;
    const totalDuration = metrics.reduce((sum, m) => sum + m.duration, 0);

    const operationCounts: Record<AIOperationType, number> = {} as Record<AIOperationType, number>;
    const errorCounts: Record<AIErrorType, number> = {} as Record<AIErrorType, number>;

    metrics.forEach(metric => {
      operationCounts[metric.operation] = (operationCounts[metric.operation] || 0) + 1;
      
      if (!metric.success && metric.errorType) {
        errorCounts[metric.errorType] = (errorCounts[metric.errorType] || 0) + 1;
      }
    });

    return {
      totalOperations: total,
      successRate: total > 0 ? (successful / total) * 100 : 0,
      averageDuration: total > 0 ? totalDuration / total : 0,
      operationCounts,
      errorCounts
    };
  }

  /**
   * Get duration range category for metrics
   */
  private getDurationRange(duration: number): string {
    if (duration < 1000) return 'fast';
    if (duration < 5000) return 'normal';
    if (duration < 15000) return 'slow';
    return 'very-slow';
  }

  /**
   * Generate unique request ID
   */
  private generateRequestId(): string {
    return `ai_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }
}

// Export singleton instance
export const aiLogger = AILogger.getInstance();