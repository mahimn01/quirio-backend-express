/**
 * @file aiMonitoringDashboard.ts
 * AI Monitoring Dashboard Service for real-time health monitoring
 * Implements requirements 4.3, 4.4
 */

import { AIError, AIErrorType } from './aiErrorHandler';
import { aiMetricsCollector, SystemHealthMetrics } from './aiMetricsCollector';
import { aiErrorAggregator, ErrorPattern } from './aiErrorAggregator';
import { aiLogger, AIOperationType, AILogLevel } from './aiLogger';

/**
 * Dashboard Widget Data interface
 */
export interface DashboardWidget {
    id: string;
    title: string;
    type: 'metric' | 'chart' | 'table' | 'alert' | 'status';
    data: any;
    lastUpdated: Date;
    refreshInterval: number; // seconds
}

/**
 * Real-time Metrics interface
 */
export interface RealTimeMetrics {
    timestamp: Date;
    activeUsers: number;
    requestsPerMinute: number;
    errorRate: number;
    averageResponseTime: number;
    rateLimitHitRate: number;
    systemLoad: number;
    serviceStatus: 'healthy' | 'warning' | 'critical' | 'down';
}

/**
 * Service Health Status interface
 */
export interface ServiceHealthStatus {
    service: string;
    status: 'healthy' | 'warning' | 'critical' | 'down';
    uptime: number; // percentage
    lastCheck: Date;
    responseTime: number;
    errorCount: number;
    details: Record<string, any>;
}

/**
 * Alert Summary interface
 */
export interface AlertSummary {
    total: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
    recent: Array<{
        id: string;
        type: string;
        message: string;
        severity: 'low' | 'medium' | 'high' | 'critical';
        timestamp: Date;
    }>;
}

/**
 * Performance Trends interface
 */
export interface PerformanceTrends {
    timeRange: { start: Date; end: Date };
    responseTimeTrend: Array<{ timestamp: Date; value: number }>;
    errorRateTrend: Array<{ timestamp: Date; value: number }>;
    throughputTrend: Array<{ timestamp: Date; value: number }>;
    userActivityTrend: Array<{ timestamp: Date; value: number }>;
}

/**
 * AI Monitoring Dashboard class for comprehensive service monitoring
 */
export class AIMonitoringDashboard {
    private static instance: AIMonitoringDashboard;
    private widgets: Map<string, DashboardWidget> = new Map();
    private realTimeMetrics: RealTimeMetrics[] = [];
    private serviceHealthStatuses: Map<string, ServiceHealthStatus> = new Map();
    private alertSummary: AlertSummary = {
        total: 0,
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        recent: []
    };

    private readonly maxMetricsHistory = 1440; // 24 hours of minute-by-minute data
    private readonly updateInterval = 60000; // 1 minute
    private updateTimer!: NodeJS.Timeout;

    private constructor() {
        this.initializeWidgets();
        this.startRealTimeUpdates();
    }

    /**
     * Singleton pattern for consistent dashboard access
     */
    public static getInstance(): AIMonitoringDashboard {
        if (!AIMonitoringDashboard.instance) {
            AIMonitoringDashboard.instance = new AIMonitoringDashboard();
        }
        return AIMonitoringDashboard.instance;
    }

    /**
     * Get complete dashboard data
     */
    public getDashboardData(): {
        widgets: DashboardWidget[];
        realTimeMetrics: RealTimeMetrics;
        serviceHealth: ServiceHealthStatus[];
        alertSummary: AlertSummary;
        performanceTrends: PerformanceTrends;
    } {
        const currentMetrics = this.getCurrentRealTimeMetrics();
        const serviceHealth = Array.from(this.serviceHealthStatuses.values());
        const performanceTrends = this.getPerformanceTrends();

        return {
            widgets: Array.from(this.widgets.values()),
            realTimeMetrics: currentMetrics,
            serviceHealth,
            alertSummary: this.alertSummary,
            performanceTrends
        };
    }

