/**
 * @file aiAlertingSystem.ts
 * AI Alerting System for critical error patterns and system health
 * Implements requirements 4.4
 */

import { AIError, AIErrorType, AIErrorCode } from './aiErrorHandler';
import { aiLogger, AIOperationType, AILogLevel } from './aiLogger';
import { aiMetricsCollector, SystemHealthMetrics } from './aiMetricsCollector';
import { aiErrorAggregator, ErrorPattern } from './aiErrorAggregator';

/**
 * Alert Severity levels
 */
export enum AlertSeverity {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  CRITICAL = 'critical'
}

/**
 * Alert Types
 */
export enum AlertType {
  ERROR_SPIKE = 'error_spike',
  HIGH_ERROR_RATE = 'high_error_rate',
  SERVICE_DOWN = 'service_down',
  PERFORMANCE_DEGRADATION = 'performance_degradation',
  RATE_LIMIT_ABUSE = 'rate_limit_abuse',
  SYSTEM_OVERLOAD = 'system_overload',
  AUTHENTICATION_FAILURES = 'authentication_failures',
  CRITICAL_ERROR_PATTERN = 'critical_error_pattern'
}

/**
 * Alert interface
 */
export interface Alert {
  id: string;
  type: AlertType;
  severity: AlertSeverity;
  title: string;
  message: string;
  timestamp: Date;
  source: string;
  context: Record<string, any>;
  acknowledged: boolean;
  acknowledgedBy?: string;
  acknowledgedAt?: Date;
  resolved: boolean;
  resolvedBy?: string;
  resolvedAt?: Date;
  resolutionNotes?: string;
  escalated: boolean;
  escalationLevel: number;
  notificationsSent: string[];
}

/**
 * Alert Rule interface
 */
export interface AlertRule {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  type: AlertType;
  severity: AlertSeverity;
  conditions: {
    metric: string;
    operator: 'gt' | 'lt' | 'eq' | 'gte' | 'lte';
    threshold: number;
    timeWindow: number; // minutes
    evaluationInterval: number; // seconds
  };
  actions: {
    log: boolean;
    email: boolean;
    slack: boolean;
    webhook: boolean;
    escalate: boolean;
  };
  recipients: {
    emails: string[];
    slackChannels: string[];
    webhookUrls: string[];
  };
  escalation: {
    enabled: boolean;
    levels: Array<{
      level: number;
      delayMinutes: number;
      recipients: string[];
      actions: string[];
    }>;
  };
  suppressionRules: {
    enabled: boolean;
    suppressionWindow: number; // minutes
    maxAlertsPerWindow: number;
  };
}

/**
 * Notification Channel interface
 */
export interface NotificationChannel {
  id: string;
  type: 'email' | 'slack' | 'webhook' | 'sms';
  name: string;
  enabled: boolean;
  config: Record<string, any>;
  rateLimits: {
    maxPerHour: number;
    maxPerDay: number;
  };
}

/**
 * AI Alerting System class
 */
export class AIAlertingSystem {
  private static instance: AIAlertingSystem;
  private alerts: Map<string, Alert> = new Map();
  private alertRules: Map<string, AlertRule> = new Map();
  private notificationChannels: Map<string, NotificationChannel> = new Map();
  private suppressionCache: Map<string, Date[]> = new Map();
  private escalationTimers: Map<string, NodeJS.Timeout> = new Map();

  private readonly maxAlertsHistory = 10000;
  private readonly evaluationInterval = 30000; // 30 seconds
  private evaluationTimer!: NodeJS.Timeout;

  private constructor() {
    this.initializeDefaultRules();
    this.initializeNotificationChannels();
    this.startAlertEvaluation();
  }

  /**
   * Singleton pattern for consistent alerting
   */
  public static getInstance(): AIAlertingSystem {
    if (!AIAlertingSystem.instance) {
      AIAlertingSystem.instance = new AIAlertingSystem();
    }
    return AIAlertingSystem.instance;
  }

