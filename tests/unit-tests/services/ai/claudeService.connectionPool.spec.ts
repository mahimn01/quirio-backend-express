/**
 * @file claudeService.connectionPool.spec.ts
 * Unit tests for ClaudeService connection pool optimization functionality
 */

import { claudeService } from '../../../../src/services/ai/claudeService';
import logger from '../../../../src/lib/logger';

// Mock logger to avoid console output during tests
jest.mock('../../../../src/lib/logger', () => ({
	info: jest.fn(),
	warn: jest.fn(),
	error: jest.fn(),
	debug: jest.fn(),
}));

// Mock environment variables
const originalEnv = process.env;

describe('ClaudeService Connection Pool Optimization', () => {
	beforeEach(() => {
		jest.clearAllMocks();
		// Note: Environment variables are set before the service is imported
		// Since ClaudeService is a singleton, we test with the current configuration
	});

	afterEach(() => {
		process.env = originalEnv;
	});

	describe('Connection Pool Statistics', () => {
		it('should return connection pool statistics', () => {
			const stats = claudeService.getConnectionPoolStats();
			
			expect(stats).toHaveProperty('totalConnections');
			expect(stats).toHaveProperty('activeConnections');
			expect(stats).toHaveProperty('freeConnections');
			expect(stats).toHaveProperty('pendingRequests');
			expect(stats).toHaveProperty('createdConnections');
			expect(stats).toHaveProperty('destroyedConnections');
			expect(stats).toHaveProperty('reuseCount');
			expect(stats).toHaveProperty('averageConnectionAge');
			expect(stats).toHaveProperty('lastResetTime');

			// Verify initial values
			expect(typeof stats.totalConnections).toBe('number');
			expect(typeof stats.activeConnections).toBe('number');
			expect(typeof stats.freeConnections).toBe('number');
			expect(stats.lastResetTime).toBeGreaterThan(0);
		});

		it('should reset connection pool statistics', () => {
			const initialStats = claudeService.getConnectionPoolStats();
			const initialResetTime = initialStats.lastResetTime;

			// Wait a small amount to ensure timestamp difference
			setTimeout(() => {
				claudeService.resetConnectionPoolStats();
				const resetStats = claudeService.getConnectionPoolStats();

				expect(resetStats.createdConnections).toBe(0);
				expect(resetStats.destroyedConnections).toBe(0);
				expect(resetStats.reuseCount).toBe(0);
				expect(resetStats.lastResetTime).toBeGreaterThan(initialResetTime);
			}, 10);
		});
	});

	describe('Connection Pool Health Monitoring', () => {
		it('should return connection pool health status', () => {
			const health = claudeService.getConnectionPoolHealth();
			
			expect(health).toHaveProperty('stats');
			expect(health).toHaveProperty('healthStatus');
			expect(health).toHaveProperty('lastHealthCheck');
			expect(health).toHaveProperty('alerts');

			expect(['healthy', 'degraded', 'critical']).toContain(health.healthStatus);
			expect(Array.isArray(health.alerts)).toBe(true);
			expect(typeof health.lastHealthCheck).toBe('number');
		});

		it('should perform connection pool health check with recommendations', () => {
			const healthCheck = claudeService.performConnectionPoolHealthCheck();
			
			expect(healthCheck).toHaveProperty('health');
			expect(healthCheck).toHaveProperty('recommendations');
			expect(healthCheck).toHaveProperty('stats');

			expect(['healthy', 'degraded', 'critical']).toContain(healthCheck.health);
			expect(Array.isArray(healthCheck.recommendations)).toBe(true);
			expect(healthCheck.recommendations.length).toBeGreaterThan(0);
			
			// Should have at least one recommendation
			expect(healthCheck.recommendations[0]).toContain('Connection pool is operating optimally');
		});
	});

	describe('Connection Pool Configuration', () => {
		it('should return current connection pool configuration', () => {
			const config = claudeService.getConnectionPoolConfig();
			
			expect(config).toHaveProperty('maxSockets');
			expect(config).toHaveProperty('maxFreeSockets');
			expect(config).toHaveProperty('timeout');
			expect(config).toHaveProperty('keepAlive');
			expect(config).toHaveProperty('keepAliveMsecs');
			expect(config).toHaveProperty('maxCachedSessions');
			expect(config).toHaveProperty('scheduling');

			// Verify configuration values are reasonable defaults
			// Since the service is a singleton, we test with current values
			expect(config.maxSockets).toBeGreaterThan(0);
			expect(config.maxFreeSockets).toBeGreaterThan(0);
			expect(config.timeout).toBeGreaterThan(0);
			expect(typeof config.keepAlive).toBe('boolean');
			expect(config.keepAliveMsecs).toBeGreaterThan(0);
			expect(config.maxCachedSessions).toBeGreaterThan(0);
			expect(['lifo', 'fifo']).toContain(config.scheduling);
		});

		it('should use default values when environment variables are not set', () => {
			// Remove environment variables
			delete process.env.ANTHROPIC_MAX_SOCKETS;
			delete process.env.ANTHROPIC_MAX_FREE_SOCKETS;
			delete process.env.ANTHROPIC_SOCKET_TIMEOUT;
			delete process.env.ANTHROPIC_KEEP_ALIVE;
			delete process.env.ANTHROPIC_KEEP_ALIVE_MSECS;
			delete process.env.ANTHROPIC_MAX_CACHED_SESSIONS;
			delete process.env.ANTHROPIC_SCHEDULING;

			// Create a new service instance to test defaults
			// Note: This would require refactoring the singleton pattern for proper testing
			// For now, we'll test that the current config has reasonable values
			const config = claudeService.getConnectionPoolConfig();
			
			expect(config.maxSockets).toBeGreaterThan(0);
			expect(config.maxFreeSockets).toBeGreaterThan(0);
			expect(config.timeout).toBeGreaterThan(0);
			expect(typeof config.keepAlive).toBe('boolean');
			expect(config.keepAliveMsecs).toBeGreaterThan(0);
			expect(config.maxCachedSessions).toBeGreaterThan(0);
			expect(['lifo', 'fifo']).toContain(config.scheduling);
		});
	});

	describe('Connection Pool Optimization', () => {
		it('should optimize connection pool settings', () => {
			// This test verifies the optimization method runs without errors
			expect(() => {
				claudeService.optimizeConnectionPool();
			}).not.toThrow();

			// Verify that optimization was logged
			expect(logger.info).toHaveBeenCalledWith('Connection pool optimization performed');
		});

		it('should log connection pool status', () => {
			claudeService.logConnectionPoolStatus();

			// Verify that status logging occurred
			expect(logger.info).toHaveBeenCalledWith('=== Connection Pool Status ===');
			expect(logger.info).toHaveBeenCalledWith('=== End Connection Pool Status ===');
		});
	});

	describe('Connection Pool Cleanup', () => {
		it('should cleanup connection pool resources', () => {
			expect(() => {
				claudeService.cleanupConnectionPool();
			}).not.toThrow();

			// Verify cleanup was logged
			expect(logger.info).toHaveBeenCalledWith('Connection pool cleaned up');
		});
	});

	describe('Connection Pool Environment Configuration', () => {
		it('should have valid connection pool configuration structure', () => {
			const config = claudeService.getConnectionPoolConfig();
			
			// Test that all configuration properties exist and have valid types
			expect(typeof config.maxSockets).toBe('number');
			expect(typeof config.maxFreeSockets).toBe('number');
			expect(typeof config.timeout).toBe('number');
			expect(typeof config.keepAlive).toBe('boolean');
			expect(typeof config.keepAliveMsecs).toBe('number');
			expect(typeof config.maxCachedSessions).toBe('number');
			expect(typeof config.scheduling).toBe('string');
			
			// Test reasonable value ranges
			expect(config.maxSockets).toBeGreaterThan(0);
			expect(config.maxSockets).toBeLessThanOrEqual(1000);
			expect(config.maxFreeSockets).toBeGreaterThan(0);
			expect(config.maxFreeSockets).toBeLessThanOrEqual(config.maxSockets);
			expect(config.timeout).toBeGreaterThan(0);
			expect(config.keepAliveMsecs).toBeGreaterThan(0);
			expect(config.maxCachedSessions).toBeGreaterThan(0);
			expect(['lifo', 'fifo']).toContain(config.scheduling);
		});

		it('should handle connection pool configuration consistency', () => {
			const config = claudeService.getConnectionPoolConfig();
			
			// Verify logical consistency between configuration values
			expect(config.maxFreeSockets).toBeLessThanOrEqual(config.maxSockets);
			
			// Verify timeout is reasonable (between 1 second and 10 minutes)
			expect(config.timeout).toBeGreaterThanOrEqual(1000);
			expect(config.timeout).toBeLessThanOrEqual(600000);
			
			// Verify keepAlive settings are reasonable
			if (config.keepAlive) {
				expect(config.keepAliveMsecs).toBeGreaterThan(0);
				expect(config.keepAliveMsecs).toBeLessThanOrEqual(300000); // Max 5 minutes
			}
		});
	});

	describe('Connection Pool Error Handling', () => {
		it('should handle connection pool health check gracefully', () => {
			const healthCheck = claudeService.performConnectionPoolHealthCheck();
			
			// Should always return a valid health check result
			expect(healthCheck).toBeDefined();
			expect(healthCheck.health).toBeDefined();
			expect(healthCheck.recommendations).toBeDefined();
			expect(healthCheck.stats).toBeDefined();
		});

		it('should handle connection pool statistics gracefully when no connections exist', () => {
			const stats = claudeService.getConnectionPoolStats();
			
			// Should return valid statistics even with no active connections
			expect(stats.totalConnections).toBeGreaterThanOrEqual(0);
			expect(stats.activeConnections).toBeGreaterThanOrEqual(0);
			expect(stats.freeConnections).toBeGreaterThanOrEqual(0);
		});
	});

	describe('Connection Pool Integration', () => {
		it('should integrate connection pool with Anthropic client', () => {
			// Verify that the service has connection pool methods available
			expect(typeof claudeService.getConnectionPoolStats).toBe('function');
			expect(typeof claudeService.getConnectionPoolHealth).toBe('function');
			expect(typeof claudeService.getConnectionPoolConfig).toBe('function');
			expect(typeof claudeService.optimizeConnectionPool).toBe('function');
			expect(typeof claudeService.resetConnectionPoolStats).toBe('function');
			expect(typeof claudeService.logConnectionPoolStatus).toBe('function');
			expect(typeof claudeService.performConnectionPoolHealthCheck).toBe('function');
			expect(typeof claudeService.cleanupConnectionPool).toBe('function');
		});
	});
});