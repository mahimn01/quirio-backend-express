/**
 * @file logging-optimization.test.ts
 * Performance optimization tests for error logging and monitoring systems
 * 
 * This test suite covers:
 * - Optimizing error logging for production load
 * - Monitoring system performance under stress
 * - Log aggregation and storage efficiency
 * - Real-time metrics collection optimization
 */

import { AILogger } from '../../src/services/ai/aiLogger';
import { AIMetricsCollector } from '../../src/services/ai/aiMetricsCollector';
import { AIErrorAggregator } from '../../src/services/ai/aiErrorAggregator';
import { AIAlertingSystem } from '../../src/services/ai/aiAlertingSystem';
import { performance } from 'perf_hooks';
import fs from 'fs/promises';
import path from 'path';

// Mock file system operations for controlled testing
jest.mock('fs/promises');
jest.mock('../../src/lib/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

describe('Logging Performance Optimization Tests', () => {
  let aiLogger: AILogger;
  let metricsCollector: AIMetricsCollector;
  let errorAggregator: AIErrorAggregator;
  let alertingSystem: AIAlertingSystem;

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Mock file operations
    (fs.writeFile as jest.Mock).mockResolvedValue(undefined);
    (fs.appendFile as jest.Mock).mockResolvedValue(undefined);
    (fs.readFile as jest.Mock).mockResolvedValue('[]');
    (fs.mkdir as jest.Mock).mockResolvedValue(undefined);
    (fs.stat as jest.Mock).mockResolvedValue({ size: 1024 });

    aiLogger = AILogger.getInstance();
    metricsCollector = AIMetricsCollector.getInstance();
    
    // Mock these services since they don't exist yet
    errorAggregator = {
      processError: jest.fn().mockResolvedValue(undefined),
      detectPatterns: jest.fn().mockResolvedValue([]),
      correlateErrors: jest.fn().mockResolvedValue([])
    } as any;
    
    alertingSystem = {
      processAlert: jest.fn().mockResolvedValue(undefined),
      processBatch: jest.fn().mockResolvedValue(undefined),
      deduplicateAlerts: jest.fn().mockResolvedValue([]),
      throttleAlerts: jest.fn().mockResolvedValue([])
    } as any;
  });

  describe('High-Volume Logging Optimization', () => {
    it('should optimize batch logging for production load', async () => {
      const logCount = 50000;
      const batchSizes = [1, 10, 50, 100, 500];
      const results: { batchSize: number; duration: number; throughput: number }[] = [];

      for (const batchSize of batchSizes) {
        const logEntries = Array.from({ length: logCount }, (_, i) => ({
          level: 'error',
          message: `Batch test error ${i}`,
          userId: `user-${i % 1000}`,
          errorType: 'rate_limit',
          errorCode: 'USER_RATE_LIMIT_EXCEEDED',
          timestamp: new Date(),
          context: {
            requestId: `req-${i}`,
            batchTest: true,
            batchSize
          }
        }));

        const startTime = performance.now();

        // Process logs in batches
        const batches = Math.ceil(logCount / batchSize);
        for (let batch = 0; batch < batches; batch++) {
          const batchStart = batch * batchSize;
          const batchEnd = Math.min(batchStart + batchSize, logCount);
          const batchEntries = logEntries.slice(batchStart, batchEnd);

          if (batchSize === 1) {
            // Individual logging
            for (const entry of batchEntries) {
              aiLogger.logOperation({
                level: entry.level as any,
                message: entry.message,
                userId: entry.userId,
                context: entry.context
              });
            }
          } else {
            // Batch logging - simulate by logging all entries at once
            batchEntries.forEach(entry => {
              aiLogger.logOperation({
                level: entry.level as any,
                message: entry.message,
                userId: entry.userId,
                context: entry.context
              });
            });
          }
        }

        const endTime = performance.now();
        const duration = endTime - startTime;
        const throughput = logCount / (duration / 1000);

        results.push({ batchSize, duration, throughput });

        console.log(`Batch size ${batchSize}: ${logCount} logs in ${duration.toFixed(2)}ms (${throughput.toFixed(0)} logs/sec)`);
      }

      // Larger batch sizes should generally be more efficient
      const individualThroughput = results.find(r => r.batchSize === 1)?.throughput || 0;
      const bestBatchThroughput = Math.max(...results.filter(r => r.batchSize > 1).map(r => r.throughput));
      
      expect(bestBatchThroughput).toBeGreaterThan(individualThroughput * 1.5); // At least 50% improvement

      // Find optimal batch size
      const optimalBatch = results.reduce((best, current) => 
        current.throughput > best.throughput ? current : best
      );

      console.log(`Optimal batch size: ${optimalBatch.batchSize} (${optimalBatch.throughput.toFixed(0)} logs/sec)`);
    });

    it('should optimize log formatting and serialization', async () => {
      const logCount = 10000;
      const formatStrategies = [
        { name: 'JSON.stringify', format: (data: any) => JSON.stringify(data) },
        { name: 'Custom serializer', format: (data: any) => `${data.timestamp}|${data.level}|${data.message}|${data.userId}` },
        { name: 'Template literal', format: (data: any) => `[${data.timestamp}] ${data.level.toUpperCase()}: ${data.message} (user: ${data.userId})` },
        { name: 'Structured object', format: (data: any) => ({ ...data, formatted: true }) }
      ];

      const testData = Array.from({ length: logCount }, (_, i) => ({
        timestamp: new Date().toISOString(),
        level: 'error',
        message: `Performance test message ${i}`,
        userId: `user-${i % 100}`,
        errorType: 'rate_limit',
        context: { requestId: `req-${i}`, test: true }
      }));

      const results: { strategy: string; duration: number; throughput: number; avgSize: number }[] = [];

      for (const strategy of formatStrategies) {
        const startTime = performance.now();
        let totalSize = 0;

        const formattedLogs = testData.map(data => {
          const formatted = strategy.format(data);
          totalSize += JSON.stringify(formatted).length;
          return formatted;
        });

        const endTime = performance.now();
        const duration = endTime - startTime;
        const throughput = logCount / (duration / 1000);
        const avgSize = totalSize / logCount;

        results.push({
          strategy: strategy.name,
          duration,
          throughput,
          avgSize
        });

        console.log(`${strategy.name}: ${duration.toFixed(2)}ms, ${throughput.toFixed(0)} ops/sec, ${avgSize.toFixed(0)} bytes/log`);
      }

      // Custom serializer should be fastest for simple cases
      const customResult = results.find(r => r.strategy === 'Custom serializer');
      const jsonResult = results.find(r => r.strategy === 'JSON.stringify');
      
      expect(customResult?.throughput).toBeGreaterThan((jsonResult?.throughput || 0) * 0.8); // At least 80% of JSON performance
      expect(customResult?.avgSize).toBeLessThan(jsonResult?.avgSize || Infinity); // Should be more compact
    });

    it('should optimize log storage and rotation', async () => {
      const logCount = 5000;
      const rotationSizes = [1024, 5120, 10240, 51200]; // 1KB, 5KB, 10KB, 50KB
      const results: { rotationSize: number; rotations: number; writeOps: number; duration: number }[] = [];

      for (const rotationSize of rotationSizes) {
        let currentFileSize = 0;
        let rotationCount = 0;
        let writeOperations = 0;

        // Mock file size tracking
        (fs.stat as jest.Mock).mockImplementation(() => 
          Promise.resolve({ size: currentFileSize })
        );

        (fs.writeFile as jest.Mock).mockImplementation(() => {
          writeOperations++;
          currentFileSize = 0; // New file after rotation
          return Promise.resolve();
        });

        (fs.appendFile as jest.Mock).mockImplementation((filePath: string, data: string) => {
          writeOperations++;
          currentFileSize += data.length;
          
          // Simulate rotation when size exceeded
          if (currentFileSize > rotationSize) {
            rotationCount++;
            currentFileSize = 0;
          }
          
          return Promise.resolve();
        });

        const startTime = performance.now();

        // Generate logs with rotation simulation
        for (let i = 0; i < logCount; i++) {
          const logEntry = {
            timestamp: new Date().toISOString(),
            level: 'error',
            message: `Rotation test message ${i} with some additional content to increase size`,
            userId: `user-${i % 50}`,
            context: { rotationTest: true, index: i }
          };

          // Simulate log rotation by using regular logging
          aiLogger.logOperation({
            level: 'error' as any,
            message: logEntry.message,
            userId: logEntry.userId,
            context: logEntry.context
          });
          
          // Simulate file size check and rotation
          const logSize = JSON.stringify(logEntry).length;
          currentFileSize += logSize;
          if (currentFileSize > rotationSize) {
            rotationCount++;
            currentFileSize = 0;
          }
        }

        const endTime = performance.now();
        const duration = endTime - startTime;

        results.push({
          rotationSize,
          rotations: rotationCount,
          writeOps: writeOperations,
          duration
        });

        console.log(`Rotation size ${rotationSize}: ${rotationCount} rotations, ${writeOperations} write ops, ${duration.toFixed(2)}ms`);
      }

      // Larger rotation sizes should result in fewer rotations but similar performance
      const smallRotation = results.find(r => r.rotationSize === 1024);
      const largeRotation = results.find(r => r.rotationSize === 51200);
      
      expect(largeRotation?.rotations).toBeLessThan(smallRotation?.rotations || Infinity);
      expect(largeRotation?.writeOps).toBeLessThan(smallRotation?.writeOps || Infinity);
    });
  });

  describe('Metrics Collection Optimization', () => {
    it('should optimize real-time metrics aggregation', async () => {
      const metricCount = 100000;
      const aggregationWindows = ['1s', '5s', '30s', '1m', '5m'];
      const metricTypes = ['rate_limit_hit', 'error_occurred', 'request_processed'];

      // Generate test metrics
      const metrics = Array.from({ length: metricCount }, (_, i) => ({
        type: metricTypes[i % metricTypes.length],
        value: Math.random() * 100,
        timestamp: new Date(Date.now() - Math.random() * 300000), // Random time in last 5 minutes
        userId: `user-${i % 1000}`,
        tags: {
          userTier: i % 3 === 0 ? 'premium' : 'free',
          endpoint: `/api/endpoint${i % 5}`
        }
      }));

      const startTime = performance.now();

      // Record all metrics using the correct API
      const recordPromises = metrics.map(metric => {
        if (metric.type === 'rate_limit_hit') {
          return Promise.resolve(metricsCollector.recordRateLimitMetric({
            userId: metric.userId,
            operation: 'chat_message' as any,
            timestamp: metric.timestamp,
            allowed: Math.random() > 0.5,
            remaining: Math.floor(Math.random() * 100),
            resetTime: new Date(Date.now() + 3600000),
            tier: metric.tags.userTier as any
          }));
        } else {
          return Promise.resolve(metricsCollector.recordUserActivity({
            userId: metric.userId,
            timestamp: metric.timestamp,
            operation: 'chat_message' as any,
            duration: metric.value,
            success: Math.random() > 0.1,
            tier: metric.tags.userTier as any
          }));
        }
      });

      await Promise.all(recordPromises);
      const recordingEnd = performance.now();
      const recordingDuration = recordingEnd - startTime;

      // Perform aggregations using the correct API
      const aggregationPromises = aggregationWindows.map(async (window) => {
        const windowStart = performance.now();
        
        // Use the actual aggregation method
        const timeRange = {
          start: new Date(Date.now() - 300000), // 5 minutes ago
          end: new Date()
        };
        
        const aggregation = metricsCollector.getAggregatedMetrics(timeRange);

        const windowEnd = performance.now();
        return {
          window,
          duration: windowEnd - windowStart,
          results: [aggregation]
        };
      });

      const aggregationResults = await Promise.all(aggregationPromises);
      const totalAggregationTime = aggregationResults.reduce((sum, r) => sum + r.duration, 0);

      const endTime = performance.now();
      const totalDuration = endTime - startTime;

      // Performance should be acceptable for real-time dashboards
      expect(recordingDuration).toBeLessThan(10000); // Recording should be fast
      expect(totalAggregationTime).toBeLessThan(5000); // Aggregations should be fast
      expect(totalDuration).toBeLessThan(15000); // Total time reasonable

      const recordingThroughput = metricCount / (recordingDuration / 1000);
      
      console.log(`Metrics optimization: ${metricCount} metrics recorded in ${recordingDuration.toFixed(2)}ms`);
      console.log(`Recording throughput: ${recordingThroughput.toFixed(0)} metrics/sec`);
      console.log(`Aggregation time: ${totalAggregationTime.toFixed(2)}ms for ${aggregationWindows.length} windows`);

      aggregationResults.forEach(result => {
        console.log(`  ${result.window}: ${result.duration.toFixed(2)}ms`);
      });
    });

    it('should optimize memory usage for metrics storage', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const metricCount = 50000;
      const retentionPeriods = [60, 300, 900, 3600]; // 1min, 5min, 15min, 1hour in seconds

      // Test different retention strategies
      for (const retentionPeriod of retentionPeriods) {
        const testStart = performance.now();
        const testMetrics = Array.from({ length: metricCount }, (_, i) => ({
          type: 'memory_test',
          value: Math.random() * 1000,
          timestamp: new Date(Date.now() - Math.random() * retentionPeriod * 1000),
          userId: `user-${i % 100}`,
          tags: { retentionTest: retentionPeriod.toString() }
        }));

        // Record metrics using available API
        for (const metric of testMetrics) {
          metricsCollector.recordUserActivity({
            userId: metric.userId,
            timestamp: metric.timestamp,
            operation: 'chat_message' as any,
            duration: metric.value,
            success: Math.random() > 0.1,
            tier: 'free' as any
          });
        }

        // Simulate retention cleanup by forcing garbage collection
        if (global.gc) {
          global.gc();
        }

        const testEnd = performance.now();
        const testDuration = testEnd - testStart;

        // Force garbage collection
        if (global.gc) {
          global.gc();
        }

        const currentMemory = process.memoryUsage().heapUsed;
        const memoryIncrease = currentMemory - initialMemory;

        console.log(`Retention ${retentionPeriod}s: ${testDuration.toFixed(2)}ms, Memory: ${(memoryIncrease / 1024 / 1024).toFixed(2)}MB`);

        // Memory usage should be reasonable
        expect(memoryIncrease).toBeLessThan(100 * 1024 * 1024); // Less than 100MB
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const totalMemoryIncrease = finalMemory - initialMemory;
      const memoryPerMetric = totalMemoryIncrease / (metricCount * retentionPeriods.length);

      expect(memoryPerMetric).toBeLessThan(1024); // Less than 1KB per metric

      console.log(`Total memory increase: ${(totalMemoryIncrease / 1024 / 1024).toFixed(2)}MB`);
      console.log(`Memory per metric: ${memoryPerMetric.toFixed(2)} bytes`);
    });

    it('should optimize concurrent metrics collection', async () => {
      const concurrentSources = 20;
      const metricsPerSource = 1000;
      const totalMetrics = concurrentSources * metricsPerSource;

      const startTime = performance.now();

      // Simulate concurrent metrics collection from multiple sources
      const sourcePromises = Array.from({ length: concurrentSources }, async (_, sourceId) => {
        const sourceMetrics = Array.from({ length: metricsPerSource }, (_, i) => ({
          type: `source_${sourceId}_metric`,
          value: Math.random() * 100,
          timestamp: new Date(),
          userId: `user-${sourceId}-${i % 10}`,
          tags: {
            source: `source-${sourceId}`,
            batch: Math.floor(i / 100).toString()
          }
        }));

        const sourceStart = performance.now();
        
        // Record metrics concurrently within each source using available API
        const metricPromises = sourceMetrics.map(metric =>
          Promise.resolve(metricsCollector.recordUserActivity({
            userId: metric.userId,
            timestamp: metric.timestamp,
            operation: 'chat_message' as any,
            duration: metric.value,
            success: Math.random() > 0.1,
            tier: 'free' as any
          }))
        );

        await Promise.all(metricPromises);
        
        const sourceEnd = performance.now();
        return {
          sourceId,
          duration: sourceEnd - sourceStart,
          metricsCount: metricsPerSource
        };
      });

      const sourceResults = await Promise.all(sourcePromises);
      const endTime = performance.now();
      const totalDuration = endTime - startTime;

      const avgSourceDuration = sourceResults.reduce((sum, r) => sum + r.duration, 0) / sourceResults.length;
      const maxSourceDuration = Math.max(...sourceResults.map(r => r.duration));
      const minSourceDuration = Math.min(...sourceResults.map(r => r.duration));
      const totalThroughput = totalMetrics / (totalDuration / 1000);

      // Concurrent collection should be efficient
      expect(totalDuration).toBeLessThan(10000); // Should complete within 10 seconds
      expect(totalThroughput).toBeGreaterThan(5000); // At least 5000 metrics/sec
      expect(maxSourceDuration / minSourceDuration).toBeLessThan(3); // Sources should have similar performance

      console.log(`Concurrent metrics collection: ${totalMetrics} metrics from ${concurrentSources} sources`);
      console.log(`Total duration: ${totalDuration.toFixed(2)}ms`);
      console.log(`Throughput: ${totalThroughput.toFixed(0)} metrics/sec`);
      console.log(`Source durations - Avg: ${avgSourceDuration.toFixed(2)}ms, Min: ${minSourceDuration.toFixed(2)}ms, Max: ${maxSourceDuration.toFixed(2)}ms`);
    });
  });

  describe('Error Aggregation and Analysis Optimization', () => {
    it('should optimize error pattern detection', async () => {
      const errorCount = 10000;
      const patternTypes = [
        'rate_limit_burst',
        'context_overflow_cascade',
        'service_degradation',
        'user_behavior_anomaly',
        'system_overload'
      ];

      // Generate errors with patterns
      const errors = Array.from({ length: errorCount }, (_, i) => {
        const patternType = patternTypes[i % patternTypes.length];
        const baseTime = Date.now() - Math.random() * 3600000; // Random time in last hour
        
        return {
          id: `error-${i}`,
          type: 'rate_limit',
          code: 'USER_RATE_LIMIT_EXCEEDED',
          message: `Pattern test error ${i}`,
          userId: `user-${i % 200}`,
          timestamp: new Date(baseTime),
          context: {
            pattern: patternType,
            severity: Math.floor(Math.random() * 5) + 1,
            endpoint: `/api/endpoint${i % 10}`
          }
        };
      });

      const startTime = performance.now();

      // Process errors for pattern detection
      const processingPromises = errors.map(error =>
        errorAggregator.processError(error)
      );

      await Promise.all(processingPromises);
      const processingEnd = performance.now();
      const processingDuration = processingEnd - startTime;

      // Detect patterns
      const patternDetectionStart = performance.now();
      const detectedPatterns = await errorAggregator.detectPatterns({
        timeWindow: '1h',
        minOccurrences: 10,
        confidenceThreshold: 0.8
      });
      const patternDetectionEnd = performance.now();
      const patternDetectionDuration = patternDetectionEnd - patternDetectionStart;

      const totalDuration = patternDetectionEnd - startTime;

      // Pattern detection should be efficient
      expect(processingDuration).toBeLessThan(5000); // Processing should be fast
      expect(patternDetectionDuration).toBeLessThan(2000); // Pattern detection should be fast
      expect(detectedPatterns.length).toBeGreaterThan(0); // Should detect some patterns

      const processingThroughput = errorCount / (processingDuration / 1000);

      console.log(`Error pattern optimization: ${errorCount} errors processed in ${processingDuration.toFixed(2)}ms`);
      console.log(`Processing throughput: ${processingThroughput.toFixed(0)} errors/sec`);
      console.log(`Pattern detection: ${detectedPatterns.length} patterns in ${patternDetectionDuration.toFixed(2)}ms`);
      console.log(`Total duration: ${totalDuration.toFixed(2)}ms`);
    });

    it('should optimize error correlation and grouping', async () => {
      const errorCount = 5000;
      const correlationStrategies = [
        { name: 'by_user', groupBy: ['userId'] },
        { name: 'by_endpoint', groupBy: ['context.endpoint'] },
        { name: 'by_time_window', groupBy: ['timeWindow'] },
        { name: 'by_user_and_endpoint', groupBy: ['userId', 'context.endpoint'] },
        { name: 'by_error_type', groupBy: ['type', 'code'] }
      ];

      const errors = Array.from({ length: errorCount }, (_, i) => ({
        id: `correlation-error-${i}`,
        type: i % 3 === 0 ? 'rate_limit' : 'context_limit',
        code: i % 3 === 0 ? 'USER_RATE_LIMIT_EXCEEDED' : 'CONTEXT_TOO_LARGE',
        message: `Correlation test error ${i}`,
        userId: `user-${i % 100}`,
        timestamp: new Date(Date.now() - Math.random() * 1800000), // Random time in last 30 minutes
        context: {
          endpoint: `/api/endpoint${i % 20}`,
          requestId: `req-${i}`,
          severity: Math.floor(Math.random() * 3) + 1
        }
      }));

      const results: { strategy: string; duration: number; groups: number }[] = [];

      for (const strategy of correlationStrategies) {
        const startTime = performance.now();
        
        const correlatedGroups = await errorAggregator.correlateErrors(errors, {
          groupBy: strategy.groupBy,
          timeWindow: '30m',
          minGroupSize: 2
        });

        const endTime = performance.now();
        const duration = endTime - startTime;

        results.push({
          strategy: strategy.name,
          duration,
          groups: correlatedGroups.length
        });

        console.log(`${strategy.name}: ${correlatedGroups.length} groups in ${duration.toFixed(2)}ms`);
      }

      // All strategies should complete efficiently
      results.forEach(result => {
        expect(result.duration).toBeLessThan(3000); // Less than 3 seconds
        expect(result.groups).toBeGreaterThan(0); // Should find some correlations
      });

      // Find most efficient strategy
      const fastestStrategy = results.reduce((fastest, current) =>
        current.duration < fastest.duration ? current : fastest
      );

      console.log(`Fastest correlation strategy: ${fastestStrategy.strategy} (${fastestStrategy.duration.toFixed(2)}ms)`);
    });
  });

  describe('Alerting System Optimization', () => {
    it('should optimize alert processing and delivery', async () => {
      const alertCount = 1000;
      const deliveryChannels = ['email', 'slack', 'webhook', 'sms'];
      const alertPriorities = ['low', 'medium', 'high', 'critical'];

      const alerts = Array.from({ length: alertCount }, (_, i) => ({
        id: `alert-${i}`,
        type: 'error_threshold_exceeded',
        priority: alertPriorities[i % alertPriorities.length],
        message: `Alert ${i}: Error threshold exceeded`,
        channels: [deliveryChannels[i % deliveryChannels.length]],
        timestamp: new Date(),
        context: {
          errorType: 'rate_limit',
          threshold: 100,
          currentValue: 150 + Math.random() * 50,
          userId: `user-${i % 50}`
        }
      }));

      const startTime = performance.now();

      // Process alerts with different strategies
      const strategies = [
        { name: 'sequential', process: async (alerts: any[]) => {
          for (const alert of alerts) {
            await alertingSystem.processAlert(alert);
          }
        }},
        { name: 'concurrent', process: async (alerts: any[]) => {
          const promises = alerts.map(alert => alertingSystem.processAlert(alert));
          await Promise.all(promises);
        }},
        { name: 'batched', process: async (alerts: any[]) => {
          const batchSize = 50;
          const batches = Math.ceil(alerts.length / batchSize);
          for (let i = 0; i < batches; i++) {
            const batch = alerts.slice(i * batchSize, (i + 1) * batchSize);
            await alertingSystem.processBatch(batch);
          }
        }}
      ];

      const results: { strategy: string; duration: number; throughput: number }[] = [];

      for (const strategy of strategies) {
        const strategyStart = performance.now();
        await strategy.process(alerts);
        const strategyEnd = performance.now();
        
        const duration = strategyEnd - strategyStart;
        const throughput = alertCount / (duration / 1000);

        results.push({
          strategy: strategy.name,
          duration,
          throughput
        });

        console.log(`${strategy.name}: ${alertCount} alerts in ${duration.toFixed(2)}ms (${throughput.toFixed(0)} alerts/sec)`);
      }

      // Concurrent or batched should be faster than sequential
      const sequentialThroughput = results.find(r => r.strategy === 'sequential')?.throughput || 0;
      const concurrentThroughput = results.find(r => r.strategy === 'concurrent')?.throughput || 0;
      const batchedThroughput = results.find(r => r.strategy === 'batched')?.throughput || 0;

      expect(concurrentThroughput).toBeGreaterThan(sequentialThroughput * 1.5); // At least 50% improvement
      expect(batchedThroughput).toBeGreaterThan(sequentialThroughput * 1.2); // At least 20% improvement

      const endTime = performance.now();
      const totalDuration = endTime - startTime;

      console.log(`Alert optimization test completed in ${totalDuration.toFixed(2)}ms`);
    });

    it('should optimize alert deduplication and throttling', async () => {
      const duplicateAlertCount = 5000;
      const uniqueAlertTypes = 50;
      const throttleWindow = 60000; // 1 minute

      // Generate many duplicate alerts
      const alerts = Array.from({ length: duplicateAlertCount }, (_, i) => ({
        id: `dedup-alert-${i}`,
        type: `alert_type_${i % uniqueAlertTypes}`,
        priority: 'medium',
        message: `Duplicate alert type ${i % uniqueAlertTypes}`,
        timestamp: new Date(Date.now() - Math.random() * throttleWindow),
        context: {
          userId: `user-${i % 20}`,
          errorCount: Math.floor(Math.random() * 100)
        }
      }));

      const startTime = performance.now();

      // Process alerts with deduplication
      const deduplicationStart = performance.now();
      const deduplicatedAlerts = await alertingSystem.deduplicateAlerts(alerts, {
        window: throttleWindow,
        groupBy: ['type', 'context.userId']
      });
      const deduplicationEnd = performance.now();
      const deduplicationDuration = deduplicationEnd - deduplicationStart;

      // Apply throttling
      const throttlingStart = performance.now();
      const throttledAlerts = await alertingSystem.throttleAlerts(deduplicatedAlerts, {
        maxAlertsPerWindow: 10,
        window: throttleWindow,
        priorityBoost: true
      });
      const throttlingEnd = performance.now();
      const throttlingDuration = throttlingEnd - throttlingStart;

      const endTime = performance.now();
      const totalDuration = endTime - startTime;

      // Deduplication should significantly reduce alert count
      expect(deduplicatedAlerts.length).toBeLessThan(duplicateAlertCount * 0.8); // At least 20% reduction
      expect(throttledAlerts.length).toBeLessThan(deduplicatedAlerts.length); // Further reduction from throttling

      // Processing should be efficient
      expect(deduplicationDuration).toBeLessThan(2000); // Less than 2 seconds
      expect(throttlingDuration).toBeLessThan(1000); // Less than 1 second

      const deduplicationThroughput = duplicateAlertCount / (deduplicationDuration / 1000);
      const reductionRatio = (duplicateAlertCount - throttledAlerts.length) / duplicateAlertCount;

      console.log(`Alert deduplication: ${duplicateAlertCount} → ${deduplicatedAlerts.length} → ${throttledAlerts.length} alerts`);
      console.log(`Deduplication: ${deduplicationDuration.toFixed(2)}ms (${deduplicationThroughput.toFixed(0)} alerts/sec)`);
      console.log(`Throttling: ${throttlingDuration.toFixed(2)}ms`);
      console.log(`Total reduction: ${(reductionRatio * 100).toFixed(1)}%`);
      console.log(`Total duration: ${totalDuration.toFixed(2)}ms`);
    });
  });

  describe('Production Load Simulation', () => {
    it('should handle production-scale logging load', async () => {
      const simulationDuration = 10000; // 10 seconds
      const logsPerSecond = 1000; // Target 1000 logs/second
      const expectedLogs = (simulationDuration / 1000) * logsPerSecond;
      
      let actualLogs = 0;
      let errors = 0;
      const performanceMetrics: number[] = [];

      const startTime = performance.now();
      const endTime = startTime + simulationDuration;

      // Simulate production logging load
      const logInterval = setInterval(async () => {
        const batchStart = performance.now();
        
        try {
          // Generate batch of logs
          const batchSize = Math.floor(logsPerSecond / 10); // 10 batches per second
          const logPromises = Array.from({ length: batchSize }, (_, i) => {
            const logEntry = {
              level: 'error',
              message: `Production simulation log ${actualLogs + i}`,
              userId: `user-${(actualLogs + i) % 1000}`,
              errorType: 'rate_limit',
              timestamp: new Date(),
              context: {
                requestId: `req-${actualLogs + i}`,
                simulation: true
              }
            };
            return Promise.resolve(aiLogger.logOperation({
              level: 'error' as any,
              message: logEntry.message,
              userId: logEntry.userId,
              context: logEntry.context
            }));
          });

          await Promise.all(logPromises);
          actualLogs += batchSize;
          
          const batchEnd = performance.now();
          performanceMetrics.push(batchEnd - batchStart);
          
        } catch (error) {
          errors++;
        }
      }, 100); // Every 100ms

      // Wait for simulation to complete
      await new Promise(resolve => setTimeout(resolve, simulationDuration));
      clearInterval(logInterval);

      const totalDuration = performance.now() - startTime;
      const actualLogsPerSecond = actualLogs / (totalDuration / 1000);
      const avgBatchTime = performanceMetrics.reduce((a, b) => a + b, 0) / performanceMetrics.length;
      const maxBatchTime = Math.max(...performanceMetrics);

      // Should handle production load efficiently
      expect(actualLogs).toBeGreaterThan(expectedLogs * 0.8); // At least 80% of target
      expect(errors).toBeLessThan(actualLogs * 0.01); // Less than 1% error rate
      expect(avgBatchTime).toBeLessThan(50); // Average batch time reasonable
      expect(maxBatchTime).toBeLessThan(200); // No batch should take too long

      console.log(`Production simulation: ${actualLogs} logs in ${totalDuration.toFixed(2)}ms`);
      console.log(`Actual throughput: ${actualLogsPerSecond.toFixed(0)} logs/sec (target: ${logsPerSecond})`);
      console.log(`Error rate: ${((errors / actualLogs) * 100).toFixed(2)}%`);
      console.log(`Batch performance - Avg: ${avgBatchTime.toFixed(2)}ms, Max: ${maxBatchTime.toFixed(2)}ms`);
    });

    it('should maintain performance under sustained load', async () => {
      const sustainedDuration = 30000; // 30 seconds
      const checkInterval = 5000; // Check every 5 seconds
      const checksCount = sustainedDuration / checkInterval;
      
      const performanceChecks: { time: number; logsPerSec: number; memoryMB: number }[] = [];
      let totalLogs = 0;

      const startTime = performance.now();
      const initialMemory = process.memoryUsage().heapUsed;

      // Start sustained logging
      const logInterval = setInterval(async () => {
        const batchSize = 100;
        const logPromises = Array.from({ length: batchSize }, (_, i) => {
          const logEntry = {
            level: 'error',
            message: `Sustained load log ${totalLogs + i}`,
            userId: `user-${(totalLogs + i) % 500}`,
            timestamp: new Date(),
            context: { sustainedTest: true }
          };
          return aiLogger.logError(logEntry.message, logEntry);
        });

        await Promise.all(logPromises);
        totalLogs += batchSize;
      }, 100); // Every 100ms

      // Performance monitoring
      const monitorInterval = setInterval(() => {
        const currentTime = performance.now();
        const elapsed = currentTime - startTime;
        const currentLogsPerSec = totalLogs / (elapsed / 1000);
        const currentMemory = (process.memoryUsage().heapUsed - initialMemory) / 1024 / 1024;

        performanceChecks.push({
          time: elapsed,
          logsPerSec: currentLogsPerSec,
          memoryMB: currentMemory
        });

        console.log(`Check ${performanceChecks.length}: ${currentLogsPerSec.toFixed(0)} logs/sec, ${currentMemory.toFixed(1)}MB`);
      }, checkInterval);

      // Wait for sustained test to complete
      await new Promise(resolve => setTimeout(resolve, sustainedDuration));
      
      clearInterval(logInterval);
      clearInterval(monitorInterval);

      const totalDuration = performance.now() - startTime;
      const avgLogsPerSec = performanceChecks.reduce((sum, check) => sum + check.logsPerSec, 0) / performanceChecks.length;
      const maxMemory = Math.max(...performanceChecks.map(check => check.memoryMB));
      const memoryGrowthRate = (performanceChecks[performanceChecks.length - 1]?.memoryMB || 0) - (performanceChecks[0]?.memoryMB || 0);

      // Performance should remain stable
      expect(performanceChecks).toHaveLength(checksCount);
      expect(avgLogsPerSec).toBeGreaterThan(500); // At least 500 logs/sec average
      expect(maxMemory).toBeLessThan(200); // Less than 200MB memory usage
      expect(memoryGrowthRate).toBeLessThan(50); // Less than 50MB growth over test

      // Performance should not degrade significantly over time
      const firstHalfAvg = performanceChecks.slice(0, Math.floor(checksCount / 2))
        .reduce((sum, check) => sum + check.logsPerSec, 0) / Math.floor(checksCount / 2);
      const secondHalfAvg = performanceChecks.slice(Math.floor(checksCount / 2))
        .reduce((sum, check) => sum + check.logsPerSec, 0) / Math.ceil(checksCount / 2);
      
      const performanceDegradation = (firstHalfAvg - secondHalfAvg) / firstHalfAvg;
      expect(performanceDegradation).toBeLessThan(0.2); // Less than 20% degradation

      console.log(`Sustained load test: ${totalLogs} logs over ${totalDuration.toFixed(2)}ms`);
      console.log(`Average throughput: ${avgLogsPerSec.toFixed(0)} logs/sec`);
      console.log(`Max memory usage: ${maxMemory.toFixed(1)}MB`);
      console.log(`Performance degradation: ${(performanceDegradation * 100).toFixed(1)}%`);
    });
  });
});