  /**
   * Create a new alert
   */
  public createAlert(alertData: {
    type: AlertType;
    severity: AlertSeverity;
    title: string;
    message: string;
    source: string;
    context?: Record<string, any>;
  }): Alert {
    const alert: Alert = {
      id: this.generateAlertId(),
      type: alertData.type,
      severity: alertData.severity,
      title: alertData.title,
      message: alertData.message,
      timestamp: new Date(),
      source: alertData.source,
      context: alertData.context || {},
      acknowledged: false,
      resolved: false,
      escalated: false,
      escalationLevel: 0,
      notificationsSent: []
    };

    // Check suppression rules
    if (this.isAlertSuppressed(alert)) {
      aiLogger.logOperation({
        level: AILogLevel.INFO,
        operation: AIOperationType.ERROR_HANDLING,
        message: 'Alert suppressed due to suppression rules',
        context: {
          alertId: alert.id,
          alertType: alert.type,
          suppressionReason: 'rate_limit'
        },
        tags: ['alert-suppressed']
      });
      return alert;
    }

    // Store the alert
    this.alerts.set(alert.id, alert);
    this.trimAlertsHistory();

    // Log the alert creation
    aiLogger.logCriticalAlert({
      type: alert.type,
      message: alert.message,
      severity: alert.severity === AlertSeverity.CRITICAL ? 'critical' : 'high',
      context: {
        alertId: alert.id,
        source: alert.source,
        ...alert.context
      }
    });

    // Send notifications
    this.sendNotifications(alert);

    // Set up escalation if needed
    this.setupEscalation(alert);

    return alert;
  }