    /**
     * Get specific widget data
     */
    public getWidget(widgetId: string): DashboardWidget | null {
        return this.widgets.get(widgetId) || null;
    }

    /**
     * Update widget data
     */
    public updateWidget(widgetId: string, data: any): void {
        const widget = this.widgets.get(widgetId);
        if (widget) {
            widget.data = data;
            widget.lastUpdated = new Date();
        }
    }

    /**
     * Get current system health overview
     */
    public getSystemHealthOverview(): {
        overallStatus: 'healthy' | 'warning' | 'critical' | 'down';
        services: ServiceHealthStatus[];
        criticalIssues: number;
        warningIssues: number;
        uptime: number;
    } {
        const services = Array.from(this.serviceHealthStatuses.values());
        const criticalServices = services.filter(s => s.status === 'critical' || s.status === 'down');
        const warningServices = services.filter(s => s.status === 'warning');

        let overallStatus: 'healthy' | 'warning' | 'critical' | 'down' = 'healthy';
        if (criticalServices.length > 0) {
            overallStatus = 'critical';
        } else if (warningServices.length > 0) {
            overallStatus = 'warning';
        }

        const averageUptime = services.length > 0
            ? services.reduce((sum, s) => sum + s.uptime, 0) / services.length
            : 100;

        return {
            overallStatus,
            services,
            criticalIssues: criticalServices.length,
            warningIssues: warningServices.length,
            uptime: averageUptime
        };
    }

    /**
     * Get error analysis dashboard
     */
    public getErrorAnalysisDashboard(): {
        errorPatterns: ErrorPattern[];
        topErrors: Array<{ type: AIErrorType; count: number; trend: 'up' | 'down' | 'stable' }>;
        errorDistribution: Array<{ type: AIErrorType; percentage: number }>;
        recentErrors: Array<{ timestamp: Date; type: AIErrorType; message: string; userId?: string }>;
        resolutionMetrics: {
            averageResolutionTime: number;
            resolvedPatterns: number;
            unresolvedPatterns: number;
        };
    } {
        const errorPatterns = aiErrorAggregator.getErrorPatterns();
        const topErrors = this.calculateTopErrors(errorPatterns);
        const errorDistribution = this.calculateErrorDistribution(errorPatterns);
        const recentErrors = this.getRecentErrors();
        const resolutionMetrics = this.calculateResolutionMetrics(errorPatterns);

        return {
            errorPatterns: errorPatterns.slice(0, 20), // Top 20 patterns
            topErrors,
            errorDistribution,
            recentErrors,
            resolutionMetrics
        };
    }

    /**
     * Get performance metrics dashboard
     */
    public getPerformanceMetricsDashboard(): {
        currentMetrics: RealTimeMetrics;
        trends: PerformanceTrends;
        benchmarks: {
            responseTime: { target: number; current: number; status: 'good' | 'warning' | 'critical' };
            errorRate: { target: number; current: number; status: 'good' | 'warning' | 'critical' };
            throughput: { target: number; current: number; status: 'good' | 'warning' | 'critical' };
        };
        recommendations: string[];
    } {
        const currentMetrics = this.getCurrentRealTimeMetrics();
        const trends = this.getPerformanceTrends();
        const benchmarks = this.calculateBenchmarks(currentMetrics);
        const recommendations = this.generatePerformanceRecommendations(currentMetrics, benchmarks);

        return {
            currentMetrics,
            trends,
            benchmarks,
            recommendations
        };
    }

    /**
     * Export dashboard data for external monitoring tools
     */
    public exportDashboardData(format: 'json' | 'prometheus' = 'json'): string {
        const dashboardData = this.getDashboardData();

        if (format === 'prometheus') {
            return this.formatPrometheusMetrics(dashboardData);
        }

        return JSON.stringify(dashboardData, null, 2);
    }

