/**
 * @file websocket-stress.test.ts
 * WebSocket stress testing and network simulation for AI error handling
 * 
 * This test suite covers:
 * - WebSocket error handling under network stress
 * - Connection stability during high load
 * - Memory management with many concurrent connections
 * - Recovery from network failures
 */

import { WebSocketErrorManager } from '../../src/services/websocketErrorManager';
import { AIErrorHandler } from '../../src/services/ai/aiErrorHandler';
import { performance } from 'perf_hooks';
import { EventEmitter } from 'events';

// Mock the logger to reduce noise in tests
jest.mock('../../src/lib/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

describe('WebSocket Stress Testing', () => {
  let errorManager: WebSocketErrorManager;
  let errorHandler: AIErrorHandler;
  let mockIo: any;

  beforeEach(() => {
    jest.clearAllMocks();
    
    mockIo = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn(),
      sockets: new Map(),
      engine: {
        clientsCount: 0
      }
    };

    errorManager = new WebSocketErrorManager();
    errorHandler = new AIErrorHandler();
    errorManager.initialize(mockIo);
  });

  describe('Network Stress Simulation', () => {
    it('should handle massive concurrent WebSocket connections', async () => {
      const connectionCount = 10000;
      const errorBroadcastCount = 1000;
      
      // Create many mock sockets
      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `stress-socket-${i}`,
        emit: jest.fn(),
        data: { user: { userId: `stress-user-${i % 1000}` } }, // 1000 unique users
        connected: true,
        rooms: new Set([`user-${i % 1000}`])
      }));

      const testError = {
        type: 'rate_limit',
        code: 'USER_RATE_LIMIT_EXCEEDED',
        message: 'Rate limit exceeded under stress',
        userMessage: 'System is under high load, please wait',
        retryable: true,
        retryAfter: 120,
        timestamp: new Date()
      };

      const startTime = performance.now();

      // Broadcast errors to random sockets
      const promises = Array.from({ length: errorBroadcastCount }, (_, i) => {
        const randomSocket = sockets[Math.floor(Math.random() * connectionCount)];
        return Promise.resolve(errorManager.sendAIError(
          randomSocket as any,
          `stress-msg-${i}`,
          `stress-chat-${i % 100}`,
          testError as any
        ));
      });

      await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle massive load efficiently
      expect(duration).toBeLessThan(5000); // Less than 5 seconds
      
      // Count total emissions across all sockets
      const totalEmissions = sockets.reduce((sum, socket) => 
        sum + socket.emit.mock.calls.length, 0
      );
      expect(totalEmissions).toBe(errorBroadcastCount);

      console.log(`Stress test: ${errorBroadcastCount} broadcasts to ${connectionCount} connections in ${duration.toFixed(2)}ms`);
      console.log(`Throughput: ${(errorBroadcastCount / (duration / 1000)).toFixed(0)} broadcasts/second`);
    });

    it('should handle network partitions and reconnections', async () => {
      const connectionCount = 500;
      const partitionDuration = 1000; // 1 second partition
      const eventsPerConnection = 5;
      
      let partitionActive = false;
      let reconnectionCount = 0;
      let partitionErrors = 0;

      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `partition-socket-${i}`,
        emit: jest.fn().mockImplementation(() => {
          if (partitionActive) {
            partitionErrors++;
            throw new Error('Network partition - connection lost');
          }
          return Promise.resolve();
        }),
        data: { user: { userId: `partition-user-${i}` } },
        connected: !partitionActive,
        reconnect: jest.fn(() => {
          reconnectionCount++;
          partitionActive = false;
        })
      }));

      const testError = {
        type: 'network',
        code: 'NETWORK_PARTITION',
        message: 'Network partition detected',
        userMessage: 'Connection temporarily lost',
        retryable: true,
        timestamp: new Date()
      };

      const startTime = performance.now();

      // Start sending events
      const eventPromises = sockets.map(async (socket, i) => {
        const socketEvents = [];
        
        for (let j = 0; j < eventsPerConnection; j++) {
          // Simulate network partition halfway through
          if (j === Math.floor(eventsPerConnection / 2)) {
            partitionActive = true;
            setTimeout(() => {
              partitionActive = false;
              socket.connected = true;
            }, partitionDuration);
          }

          try {
            await errorManager.sendAIError(
              socket as any,
              `partition-msg-${i}-${j}`,
              `partition-chat-${i}`,
              testError as any
            );
            socketEvents.push('success');
          } catch (error) {
            socketEvents.push('partition_error');
            // Simulate reconnection attempt
            await new Promise(resolve => setTimeout(resolve, 100));
            socket.reconnect();
          }
        }
        
        return socketEvents;
      });

      const results = await Promise.all(eventPromises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle partitions gracefully
      expect(duration).toBeLessThan(10000); // Should complete despite partitions
      expect(partitionErrors).toBeGreaterThan(0); // Should have encountered partition errors
      expect(results).toHaveLength(connectionCount);

      const totalEvents = results.reduce((sum, events) => sum + events.length, 0);
      const successfulEvents = results.reduce((sum, events) => 
        sum + events.filter(e => e === 'success').length, 0
      );

      console.log(`Network partition test: ${totalEvents} total events, ${successfulEvents} successful`);
      console.log(`Partition errors: ${partitionErrors}, Reconnections: ${reconnectionCount}`);
      console.log(`Success rate: ${((successfulEvents / totalEvents) * 100).toFixed(1)}%`);
    });

    it('should handle varying network latencies', async () => {
      const connectionCount = 200;
      const latencyProfiles = [
        { name: 'low', delay: 10, probability: 0.4 },      // 40% low latency
        { name: 'medium', delay: 100, probability: 0.3 },   // 30% medium latency
        { name: 'high', delay: 500, probability: 0.2 },     // 20% high latency
        { name: 'timeout', delay: 2000, probability: 0.1 }  // 10% timeout
      ];

      const sockets = Array.from({ length: connectionCount }, (_, i) => {
        // Assign latency profile based on probabilities
        const random = Math.random();
        let cumulativeProbability = 0;
        let profile = latencyProfiles[0];
        
        for (const p of latencyProfiles) {
          cumulativeProbability += p.probability;
          if (random <= cumulativeProbability) {
            profile = p;
            break;
          }
        }

        return {
          id: `latency-socket-${i}`,
          latencyProfile: profile,
          emit: jest.fn().mockImplementation(() => {
            return new Promise((resolve, reject) => {
              setTimeout(() => {
                if (profile.name === 'timeout' && Math.random() < 0.5) {
                  reject(new Error('Network timeout'));
                } else {
                  resolve(undefined);
                }
              }, profile.delay);
            });
          }),
          data: { user: { userId: `latency-user-${i}` } },
          connected: true
        };
      });

      const testError = {
        type: 'service_overload',
        code: 'HIGH_LATENCY_DETECTED',
        message: 'High network latency detected',
        userMessage: 'Connection is slow, please be patient',
        retryable: true,
        timestamp: new Date()
      };

      const startTime = performance.now();
      let successCount = 0;
      let timeoutCount = 0;

      // Send events to all sockets concurrently
      const promises = sockets.map(async (socket, i) => {
        try {
          await errorManager.sendAIError(
            socket as any,
            `latency-msg-${i}`,
            `latency-chat-${i}`,
            testError as any
          );
          successCount++;
          return { status: 'success', latency: socket.latencyProfile.name };
        } catch (error) {
          timeoutCount++;
          return { status: 'timeout', latency: socket.latencyProfile.name };
        }
      });

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const duration = endTime - startTime;

      // Should handle varying latencies appropriately
      expect(results).toHaveLength(connectionCount);
      expect(successCount + timeoutCount).toBe(connectionCount);

      // Analyze results by latency profile
      const profileStats = latencyProfiles.reduce((stats, profile) => {
        const profileResults = results.filter(r => r.latency === profile.name);
        stats[profile.name] = {
          total: profileResults.length,
          success: profileResults.filter(r => r.status === 'success').length,
          timeout: profileResults.filter(r => r.status === 'timeout').length
        };
        return stats;
      }, {} as any);

      console.log(`Latency test completed in ${duration.toFixed(2)}ms`);
      console.log(`Overall success rate: ${((successCount / connectionCount) * 100).toFixed(1)}%`);
      console.log('Profile breakdown:', profileStats);

      // High latency connections should have more timeouts
      expect(profileStats.timeout?.timeout || 0).toBeGreaterThan(profileStats.low?.timeout || 0);
    });
  });

  describe('Connection Stability Under Load', () => {
    it('should maintain connection stability during error bursts', async () => {
      const connectionCount = 1000;
      const burstCount = 5;
      const eventsPerBurst = 200;
      const burstInterval = 500; // 500ms between bursts
      
      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `burst-socket-${i}`,
        emit: jest.fn(),
        data: { user: { userId: `burst-user-${i % 100}` } },
        connected: true,
        disconnectCount: 0,
        reconnectCount: 0
      }));

      const errors = [
        { type: 'rate_limit', code: 'BURST_RATE_LIMIT', message: 'Burst rate limit' },
        { type: 'context_limit', code: 'BURST_CONTEXT_LIMIT', message: 'Burst context limit' },
        { type: 'service_overload', code: 'BURST_OVERLOAD', message: 'Burst service overload' }
      ];

      let totalEventsSent = 0;
      const burstTimings: number[] = [];

      for (let burst = 0; burst < burstCount; burst++) {
        const burstStart = performance.now();
        
        // Send burst of events
        const burstPromises = Array.from({ length: eventsPerBurst }, (_, i) => {
          const socket = sockets[i % connectionCount];
          const error = errors[i % errors.length];
          
          return Promise.resolve(errorManager.sendAIError(
            socket as any,
            `burst-msg-${burst}-${i}`,
            `burst-chat-${burst}`,
            { ...error, timestamp: new Date() } as any
          ));
        });

        await Promise.all(burstPromises);
        totalEventsSent += eventsPerBurst;
        
        const burstEnd = performance.now();
        burstTimings.push(burstEnd - burstStart);

        console.log(`Burst ${burst + 1}/${burstCount} completed: ${eventsPerBurst} events in ${(burstEnd - burstStart).toFixed(2)}ms`);

        // Wait before next burst
        if (burst < burstCount - 1) {
          await new Promise(resolve => setTimeout(resolve, burstInterval));
        }
      }

      const avgBurstTime = burstTimings.reduce((a, b) => a + b, 0) / burstTimings.length;
      const maxBurstTime = Math.max(...burstTimings);
      const minBurstTime = Math.min(...burstTimings);

      // Connection stability should be maintained
      expect(avgBurstTime).toBeLessThan(2000); // Average burst time reasonable
      expect(maxBurstTime).toBeLessThan(5000); // No burst should take too long
      expect(totalEventsSent).toBe(burstCount * eventsPerBurst);

      // All sockets should have received events
      const socketsWithEvents = sockets.filter(s => s.emit.mock.calls.length > 0);
      expect(socketsWithEvents.length).toBeGreaterThan(connectionCount * 0.8); // At least 80% of sockets used

      console.log(`Burst stability test: ${totalEventsSent} total events across ${burstCount} bursts`);
      console.log(`Burst timings - Avg: ${avgBurstTime.toFixed(2)}ms, Min: ${minBurstTime.toFixed(2)}ms, Max: ${maxBurstTime.toFixed(2)}ms`);
    });

    it('should handle graceful degradation under extreme load', async () => {
      const extremeConnectionCount = 50000;
      const eventCount = 10000;
      const degradationThreshold = 1000; // Start degrading after 1000ms
      
      let degradationActivated = false;
      let degradedEvents = 0;
      let normalEvents = 0;

      // Create extreme number of connections
      const sockets = Array.from({ length: extremeConnectionCount }, (_, i) => ({
        id: `extreme-socket-${i}`,
        emit: jest.fn().mockImplementation(() => {
          // Simulate processing time that increases with load
          const processingTime = Math.random() * 10;
          return new Promise(resolve => setTimeout(resolve, processingTime));
        }),
        data: { user: { userId: `extreme-user-${i % 5000}` } },
        connected: true
      }));

      const testError = {
        type: 'system_overload',
        code: 'EXTREME_LOAD_DETECTED',
        message: 'System under extreme load',
        userMessage: 'System is very busy, some features may be limited',
        retryable: true,
        timestamp: new Date()
      };

      const startTime = performance.now();

      // Send events and monitor performance
      const promises = Array.from({ length: eventCount }, async (_, i) => {
        const eventStart = performance.now();
        const socket = sockets[i % extremeConnectionCount];
        
        try {
          await errorManager.sendAIError(
            socket as any,
            `extreme-msg-${i}`,
            `extreme-chat-${i % 1000}`,
            testError as any
          );
          
          const eventEnd = performance.now();
          const eventDuration = eventEnd - eventStart;
          
          if (eventDuration > degradationThreshold) {
            degradationActivated = true;
            degradedEvents++;
          } else {
            normalEvents++;
          }
          
          return { status: 'success', duration: eventDuration };
        } catch (error) {
          return { status: 'error', duration: performance.now() - eventStart };
        }
      });

      const results = await Promise.all(promises);
      const endTime = performance.now();
      const totalDuration = endTime - startTime;

      const successfulEvents = results.filter(r => r.status === 'success').length;
      const avgEventDuration = results.reduce((sum, r) => sum + r.duration, 0) / results.length;

      // System should handle extreme load with graceful degradation
      expect(results).toHaveLength(eventCount);
      expect(successfulEvents).toBeGreaterThan(eventCount * 0.7); // At least 70% success rate
      expect(totalDuration).toBeLessThan(30000); // Should complete within 30 seconds

      console.log(`Extreme load test: ${eventCount} events to ${extremeConnectionCount} connections`);
      console.log(`Total duration: ${totalDuration.toFixed(2)}ms`);
      console.log(`Success rate: ${((successfulEvents / eventCount) * 100).toFixed(1)}%`);
      console.log(`Average event duration: ${avgEventDuration.toFixed(2)}ms`);
      console.log(`Degradation activated: ${degradationActivated}, Degraded events: ${degradedEvents}`);
    });
  });

  describe('Memory Management Under WebSocket Load', () => {
    it('should manage memory efficiently with connection churn', async () => {
      const initialMemory = process.memoryUsage().heapUsed;
      const connectionCycles = 100;
      const connectionsPerCycle = 500;
      const eventsPerConnection = 3;
      
      let totalConnections = 0;
      let totalEvents = 0;
      const memorySnapshots: number[] = [];

      for (let cycle = 0; cycle < connectionCycles; cycle++) {
        // Create connections for this cycle
        const cycleSockets = Array.from({ length: connectionsPerCycle }, (_, i) => ({
          id: `churn-socket-${cycle}-${i}`,
          emit: jest.fn(),
          data: { user: { userId: `churn-user-${cycle}-${i}` } },
          connected: true,
          disconnect: jest.fn()
        }));

        totalConnections += connectionsPerCycle;

        // Send events to these connections
        const eventPromises = cycleSockets.flatMap((socket, i) =>
          Array.from({ length: eventsPerConnection }, (_, j) => {
            const error = {
              type: 'connection_churn',
              code: 'CHURN_TEST',
              message: `Churn test event ${j}`,
              timestamp: new Date()
            };
            return Promise.resolve(errorManager.sendAIError(
              socket as any,
              `churn-msg-${cycle}-${i}-${j}`,
              `churn-chat-${cycle}`,
              error as any
            ));
          })
        );

        await Promise.all(eventPromises);
        totalEvents += connectionsPerCycle * eventsPerConnection;

        // Simulate connection cleanup
        cycleSockets.forEach(socket => socket.disconnect());

        // Take memory snapshot
        const currentMemory = process.memoryUsage().heapUsed;
        memorySnapshots.push(currentMemory);

        // Force garbage collection periodically
        if (cycle % 10 === 0 && global.gc) {
          global.gc();
        }

        // Small delay between cycles
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const totalMemoryIncrease = finalMemory - initialMemory;
      const memoryPerConnection = totalMemoryIncrease / totalConnections;
      const memoryPerEvent = totalMemoryIncrease / totalEvents;

      // Memory usage should be reasonable despite connection churn
      expect(memoryPerConnection).toBeLessThan(2048); // Less than 2KB per connection
      expect(memoryPerEvent).toBeLessThan(512); // Less than 512 bytes per event

      // Memory should not grow indefinitely
      const memoryGrowthRate = (finalMemory - initialMemory) / initialMemory;
      expect(memoryGrowthRate).toBeLessThan(2.0); // Less than 200% growth

      console.log(`Connection churn test: ${totalConnections} connections, ${totalEvents} events`);
      console.log(`Memory increase: ${(totalMemoryIncrease / 1024 / 1024).toFixed(2)}MB`);
      console.log(`Memory per connection: ${memoryPerConnection.toFixed(2)} bytes`);
      console.log(`Memory per event: ${memoryPerEvent.toFixed(2)} bytes`);
      console.log(`Memory growth rate: ${(memoryGrowthRate * 100).toFixed(1)}%`);
    });

    it('should handle memory pressure during WebSocket operations', async () => {
      const memoryPressureThreshold = 50 * 1024 * 1024; // 50MB threshold
      const connectionCount = 5000;
      const eventsPerConnection = 10;
      
      let memoryPressureDetected = false;
      let operationsUnderPressure = 0;
      let totalOperations = 0;

      const sockets = Array.from({ length: connectionCount }, (_, i) => ({
        id: `pressure-socket-${i}`,
        emit: jest.fn(),
        data: { user: { userId: `pressure-user-${i % 1000}` } },
        connected: true
      }));

      const initialMemory = process.memoryUsage().heapUsed;

      for (let i = 0; i < connectionCount; i++) {
        const socket = sockets[i];
        
        for (let j = 0; j < eventsPerConnection; j++) {
          const currentMemory = process.memoryUsage().heapUsed;
          const memoryIncrease = currentMemory - initialMemory;
          
          if (memoryIncrease > memoryPressureThreshold) {
            memoryPressureDetected = true;
            operationsUnderPressure++;
            
            // Simulate memory pressure response - force GC
            if (global.gc) {
              global.gc();
            }
            
            // Reduce operation complexity under pressure
            await new Promise(resolve => setTimeout(resolve, 1));
          }

          const error = {
            type: 'memory_pressure',
            code: 'MEMORY_PRESSURE_TEST',
            message: `Memory pressure test event ${j}`,
            timestamp: new Date()
          };

          await errorManager.sendAIError(
            socket as any,
            `pressure-msg-${i}-${j}`,
            `pressure-chat-${i}`,
            error as any
          );

          totalOperations++;

          // Periodic cleanup
          if (totalOperations % 1000 === 0) {
            if (global.gc) {
              global.gc();
            }
          }
        }

        // Small delay between connections
        if (i % 100 === 0) {
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      }

      const finalMemory = process.memoryUsage().heapUsed;
      const totalMemoryIncrease = finalMemory - initialMemory;

      // Should handle memory pressure gracefully
      expect(totalOperations).toBe(connectionCount * eventsPerConnection);
      expect(totalMemoryIncrease).toBeLessThan(200 * 1024 * 1024); // Less than 200MB total

      if (memoryPressureDetected) {
        expect(operationsUnderPressure).toBeGreaterThan(0);
        console.log(`Memory pressure detected: ${operationsUnderPressure}/${totalOperations} operations under pressure`);
      }

      console.log(`Memory pressure test: ${totalOperations} operations completed`);
      console.log(`Total memory increase: ${(totalMemoryIncrease / 1024 / 1024).toFixed(2)}MB`);
      console.log(`Memory pressure detected: ${memoryPressureDetected}`);
    });
  });
});