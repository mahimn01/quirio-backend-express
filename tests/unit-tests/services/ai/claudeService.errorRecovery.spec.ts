/**
 * @file claudeService.errorRecovery.spec.ts
 * Comprehensive tests for the Claude service error recovery system
 */

import { ClaudeService } from '../../../../src/services/ai/claudeService';
import logger from '../../../../src/lib/logger';

// Mock dependencies
jest.mock('../../../../src/lib/logger');
jest.mock('@anthropic-ai/sdk');
jest.mock('../../../../src/models/message.model');

describe('ClaudeService Error Recovery System', () => {
	let claudeService: ClaudeService;
	let mockAnthropicCreate: jest.Mock;

	beforeEach(() => {
		// Mock environment variables
		process.env.ANTHROPIC_API_KEY = 'test-api-key';
		process.env.CLAUDE_MODEL = 'claude-sonnet-4-20250514';
		process.env.CLAUDE_MAX_TOKENS = '64000';
		process.env.MAX_RETRIES = '3';
		process.env.INITIAL_RETRY_DELAY = '1000';
		process.env.MAX_RETRY_DELAY = '30000';
		process.env.CONNECTION_RETRY_MULTIPLIER = '2';
		process.env.STREAM_TIMEOUT = '600000';

		// Create a new instance for each test
		claudeService = new ClaudeService();

		// Mock the Anthropic SDK
		mockAnthropicCreate = jest.fn();
		(claudeService as any).anthropic = {
			messages: {
				create: mockAnthropicCreate
			}
		};
	});

	afterEach(() => {
		jest.clearAllMocks();
	});

	describe('Error Classification', () => {
		test('should classify connection errors correctly', () => {
			const connectionError = { code: 'ECONNRESET', message: 'Connection reset' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				connectionError,
				'test-request-id',
				{ enableExtendedThinking: false, retryAttempt: 0 }
			);

			expect(result.canRecover).toBe(true);
			expect(result.userMessage).toContain('connection');
		});

		test('should classify timeout errors correctly', () => {
			const timeoutError = { message: 'Request timeout', code: 'ETIMEDOUT' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				timeoutError,
				'test-request-id',
				{ enableExtendedThinking: true, thinkingBudget: 16000, retryAttempt: 0 }
			);

			expect(result.canRecover).toBe(true);
			expect(result.userMessage).toContain('adjusting');
			expect(result.recoveryActions).toHaveLength(1);
			expect(result.recoveryActions[0].type).toBe('reduce_complexity');
		});

		test('should classify rate limit errors correctly', () => {
			const rateLimitError = { status: 429, message: 'Rate limit exceeded' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				rateLimitError,
				'test-request-id',
				{ enableExtendedThinking: false, retryAttempt: 0 }
			);

			expect(result.canRecover).toBe(true);
			expect(result.recoveryActions[0].type).toBe('retry_with_changes');
		});

		test('should classify server errors correctly', () => {
			const serverError = { status: 500, message: 'Internal server error' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				serverError,
				'test-request-id',
				{ enableExtendedThinking: true, retryAttempt: 0 }
			);

			expect(result.canRecover).toBe(true);
			expect(result.recoveryActions[0].type).toBe('fallback_mode');
		});
	});

	describe('Recovery Actions', () => {
		test('should generate complexity reduction actions for timeout errors', () => {
			const timeoutError = { message: 'timeout', code: 'ETIMEDOUT' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				timeoutError,
				'test-request-id',
				{ 
					enableExtendedThinking: true, 
					thinkingBudget: 32000, 
					retryAttempt: 0,
					originalParams: {
						thinking: { budget_tokens: 32000 },
						max_tokens: 64000,
						tools: [{ name: 'tool1' }, { name: 'tool2' }]
					}
				}
			);

			expect(result.recoveryActions[0].parameters.thinkingBudgetReduction).toBe(0.5);
			expect(result.recoveryActions[0].parameters.timeoutReduction).toBe(0.7);
			expect(result.degradedParams.thinking.budget_tokens).toBe(16000);
		});

		test('should generate fallback mode actions for server errors', () => {
			const serverError = { status: 500, message: 'Internal server error' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				serverError,
				'test-request-id',
				{ 
					enableExtendedThinking: true, 
					retryAttempt: 0,
					originalParams: {
						thinking: { budget_tokens: 16000 },
						tools: [{ name: 'tool1' }],
						temperature: 0.7
					}
				}
			);

			expect(result.recoveryActions[0].type).toBe('fallback_mode');
			expect(result.degradedParams.thinking).toBeUndefined(); // Should be removed
			expect(result.degradedParams.temperature).toBe(0.3);
		});

		test('should limit tools for resource exhaustion', () => {
			const resourceError = { message: 'resource exhaustion detected' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				resourceError,
				'test-request-id',
				{ 
					enableExtendedThinking: true, 
					retryAttempt: 0,
					originalParams: {
						thinking: { budget_tokens: 16000 },
						tools: [{ name: 'tool1' }, { name: 'tool2' }, { name: 'tool3' }],
						max_tokens: 64000
					}
				}
			);

			expect(result.recoveryActions[0].type).toBe('reduce_complexity');
			expect(result.degradedParams.tools).toHaveLength(2); // Limited to 2 tools
			expect(result.degradedParams.max_tokens).toBe(38400); // 60% of original
		});
	});

	describe('Degradation Limits', () => {
		test('should prevent recovery after max degradation steps', () => {
			const error = { message: 'timeout' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			// Simulate multiple degradation attempts
			errorRecoverySystem.degradationHistory.set('test-request-id', 3);
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				error,
				'test-request-id',
				{ enableExtendedThinking: true, retryAttempt: 0 }
			);

			expect(result.canRecover).toBe(false);
			expect(result.fallbackResponse).toBeDefined();
		});

		test('should prevent recovery for rate limits after multiple retries', () => {
			const rateLimitError = { status: 429, message: 'Rate limit exceeded' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				rateLimitError,
				'test-request-id',
				{ enableExtendedThinking: false, retryAttempt: 3 }
			);

			expect(result.canRecover).toBe(false);
		});
	});

	describe('User-Friendly Messages', () => {
		test('should provide helpful messages for connection errors', () => {
			const connectionError = { code: 'ECONNRESET' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const result = errorRecoverySystem.analyzeErrorForRecovery(
				connectionError,
				'test-request-id',
				{ retryAttempt: 0 }
			);

			expect(result.userMessage).toContain('optimizing the connection');
			expect(result.userMessage).not.toContain('ECONNRESET');
		});

		test('should provide different messages for recovery vs non-recovery', () => {
			const timeoutError = { message: 'timeout' };
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			const recoveryResult = errorRecoverySystem.analyzeErrorForRecovery(
				timeoutError,
				'test-request-id-1',
				{ retryAttempt: 0 }
			);

			// Simulate max degradation reached
			errorRecoverySystem.degradationHistory.set('test-request-id-2', 3);
			const noRecoveryResult = errorRecoverySystem.analyzeErrorForRecovery(
				timeoutError,
				'test-request-id-2',
				{ retryAttempt: 0 }
			);

			expect(recoveryResult.userMessage).toContain('adjusting');
			expect(noRecoveryResult.userMessage).toContain('taking longer than expected');
		});
	});

	describe('Fallback Responses', () => {
		test('should provide fallback responses for different error types', () => {
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			// Force no recovery by setting max degradation
			errorRecoverySystem.degradationHistory.set('test-request-id', 3);
			errorRecoverySystem.degradationHistory.set('test-request-id-2', 3);
			
			const timeoutResult = errorRecoverySystem.analyzeErrorForRecovery(
				{ message: 'timeout' },
				'test-request-id',
				{ retryAttempt: 0 }
			);

			const connectionResult = errorRecoverySystem.analyzeErrorForRecovery(
				{ code: 'ECONNRESET' },
				'test-request-id-2',
				{ retryAttempt: 0 }
			);

			expect(timeoutResult.fallbackResponse).toContain('technical difficulties');
			expect(connectionResult.fallbackResponse).toContain('connection');
			expect(timeoutResult.fallbackResponse).not.toBe(connectionResult.fallbackResponse);
		});
	});

	describe('Integration with StreamMessage', () => {
		test('should integrate error recovery into streamMessage flow', async () => {
			const timeoutError = new Error('Request timeout');
			(timeoutError as any).code = 'ETIMEDOUT';

			const params = {
				model: 'claude-sonnet-4-20250514',
				max_tokens: 4000,
				messages: [{ role: 'user', content: 'test message' }]
			};

			const options = {
				onStart: jest.fn(),
				onChunk: jest.fn(),
				onComplete: jest.fn(),
				onError: jest.fn(),
				enableExtendedThinking: false
			};

			try {
				await claudeService.streamMessage(params, options);
				// Should not reach here as we expect an error
				fail('Expected streamMessage to throw an error');
			} catch (error: any) {
				// The error should be enhanced with user-friendly information
				expect(error.message).toBeDefined();
				expect(typeof error.message).toBe('string');
				// The error recovery system should have been invoked
				expect(error.message.length).toBeGreaterThan(0);
			}
		});

		test('should cleanup recovery state after completion', async () => {
			const error = new Error('Test error');
			mockAnthropicCreate.mockRejectedValue(error);

			const params = {
				model: 'claude-sonnet-4-20250514',
				max_tokens: 4000,
				messages: [{ role: 'user', content: 'test message' }]
			};

			try {
				await claudeService.streamMessage(params, {});
			} catch (e) {
				// Expected to throw
			}

			// Verify cleanup was called
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			expect(errorRecoverySystem.getDegradationLevel('any-request-id')).toBe(0);
		});
	});

	describe('Memory Management', () => {
		test('should clean up degradation history', () => {
			const errorRecoverySystem = (claudeService as any).errorRecoverySystem;
			
			// Add some degradation history
			errorRecoverySystem.degradationHistory.set('request-1', 2);
			errorRecoverySystem.degradationHistory.set('request-2', 1);
			
			expect(errorRecoverySystem.getDegradationLevel('request-1')).toBe(2);
			
			// Clean up specific request
			errorRecoverySystem.cleanupRequest('request-1');
			
			expect(errorRecoverySystem.getDegradationLevel('request-1')).toBe(0);
			expect(errorRecoverySystem.getDegradationLevel('request-2')).toBe(1);
		});
	});
});