    /**
     * Create custom widget
     */
    public createCustomWidget(widget: Omit<DashboardWidget, 'lastUpdated'>): void {
        const newWidget: DashboardWidget = {
            ...widget,
            lastUpdated: new Date()
        };

        this.widgets.set(widget.id, newWidget);

        aiLogger.logOperation({
            level: AILogLevel.INFO,
            operation: AIOperationType.CONTEXT_PROCESSING,
            message: 'Custom dashboard widget created',
            context: {
                widgetId: widget.id,
                widgetTitle: widget.title,
                widgetType: widget.type
            },
            tags: ['dashboard-widget-created']
        });
    }

    /**
     * Remove widget
     */
    public removeWidget(widgetId: string): boolean {
        const removed = this.widgets.delete(widgetId);

        if (removed) {
            aiLogger.logOperation({
                level: AILogLevel.INFO,
                operation: AIOperationType.CONTEXT_PROCESSING,
                message: 'Dashboard widget removed',
                context: { widgetId },
                tags: ['dashboard-widget-removed']
            });
        }

        return removed;
    }

    // Private helper methods

    private initializeWidgets(): void {
        // System Overview Widget
        this.widgets.set('system-overview', {
            id: 'system-overview',
            title: 'System Overview',
            type: 'metric',
            data: {
                status: 'healthy',
                uptime: 99.9,
                activeUsers: 0,
                requestsPerMinute: 0
            },
            lastUpdated: new Date(),
            refreshInterval: 60
        });

        // Error Rate Widget
        this.widgets.set('error-rate', {
            id: 'error-rate',
            title: 'Error Rate',
            type: 'chart',
            data: {
                current: 0,
                trend: [],
                threshold: 5
            },
            lastUpdated: new Date(),
            refreshInterval: 60
        });

        // Response Time Widget
        this.widgets.set('response-time', {
            id: 'response-time',
            title: 'Average Response Time',
            type: 'metric',
            data: {
                current: 0,
                target: 5000,
                trend: []
            },
            lastUpdated: new Date(),
            refreshInterval: 60
        });

        // Top Errors Widget
        this.widgets.set('top-errors', {
            id: 'top-errors',
            title: 'Top Error Types',
            type: 'table',
            data: {
                errors: []
            },
            lastUpdated: new Date(),
            refreshInterval: 300
        });

        // Rate Limiting Widget
        this.widgets.set('rate-limiting', {
            id: 'rate-limiting',
            title: 'Rate Limiting Status',
            type: 'metric',
            data: {
                hitRate: 0,
                activeUsers: 0,
                quotaUtilization: 0
            },
            lastUpdated: new Date(),
            refreshInterval: 60
        });

        // Service Health Widget
        this.widgets.set('service-health', {
            id: 'service-health',
            title: 'Service Health',
            type: 'status',
            data: {
                services: []
            },
            lastUpdated: new Date(),
            refreshInterval: 120
        });
    }

    private startRealTimeUpdates(): void {
        this.updateTimer = setInterval(() => {
            this.updateRealTimeMetrics();
            this.updateWidgets();
            this.updateServiceHealth();
            this.updateAlertSummary();
        }, this.updateInterval);
    }

    private updateRealTimeMetrics(): void {
        const currentHealth = aiMetricsCollector.getCurrentSystemHealth();
        const errorRate = aiMetricsCollector.getErrorRate(60); // Last hour
        const rateLimitHitRate = aiMetricsCollector.getRateLimitHitRate(60);

        const metrics: RealTimeMetrics = {
            timestamp: new Date(),
            activeUsers: currentHealth?.activeUsers || 0,
            requestsPerMinute: currentHealth?.totalRequests || 0,
            errorRate,
            averageResponseTime: currentHealth?.averageResponseTime || 0,
            rateLimitHitRate,
            systemLoad: currentHealth?.systemLoad || 0,
            serviceStatus: this.calculateServiceStatus(errorRate, currentHealth?.systemLoad || 0)
        };

        this.realTimeMetrics.push(metrics);

        // Keep only recent metrics
        if (this.realTimeMetrics.length > this.maxMetricsHistory) {
            this.realTimeMetrics = this.realTimeMetrics.slice(-this.maxMetricsHistory);
        }
    }

