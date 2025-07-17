/**
 * @file claudeService.retry.spec.ts
 * Unit tests for ClaudeService retry logic with exponential backoff
 */

import { ClaudeService } from '../../../../src/services/ai/claudeService';
import logger from '../../../../src/lib/logger';

// Mock the logger to avoid console output during tests
jest.mock('../../../../src/lib/logger', () => ({
	info: jest.fn(),
	warn: jest.fn(),
	error: jest.fn(),
	debug: jest.fn(),
}));

// Mock the Anthropic SDK
jest.mock('@anthropic-ai/sdk', () => {
	return {
		__esModule: true,
		default: jest.fn().mockImplementation(() => ({
			messages: {
				create: jest.fn(),
			},
		})),
	};
});

// Mock environment variables
const originalEnv = process.env;

describe('ClaudeService Retry Logic', () => {
	let claudeService: ClaudeService;
	let mockAnthropicCreate: jest.Mock;

	beforeEach(() => {
		// Reset environment variables
		process.env = {
			...originalEnv,
			ANTHROPIC_API_KEY: 'test-api-key',
			MAX_RETRIES: '3',
			INITIAL_RETRY_DELAY: '1000',
			MAX_RETRY_DELAY: '30000',
			CONNECTION_RETRY_MULTIPLIER: '2',
		};

		// Clear all mocks
		jest.clearAllMocks();

		// Create a new instance for each test
		claudeService = new ClaudeService();

		// Get reference to the mocked create method
		const Anthropic = require('@anthropic-ai/sdk').default;
		const mockInstance = new Anthropic();
		mockAnthropicCreate = mockInstance.messages.create;
	});

	afterEach(() => {
		process.env = originalEnv;
	});

	describe('Exponential Backoff Calculation', () => {
		test('should calculate exponential backoff for connection errors', async () => {
			// Access private method for testing
			const calculateRetryDelay = (claudeService as any).calculateRetryDelay.bind(claudeService);

			// Test connection error delays
			const delay1 = calculateRetryDelay(0, 'connection');
			const delay2 = calculateRetryDelay(1, 'connection');
			const delay3 = calculateRetryDelay(2, 'connection');

			// Delays should increase exponentially (accounting for jitter)
			expect(delay2).toBeGreaterThan(delay1 * 1.5); // Should be roughly 2x but with jitter
			expect(delay3).toBeGreaterThan(delay2 * 1.5);

			// All delays should be within reasonable bounds
			expect(delay1).toBeGreaterThan(500); // Minimum delay
			expect(delay3).toBeLessThan(30000); // Maximum delay
		});

		test('should apply different backoff strategies for different error types', async () => {
			const calculateRetryDelay = (claudeService as any).calculateRetryDelay.bind(claudeService);

			const connectionDelay = calculateRetryDelay(1, 'connection');
			const rateLimitDelay = calculateRetryDelay(1, 'rate_limit');
			const serverDelay = calculateRetryDelay(1, 'server');
			const timeoutDelay = calculateRetryDelay(1, 'timeout');

			// Rate limit delays should be longest
			expect(rateLimitDelay).toBeGreaterThan(connectionDelay);
			expect(rateLimitDelay).toBeGreaterThan(serverDelay);
			expect(rateLimitDelay).toBeGreaterThan(timeoutDelay);

			// Connection delays should be shorter (faster retry)
			expect(connectionDelay).toBeLessThan(serverDelay);
		});

		test('should cap delays at maximum retry delay', async () => {
			const calculateRetryDelay = (claudeService as any).calculateRetryDelay.bind(claudeService);

			// Test with high retry attempt to trigger max delay
			const delay = calculateRetryDelay(10, 'rate_limit');
			expect(delay).toBeLessThanOrEqual(30000); // MAX_RETRY_DELAY
		});
	});

	describe('Error Analysis', () => {
		test('should correctly classify connection errors as retryable', async () => {
			const analyzeError = (claudeService as any).analyzeError.bind(claudeService);

			// Test various connection errors
			const connectionResetError = { code: 'ECONNRESET' };
			const timeoutError = { code: 'ETIMEDOUT' };
			const clientDisconnectError = { status: 499 };
			const socketHangUpError = { message: 'socket hang up' };

			expect(analyzeError(connectionResetError)).toEqual({
				isRetryable: true,
				errorType: 'connection',
				shouldReduceComplexity: false,
			});

			expect(analyzeError(timeoutError)).toEqual({
				isRetryable: true,
				errorType: 'connection',
				shouldReduceComplexity: false,
			});

			expect(analyzeError(clientDisconnectError)).toEqual({
				isRetryable: true,
				errorType: 'connection',
				shouldReduceComplexity: true,
			});

			expect(analyzeError(socketHangUpError)).toEqual({
				isRetryable: true,
				errorType: 'connection',
				shouldReduceComplexity: false,
			});
		});

		test('should correctly classify rate limit errors', async () => {
			const analyzeError = (claudeService as any).analyzeError.bind(claudeService);

			const rateLimitError = { status: 429 };
			const rateLimitErrorWithType = { 
				error: { error: { type: 'rate_limit_error' } } 
			};

			expect(analyzeError(rateLimitError)).toEqual({
				isRetryable: true,
				errorType: 'rate_limit',
				shouldReduceComplexity: false,
			});

			expect(analyzeError(rateLimitErrorWithType)).toEqual({
				isRetryable: true,
				errorType: 'rate_limit',
				shouldReduceComplexity: false,
			});
		});

		test('should correctly classify server errors', async () => {
			const analyzeError = (claudeService as any).analyzeError.bind(claudeService);

			const serverErrors = [
				{ status: 500 },
				{ status: 502 },
				{ status: 503 },
				{ status: 504 },
				{ error: { error: { type: 'overloaded_error' } } },
			];

			serverErrors.forEach(error => {
				expect(analyzeError(error)).toEqual({
					isRetryable: true,
					errorType: 'server',
					shouldReduceComplexity: true,
				});
			});
		});

		test('should classify non-retryable errors correctly', async () => {
			const analyzeError = (claudeService as any).analyzeError.bind(claudeService);

			const clientErrors = [
				{ status: 400 },
				{ status: 401 },
				{ status: 403 },
				{ status: 404 },
			];

			clientErrors.forEach(error => {
				expect(analyzeError(error)).toEqual({
					isRetryable: false,
					errorType: 'generic',
					shouldReduceComplexity: false,
				});
			});
		});
	});

	describe('Retry Limit Logic', () => {
		test('should allow more retries for connection errors', async () => {
			const shouldContinueRetrying = (claudeService as any).shouldContinueRetrying.bind(claudeService);

			// Connection errors should allow up to 5 retries (maxRetries + 2, capped at 5)
			expect(shouldContinueRetrying('connection', 0, 3)).toBe(true);
			expect(shouldContinueRetrying('connection', 4, 3)).toBe(true);
			expect(shouldContinueRetrying('connection', 5, 3)).toBe(false);
		});

		test('should limit retries for server errors', async () => {
			const shouldContinueRetrying = (claudeService as any).shouldContinueRetrying.bind(claudeService);

			// Server errors should be limited to 2 retries max
			expect(shouldContinueRetrying('server', 0, 3)).toBe(true);
			expect(shouldContinueRetrying('server', 1, 3)).toBe(true);
			expect(shouldContinueRetrying('server', 2, 3)).toBe(false);
		});

		test('should respect circuit breaker', async () => {
			const shouldContinueRetrying = (claudeService as any).shouldContinueRetrying.bind(claudeService);
			const checkCircuitBreaker = (claudeService as any).checkCircuitBreaker.bind(claudeService);

			// Trip the circuit breaker by simulating failures
			for (let i = 0; i < 5; i++) {
				checkCircuitBreaker(true);
			}

			// Should not allow retries when circuit breaker is open
			expect(shouldContinueRetrying('connection', 0, 3)).toBe(false);
		});
	});

	describe('Connection-Specific Retry Handling', () => {
		test('should handle connection reset errors with appropriate delay', async () => {
			const handleConnectionRetry = (claudeService as any).handleConnectionRetry.bind(claudeService);
			const executeRetryDelay = jest.spyOn(claudeService as any, 'executeRetryDelay').mockResolvedValue(undefined);

			const error = { code: 'ECONNRESET' };
			await handleConnectionRetry('test-request', 0, error);

			expect(executeRetryDelay).toHaveBeenCalledWith(
				expect.any(Number),
				'test-request',
				1
			);

			// Verify the delay is within expected range for connection reset
			const delayUsed = executeRetryDelay.mock.calls[0][0];
			expect(delayUsed).toBeGreaterThanOrEqual(500);
			expect(delayUsed).toBeLessThanOrEqual(5000);
		});

		test('should handle timeout errors with longer delays', async () => {
			const handleConnectionRetry = (claudeService as any).handleConnectionRetry.bind(claudeService);
			const executeRetryDelay = jest.spyOn(claudeService as any, 'executeRetryDelay').mockResolvedValue(undefined);

			const error = { code: 'ETIMEDOUT' };
			await handleConnectionRetry('test-request', 1, error);

			expect(executeRetryDelay).toHaveBeenCalledWith(
				expect.any(Number),
				'test-request',
				2
			);

			// Verify the delay is longer for timeout errors
			const delayUsed = executeRetryDelay.mock.calls[0][0];
			expect(delayUsed).toBeGreaterThanOrEqual(1000);
			expect(delayUsed).toBeLessThanOrEqual(8000);
		});

		test('should handle network connectivity issues with longest delays', async () => {
			const handleConnectionRetry = (claudeService as any).handleConnectionRetry.bind(claudeService);
			const executeRetryDelay = jest.spyOn(claudeService as any, 'executeRetryDelay').mockResolvedValue(undefined);

			const error = { code: 'ENOTFOUND' };
			await handleConnectionRetry('test-request', 1, error);

			expect(executeRetryDelay).toHaveBeenCalledWith(
				expect.any(Number),
				'test-request',
				2
			);

			// Verify the delay is longest for network issues
			const delayUsed = executeRetryDelay.mock.calls[0][0];
			expect(delayUsed).toBeGreaterThanOrEqual(2000);
			expect(delayUsed).toBeLessThanOrEqual(10000);
		});
	});

	describe('Comprehensive Retry Strategy', () => {
		test('should execute complete retry strategy for retryable errors', async () => {
			const executeRetryStrategy = (claudeService as any).executeRetryStrategy.bind(claudeService);
			const handleConnectionRetry = jest.spyOn(claudeService as any, 'handleConnectionRetry').mockResolvedValue(undefined);
			const executeRetryDelay = jest.spyOn(claudeService as any, 'executeRetryDelay').mockResolvedValue(undefined);

			const error = { code: 'ECONNRESET' };
			const result = await executeRetryStrategy(
				'test-request',
				error,
				0, // retry attempt
				3, // max retries
				true, // extended thinking enabled
				16000 // thinking budget
			);

			expect(result.shouldRetry).toBe(true);
			expect(result.updatedThinkingBudget).toBe(16000); // No reduction for connection errors
			expect(result.retryDelay).toBeGreaterThan(0);
			expect(result.retryTimeout).toBeGreaterThan(0);
			expect(result.retryReason).toContain('connection error detected');

			expect(handleConnectionRetry).toHaveBeenCalledWith('test-request', 0, error);
			expect(executeRetryDelay).toHaveBeenCalled();
		});

		test('should reduce thinking budget for complexity-reducing errors', async () => {
			const executeRetryStrategy = (claudeService as any).executeRetryStrategy.bind(claudeService);
			jest.spyOn(claudeService as any, 'executeRetryDelay').mockResolvedValue(undefined);

			const error = { status: 500 }; // Server error should reduce complexity
			const result = await executeRetryStrategy(
				'test-request',
				error,
				0,
				3,
				true,
				16000
			);

			expect(result.shouldRetry).toBe(true);
			expect(result.updatedThinkingBudget).toBeLessThan(16000); // Should be reduced
			expect(result.updatedThinkingBudget).toBeGreaterThanOrEqual(1024); // But not below minimum
		});

		test('should not retry non-retryable errors', async () => {
			const executeRetryStrategy = (claudeService as any).executeRetryStrategy.bind(claudeService);

			const error = { status: 400 }; // Client error - not retryable
			const result = await executeRetryStrategy(
				'test-request',
				error,
				0,
				3,
				false,
				16000
			);

			expect(result.shouldRetry).toBe(false);
			expect(result.retryReason).toContain('non-retryable error');
		});

		test('should not retry when retry limit is exceeded', async () => {
			const executeRetryStrategy = (claudeService as any).executeRetryStrategy.bind(claudeService);

			const error = { code: 'ECONNRESET' };
			const result = await executeRetryStrategy(
				'test-request',
				error,
				5, // Exceeds connection retry limit
				3,
				false,
				16000
			);

			expect(result.shouldRetry).toBe(false);
			expect(result.retryReason).toContain('retry limit exceeded');
		});
	});

	describe('Timeout Calculation', () => {
		test('should reduce timeout for retry attempts', async () => {
			const calculateRetryTimeout = (claudeService as any).calculateRetryTimeout.bind(claudeService);

			const baseTimeout = 600000; // 10 minutes
			const timeout1 = calculateRetryTimeout(0, baseTimeout);
			const timeout2 = calculateRetryTimeout(1, baseTimeout);
			const timeout3 = calculateRetryTimeout(2, baseTimeout);

			// Timeouts should decrease with each retry
			expect(timeout1).toBe(baseTimeout); // First retry uses full timeout
			expect(timeout2).toBeLessThan(timeout1);
			expect(timeout3).toBeLessThan(timeout2);

			// Should not go below minimum timeout
			expect(timeout3).toBeGreaterThanOrEqual(30000); // 30 seconds minimum
		});
	});

	describe('Circuit Breaker', () => {
		test('should trip circuit breaker after threshold failures', async () => {
			const checkCircuitBreaker = (claudeService as any).checkCircuitBreaker.bind(claudeService);

			// Should allow requests initially
			expect(checkCircuitBreaker()).toBe(true);

			// Simulate failures up to threshold
			for (let i = 0; i < 5; i++) {
				checkCircuitBreaker(true);
			}

			// Should block requests after threshold
			expect(checkCircuitBreaker()).toBe(false);
		});

		test('should reset circuit breaker after timeout', async () => {
			const checkCircuitBreaker = (claudeService as any).checkCircuitBreaker.bind(claudeService);

			// Trip the circuit breaker
			for (let i = 0; i < 5; i++) {
				checkCircuitBreaker(true);
			}
			expect(checkCircuitBreaker()).toBe(false);

			// Simulate time passing (mock the internal timer)
			const originalTime = Date.now;
			Date.now = jest.fn(() => originalTime() + 70000); // 70 seconds later

			// Should allow requests again
			expect(checkCircuitBreaker()).toBe(true);

			// Restore original Date.now
			Date.now = originalTime;
		});
	});
});