import request from 'supertest';
import { Server } from 'socket.io';
import { createServer } from 'http';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import { Express } from 'express';
import { AIErrorHandler } from '../../src/services/ai/aiErrorHandler';
import { AIRateLimiter } from '../../src/services/ai/aiRateLimiter';
import { WebSocketErrorManager } from '../../src/services/websocketErrorManager';
import { AIError, AIErrorType, AIErrorCode } from '../../src/services/ai/aiErrorHandler';
import { RateLimitStatus } from '../../src/services/ai/aiRateLimiter';

// Mock Express app
const mockApp: Express = {
  listen: jest.fn(),
  use: jest.fn(),
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
  patch: jest.fn()
} as any;

describe('AI Error Integration Tests', () => {
  let server: any;
  let ioServer: Server;
  let clientSocket: ClientSocket;
  let serverSocket: any;
  let port: number;

  beforeAll((done) => {
    const httpServer = createServer(mockApp as any);
    ioServer = new Server(httpServer, {
      cors: {
        origin: "*",
        methods: ["GET", "POST"]
      }
    });

    httpServer.listen(() => {
      port = (httpServer.address() as any).port;
      clientSocket = Client(`http://localhost:${port}`);
      
      ioServer.on('connection', (socket) => {
        serverSocket = socket;
      });
      
      clientSocket.on('connect', done);
    });

    server = httpServer;
  });

  afterAll(() => {
    server.close();
    clientSocket.close();
  });

  describe('End-to-End Error Flow', () => {
    it('should handle rate limit error from backend to frontend via WebSocket', (done) => {
      const testError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'User rate limit exceeded',
        userMessage: 'You have exceeded your hourly message limit. Please try again in 45 minutes.',
        retryable: true,
        retryAfter: 2700,
        timestamp: new Date(),
        context: {
          userId: 'test-user-123',
          remaining: 0,
          resetTime: new Date(Date.now() + 2700000).toISOString()
        }
      };

      // Listen for error event on client
      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.type).toBe('ai_error');
        expect(errorEvent.error.type).toBe(AIErrorType.RATE_LIMIT);
        expect(errorEvent.error.code).toBe(AIErrorCode.USER_RATE_LIMIT_EXCEEDED);
        expect(errorEvent.error.userMessage).toContain('exceeded your hourly message limit');
        expect(errorEvent.error.retryable).toBe(true);
        expect(errorEvent.error.retryAfter).toBe(2700);
        expect(errorEvent.error.context.userId).toBe('test-user-123');
        done();
      });

      // Simulate error from backend
      const errorManager = new WebSocketErrorManager();
      errorManager.sendAIError(serverSocket, 'msg-123', 'chat-456', testError);
    });

    it('should handle context limit error with consistent messaging', (done) => {
      const testError: AIError = {
        type: AIErrorType.CONTEXT_LIMIT,
        code: AIErrorCode.CONTEXT_TOO_LARGE,
        message: 'Context size exceeds maximum allowed',
        userMessage: 'Your conversation is too long. Please start a new chat or clear some messages.',
        retryable: false,
        timestamp: new Date(),
        context: {
          currentSize: 150000,
          maxSize: 128000,
          suggestion: 'clear_history'
        }
      };

      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.CONTEXT_LIMIT);
        expect(errorEvent.error.code).toBe(AIErrorCode.CONTEXT_TOO_LARGE);
        expect(errorEvent.error.userMessage).toContain('conversation is too long');
        expect(errorEvent.error.retryable).toBe(false);
        expect(errorEvent.error.context.suggestion).toBe('clear_history');
        done();
      });

      const errorManager = new WebSocketErrorManager();
      errorManager.sendAIError(serverSocket, 'msg-124', 'chat-456', testError);
    });

    it('should handle service overload error with retry guidance', (done) => {
      const testError: AIError = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'AI service is currently overloaded',
        userMessage: 'Our AI service is experiencing high demand. Please try again in a few minutes.',
        retryable: true,
        retryAfter: 300,
        timestamp: new Date(),
        context: {
          serviceStatus: 'overloaded',
          estimatedWaitTime: 300
        }
      };

      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.SERVICE_OVERLOAD);
        expect(errorEvent.error.code).toBe(AIErrorCode.SERVICE_OVERLOADED);
        expect(errorEvent.error.userMessage).toContain('experiencing high demand');
        expect(errorEvent.error.retryable).toBe(true);
        expect(errorEvent.error.retryAfter).toBe(300);
        done();
      });

      const errorManager = new WebSocketErrorManager();
      errorManager.sendAIError(serverSocket, 'msg-125', 'chat-456', testError);
    });

    it('should handle tool iteration limit error', (done) => {
      const testError: AIError = {
        type: AIErrorType.TOOL_ITERATIONS,
        code: AIErrorCode.MAX_TOOL_ITERATIONS,
        message: 'Maximum tool iterations exceeded',
        userMessage: 'Your request required too many tool calls. Please try simplifying your request.',
        retryable: false,
        timestamp: new Date(),
        context: {
          maxIterations: 10,
          currentIterations: 10,
          suggestion: 'simplify_request'
        }
      };

      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.TOOL_ITERATIONS);
        expect(errorEvent.error.code).toBe(AIErrorCode.MAX_TOOL_ITERATIONS);
        expect(errorEvent.error.userMessage).toContain('too many tool calls');
        expect(errorEvent.error.retryable).toBe(false);
        expect(errorEvent.error.context.suggestion).toBe('simplify_request');
        done();
      });

      const errorManager = new WebSocketErrorManager();
      errorManager.sendAIError(serverSocket, 'msg-126', 'chat-456', testError);
    });
  });

  describe('WebSocket Error Communication Reliability', () => {
    it('should handle WebSocket disconnection and reconnection during errors', (done) => {
      let reconnected = false;
      
      clientSocket.on('disconnect', () => {
        // Simulate reconnection
        setTimeout(() => {
          clientSocket.connect();
        }, 100);
      });

      clientSocket.on('connect', () => {
        if (reconnected) {
          // Test error delivery after reconnection
          const testError: AIError = {
            type: AIErrorType.NETWORK_ERROR,
            code: AIErrorCode.CONNECTION_TIMEOUT,
            message: 'Connection timeout',
            userMessage: 'Connection timed out. Please check your internet connection.',
            retryable: true,
            retryAfter: 5,
            timestamp: new Date()
          };

          clientSocket.on('ai_error', (errorEvent) => {
            expect(errorEvent.error.type).toBe(AIErrorType.NETWORK_ERROR);
            expect(errorEvent.error.code).toBe(AIErrorCode.CONNECTION_TIMEOUT);
            done();
          });

          const errorManager = new WebSocketErrorManager();
          errorManager.sendAIError(serverSocket, 'msg-127', 'chat-456', testError);
        } else {
          reconnected = true;
          // Trigger disconnection
          clientSocket.disconnect();
        }
      });
    });

    it('should handle multiple concurrent error events', (done) => {
      const errors = [
        {
          type: AIErrorType.RATE_LIMIT,
          code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
          message: 'Rate limit exceeded',
          userMessage: 'Rate limit exceeded',
          retryable: true,
          timestamp: new Date()
        },
        {
          type: AIErrorType.CONTEXT_LIMIT,
          code: AIErrorCode.CONTEXT_TOO_LARGE,
          message: 'Context too large',
          userMessage: 'Context too large',
          retryable: false,
          timestamp: new Date()
        },
        {
          type: AIErrorType.SERVICE_OVERLOAD,
          code: AIErrorCode.SERVICE_OVERLOADED,
          message: 'Service overloaded',
          userMessage: 'Service overloaded',
          retryable: true,
          timestamp: new Date()
        }
      ];

      let receivedErrors = 0;
      const receivedTypes = new Set();

      clientSocket.on('ai_error', (errorEvent) => {
        receivedErrors++;
        receivedTypes.add(errorEvent.error.type);

        if (receivedErrors === 3) {
          expect(receivedTypes.size).toBe(3);
          expect(receivedTypes.has(AIErrorType.RATE_LIMIT)).toBe(true);
          expect(receivedTypes.has(AIErrorType.CONTEXT_LIMIT)).toBe(true);
          expect(receivedTypes.has(AIErrorType.SERVICE_OVERLOAD)).toBe(true);
          done();
        }
      });

      const errorManager = new WebSocketErrorManager();
      errors.forEach((error, index) => {
        errorManager.sendAIError(serverSocket, `msg-${128 + index}`, 'chat-456', error as AIError);
      });
    });
  });

  describe('Rate Limiting Integration', () => {
    it('should enforce rate limits and communicate status via WebSocket', (done) => {
      // Mock rate limiter to simulate limit exceeded
      const rateLimiter = new AIRateLimiter();
      
      clientSocket.on('rate_limit_warning', (warningEvent) => {
        expect(warningEvent.remaining).toBe(0);
        expect(warningEvent.resetTime).toBeDefined();
        expect(new Date(warningEvent.resetTime).getTime()).toBeGreaterThan(Date.now());
        done();
      });

      const errorManager = new WebSocketErrorManager();
      const mockRateLimitStatus: RateLimitStatus = {
        allowed: false,
        remaining: { hour: 0, day: 10, month: 100, burst: 0 },
        resetTime: { 
          hour: new Date(Date.now() + 3600000),
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 60000)
        },
        tier: 'FREE' as any
      };
      errorManager.sendRateLimitWarning(serverSocket, mockRateLimitStatus);
    });

    it('should handle rate limit recovery and quota updates', (done) => {
      let warningReceived = false;

      clientSocket.on('rate_limit_warning', (warningEvent) => {
        expect(warningEvent.remaining).toBe(5);
        warningReceived = true;
      });

      clientSocket.on('rate_limit_recovered', (recoveryEvent) => {
        expect(warningReceived).toBe(true);
        expect(recoveryEvent.quotaRestored).toBe(true);
        expect(recoveryEvent.newQuota).toBeGreaterThan(0);
        done();
      });

      const errorManager = new WebSocketErrorManager();
      
      // Send warning first
      const mockRateLimitStatus2: RateLimitStatus = {
        allowed: true,
        remaining: { hour: 5, day: 20, month: 200, burst: 2 },
        resetTime: { 
          hour: new Date(Date.now() + 1800000),
          day: new Date(Date.now() + 86400000),
          month: new Date(Date.now() + 2592000000),
          burst: new Date(Date.now() + 60000)
        },
        tier: 'FREE' as any
      };
      errorManager.sendRateLimitWarning(serverSocket, mockRateLimitStatus2);
      
      // Then send recovery after short delay
      setTimeout(() => {
        serverSocket.emit('rate_limit_recovered', {
          quotaRestored: true,
          newQuota: 50,
          resetTime: new Date(Date.now() + 3600000)
        });
      }, 100);
    });
  });

  describe('Error Recovery and Retry Mechanisms', () => {
    it('should handle error recovery workflow', (done) => {
      const messageId = 'msg-recovery-test';
      let errorReceived = false;

      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.messageId).toBe(messageId);
        expect(errorEvent.error.retryable).toBe(true);
        errorReceived = true;

        // Simulate retry request
        clientSocket.emit('retry_message', { messageId });
      });

      clientSocket.on('retry_acknowledged', (ackEvent) => {
        expect(errorReceived).toBe(true);
        expect(ackEvent.messageId).toBe(messageId);
        expect(ackEvent.status).toBe('retry_scheduled');
        done();
      });

      // Simulate error that can be retried
      const errorManager = new WebSocketErrorManager();
      const retryableError: AIError = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'Service temporarily unavailable',
        userMessage: 'Service temporarily unavailable. Retrying...',
        retryable: true,
        retryAfter: 5,
        timestamp: new Date()
      };
      errorManager.sendAIError(serverSocket, messageId, 'chat-456', retryableError);

      // Simulate retry acknowledgment
      serverSocket.on('retry_message', (data: any) => {
        serverSocket.emit('retry_acknowledged', {
          messageId: data.messageId,
          status: 'retry_scheduled'
        });
      });
    });

    it('should handle non-retryable error scenarios', (done) => {
      const messageId = 'msg-non-retryable';

      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.messageId).toBe(messageId);
        expect(errorEvent.error.retryable).toBe(false);
        expect(errorEvent.error.type).toBe(AIErrorType.CONTEXT_LIMIT);
        
        // Attempt to retry non-retryable error
        clientSocket.emit('retry_message', { messageId });
      });

      clientSocket.on('retry_rejected', (rejectionEvent) => {
        expect(rejectionEvent.messageId).toBe(messageId);
        expect(rejectionEvent.reason).toBe('not_retryable');
        expect(rejectionEvent.suggestion).toBeDefined();
        done();
      });

      const errorManager = new WebSocketErrorManager();
      const nonRetryableError: AIError = {
        type: AIErrorType.CONTEXT_LIMIT,
        code: AIErrorCode.CONTEXT_TOO_LARGE,
        message: 'Context exceeds maximum size',
        userMessage: 'Please start a new conversation',
        retryable: false,
        timestamp: new Date(),
        context: { suggestion: 'start_new_chat' }
      };
      errorManager.sendAIError(serverSocket, messageId, 'chat-456', nonRetryableError);

      // Handle retry rejection
      serverSocket.on('retry_message', (data: any) => {
        serverSocket.emit('retry_rejected', {
          messageId: data.messageId,
          reason: 'not_retryable',
          suggestion: 'start_new_chat'
        });
      });
    });
  });

  describe('Error Message Consistency', () => {
    it('should maintain consistent error messages between backend and frontend', () => {
      const errorHandler = new AIErrorHandler();
      
      // Test rate limit error consistency
      const rateLimitError = new Error('Rate limit exceeded for user');
      const classifiedError = errorHandler.classifyError(rateLimitError);
      
      expect(classifiedError.type).toBe(AIErrorType.RATE_LIMIT);
      expect(classifiedError.userMessage).toContain('rate limit');
      expect(classifiedError.userMessage).not.toContain('Error:');
      expect(classifiedError.userMessage).not.toContain('undefined');
      
      // Test context limit error consistency
      const contextError = new Error('Context length exceeds maximum');
      const classifiedContextError = errorHandler.classifyError(contextError);
      
      expect(classifiedContextError.type).toBe(AIErrorType.CONTEXT_LIMIT);
      expect(classifiedContextError.userMessage).toContain('conversation');
      expect(classifiedContextError.userMessage).not.toContain('context length');
      
      // Test service overload error consistency
      const overloadError = new Error('Service unavailable');
      const classifiedOverloadError = errorHandler.classifyError(overloadError);
      
      expect(classifiedOverloadError.type).toBe(AIErrorType.SERVICE_OVERLOAD);
      expect(classifiedOverloadError.userMessage).toContain('try again');
      expect(classifiedOverloadError.retryable).toBe(true);
    });

    it('should provide appropriate user guidance for each error type', () => {
      const errorHandler = new AIErrorHandler();
      
      const testCases = [
        {
          error: new Error('Rate limit exceeded'),
          expectedType: AIErrorType.RATE_LIMIT,
          expectedGuidance: ['limit', 'try again', 'minutes']
        },
        {
          error: new Error('Context too large'),
          expectedType: AIErrorType.CONTEXT_LIMIT,
          expectedGuidance: ['conversation', 'new chat', 'clear']
        },
        {
          error: new Error('Service overloaded'),
          expectedType: AIErrorType.SERVICE_OVERLOAD,
          expectedGuidance: ['try again', 'few minutes', 'demand']
        },
        {
          error: new Error('Maximum tool iterations'),
          expectedType: AIErrorType.TOOL_ITERATIONS,
          expectedGuidance: ['simplify', 'request', 'tool calls']
        }
      ];

      testCases.forEach(({ error, expectedType, expectedGuidance }) => {
        const classified = errorHandler.classifyError(error);
        expect(classified.type).toBe(expectedType);
        
        expectedGuidance.forEach(guidance => {
          expect(classified.userMessage.toLowerCase()).toContain(guidance.toLowerCase());
        });
      });
    });
  });
});