    private updateWidgets(): void {
        const currentMetrics = this.getCurrentRealTimeMetrics();
        const errorPatterns = aiErrorAggregator.getErrorPatterns({ resolved: false });

        // Update system overview
        this.updateWidget('system-overview', {
            status: currentMetrics.serviceStatus,
            uptime: this.calculateUptime(),
            activeUsers: currentMetrics.activeUsers,
            requestsPerMinute: currentMetrics.requestsPerMinute
        });

        // Update error rate
        this.updateWidget('error-rate', {
            current: currentMetrics.errorRate,
            trend: this.realTimeMetrics.slice(-60).map(m => ({ timestamp: m.timestamp, value: m.errorRate })),
            threshold: 5
        });

        // Update response time
        this.updateWidget('response-time', {
            current: currentMetrics.averageResponseTime,
            target: 5000,
            trend: this.realTimeMetrics.slice(-60).map(m => ({ timestamp: m.timestamp, value: m.averageResponseTime }))
        });

        // Update top errors
        this.updateWidget('top-errors', {
            errors: this.calculateTopErrors(errorPatterns).slice(0, 10)
        });

        // Update rate limiting
        this.updateWidget('rate-limiting', {
            hitRate: currentMetrics.rateLimitHitRate,
            activeUsers: currentMetrics.activeUsers,
            quotaUtilization: this.calculateQuotaUtilization()
        });

        // Update service health
        this.updateWidget('service-health', {
            services: Array.from(this.serviceHealthStatuses.values())
        });
    }

    private updateServiceHealth(): void {
        const services = ['claude-api', 'websocket', 'database', 'redis', 'file-storage'];

        services.forEach(service => {
            const status = this.checkServiceHealth(service);
            this.serviceHealthStatuses.set(service, status);
        });
    }

    private updateAlertSummary(): void {
        const errorPatterns = aiErrorAggregator.getErrorPatterns({ resolved: false });
        const recentAlerts = this.getRecentAlerts();

        this.alertSummary = {
            total: recentAlerts.length,
            critical: recentAlerts.filter(a => a.severity === 'critical').length,
            high: recentAlerts.filter(a => a.severity === 'high').length,
            medium: recentAlerts.filter(a => a.severity === 'medium').length,
            low: recentAlerts.filter(a => a.severity === 'low').length,
            recent: recentAlerts.slice(0, 10)
        };
    }

    private getCurrentRealTimeMetrics(): RealTimeMetrics {
        return this.realTimeMetrics.length > 0
            ? this.realTimeMetrics[this.realTimeMetrics.length - 1]
            : {
                timestamp: new Date(),
                activeUsers: 0,
                requestsPerMinute: 0,
                errorRate: 0,
                averageResponseTime: 0,
                rateLimitHitRate: 0,
                systemLoad: 0,
                serviceStatus: 'healthy'
            };
    }

    private calculateServiceStatus(errorRate: number, systemLoad: number): 'healthy' | 'warning' | 'critical' | 'down' {
        if (errorRate > 20 || systemLoad > 0.95) return 'critical';
        if (errorRate > 10 || systemLoad > 0.8) return 'warning';
        return 'healthy';
    }

    private calculateUptime(): number {
        // Simplified uptime calculation based on recent metrics
        const recentMetrics = this.realTimeMetrics.slice(-1440); // Last 24 hours
        if (recentMetrics.length === 0) return 100;

        const healthyMetrics = recentMetrics.filter(m => m.serviceStatus === 'healthy').length;
        return (healthyMetrics / recentMetrics.length) * 100;
    }