  /**
   * Acknowledge an alert
   */
  public acknowledgeAlert(alertId: string, acknowledgedBy: string): boolean {
    const alert = this.alerts.get(alertId);
    if (!alert || alert.acknowledged) {
      return false;
    }

    alert.acknowledged = true;
    alert.acknowledgedBy = acknowledgedBy;
    alert.acknowledgedAt = new Date();

    // Cancel escalation
    this.cancelEscalation(alertId);

    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Alert acknowledged',
      context: {
        alertId,
        acknowledgedBy,
        alertType: alert.type,
        severity: alert.severity
      },
      tags: ['alert-acknowledged']
    });

    return true;
  }

  /**
   * Resolve an alert
   */
  public resolveAlert(alertId: string, resolvedBy: string, resolutionNotes?: string): boolean {
    const alert = this.alerts.get(alertId);
    if (!alert || alert.resolved) {
      return false;
    }

    alert.resolved = true;
    alert.resolvedBy = resolvedBy;
    alert.resolvedAt = new Date();
    alert.resolutionNotes = resolutionNotes;

    // Cancel escalation
    this.cancelEscalation(alertId);

    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Alert resolved',
      context: {
        alertId,
        resolvedBy,
        alertType: alert.type,
        severity: alert.severity,
        resolutionNotes
      },
      tags: ['alert-resolved']
    });

    return true;
  }

  /**
   * Get alerts with filtering options
   */
  public getAlerts(filters?: {
    severity?: AlertSeverity;
    type?: AlertType;
    acknowledged?: boolean;
    resolved?: boolean;
    timeRange?: { start: Date; end: Date };
    limit?: number;
  }): Alert[] {
    let alerts = Array.from(this.alerts.values());

    if (filters) {
      if (filters.severity) {
        alerts = alerts.filter(a => a.severity === filters.severity);
      }
      if (filters.type) {
        alerts = alerts.filter(a => a.type === filters.type);
      }
      if (filters.acknowledged !== undefined) {
        alerts = alerts.filter(a => a.acknowledged === filters.acknowledged);
      }
      if (filters.resolved !== undefined) {
        alerts = alerts.filter(a => a.resolved === filters.resolved);
      }
      if (filters.timeRange) {
        alerts = alerts.filter(a =>
          a.timestamp >= filters.timeRange!.start &&
          a.timestamp <= filters.timeRange!.end
        );
      }
    }

    // Sort by timestamp (newest first)
    alerts.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    if (filters?.limit) {
      alerts = alerts.slice(0, filters.limit);
    }

    return alerts;
  }

  /**
   * Get alert statistics
   */
  public getAlertStatistics(timeRange?: { start: Date; end: Date }): {
    total: number;
    bySeverity: Record<AlertSeverity, number>;
    byType: Record<AlertType, number>;
    acknowledged: number;
    resolved: number;
    averageResolutionTime: number;
    escalated: number;
  } {
    let alerts = Array.from(this.alerts.values());

    if (timeRange) {
      alerts = alerts.filter(a =>
        a.timestamp >= timeRange.start &&
        a.timestamp <= timeRange.end
      );
    }

    const bySeverity: Record<AlertSeverity, number> = {
      [AlertSeverity.LOW]: 0,
      [AlertSeverity.MEDIUM]: 0,
      [AlertSeverity.HIGH]: 0,
      [AlertSeverity.CRITICAL]: 0
    };

    const byType: Record<AlertType, number> = {} as Record<AlertType, number>;
    Object.values(AlertType).forEach(type => {
      byType[type] = 0;
    });

    let totalResolutionTime = 0;
    let resolvedCount = 0;

    alerts.forEach(alert => {
      bySeverity[alert.severity]++;
      byType[alert.type] = (byType[alert.type] || 0) + 1;

      if (alert.resolved && alert.resolvedAt) {
        resolvedCount++;
        totalResolutionTime += alert.resolvedAt.getTime() - alert.timestamp.getTime();
      }
    });

    return {
      total: alerts.length,
      bySeverity,
      byType,
      acknowledged: alerts.filter(a => a.acknowledged).length,
      resolved: alerts.filter(a => a.resolved).length,
      averageResolutionTime: resolvedCount > 0 ? totalResolutionTime / resolvedCount : 0,
      escalated: alerts.filter(a => a.escalated).length
    };
  }

  /**
   * Configure alert rule
   */
  public configureAlertRule(rule: AlertRule): void {
    this.alertRules.set(rule.id, rule);

    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Alert rule configured',
      context: {
        ruleId: rule.id,
        ruleName: rule.name,
        enabled: rule.enabled,
        type: rule.type,
        severity: rule.severity
      },
      tags: ['alert-rule-configured']
    });
  }

  /**
   * Process AI error for alerting
   */
  public processAIError(error: AIError): void {
    // Check for specific error patterns that should trigger alerts
    this.checkErrorPatternAlerts(error);

    // Check for error rate thresholds
    this.checkErrorRateAlerts();

    // Check for authentication failure patterns
    if (error.type === AIErrorType.AUTHENTICATION) {
      this.checkAuthenticationFailureAlerts(error);
    }

    // Check for rate limit abuse patterns
    if (error.type === AIErrorType.RATE_LIMIT) {
      this.checkRateLimitAbuseAlerts(error);
    }
  }

  /**
   * Process system health metrics for alerting
   */
  public processSystemHealth(metrics: SystemHealthMetrics): void {
    // Check for high error rate
    if (metrics.errorRate > 10) {
      this.createAlert({
        type: AlertType.HIGH_ERROR_RATE,
        severity: metrics.errorRate > 20 ? AlertSeverity.CRITICAL : AlertSeverity.HIGH,
        title: 'High Error Rate Detected',
        message: `System error rate is ${metrics.errorRate.toFixed(2)}%`,
        source: 'system-health-monitor',
        context: {
          errorRate: metrics.errorRate,
          totalRequests: metrics.totalRequests,
          failedRequests: metrics.failedRequests
        }
      });
    }

    // Check for performance degradation
    if (metrics.averageResponseTime > 30000) { // 30 seconds
      this.createAlert({
        type: AlertType.PERFORMANCE_DEGRADATION,
        severity: metrics.averageResponseTime > 60000 ? AlertSeverity.CRITICAL : AlertSeverity.HIGH,
        title: 'Performance Degradation Detected',
        message: `Average response time is ${(metrics.averageResponseTime / 1000).toFixed(2)} seconds`,
        source: 'system-health-monitor',
        context: {
          averageResponseTime: metrics.averageResponseTime,
          systemLoad: metrics.systemLoad
        }
      });
    }

    // Check for system overload
    if (metrics.systemLoad > 0.9) {
      this.createAlert({
        type: AlertType.SYSTEM_OVERLOAD,
        severity: AlertSeverity.CRITICAL,
        title: 'System Overload Detected',
        message: `System load is ${(metrics.systemLoad * 100).toFixed(1)}%`,
        source: 'system-health-monitor',
        context: {
          systemLoad: metrics.systemLoad,
          activeUsers: metrics.activeUsers
        }
      });
    }
  }

  // Private helper methods

  private initializeDefaultRules(): void {
    // High error rate rule
    this.configureAlertRule({
      id: 'high-error-rate',
      name: 'High Error Rate',
      description: 'Alert when error rate exceeds threshold',
      enabled: true,
      type: AlertType.HIGH_ERROR_RATE,
      severity: AlertSeverity.HIGH,
      conditions: {
        metric: 'error_rate',
        operator: 'gt',
        threshold: 10,
        timeWindow: 15,
        evaluationInterval: 60
      },
      actions: {
        log: true,
        email: false,
        slack: false,
        webhook: false,
        escalate: true
      },
      recipients: {
        emails: [],
        slackChannels: [],
        webhookUrls: []
      },
      escalation: {
        enabled: true,
        levels: [
          {
            level: 1,
            delayMinutes: 15,
            recipients: ['dev-team'],
            actions: ['email', 'slack']
          },
          {
            level: 2,
            delayMinutes: 30,
            recipients: ['dev-team', 'ops-team'],
            actions: ['email', 'slack', 'webhook']
          }
        ]
      },
      suppressionRules: {
        enabled: true,
        suppressionWindow: 60,
        maxAlertsPerWindow: 3
      }
    });

    // Critical error pattern rule
    this.configureAlertRule({
      id: 'critical-error-pattern',
      name: 'Critical Error Pattern',
      description: 'Alert when critical error patterns are detected',
      enabled: true,
      type: AlertType.CRITICAL_ERROR_PATTERN,
      severity: AlertSeverity.CRITICAL,
      conditions: {
        metric: 'critical_error_frequency',
        operator: 'gte',
        threshold: 5,
        timeWindow: 10,
        evaluationInterval: 30
      },
      actions: {
        log: true,
        email: true,
        slack: true,
        webhook: false,
        escalate: true
      },
      recipients: {
        emails: [],
        slackChannels: [],
        webhookUrls: []
      },
      escalation: {
        enabled: true,
        levels: [
          {
            level: 1,
            delayMinutes: 5,
            recipients: ['dev-team', 'ops-team'],
            actions: ['email', 'slack']
          }
        ]
      },
      suppressionRules: {
        enabled: true,
        suppressionWindow: 30,
        maxAlertsPerWindow: 2
      }
    });
  }

  private initializeNotificationChannels(): void {
    // Log channel (always enabled)
    this.notificationChannels.set('log', {
      id: 'log',
      type: 'webhook',
      name: 'Log Channel',
      enabled: true,
      config: {},
      rateLimits: {
        maxPerHour: 1000,
        maxPerDay: 10000
      }
    });
  }

  private startAlertEvaluation(): void {
    this.evaluationTimer = setInterval(() => {
      this.evaluateAlertRules();
    }, this.evaluationInterval);
  }

  private evaluateAlertRules(): void {
    this.alertRules.forEach(rule => {
      if (!rule.enabled) return;

      try {
        this.evaluateRule(rule);
      } catch (error) {
        aiLogger.logOperation({
          level: AILogLevel.ERROR,
          operation: AIOperationType.ERROR_HANDLING,
          message: 'Error evaluating alert rule',
          context: {
            ruleId: rule.id,
            ruleName: rule.name,
            error: error instanceof Error ? error.message : 'Unknown error'
          },
          tags: ['alert-rule-evaluation-error']
        });
      }
    });
  }

  private evaluateRule(rule: AlertRule): void {
    // Get current metric value
    const currentValue = this.getCurrentMetricValue(rule.conditions.metric);

    // Check if condition is met
    const conditionMet = this.evaluateCondition(
      currentValue,
      rule.conditions.operator,
      rule.conditions.threshold
    );

    if (conditionMet) {
      // Check if we should create an alert (considering suppression)
      const shouldAlert = !this.isRuleSuppressed(rule.id);

      if (shouldAlert) {
        this.createAlert({
          type: rule.type,
          severity: rule.severity,
          title: `Alert: ${rule.name}`,
          message: `${rule.description} - Current value: ${currentValue}, Threshold: ${rule.conditions.threshold}`,
          source: `alert-rule:${rule.id}`,
          context: {
            ruleId: rule.id,
            ruleName: rule.name,
            currentValue,
            threshold: rule.conditions.threshold,
            operator: rule.conditions.operator
          }
        });
      }
    }
  }

  private getCurrentMetricValue(metric: string): number {
    switch (metric) {
      case 'error_rate':
        return aiMetricsCollector.getErrorRate(60);
      case 'rate_limit_hit_rate':
        return aiMetricsCollector.getRateLimitHitRate(60);
      case 'critical_error_frequency':
        const criticalPatterns = aiErrorAggregator.getErrorPatterns({ severity: 'critical' });
        return criticalPatterns.reduce((sum, p) => sum + p.frequency, 0);
      default:
        return 0;
    }
  }

  private evaluateCondition(value: number, operator: string, threshold: number): boolean {
    switch (operator) {
      case 'gt': return value > threshold;
      case 'lt': return value < threshold;
      case 'eq': return value === threshold;
      case 'gte': return value >= threshold;
      case 'lte': return value <= threshold;
      default: return false;
    }
  }

  private isAlertSuppressed(alert: Alert): boolean {
    const suppressionKey = `${alert.type}_${alert.source}`;
    const suppressionWindow = 60 * 60 * 1000; // 1 hour
    const maxAlertsPerWindow = 5;

    const recentAlerts = this.suppressionCache.get(suppressionKey) || [];
    const cutoff = new Date(Date.now() - suppressionWindow);

    // Remove old entries
    const validAlerts = recentAlerts.filter(timestamp => timestamp >= cutoff);

    if (validAlerts.length >= maxAlertsPerWindow) {
      return true;
    }

    // Add current alert to suppression cache
    validAlerts.push(new Date());
    this.suppressionCache.set(suppressionKey, validAlerts);

    return false;
  }

  private isRuleSuppressed(ruleId: string): boolean {
    const rule = this.alertRules.get(ruleId);
    if (!rule || !rule.suppressionRules.enabled) {
      return false;
    }

    const suppressionWindow = rule.suppressionRules.suppressionWindow * 60 * 1000;
    const maxAlerts = rule.suppressionRules.maxAlertsPerWindow;

    const recentAlerts = this.suppressionCache.get(ruleId) || [];
    const cutoff = new Date(Date.now() - suppressionWindow);

    const validAlerts = recentAlerts.filter(timestamp => timestamp >= cutoff);
    return validAlerts.length >= maxAlerts;
  }

  private sendNotifications(alert: Alert): void {
    // For now, just log the notification
    // In a real implementation, this would send emails, Slack messages, etc.
    aiLogger.logOperation({
      level: AILogLevel.INFO,
      operation: AIOperationType.ERROR_HANDLING,
      message: 'Alert notification sent',
      context: {
        alertId: alert.id,
        alertType: alert.type,
        severity: alert.severity,
        notificationChannels: ['log']
      },
      tags: ['alert-notification-sent']
    });

    alert.notificationsSent.push('log');
  }

  private setupEscalation(alert: Alert): void {
    const rule = Array.from(this.alertRules.values())
      .find(r => r.type === alert.type && r.escalation.enabled);

    if (!rule || rule.escalation.levels.length === 0) {
      return;
    }

    const firstLevel = rule.escalation.levels[0];
    const escalationTimer = setTimeout(() => {
      this.escalateAlert(alert.id, 1);
    }, firstLevel.delayMinutes * 60 * 1000);

    this.escalationTimers.set(alert.id, escalationTimer);
  }

  private escalateAlert(alertId: string, level: number): void {
    const alert = this.alerts.get(alertId);
    if (!alert || alert.acknowledged || alert.resolved) {
      return;
    }

    alert.escalated = true;
    alert.escalationLevel = level;

    aiLogger.logCriticalAlert({
      type: 'alert_escalation',
      message: `Alert escalated to level ${level}: ${alert.title}`,
      severity: 'critical',
      context: {
        alertId,
        escalationLevel: level,
        originalSeverity: alert.severity,
        alertType: alert.type
      }
    });

    // Set up next escalation level if available
    const rule = Array.from(this.alertRules.values())
      .find(r => r.type === alert.type);

    if (rule && rule.escalation.levels.length > level) {
      const nextLevel = rule.escalation.levels[level];
      const escalationTimer = setTimeout(() => {
        this.escalateAlert(alertId, level + 1);
      }, nextLevel.delayMinutes * 60 * 1000);

      this.escalationTimers.set(alertId, escalationTimer);
    }
  }

  private cancelEscalation(alertId: string): void {
    const timer = this.escalationTimers.get(alertId);
    if (timer) {
      clearTimeout(timer);
      this.escalationTimers.delete(alertId);
    }
  }

  private checkErrorPatternAlerts(error: AIError): void {
    const patterns = aiErrorAggregator.getErrorPatterns({
      type: error.type,
      resolved: false
    });

    const criticalPatterns = patterns.filter(p => p.severity === 'critical');

    if (criticalPatterns.length > 0) {
      this.createAlert({
        type: AlertType.CRITICAL_ERROR_PATTERN,
        severity: AlertSeverity.CRITICAL,
        title: 'Critical Error Pattern Detected',
        message: `Critical error pattern detected: ${error.type} - ${error.message}`,
        source: 'error-pattern-detector',
        context: {
          errorType: error.type,
          errorCode: error.code,
          patternCount: criticalPatterns.length,
          userId: error.userId
        }
      });
    }
  }

  private checkErrorRateAlerts(): void {
    const errorRate = aiMetricsCollector.getErrorRate(15); // Last 15 minutes

    if (errorRate > 15) {
      this.createAlert({
        type: AlertType.HIGH_ERROR_RATE,
        severity: errorRate > 25 ? AlertSeverity.CRITICAL : AlertSeverity.HIGH,
        title: 'High Error Rate Alert',
        message: `Error rate is ${errorRate.toFixed(2)}% over the last 15 minutes`,
        source: 'error-rate-monitor',
        context: {
          errorRate,
          timeWindow: 15
        }
      });
    }
  }

  private checkAuthenticationFailureAlerts(error: AIError): void {
    // This would check for patterns of authentication failures
    // For now, create an alert for any authentication error
    this.createAlert({
      type: AlertType.AUTHENTICATION_FAILURES,
      severity: AlertSeverity.HIGH,
      title: 'Authentication Failure',
      message: `Authentication failure detected: ${error.message}`,
      source: 'auth-monitor',
      context: {
        errorCode: error.code,
        userId: error.userId,
        requestId: error.requestId
      }
    });
  }

  private checkRateLimitAbuseAlerts(error: AIError): void {
    if (error.userId) {
      // Check if this user has been hitting rate limits frequently
      this.createAlert({
        type: AlertType.RATE_LIMIT_ABUSE,
        severity: AlertSeverity.MEDIUM,
        title: 'Potential Rate Limit Abuse',
        message: `User ${error.userId} is frequently hitting rate limits`,
        source: 'rate-limit-monitor',
        context: {
          userId: error.userId,
          errorCode: error.code,
          requestId: error.requestId
        }
      });
    }
  }

  private generateAlertId(): string {
    return `alert_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private trimAlertsHistory(): void {
    if (this.alerts.size > this.maxAlertsHistory) {
      const alertsArray = Array.from(this.alerts.entries())
        .sort(([, a], [, b]) => b.timestamp.getTime() - a.timestamp.getTime())
        .slice(0, this.maxAlertsHistory);

      this.alerts.clear();
      alertsArray.forEach(([id, alert]) => {
        this.alerts.set(id, alert);
      });
    }
  }

  /**
   * Cleanup resources
   */
  public destroy(): void {
    if (this.evaluationTimer) {
      clearInterval(this.evaluationTimer);
    }

    // Clear all escalation timers
    this.escalationTimers.forEach(timer => clearTimeout(timer));
    this.escalationTimers.clear();
  }
}

// Export singleton instance
export const aiAlertingSystem = AIAlertingSystem.getInstance();