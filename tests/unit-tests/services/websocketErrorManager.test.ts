/**
 * @file websocketErrorManager.test.ts
 * Comprehensive unit tests for WebSocket Error Manager
 */

import { Server as WebSocketServer } from 'socket.io';
import { WebSocketErrorManager, WebSocketErrorEventType } from '../../../src/services/websocketErrorManager';
import { AIError, AIErrorType, AIErrorCode } from '../../../src/services/ai/aiErrorHandler';
import { RateLimitStatus } from '../../../src/services/ai/aiRateLimiter';
import { UserTier } from '../../../src/config/rateLimitTiers.config';

// Mock socket.io
const mockSocket = {
  emit: jest.fn(),
  data: { user: { userId: 'test-user-123' } },
  id: 'socket-123'
};

const mockIo = {
  to: jest.fn().mockReturnThis(),
  emit: jest.fn()
};

// Mock logger
jest.mock('../../../src/lib/logger', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

describe('WebSocketErrorManager', () => {
  let errorManager: WebSocketErrorManager;

  beforeEach(() => {
    jest.clearAllMocks();
    errorManager = new WebSocketErrorManager();
    errorManager.initialize(mockIo as any);
  });

  describe('AI Error Handling', () => {
    it('should send AI error event with proper structure', () => {
      const aiError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'Rate limit exceeded',
        userMessage: 'You have exceeded your rate limit',
        retryable: true,
        retryAfter: 60,
        timestamp: new Date(),
        requestId: 'req-123',
        userId: 'user-123'
      };

      const retryInfo = {
        canRetry: true,
        retryDelay: 60000,
        maxAttempts: 3,
        currentAttempt: 1
      };

      errorManager.sendAIError(mockSocket as any, 'msg-123', 'chat-456', aiError, retryInfo);

      expect(mockSocket.emit).toHaveBeenCalledWith('ai:error', expect.objectContaining({
        type: WebSocketErrorEventType.AI_ERROR,
        messageId: 'msg-123',
        chatId: 'chat-456',
        error: expect.objectContaining({
          type: AIErrorType.RATE_LIMIT,
          code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
          userMessage: 'You have exceeded your rate limit',
          retryable: true,
          retryAfter: 60
        }),
        retryInfo,
        timestamp: expect.any(Date),
        requestId: 'req-123',
        userId: 'user-123'
      }));

      expect(mockIo.to).toHaveBeenCalledWith('chat:chat-456');
      expect(mockIo.emit).toHaveBeenCalledWith('ai:error', expect.any(Object));
    });

    it('should handle AI error without retry info', () => {
      const aiError: AIError = {
        type: AIErrorType.CONTEXT_LIMIT,
        code: AIErrorCode.CONTEXT_TOO_LARGE,
        message: 'Context too large',
        userMessage: 'Your message is too long',
        retryable: false,
        timestamp: new Date(),
        requestId: 'req-456'
      };

      errorManager.sendAIError(mockSocket as any, 'msg-789', 'chat-101', aiError);

      expect(mockSocket.emit).toHaveBeenCalledWith('ai:error', expect.objectContaining({
        type: WebSocketErrorEventType.AI_ERROR,
        messageId: 'msg-789',
        chatId: 'chat-101',
        error: expect.objectContaining({
          type: AIErrorType.CONTEXT_LIMIT,
          code: AIErrorCode.CONTEXT_TOO_LARGE,
          retryable: false
        }),
        retryInfo: undefined
      }));
    });
  });

  describe('Rate Limit Warning', () => {
    it('should send rate limit warning for critical level', () => {
      const rateLimitStatus: RateLimitStatus = {
        allowed: true,
        remaining: {
          hour: 1, // Only 1 remaining out of 10 (90% used)
          day: 5,
          month: 100,
          burst: 0 // 100% used - critical
        },
        resetTime: {
          hour: new Date(Date.now() + 3600000),
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 60000)
        },
        tier: UserTier.FREE
      };

      errorManager.sendRateLimitWarning(mockSocket as any, rateLimitStatus);

      expect(mockSocket.emit).toHaveBeenCalledWith('rate_limit:warning', expect.objectContaining({
        type: WebSocketErrorEventType.RATE_LIMIT_WARNING,
        remaining: rateLimitStatus.remaining,
        resetTime: rateLimitStatus.resetTime,
        tier: UserTier.FREE,
        warningLevel: 'critical',
        message: expect.stringContaining('about to reach your free tier limits')
      }));
    });

    it('should not send warning when usage is low', () => {
      const rateLimitStatus: RateLimitStatus = {
        allowed: true,
        remaining: {
          hour: 8, // 80% remaining - no warning needed
          day: 40,
          month: 800,
          burst: 2
        },
        resetTime: {
          hour: new Date(Date.now() + 3600000),
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 60000)
        },
        tier: UserTier.FREE
      };

      errorManager.sendRateLimitWarning(mockSocket as any, rateLimitStatus);

      expect(mockSocket.emit).not.toHaveBeenCalled();
    });
  });

  describe('Rate Limit Exceeded', () => {
    it('should send rate limit exceeded event with upgrade info', () => {
      const rateLimitStatus: RateLimitStatus = {
        allowed: false,
        remaining: {
          hour: 0,
          day: 10,
          month: 100,
          burst: 1
        },
        resetTime: {
          hour: new Date(Date.now() + 1800000), // 30 minutes
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 60000)
        },
        tier: UserTier.FREE
      };

      errorManager.sendRateLimitExceeded(mockSocket as any, rateLimitStatus, 'msg-123', 'chat-456');

      expect(mockSocket.emit).toHaveBeenCalledWith('rate_limit:exceeded', expect.objectContaining({
        type: WebSocketErrorEventType.RATE_LIMIT_EXCEEDED,
        messageId: 'msg-123',
        chatId: 'chat-456',
        limitType: 'hour',
        retryAfter: 1800, // 30 minutes in seconds
        tier: UserTier.FREE,
        message: expect.stringContaining('exceeded your free tier hourly limit'),
        upgradeInfo: expect.objectContaining({
          canUpgrade: true,
          nextTier: UserTier.PREMIUM,
          benefits: expect.arrayContaining(['10x more requests per hour'])
        })
      }));

      expect(mockIo.to).toHaveBeenCalledWith('chat:chat-456');
      expect(mockIo.emit).toHaveBeenCalledWith('rate_limit:exceeded', expect.any(Object));
    });

    it('should handle burst limit exceeded', () => {
      const rateLimitStatus: RateLimitStatus = {
        allowed: false,
        remaining: {
          hour: 5,
          day: 20,
          month: 500,
          burst: 0 // Burst limit exceeded
        },
        resetTime: {
          hour: new Date(Date.now() + 3600000),
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 30000) // 30 seconds
        },
        tier: UserTier.PREMIUM
      };

      errorManager.sendRateLimitExceeded(mockSocket as any, rateLimitStatus);

      expect(mockSocket.emit).toHaveBeenCalledWith('rate_limit:exceeded', expect.objectContaining({
        limitType: 'burst',
        retryAfter: 30,
        tier: UserTier.PREMIUM,
        message: expect.stringContaining('exceeded your premium tier minutely limit')
      }));
    });
  });

  describe('Error Recovery', () => {
    it('should send automatic error recovery event', () => {
      errorManager.sendErrorRecovery(
        mockSocket as any,
        'msg-123',
        'chat-456',
        'automatic',
        true
      );

      expect(mockSocket.emit).toHaveBeenCalledWith('error:recovery', expect.objectContaining({
        type: WebSocketErrorEventType.ERROR_RECOVERY,
        messageId: 'msg-123',
        chatId: 'chat-456',
        recoveryType: 'automatic',
        message: 'The error has been resolved automatically. You can continue.',
        canRetry: true,
        timestamp: expect.any(Date)
      }));

      expect(mockIo.to).toHaveBeenCalledWith('chat:chat-456');
      expect(mockIo.emit).toHaveBeenCalledWith('error:recovery', expect.any(Object));
    });

    it('should send manual error recovery event with no retry', () => {
      errorManager.sendErrorRecovery(
        mockSocket as any,
        'msg-789',
        'chat-101',
        'manual',
        false
      );

      expect(mockSocket.emit).toHaveBeenCalledWith('error:recovery', expect.objectContaining({
        recoveryType: 'manual',
        message: 'The issue has been addressed, but this specific request cannot be retried.',
        canRetry: false
      }));
    });

    it('should send service restored recovery event', () => {
      errorManager.sendErrorRecovery(
        mockSocket as any,
        'msg-456',
        'chat-789',
        'service_restored'
      );

      expect(mockSocket.emit).toHaveBeenCalledWith('error:recovery', expect.objectContaining({
        recoveryType: 'service_restored',
        message: 'Service has been restored. You can retry your request.',
        canRetry: true
      }));
    });
  });

  describe('Service Status', () => {
    it('should broadcast service status update', () => {
      const estimatedRecovery = new Date(Date.now() + 300000); // 5 minutes

      errorManager.sendServiceStatus(
        'ai',
        'degraded',
        'AI service experiencing high load',
        ['chat_completion', 'tool_calls'],
        estimatedRecovery
      );

      expect(mockIo.emit).toHaveBeenCalledWith('service:status', expect.objectContaining({
        type: WebSocketErrorEventType.SERVICE_STATUS,
        service: 'ai',
        status: 'degraded',
        message: 'AI service experiencing high load',
        affectedOperations: ['chat_completion', 'tool_calls'],
        estimatedRecovery,
        timestamp: expect.any(Date)
      }));
    });

    it('should handle service unavailable status', () => {
      errorManager.sendServiceStatus(
        'database',
        'unavailable',
        'Database connection lost'
      );

      expect(mockIo.emit).toHaveBeenCalledWith('service:status', expect.objectContaining({
        service: 'database',
        status: 'unavailable',
        message: 'Database connection lost',
        affectedOperations: undefined,
        estimatedRecovery: undefined
      }));
    });
  });

  describe('Error Recovery Context Tracking', () => {
    it('should track error recovery context', () => {
      errorManager.trackErrorRecovery(
        'msg-123',
        'chat-456',
        'user-789',
        AIErrorType.NETWORK_ERROR,
        'retry'
      );

      const context = errorManager.getErrorRecoveryContext('msg-123', 'chat-456');

      expect(context).toEqual(expect.objectContaining({
        messageId: 'msg-123',
        chatId: 'chat-456',
        userId: 'user-789',
        errorType: AIErrorType.NETWORK_ERROR,
        attemptCount: 1,
        lastAttempt: expect.any(Date),
        recoveryStrategy: 'retry'
      }));
    });

    it('should increment attempt count on subsequent tracking', () => {
      // First attempt
      errorManager.trackErrorRecovery(
        'msg-456',
        'chat-789',
        'user-101',
        AIErrorType.SERVICE_OVERLOAD
      );

      // Second attempt
      errorManager.trackErrorRecovery(
        'msg-456',
        'chat-789',
        'user-101',
        AIErrorType.SERVICE_OVERLOAD
      );

      const context = errorManager.getErrorRecoveryContext('msg-456', 'chat-789');
      expect(context?.attemptCount).toBe(2);
    });

    it('should clear error recovery context', () => {
      errorManager.trackErrorRecovery(
        'msg-789',
        'chat-101',
        'user-202',
        AIErrorType.RATE_LIMIT
      );

      expect(errorManager.getErrorRecoveryContext('msg-789', 'chat-101')).toBeDefined();

      errorManager.clearErrorRecoveryContext('msg-789', 'chat-101');

      expect(errorManager.getErrorRecoveryContext('msg-789', 'chat-101')).toBeUndefined();
    });

    it('should auto-clear context on automatic recovery', () => {
      errorManager.trackErrorRecovery(
        'msg-auto',
        'chat-auto',
        'user-auto',
        AIErrorType.NETWORK_ERROR
      );

      expect(errorManager.getErrorRecoveryContext('msg-auto', 'chat-auto')).toBeDefined();

      errorManager.sendErrorRecovery(
        mockSocket as any,
        'msg-auto',
        'chat-auto',
        'automatic'
      );

      expect(errorManager.getErrorRecoveryContext('msg-auto', 'chat-auto')).toBeUndefined();
    });
  });

  describe('Connection Error Handling', () => {
    it('should handle WebSocket connection errors', () => {
      const error = new Error('Connection lost');

      errorManager.handleConnectionError(mockSocket as any, error);

      expect(mockSocket.emit).toHaveBeenCalledWith('service:status', expect.objectContaining({
        type: WebSocketErrorEventType.SERVICE_STATUS,
        service: 'websocket',
        status: 'degraded',
        message: 'Connection experiencing issues. Attempting to reconnect...',
        userId: 'test-user-123'
      }));
    });
  });

  describe('Edge Cases and Error Handling', () => {
    it('should handle missing WebSocket server gracefully', () => {
      const uninitializedManager = new WebSocketErrorManager();
      
      // Should not throw errors
      expect(() => {
        uninitializedManager.sendAIError(
          mockSocket as any,
          'msg-123',
          'chat-456',
          {
            type: AIErrorType.UNKNOWN,
            code: AIErrorCode.UNKNOWN_ERROR,
            message: 'Test error',
            userMessage: 'Test user message',
            retryable: false,
            timestamp: new Date()
          }
        );
      }).not.toThrow();
    });

    it('should handle emit errors gracefully', () => {
      const errorSocket = {
        ...mockSocket,
        emit: jest.fn().mockImplementation(() => {
          throw new Error('Emit failed');
        })
      };

      // Should not throw errors
      expect(() => {
        errorManager.sendAIError(
          errorSocket as any,
          'msg-123',
          'chat-456',
          {
            type: AIErrorType.NETWORK_ERROR,
            code: AIErrorCode.CONNECTION_TIMEOUT,
            message: 'Network error',
            userMessage: 'Connection timeout',
            retryable: true,
            timestamp: new Date()
          }
        );
      }).not.toThrow();
    });

    it('should handle string socket ID for user targeting', () => {
      errorManager.sendAIError(
        'user-123',
        'msg-456',
        'chat-789',
        {
          type: AIErrorType.RATE_LIMIT,
          code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
          message: 'Rate limit exceeded',
          userMessage: 'You have exceeded your rate limit',
          retryable: true,
          timestamp: new Date()
        }
      );

      expect(mockIo.to).toHaveBeenCalledWith('user:user-123');
      expect(mockIo.emit).toHaveBeenCalledWith('ai:error', expect.any(Object));
    });
  });

  describe('Warning Level Calculation', () => {
    it('should calculate correct warning levels', () => {
      // Test critical level (99% usage)
      const criticalStatus: RateLimitStatus = {
        allowed: true,
        remaining: { hour: 0, day: 1, month: 10, burst: 0 }, // burst at 100%
        resetTime: {
          hour: new Date(),
          day: new Date(),
          month: new Date(),
          burst: new Date()
        },
        tier: UserTier.FREE
      };

      errorManager.sendRateLimitWarning(mockSocket as any, criticalStatus);
      expect(mockSocket.emit).toHaveBeenCalledWith('rate_limit:warning', 
        expect.objectContaining({ warningLevel: 'critical' })
      );

      jest.clearAllMocks();

      // Test high level (95% usage)
      const highStatus: RateLimitStatus = {
        allowed: true,
        remaining: { hour: 1, day: 3, month: 50, burst: 0 }, // burst at 100%, hour at 90%
        resetTime: {
          hour: new Date(),
          day: new Date(),
          month: new Date(),
          burst: new Date()
        },
        tier: UserTier.FREE
      };

      errorManager.sendRateLimitWarning(mockSocket as any, highStatus);
      expect(mockSocket.emit).toHaveBeenCalledWith('rate_limit:warning', 
        expect.objectContaining({ warningLevel: 'critical' })
      );
    });
  });
});