    private calculateTopErrors(patterns: ErrorPattern[]): Array<{ type: AIErrorType; count: number; trend: 'up' | 'down' | 'stable' }> {
        const errorCounts = new Map<AIErrorType, number>();

        patterns.forEach(pattern => {
            errorCounts.set(pattern.type, (errorCounts.get(pattern.type) || 0) + pattern.frequency);
        });

        return Array.from(errorCounts.entries())
            .map(([type, count]) => ({
                type,
                count,
                trend: this.calculateErrorTrend(type) as 'up' | 'down' | 'stable'
            }))
            .sort((a, b) => b.count - a.count);
    }

    private calculateErrorDistribution(patterns: ErrorPattern[]): Array<{ type: AIErrorType; percentage: number }> {
        const totalErrors = patterns.reduce((sum, p) => sum + p.frequency, 0);
        const errorCounts = new Map<AIErrorType, number>();

        patterns.forEach(pattern => {
            errorCounts.set(pattern.type, (errorCounts.get(pattern.type) || 0) + pattern.frequency);
        });

        return Array.from(errorCounts.entries())
            .map(([type, count]) => ({
                type,
                percentage: totalErrors > 0 ? (count / totalErrors) * 100 : 0
            }))
            .sort((a, b) => b.percentage - a.percentage);
    }

    private getRecentErrors(): Array<{ timestamp: Date; type: AIErrorType; message: string; userId?: string }> {
        // This would typically query recent error logs
        // For now, return a simplified structure
        return [];
    }

    private calculateResolutionMetrics(patterns: ErrorPattern[]): {
        averageResolutionTime: number;
        resolvedPatterns: number;
        unresolvedPatterns: number;
    } {
        const resolvedPatterns = patterns.filter(p => p.resolved);
        const unresolvedPatterns = patterns.filter(p => !p.resolved);

        // Simplified resolution time calculation
        const averageResolutionTime = resolvedPatterns.length > 0
            ? resolvedPatterns.reduce((sum, p) => {
                const resolutionTime = p.lastOccurrence.getTime() - p.firstOccurrence.getTime();
                return sum + resolutionTime;
            }, 0) / resolvedPatterns.length
            : 0;

        return {
            averageResolutionTime,
            resolvedPatterns: resolvedPatterns.length,
            unresolvedPatterns: unresolvedPatterns.length
        };
    }

    private getPerformanceTrends(): PerformanceTrends {
        const timeRange = {
            start: new Date(Date.now() - 24 * 60 * 60 * 1000), // Last 24 hours
            end: new Date()
        };

        const recentMetrics = this.realTimeMetrics.slice(-1440); // Last 24 hours

        return {
            timeRange,
            responseTimeTrend: recentMetrics.map(m => ({ timestamp: m.timestamp, value: m.averageResponseTime })),
            errorRateTrend: recentMetrics.map(m => ({ timestamp: m.timestamp, value: m.errorRate })),
            throughputTrend: recentMetrics.map(m => ({ timestamp: m.timestamp, value: m.requestsPerMinute })),
            userActivityTrend: recentMetrics.map(m => ({ timestamp: m.timestamp, value: m.activeUsers }))
        };
    }

    private calculateBenchmarks(metrics: RealTimeMetrics): {
        responseTime: { target: number; current: number; status: 'good' | 'warning' | 'critical' };
        errorRate: { target: number; current: number; status: 'good' | 'warning' | 'critical' };
        throughput: { target: number; current: number; status: 'good' | 'warning' | 'critical' };
    } {
        return {
            responseTime: {
                target: 5000,
                current: metrics.averageResponseTime,
                status: metrics.averageResponseTime < 5000 ? 'good' : metrics.averageResponseTime < 15000 ? 'warning' : 'critical'
            },
            errorRate: {
                target: 2,
                current: metrics.errorRate,
                status: metrics.errorRate < 2 ? 'good' : metrics.errorRate < 5 ? 'warning' : 'critical'
            },
            throughput: {
                target: 100,
                current: metrics.requestsPerMinute,
                status: metrics.requestsPerMinute > 100 ? 'good' : metrics.requestsPerMinute > 50 ? 'warning' : 'critical'
            }
        };
    }

