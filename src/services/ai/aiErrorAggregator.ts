/**
 * @file aiErrorAggregator.ts
 * AI Error Aggregation and Reporting Service
 * Implements requirements 4.1, 4.3, 4.4
 */

import { AIError, AIErrorType, AIErrorCode } from './aiErrorHandler';
import { aiLogger, AIOperationType, AILogLevel } from './aiLogger';
import { aiMetricsCollector } from './aiMetricsCollector';

/**
 * Error Pattern interface for detecting recurring issues
 */
export interface ErrorPattern {
  id: string;
  type: AIErrorType;
  code: AIErrorCode;
  frequency: number;
  firstOccurrence: Date;
  lastOccurrence: Date;
  affectedUsers: Set<string>;
  commonContext: Record<string, any>;
  severity: 'low' | 'medium' | 'high' | 'critical';
  resolved: boolean;
  resolutionNotes?: string;
}

/**
 * Error Report interface for comprehensive error analysis
 */
export interface ErrorReport {
  id: string;
  generatedAt: Date;
  timeRange: { start: Date; end: Date };
  summary: {
    totalErrors: number;
    uniqueErrors: number;
    affectedUsers: number;
    errorRate: number;
    topErrorTypes: Array<{ type: AIErrorType; count: number; percentage: number }>;
    criticalPatterns: number;
  };
  patterns: ErrorPattern[];
  recommendations: string[];
  trends: {
    hourlyErrorCounts: Array<{ hour: number; count: number }>;
    dailyErrorCounts: Array<{ date: string; count: number }>;
    errorTypeEvolution: Array<{ type: AIErrorType; trend: 'increasing' | 'decreasing' | 'stable' }>;
  };
  systemImpact: {
    performanceImpact: number; // percentage
    userExperienceScore: number; // 0-100
    serviceAvailability: number; // percentage
  };
}

/**
 * Alert Configuration interface
 */
export interface AlertConfig {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  conditions: {
    errorType?: AIErrorType;
    errorCode?: AIErrorCode;
    threshold: number;
    timeWindow: number; // minutes
    severity: 'low' | 'medium' | 'high' | 'critical';
  };
  actions: {
    logAlert: boolean;
    sendEmail: boolean;
    sendSlack: boolean;
    createTicket: boolean;
  };
  recipients: string[];
}

/**
 * AI Error Aggregator class for comprehensive error analysis and reporting
 */
export class AIErrorAggregator {
  private static instance: AIErrorAggregator;
  private errorPatterns: Map<string, ErrorPattern> = new Map();
  private errorReports: ErrorReport[] = [];
  private alertConfigs: Map<string, AlertConfig> = new Map();
  private alertHistory: Map<string, Date> = new Map();

  private readonly maxReportsHistory = 100;
  private readonly patternDetectionWindow = 60; // minutes
  private readonly reportGenerationInterval = 60 * 60 * 1000; // 1 hour
  private reportTimer!: NodeJS.Timeout;

  private constructor() {
    this.initializeDefaultAlerts();
    this.startReportGeneration();
  }

  /**
   * Singleton pattern for consistent error aggregation
   */
  public static getInstance(): AIErrorAggregator {
    if (!AIErrorAggregator.instance) {
      AIErrorAggregator.instance = new AIErrorAggregator();
    }
    return AIErrorAggregator.instance;
  }

  /**
   * Process and aggregate a new error
   */
  public processError(error: AIError, context?: {
    operation?: AIOperationType;
    additionalContext?: Record<string, any>;
  }): void {
    // Record the error in metrics
    aiMetricsCollector.recordErrorMetric(error, {
      operation: context?.operation
    });

    // Update or create error pattern
    this.updateErrorPattern(error, context);

    // Check for alert conditions
    this.checkAlertConditions(error);

    // Log the aggregated error processing
    aiLogger.logOperation({
      level: this.getErrorLogLevel(error),
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Error processed and aggregated',
      requestId: error.requestId,
      userId: error.userId,
      context: {
        errorType: error.type,
        errorCode: error.code,
        patternId: this.generatePatternId(error),
        ...context?.additionalContext
      },
      tags: [
        `error-aggregated:${error.type}`,
        `severity:${this.calculateErrorSeverity(error)}`
      ]
    });
  }

