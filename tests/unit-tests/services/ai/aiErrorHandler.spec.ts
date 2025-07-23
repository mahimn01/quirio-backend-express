/**
 * @file aiErrorHandler.spec.ts
 * Comprehensive tests for the AIErrorHandler class
 */

import { AIErrorHandler, AIErrorType, AIErrorCode, AIError } from '../../../../src/services/ai/aiErrorHandler';
import logger from '../../../../src/lib/logger';

// Mock the logger
jest.mock('../../../../src/lib/logger', () => ({
  error: jest.fn(),
  info: jest.fn(),
}));

describe('AIErrorHandler', () => {
  let errorHandler: AIErrorHandler;

  beforeEach(() => {
    // Get fresh instance for each test
    errorHandler = AIErrorHandler.getInstance();
    // Clear any existing error history
    (errorHandler as any).errorHistory.clear();
    jest.clearAllMocks();
  });

  describe('Error Classification', () => {
    it('should classify rate limit errors correctly', () => {
      const rateLimitError = { status: 429, message: 'Rate limit exceeded' };
      const aiError = errorHandler.classifyError(rateLimitError, { userId: 'user123' });

      expect(aiError.type).toBe(AIErrorType.RATE_LIMIT);
      expect(aiError.code).toBe(AIErrorCode.GLOBAL_RATE_LIMIT_EXCEEDED);
      expect(aiError.retryable).toBe(true);
      expect(aiError.userId).toBe('user123');
    });

    it('should classify context limit errors correctly', () => {
      const contextError = { message: 'Context length exceeded' };
      const aiError = errorHandler.classifyError(contextError);

      expect(aiError.type).toBe(AIErrorType.CONTEXT_LIMIT);
      expect(aiError.code).toBe(AIErrorCode.CONTEXT_TOO_LARGE);
      expect(aiError.retryable).toBe(false);
    });

    it('should classify token limit errors correctly', () => {
      const tokenError = { message: 'Token limit exceeded' };
      const aiError = errorHandler.classifyError(tokenError);

      expect(aiError.type).toBe(AIErrorType.CONTEXT_LIMIT);
      expect(aiError.code).toBe(AIErrorCode.TOKEN_LIMIT_EXCEEDED);
      expect(aiError.retryable).toBe(false);
    });

    it('should classify service overload errors correctly', () => {
      const overloadError = { status: 503, message: 'Service unavailable' };
      const aiError = errorHandler.classifyError(overloadError);

      expect(aiError.type).toBe(AIErrorType.SERVICE_OVERLOAD);
      expect(aiError.code).toBe(AIErrorCode.SERVICE_OVERLOADED);
      expect(aiError.retryable).toBe(true);
      expect(aiError.retryAfter).toBe(60);
    });

    it('should classify tool iteration errors correctly', () => {
      const toolError = { message: 'Max tool iterations exceeded' };
      const aiError = errorHandler.classifyError(toolError);

      expect(aiError.type).toBe(AIErrorType.TOOL_ITERATIONS);
      expect(aiError.code).toBe(AIErrorCode.MAX_TOOL_ITERATIONS);
      expect(aiError.retryable).toBe(false);
    });

    it('should classify network errors correctly', () => {
      const networkError = { code: 'ECONNRESET', message: 'Connection reset' };
      const aiError = errorHandler.classifyError(networkError);

      expect(aiError.type).toBe(AIErrorType.NETWORK_ERROR);
      expect(aiError.code).toBe(AIErrorCode.NETWORK_UNREACHABLE);
      expect(aiError.retryable).toBe(true);
    });

    it('should classify timeout errors correctly', () => {
      const timeoutError = { code: 'ETIMEDOUT', message: 'Connection timeout' };
      const aiError = errorHandler.classifyError(timeoutError);

      expect(aiError.type).toBe(AIErrorType.NETWORK_ERROR);
      expect(aiError.code).toBe(AIErrorCode.CONNECTION_TIMEOUT);
      expect(aiError.retryable).toBe(true);
    });

    it('should classify authentication errors correctly', () => {
      const authError = { status: 401, message: 'Unauthorized' };
      const aiError = errorHandler.classifyError(authError);

      expect(aiError.type).toBe(AIErrorType.AUTHENTICATION);
      expect(aiError.code).toBe(AIErrorCode.API_KEY_INVALID);
      expect(aiError.retryable).toBe(false);
    });

    it('should classify unknown errors correctly', () => {
      const unknownError = { message: 'Something went wrong' };
      const aiError = errorHandler.classifyError(unknownError);

      expect(aiError.type).toBe(AIErrorType.UNKNOWN);
      expect(aiError.code).toBe(AIErrorCode.UNKNOWN_ERROR);
      expect(aiError.retryable).toBe(true);
    });
  });

  describe('User Message Generation', () => {
    it('should generate appropriate rate limit messages', () => {
      const rateLimitError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: '',
        retryable: true,
        retryAfter: 30,
        timestamp: new Date()
      };

      const userMessage = errorHandler.generateUserMessage(rateLimitError);
      expect(userMessage).toContain('request limit');
      expect(userMessage).toContain('30 seconds');
      expect(userMessage).toContain('upgrading');
    });

    it('should generate appropriate context limit messages', () => {
      const contextError: AIError = {
        type: AIErrorType.CONTEXT_LIMIT,
        code: AIErrorCode.TOKEN_LIMIT_EXCEEDED,
        message: 'Token limit exceeded',
        userMessage: '',
        retryable: false,
        timestamp: new Date()
      };

      const userMessage = errorHandler.generateUserMessage(contextError);
      expect(userMessage).toContain('too long');
      expect(userMessage).toContain('smaller parts');
    });

    it('should generate appropriate service overload messages', () => {
      const overloadError: AIError = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'Service overloaded',
        userMessage: '',
        retryable: true,
        timestamp: new Date()
      };

      const userMessage = errorHandler.generateUserMessage(overloadError);
      expect(userMessage).toContain('high demand');
      expect(userMessage).toContain('patient');
    });

    it('should generate appropriate tool iteration messages', () => {
      const toolError: AIError = {
        type: AIErrorType.TOOL_ITERATIONS,
        code: AIErrorCode.MAX_TOOL_ITERATIONS,
        message: 'Max tool iterations',
        userMessage: '',
        retryable: false,
        timestamp: new Date()
      };

      const userMessage = errorHandler.generateUserMessage(toolError);
      expect(userMessage).toContain('complex operations');
      expect(userMessage).toContain('simplifying');
    });
  });

  describe('Retry Logic', () => {
    it('should allow retries for rate limit errors up to 3 attempts', () => {
      const rateLimitError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: '',
        retryable: true,
        timestamp: new Date()
      };

      expect(errorHandler.shouldRetry(rateLimitError, 0)).toBe(true);
      expect(errorHandler.shouldRetry(rateLimitError, 1)).toBe(true);
      expect(errorHandler.shouldRetry(rateLimitError, 2)).toBe(true);
      expect(errorHandler.shouldRetry(rateLimitError, 3)).toBe(false);
    });

    it('should allow retries for service overload errors up to 5 attempts', () => {
      const overloadError: AIError = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'Service overloaded',
        userMessage: '',
        retryable: true,
        timestamp: new Date()
      };

      expect(errorHandler.shouldRetry(overloadError, 0)).toBe(true);
      expect(errorHandler.shouldRetry(overloadError, 4)).toBe(true);
      expect(errorHandler.shouldRetry(overloadError, 5)).toBe(false);
    });

    it('should not allow retries for non-retryable errors', () => {
      const contextError: AIError = {
        type: AIErrorType.CONTEXT_LIMIT,
        code: AIErrorCode.TOKEN_LIMIT_EXCEEDED,
        message: 'Token limit exceeded',
        userMessage: '',
        retryable: false,
        timestamp: new Date()
      };

      expect(errorHandler.shouldRetry(contextError, 0)).toBe(false);
    });

    it('should allow limited retries for unknown errors', () => {
      const unknownError: AIError = {
        type: AIErrorType.UNKNOWN,
        code: AIErrorCode.UNKNOWN_ERROR,
        message: 'Unknown error',
        userMessage: '',
        retryable: true,
        timestamp: new Date()
      };

      expect(errorHandler.shouldRetry(unknownError, 0)).toBe(true);
      expect(errorHandler.shouldRetry(unknownError, 1)).toBe(false);
    });
  });

  describe('Retry Delay Calculation', () => {
    it('should use retryAfter when provided', () => {
      const rateLimitError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: '',
        retryable: true,
        retryAfter: 30,
        timestamp: new Date()
      };

      const delay = errorHandler.calculateRetryDelay(rateLimitError, 1);
      expect(delay).toBe(30000); // 30 seconds in milliseconds
    });

    it('should calculate exponential backoff for rate limit errors', () => {
      const rateLimitError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: '',
        retryable: true,
        timestamp: new Date()
      };

      const delay1 = errorHandler.calculateRetryDelay(rateLimitError, 1);
      const delay2 = errorHandler.calculateRetryDelay(rateLimitError, 2);
      
      expect(delay2).toBeGreaterThan(delay1);
      expect(delay1).toBe(10000); // 5000 * 2^1
      expect(delay2).toBe(20000); // 5000 * 2^2
    });

    it('should cap retry delay at maximum', () => {
      const rateLimitError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: '',
        retryable: true,
        timestamp: new Date()
      };

      const delay = errorHandler.calculateRetryDelay(rateLimitError, 10);
      expect(delay).toBe(300000); // Max 5 minutes
    });
  });

  describe('Error Handling and Logging', () => {
    it('should log errors with structured information', async () => {
      const testError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'Please wait before trying again',
        retryable: true,
        timestamp: new Date(),
        requestId: 'req123',
        userId: 'user456'
      };

      const context = {
        operation: 'chat_message',
        attemptCount: 1,
        originalError: new Error('Original error')
      };

      await errorHandler.handleError(testError, context);

      expect(logger.error).toHaveBeenCalledWith('AI Error occurred', expect.objectContaining({
        errorType: AIErrorType.RATE_LIMIT,
        errorCode: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'Please wait before trying again',
        retryable: true,
        requestId: 'req123',
        userId: 'user456',
        operation: 'chat_message',
        attemptCount: 1
      }));
    });

    it('should track error metrics', async () => {
      const testError: AIError = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'Service overloaded',
        userMessage: 'Service is busy',
        retryable: true,
        timestamp: new Date()
      };

      await errorHandler.handleError(testError);

      expect(logger.info).toHaveBeenCalledWith('AI Error Metric', expect.objectContaining({
        type: 'ai_error_count',
        errorType: AIErrorType.SERVICE_OVERLOAD,
        errorCode: AIErrorCode.SERVICE_OVERLOADED
      }));
    });
  });

  describe('Error History Management', () => {
    it('should track error history by user', async () => {
      const testError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'Please wait',
        retryable: true,
        timestamp: new Date(),
        userId: 'user123'
      };

      await errorHandler.handleError(testError);
      
      const history = errorHandler.getErrorHistory('user123');
      expect(history).toHaveLength(1);
      expect(history[0]).toEqual(testError);
    });

    it('should clear error history when requested', async () => {
      const testError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'Please wait',
        retryable: true,
        timestamp: new Date(),
        userId: 'user123'
      };

      await errorHandler.handleError(testError);
      expect(errorHandler.getErrorHistory('user123')).toHaveLength(1);
      
      errorHandler.clearErrorHistory('user123');
      expect(errorHandler.getErrorHistory('user123')).toHaveLength(0);
    });
  });

  describe('Singleton Pattern', () => {
    it('should return the same instance', () => {
      const instance1 = AIErrorHandler.getInstance();
      const instance2 = AIErrorHandler.getInstance();
      
      expect(instance1).toBe(instance2);
    });
  });

  describe('Edge Cases', () => {
    it('should handle null/undefined errors gracefully', () => {
      const aiError1 = errorHandler.classifyError(null);
      const aiError2 = errorHandler.classifyError(undefined);
      
      expect(aiError1.type).toBe(AIErrorType.UNKNOWN);
      expect(aiError2.type).toBe(AIErrorType.UNKNOWN);
    });

    it('should handle errors without message property', () => {
      const errorWithoutMessage = { status: 500 };
      const aiError = errorHandler.classifyError(errorWithoutMessage);
      
      expect(aiError.type).toBe(AIErrorType.UNKNOWN);
      expect(aiError.message).toBe('An unknown error occurred');
    });

    it('should extract retry-after from headers', () => {
      const errorWithHeaders = {
        status: 429,
        headers: { 'retry-after': '60' }
      };
      
      const aiError = errorHandler.classifyError(errorWithHeaders);
      expect(aiError.retryAfter).toBe(60);
    });
  });
});