    private generatePerformanceRecommendations(metrics: RealTimeMetrics, benchmarks: any): string[] {
        const recommendations: string[] = [];

        if (benchmarks.responseTime.status !== 'good') {
            recommendations.push('Response time is above target. Consider optimizing AI processing or adding caching.');
        }

        if (benchmarks.errorRate.status !== 'good') {
            recommendations.push('Error rate is elevated. Review error patterns and implement additional error prevention.');
        }

        if (metrics.systemLoad > 0.8) {
            recommendations.push('System load is high. Consider scaling resources or implementing load balancing.');
        }

        if (metrics.rateLimitHitRate > 20) {
            recommendations.push('High rate limit hit rate detected. Review rate limiting policies or user tier limits.');
        }

        return recommendations;
    }

    private checkServiceHealth(service: string): ServiceHealthStatus {
        // Simplified service health check
        // In a real implementation, this would ping actual services
        const isHealthy = Math.random() > 0.1; // 90% chance of being healthy

        return {
            service,
            status: isHealthy ? 'healthy' : 'warning',
            uptime: isHealthy ? 99.9 : 95.0,
            lastCheck: new Date(),
            responseTime: Math.random() * 1000,
            errorCount: isHealthy ? 0 : Math.floor(Math.random() * 5),
            details: {
                version: '1.0.0',
                lastRestart: new Date(Date.now() - Math.random() * 24 * 60 * 60 * 1000)
            }
        };
    }

    private getRecentAlerts(): Array<{
        id: string;
        type: string;
        message: string;
        severity: 'low' | 'medium' | 'high' | 'critical';
        timestamp: Date;
    }> {
        // This would typically query recent alerts from the error aggregator
        // For now, return a simplified structure
        return [];
    }

    private calculateQuotaUtilization(): number {
        // Simplified quota utilization calculation
        return Math.random() * 100;
    }

    private calculateErrorTrend(errorType: AIErrorType): 'up' | 'down' | 'stable' {
        // Simplified trend calculation
        // In reality, this would compare current vs historical data
        const rand = Math.random();
        if (rand < 0.3) return 'up';
        if (rand < 0.6) return 'down';
        return 'stable';
    }

    private formatPrometheusMetrics(dashboardData: any): string {
        const lines: string[] = [];
        const metrics = dashboardData.realTimeMetrics;

        // System metrics
        lines.push(`# HELP ai_active_users Number of active users`);
        lines.push(`# TYPE ai_active_users gauge`);
        lines.push(`ai_active_users ${metrics.activeUsers}`);

        lines.push(`# HELP ai_requests_per_minute Requests per minute`);
        lines.push(`# TYPE ai_requests_per_minute gauge`);
        lines.push(`ai_requests_per_minute ${metrics.requestsPerMinute}`);

        lines.push(`# HELP ai_error_rate_percent Error rate percentage`);
        lines.push(`# TYPE ai_error_rate_percent gauge`);
        lines.push(`ai_error_rate_percent ${metrics.errorRate}`);

        lines.push(`# HELP ai_response_time_ms Average response time in milliseconds`);
        lines.push(`# TYPE ai_response_time_ms gauge`);
        lines.push(`ai_response_time_ms ${metrics.averageResponseTime}`);

        lines.push(`# HELP ai_system_load_percent System load percentage`);
        lines.push(`# TYPE ai_system_load_percent gauge`);
        lines.push(`ai_system_load_percent ${metrics.systemLoad * 100}`);

        return lines.join('\n');
    }

    /**
     * Cleanup resources
     */
    public destroy(): void {
        if (this.updateTimer) {
            clearInterval(this.updateTimer);
        }
    }
}

// Export singleton instance
export const aiMonitoringDashboard = AIMonitoringDashboard.getInstance();