  /**
   * Generate comprehensive error report
   */
  public generateErrorReport(timeRange?: { start: Date; end: Date }): ErrorReport {
    const reportTimeRange = timeRange || {
      start: new Date(Date.now() - 24 * 60 * 60 * 1000), // Last 24 hours
      end: new Date()
    };

    const reportId = `report_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const generatedAt = new Date();

    // Get relevant patterns for the time range
    const relevantPatterns = Array.from(this.errorPatterns.values())
      .filter(pattern =>
        pattern.lastOccurrence >= reportTimeRange.start &&
        pattern.firstOccurrence <= reportTimeRange.end
      );

    // Calculate summary statistics
    const totalErrors = relevantPatterns.reduce((sum, pattern) => sum + pattern.frequency, 0);
    const uniqueErrors = relevantPatterns.length;
    const affectedUsersSet = new Set<string>();
    relevantPatterns.forEach(pattern => {
      pattern.affectedUsers.forEach(user => affectedUsersSet.add(user));
    });
    const affectedUsers = affectedUsersSet.size;

    // Get aggregated metrics for error rate calculation
    const aggregatedMetrics = aiMetricsCollector.getAggregatedMetrics(reportTimeRange);
    const errorRate = aggregatedMetrics.errorRate;

    // Calculate top error types
    const errorTypeCounts = new Map<AIErrorType, number>();
    relevantPatterns.forEach(pattern => {
      errorTypeCounts.set(pattern.type, (errorTypeCounts.get(pattern.type) || 0) + pattern.frequency);
    });

    const topErrorTypes = Array.from(errorTypeCounts.entries())
      .map(([type, count]) => ({
        type,
        count,
        percentage: totalErrors > 0 ? (count / totalErrors) * 100 : 0
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const criticalPatterns = relevantPatterns.filter(p => p.severity === 'critical').length;

    // Generate recommendations
    const recommendations = this.generateRecommendations(relevantPatterns, aggregatedMetrics);

    // Calculate trends
    const trends = this.calculateErrorTrends(relevantPatterns, reportTimeRange);

    // Calculate system impact
    const systemImpact = this.calculateSystemImpact(relevantPatterns, aggregatedMetrics);

    const report: ErrorReport = {
      id: reportId,
      generatedAt,
      timeRange: reportTimeRange,
      summary: {
        totalErrors,
        uniqueErrors,
        affectedUsers,
        errorRate,
        topErrorTypes,
        criticalPatterns
      },
      patterns: relevantPatterns.sort((a, b) => b.frequency - a.frequency),
      recommendations,
      trends,
      systemImpact
    };

    // Store the report
    this.errorReports.push(report);
    this.trimReportsHistory();

    // Log report generation
    aiLogger.logOperation({
      level: criticalPatterns > 0 ? AILogLevel.ERROR : AILogLevel.INFO,
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Error report generated',
      context: {
        reportId,
        totalErrors,
        uniqueErrors,
        affectedUsers,
        errorRate,
        criticalPatterns,
        timeRange: reportTimeRange
      },
      tags: [
        'report-generated',
        `critical-patterns:${criticalPatterns}`,
        `error-rate:${errorRate.toFixed(2)}`
      ]
    });

    return report;
  }

  /**
   * Get error patterns matching specific criteria
   */
  public getErrorPatterns(criteria?: {
    type?: AIErrorType;
    code?: AIErrorCode;
    severity?: 'low' | 'medium' | 'high' | 'critical';
    resolved?: boolean;
    minFrequency?: number;
  }): ErrorPattern[] {
    let patterns = Array.from(this.errorPatterns.values());

    if (criteria) {
      if (criteria.type) {
        patterns = patterns.filter(p => p.type === criteria.type);
      }
      if (criteria.code) {
        patterns = patterns.filter(p => p.code === criteria.code);
      }
      if (criteria.severity) {
        patterns = patterns.filter(p => p.severity === criteria.severity);
      }
      if (criteria.resolved !== undefined) {
        patterns = patterns.filter(p => p.resolved === criteria.resolved);
      }
      if (criteria.minFrequency) {
        patterns = patterns.filter(p => p.frequency >= criteria.minFrequency!);
      }
    }

    return patterns.sort((a, b) => b.frequency - a.frequency);
  }

  /**
   * Mark error pattern as resolved
   */
  public resolveErrorPattern(patternId: string, resolutionNotes?: string): boolean {
    const pattern = this.errorPatterns.get(patternId);
    if (!pattern) {
      return false;
    }

    pattern.resolved = true;
    pattern.resolutionNotes = resolutionNotes;

    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Error pattern resolved',
      context: {
        patternId,
        errorType: pattern.type,
        errorCode: pattern.code,
        frequency: pattern.frequency,
        resolutionNotes
      },
      tags: ['pattern-resolved']
    });

    return true;
  }

  /**
   * Configure alert rules
   */
  public configureAlert(config: AlertConfig): void {
    this.alertConfigs.set(config.id, config);

    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Alert configuration updated',
      context: {
        alertId: config.id,
        alertName: config.name,
        enabled: config.enabled,
        threshold: config.conditions.threshold,
        timeWindow: config.conditions.timeWindow
      },
      tags: ['alert-configured']
    });
  }

  /**
   * Get recent error reports
   */
  public getRecentReports(limit: number = 10): ErrorReport[] {
    return this.errorReports
      .sort((a, b) => b.generatedAt.getTime() - a.generatedAt.getTime())
      .slice(0, limit);
  }

  /**
   * Export error data for external analysis
   */
  public exportErrorData(format: 'json' | 'csv' = 'json'): string {
    const data = {
      patterns: Array.from(this.errorPatterns.values()),
      reports: this.errorReports,
      exportedAt: new Date()
    };

    if (format === 'csv') {
      return this.formatCSVExport(data);
    }

    return JSON.stringify(data, null, 2);
  }

  // Private helper methods

  private updateErrorPattern(error: AIError, context?: { operation?: AIOperationType; additionalContext?: Record<string, any> }): void {
    const patternId = this.generatePatternId(error);
    let pattern = this.errorPatterns.get(patternId);

    if (!pattern) {
      pattern = {
        id: patternId,
        type: error.type,
        code: error.code,
        frequency: 0,
        firstOccurrence: error.timestamp,
        lastOccurrence: error.timestamp,
        affectedUsers: new Set(),
        commonContext: {},
        severity: this.calculateErrorSeverity(error),
        resolved: false
      };
      this.errorPatterns.set(patternId, pattern);
    }

    // Update pattern data
    pattern.frequency++;
    pattern.lastOccurrence = error.timestamp;

    if (error.userId) {
      pattern.affectedUsers.add(error.userId);
    }

    // Update common context
    if (error.context) {
      Object.keys(error.context).forEach(key => {
        if (!pattern.commonContext[key]) {
          pattern.commonContext[key] = new Set();
        }
        pattern.commonContext[key].add(error.context![key]);
      });
    }

    // Recalculate severity based on frequency and affected users
    pattern.severity = this.calculatePatternSeverity(pattern);
  }

  private generatePatternId(error: AIError): string {
    return `${error.type}_${error.code}`;
  }

  private calculateErrorSeverity(error: AIError): 'low' | 'medium' | 'high' | 'critical' {
    switch (error.type) {
      case AIErrorType.RATE_LIMIT:
        return 'medium';
      case AIErrorType.CONTEXT_LIMIT:
        return 'low';
      case AIErrorType.SERVICE_OVERLOAD:
        return 'high';
      case AIErrorType.TOOL_ITERATIONS:
        return 'medium';
      case AIErrorType.NETWORK_ERROR:
        return 'high';
      case AIErrorType.AUTHENTICATION:
        return 'critical';
      default:
        return 'medium';
    }
  }

  private calculatePatternSeverity(pattern: ErrorPattern): 'low' | 'medium' | 'high' | 'critical' {
    const baseScore = this.getSeverityScore(this.calculateErrorSeverity({ type: pattern.type } as AIError));
    const frequencyMultiplier = Math.min(pattern.frequency / 10, 3); // Cap at 3x
    const userImpactMultiplier = Math.min(pattern.affectedUsers.size / 5, 2); // Cap at 2x

    const totalScore = baseScore * frequencyMultiplier * userImpactMultiplier;

    if (totalScore >= 8) return 'critical';
    if (totalScore >= 5) return 'high';
    if (totalScore >= 2) return 'medium';
    return 'low';
  }

  private getSeverityScore(severity: 'low' | 'medium' | 'high' | 'critical'): number {
    switch (severity) {
      case 'low': return 1;
      case 'medium': return 2;
      case 'high': return 3;
      case 'critical': return 4;
    }
  }

  private getErrorLogLevel(error: AIError): AILogLevel {
    const severity = this.calculateErrorSeverity(error);
    switch (severity) {
      case 'low': return AILogLevel.INFO;
      case 'medium': return AILogLevel.WARN;
      case 'high': return AILogLevel.ERROR;
      case 'critical': return AILogLevel.CRITICAL;
    }
  }

  private checkAlertConditions(error: AIError): void {
    this.alertConfigs.forEach((config, alertId) => {
      if (!config.enabled) return;

      // Check if error matches alert conditions
      const matches = this.errorMatchesAlertConditions(error, config.conditions);
      if (!matches) return;

      // Check if we should throttle this alert
      const lastAlert = this.alertHistory.get(alertId);
      const throttleWindow = 5 * 60 * 1000; // 5 minutes
      if (lastAlert && Date.now() - lastAlert.getTime() < throttleWindow) {
        return;
      }

      // Trigger alert
      this.triggerAlert(config, error);
      this.alertHistory.set(alertId, new Date());
    });
  }

  private errorMatchesAlertConditions(error: AIError, conditions: AlertConfig['conditions']): boolean {
    if (conditions.errorType && error.type !== conditions.errorType) {
      return false;
    }
    if (conditions.errorCode && error.code !== conditions.errorCode) {
      return false;
    }

    // Check frequency threshold within time window
    const windowStart = new Date(Date.now() - conditions.timeWindow * 60 * 1000);
    const patternId = this.generatePatternId(error);
    const pattern = this.errorPatterns.get(patternId);

    if (pattern) {
      const recentOccurrences = pattern.lastOccurrence >= windowStart ? pattern.frequency : 0;
      return recentOccurrences >= conditions.threshold;
    }

    return false;
  }

  private triggerAlert(config: AlertConfig, error: AIError): void {
    const alertMessage = `Alert: ${config.name} - ${error.message}`;

    if (config.actions.logAlert) {
      aiLogger.logCriticalAlert({
        type: config.id,
        message: alertMessage,
        severity: config.conditions.severity === 'critical' ? 'critical' : 'high',
        context: {
          alertConfig: config.name,
          errorType: error.type,
          errorCode: error.code,
          threshold: config.conditions.threshold,
          timeWindow: config.conditions.timeWindow
        }
      });
    }

    // Additional alert actions would be implemented here
    // (email, Slack, ticket creation, etc.)
  }

  private generateRecommendations(patterns: ErrorPattern[], metrics: any): string[] {
    const recommendations: string[] = [];

    // Rate limiting recommendations
    const rateLimitPatterns = patterns.filter(p => p.type === AIErrorType.RATE_LIMIT);
    if (rateLimitPatterns.length > 0) {
      const totalRateLimitErrors = rateLimitPatterns.reduce((sum, p) => sum + p.frequency, 0);
      if (totalRateLimitErrors > 100) {
        recommendations.push('Consider increasing rate limits or implementing user tier upgrades to reduce rate limiting errors');
      }
    }

    // Context limit recommendations
    const contextPatterns = patterns.filter(p => p.type === AIErrorType.CONTEXT_LIMIT);
    if (contextPatterns.length > 0) {
      recommendations.push('Implement context size warnings and automatic context trimming to prevent context limit errors');
    }

    // Service overload recommendations
    const overloadPatterns = patterns.filter(p => p.type === AIErrorType.SERVICE_OVERLOAD);
    if (overloadPatterns.length > 0) {
      recommendations.push('Consider implementing circuit breakers and request queuing to handle service overload');
    }

    // High error rate recommendations
    if (metrics.errorRate > 5) {
      recommendations.push('Error rate is above 5%. Investigate root causes and implement additional error prevention measures');
    }

    // Critical patterns recommendations
    const criticalPatterns = patterns.filter(p => p.severity === 'critical');
    if (criticalPatterns.length > 0) {
      recommendations.push(`${criticalPatterns.length} critical error patterns detected. Immediate attention required`);
    }

    return recommendations;
  }

  private calculateErrorTrends(patterns: ErrorPattern[], timeRange: { start: Date; end: Date }): ErrorReport['trends'] {
    // Calculate hourly error counts
    const hourlyErrorCounts: Array<{ hour: number; count: number }> = [];
    for (let hour = 0; hour < 24; hour++) {
      const count = patterns.reduce((sum, pattern) => {
        return sum + (pattern.lastOccurrence.getHours() === hour ? pattern.frequency : 0);
      }, 0);
      hourlyErrorCounts.push({ hour, count });
    }

    // Calculate daily error counts (simplified for last 7 days)
    const dailyErrorCounts: Array<{ date: string; count: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const dateStr = date.toISOString().split('T')[0];
      const count = patterns.reduce((sum, pattern) => {
        const patternDate = pattern.lastOccurrence.toISOString().split('T')[0];
        return sum + (patternDate === dateStr ? pattern.frequency : 0);
      }, 0);
      dailyErrorCounts.push({ date: dateStr, count });
    }

    // Calculate error type evolution (simplified)
    const errorTypeEvolution: Array<{ type: AIErrorType; trend: 'increasing' | 'decreasing' | 'stable' }> = [];
    const errorTypes = Array.from(new Set(patterns.map(p => p.type)));

    errorTypes.forEach(type => {
      const typePatterns = patterns.filter(p => p.type === type);
      const totalFrequency = typePatterns.reduce((sum, p) => sum + p.frequency, 0);

      // Simplified trend calculation - in reality, this would compare with historical data
      let trend: 'increasing' | 'decreasing' | 'stable' = 'stable';
      if (totalFrequency > 50) trend = 'increasing';
      else if (totalFrequency < 10) trend = 'decreasing';

      errorTypeEvolution.push({ type, trend });
    });

    return {
      hourlyErrorCounts,
      dailyErrorCounts,
      errorTypeEvolution
    };
  }

  private calculateSystemImpact(patterns: ErrorPattern[], metrics: any): ErrorReport['systemImpact'] {
    const totalErrors = patterns.reduce((sum, p) => sum + p.frequency, 0);
    const criticalErrors = patterns.filter(p => p.severity === 'critical').reduce((sum, p) => sum + p.frequency, 0);

    // Calculate performance impact (0-100%)
    const performanceImpact = Math.min((totalErrors / 1000) * 100, 100);

    // Calculate user experience score (0-100, higher is better)
    const userExperienceScore = Math.max(100 - (metrics.errorRate * 2) - (criticalErrors / 10), 0);

    // Calculate service availability (0-100%)
    const serviceAvailability = Math.max(100 - (criticalErrors / 100) * 10, 0);

    return {
      performanceImpact,
      userExperienceScore,
      serviceAvailability
    };
  }

  private formatCSVExport(data: any): string {
    // Simplified CSV export for patterns
    const headers = ['Pattern ID', 'Error Type', 'Error Code', 'Frequency', 'Affected Users', 'Severity', 'First Occurrence', 'Last Occurrence', 'Resolved'];
    const rows = data.patterns.map((pattern: ErrorPattern) => [
      pattern.id,
      pattern.type,
      pattern.code,
      pattern.frequency,
      pattern.affectedUsers.size,
      pattern.severity,
      pattern.firstOccurrence.toISOString(),
      pattern.lastOccurrence.toISOString(),
      pattern.resolved
    ]);

    return [headers, ...rows].map(row => row.join(',')).join('\n');
  }

  private initializeDefaultAlerts(): void {
    // High error rate alert
    this.configureAlert({
      id: 'high_error_rate',
      name: 'High Error Rate',
      description: 'Alert when error rate exceeds threshold',
      enabled: true,
      conditions: {
        threshold: 10,
        timeWindow: 15,
        severity: 'high'
      },
      actions: {
        logAlert: true,
        sendEmail: false,
        sendSlack: false,
        createTicket: false
      },
      recipients: []
    });

    // Critical error pattern alert
    this.configureAlert({
      id: 'critical_error_pattern',
      name: 'Critical Error Pattern',
      description: 'Alert when critical errors occur frequently',
      enabled: true,
      conditions: {
        threshold: 5,
        timeWindow: 10,
        severity: 'critical'
      },
      actions: {
        logAlert: true,
        sendEmail: false,
        sendSlack: false,
        createTicket: false
      },
      recipients: []
    });
  }

  private startReportGeneration(): void {
    this.reportTimer = setInterval(() => {
      this.generateErrorReport();
    }, this.reportGenerationInterval);
  }

  private trimReportsHistory(): void {
    if (this.errorReports.length > this.maxReportsHistory) {
      this.errorReports = this.errorReports
        .sort((a, b) => b.generatedAt.getTime() - a.generatedAt.getTime())
        .slice(0, this.maxReportsHistory);
    }
  }

  /**
   * Cleanup resources
   */
  public destroy(): void {
    if (this.reportTimer) {
      clearInterval(this.reportTimer);
    }
  }
}

// Export singleton instance
export const aiErrorAggregator = AIErrorAggregator.getInstance();