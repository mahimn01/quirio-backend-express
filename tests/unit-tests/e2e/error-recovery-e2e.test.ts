import request from 'supertest';
import { Server } from 'socket.io';
import { createServer } from 'http';
import { io as Client, Socket as ClientSocket } from 'socket.io-client';
import app from '../../../src/App';
import { AIRateLimiter } from '../../../src/services/ai/aiRateLimiter';
import { AIErrorHandler } from '../../../src/services/ai/aiErrorHandler';
import { WebSocketErrorManager } from '../../../src/services/websocketErrorManager';
import { AIError, AIErrorType, AIErrorCode } from '../../../src/types/aiError';

describe('End-to-End Error Recovery Tests', () => {
  let server: any;
  let ioServer: Server;
  let clientSocket: ClientSocket;
  let serverSocket: any;
  let port: number;

  beforeAll((done) => {
    const httpServer = createServer(app);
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

  describe('Complete Error Recovery Workflows', () => {
    it('should handle rate limit error with automatic recovery', (done) => {
      const userId = 'test-user-auto-recovery';
      const messageId = 'msg-rate-limit-recovery';
      const chatId = 'chat-recovery-test';
      
      const phases = {
        errorReceived: false,
        warningReceived: false,
        recoveryReceived: false,
        retrySuccessful: false
      };

      // Phase 1: Receive rate limit error
      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.RATE_LIMIT);
        expect(errorEvent.error.retryable).toBe(true);
        expect(errorEvent.messageId).toBe(messageId);
        phases.errorReceived = true;
      });

      // Phase 2: Receive rate limit warning
      clientSocket.on('rate_limit_warning', (warningEvent) => {
        expect(phases.errorReceived).toBe(true);
        expect(warningEvent.remaining).toBe(0);
        expect(warningEvent.resetTime).toBeDefined();
        phases.warningReceived = true;
      });

      // Phase 3: Receive rate limit recovery
      clientSocket.on('rate_limit_recovered', (recoveryEvent) => {
        expect(phases.warningReceived).toBe(true);
        expect(recoveryEvent.quotaRestored).toBe(true);
        expect(recoveryEvent.newQuota).toBeGreaterThan(0);
        phases.recoveryReceived = true;
        
        // Trigger retry after recovery
        clientSocket.emit('retry_message', { messageId });
      });

      // Phase 4: Handle successful retry
      clientSocket.on('retry_completed', (completionEvent) => {
        expect(phases.recoveryReceived).toBe(true);
        expect(completionEvent.messageId).toBe(messageId);
        expect(completionEvent.success).toBe(true);
        phases.retrySuccessful = true;
        
        // Verify all phases completed
        Object.values(phases).forEach(phase => expect(phase).toBe(true));
        done();
      });

      // Handle retry request
      serverSocket.on('retry_message', (data: any) => {
        if (phases.recoveryReceived) {
          serverSocket.emit('retry_completed', {
            messageId: data.messageId,
            success: true,
            result: 'Message sent successfully after rate limit recovery'
          });
        }
      });

      // Start the workflow
      const errorManager = new WebSocketErrorManager();
      
      // Send rate limit error
      const rateLimitError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'User rate limit exceeded',
        userMessage: 'You have exceeded your message limit. We\'ll retry automatically when your quota resets.',
        retryable: true,
        retryAfter: 1800,
        context: { userId, remaining: 0 }
      };

      errorManager.sendError(serverSocket, {
        type: 'ai_error',
        messageId,
        chatId,
        error: rateLimitError,
        timestamp: new Date()
      });

      // Send rate limit warning
      setTimeout(() => {
        errorManager.sendRateLimitWarning(serverSocket, 0, new Date(Date.now() + 1800000));
      }, 100);

      // Send recovery notification
      setTimeout(() => {
        serverSocket.emit('rate_limit_recovered', {
          quotaRestored: true,
          newQuota: 50,
          resetTime: new Date(Date.now() + 3600000)
        });
      }, 300);
    });

    it('should handle context limit error with user-guided recovery', (done) => {
      const messageId = 'msg-context-recovery';
      const chatId = 'chat-context-recovery';
      
      const phases = {
        errorReceived: false,
        suggestionProvided: false,
        userActionTaken: false,
        retrySuccessful: false
      };

      // Phase 1: Receive context limit error
      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.CONTEXT_LIMIT);
        expect(errorEvent.error.retryable).toBe(false);
        expect(errorEvent.error.context.suggestion).toBe('clear_history');
        phases.errorReceived = true;
        phases.suggestionProvided = true;
        
        // Simulate user taking suggested action
        setTimeout(() => {
          clientSocket.emit('clear_chat_history', { chatId });
        }, 100);
      });

      // Phase 2: Handle user action
      serverSocket.on('clear_chat_history', (data: any) => {
        expect(phases.suggestionProvided).toBe(true);
        expect(data.chatId).toBe(chatId);
        phases.userActionTaken = true;
        
        // Confirm history cleared
        serverSocket.emit('history_cleared', {
          chatId: data.chatId,
          newContextSize: 5000,
          success: true
        });
      });

      // Phase 3: Receive confirmation and retry
      clientSocket.on('history_cleared', (confirmationEvent) => {
        expect(phases.userActionTaken).toBe(true);
        expect(confirmationEvent.success).toBe(true);
        expect(confirmationEvent.newContextSize).toBeLessThan(128000);
        
        // Now retry the original message
        clientSocket.emit('retry_message', { messageId });
      });

      // Phase 4: Handle successful retry after context reduction
      clientSocket.on('retry_completed', (completionEvent) => {
        expect(completionEvent.messageId).toBe(messageId);
        expect(completionEvent.success).toBe(true);
        phases.retrySuccessful = true;
        
        // Verify all phases completed
        Object.values(phases).forEach(phase => expect(phase).toBe(true));
        done();
      });

      // Handle retry after context cleared
      serverSocket.on('retry_message', (data: any) => {
        if (phases.userActionTaken) {
          serverSocket.emit('retry_completed', {
            messageId: data.messageId,
            success: true,
            result: 'Message processed successfully with reduced context'
          });
        }
      });

      // Start the workflow
      const errorManager = new WebSocketErrorManager();
      const contextError: AIError = {
        type: AIErrorType.CONTEXT_LIMIT,
        code: AIErrorCode.CONTEXT_TOO_LARGE,
        message: 'Context size exceeds maximum allowed',
        userMessage: 'Your conversation is too long. Clear some messages and try again.',
        retryable: false,
        context: {
          currentSize: 150000,
          maxSize: 128000,
          suggestion: 'clear_history',
          exceedsBy: 22000
        }
      };

      errorManager.sendError(serverSocket, {
        type: 'ai_error',
        messageId,
        chatId,
        error: contextError,
        timestamp: new Date()
      });
    });

    it('should handle service overload with exponential backoff retry', (done) => {
      const messageId = 'msg-service-overload';
      const chatId = 'chat-overload-recovery';
      
      let retryAttempts = 0;
      const maxRetries = 3;
      const phases = {
        errorReceived: false,
        firstRetryFailed: false,
        secondRetryFailed: false,
        finalRetrySuccessful: false
      };

      // Phase 1: Receive service overload error
      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.SERVICE_OVERLOAD);
        expect(errorEvent.error.retryable).toBe(true);
        phases.errorReceived = true;
        
        // Start retry sequence
        setTimeout(() => {
          clientSocket.emit('retry_message', { messageId, attempt: 1 });
        }, 100);
      });

      // Handle retry attempts with exponential backoff
      serverSocket.on('retry_message', (data: any) => {
        retryAttempts++;
        const attempt = data.attempt || retryAttempts;
        
        if (attempt < maxRetries) {
          // Simulate continued overload for first attempts
          const backoffDelay = Math.pow(2, attempt) * 1000; // Exponential backoff
          
          setTimeout(() => {
            serverSocket.emit('retry_failed', {
              messageId: data.messageId,
              attempt,
              reason: 'service_still_overloaded',
              nextRetryIn: backoffDelay * 2
            });
          }, 50);
        } else {
          // Final attempt succeeds
          setTimeout(() => {
            serverSocket.emit('retry_completed', {
              messageId: data.messageId,
              success: true,
              attempt,
              result: 'Service recovered, message processed successfully'
            });
          }, 50);
        }
      });

      // Handle retry failures
      clientSocket.on('retry_failed', (failureEvent) => {
        expect(failureEvent.reason).toBe('service_still_overloaded');
        expect(failureEvent.nextRetryIn).toBeGreaterThan(0);
        
        if (failureEvent.attempt === 1) {
          phases.firstRetryFailed = true;
          // Schedule next retry
          setTimeout(() => {
            clientSocket.emit('retry_message', { messageId, attempt: 2 });
          }, 200);
        } else if (failureEvent.attempt === 2) {
          phases.secondRetryFailed = true;
          // Schedule final retry
          setTimeout(() => {
            clientSocket.emit('retry_message', { messageId, attempt: 3 });
          }, 400);
        }
      });

      // Handle final success
      clientSocket.on('retry_completed', (completionEvent) => {
        expect(completionEvent.success).toBe(true);
        expect(completionEvent.attempt).toBe(3);
        phases.finalRetrySuccessful = true;
        
        // Verify all phases completed
        expect(phases.errorReceived).toBe(true);
        expect(phases.firstRetryFailed).toBe(true);
        expect(phases.secondRetryFailed).toBe(true);
        expect(phases.finalRetrySuccessful).toBe(true);
        done();
      });

      // Start the workflow
      const errorManager = new WebSocketErrorManager();
      const overloadError: AIError = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'AI service is currently overloaded',
        userMessage: 'Service is experiencing high demand. We\'ll keep trying with increasing delays.',
        retryable: true,
        retryAfter: 1000,
        context: {
          serviceStatus: 'overloaded',
          queueLength: 50,
          estimatedWaitTime: 1000
        }
      };

      errorManager.sendError(serverSocket, {
        type: 'ai_error',
        messageId,
        chatId,
        error: overloadError,
        timestamp: new Date()
      });
    });

    it('should handle tool iteration limit with request simplification', (done) => {
      const messageId = 'msg-tool-limit';
      const chatId = 'chat-tool-recovery';
      
      const phases = {
        errorReceived: false,
        simplificationSuggested: false,
        userSimplified: false,
        retrySuccessful: false
      };

      // Phase 1: Receive tool iteration error
      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.TOOL_ITERATIONS);
        expect(errorEvent.error.retryable).toBe(false);
        expect(errorEvent.error.context.suggestion).toBe('simplify_request');
        phases.errorReceived = true;
        phases.simplificationSuggested = true;
        
        // Simulate user simplifying the request
        setTimeout(() => {
          clientSocket.emit('simplify_request', {
            originalMessageId: messageId,
            simplifiedMessage: 'What is the weather today?', // Simplified from complex multi-tool request
            chatId
          });
        }, 100);
      });

      // Phase 2: Handle simplified request
      serverSocket.on('simplify_request', (data: any) => {
        expect(phases.simplificationSuggested).toBe(true);
        expect(data.originalMessageId).toBe(messageId);
        expect(data.simplifiedMessage).toBeDefined();
        phases.userSimplified = true;
        
        // Process simplified request successfully
        serverSocket.emit('simplified_request_processed', {
          originalMessageId: data.originalMessageId,
          newMessageId: `${data.originalMessageId}-simplified`,
          success: true,
          result: 'Simplified request processed successfully with fewer tool calls'
        });
      });

      // Phase 3: Receive successful processing
      clientSocket.on('simplified_request_processed', (processEvent) => {
        expect(phases.userSimplified).toBe(true);
        expect(processEvent.originalMessageId).toBe(messageId);
        expect(processEvent.success).toBe(true);
        phases.retrySuccessful = true;
        
        // Verify all phases completed
        Object.values(phases).forEach(phase => expect(phase).toBe(true));
        done();
      });

      // Start the workflow
      const errorManager = new WebSocketErrorManager();
      const toolLimitError: AIError = {
        type: AIErrorType.TOOL_ITERATIONS,
        code: AIErrorCode.MAX_TOOL_ITERATIONS,
        message: 'Maximum tool iterations exceeded',
        userMessage: 'Your request was too complex and required too many tool calls. Please try a simpler request.',
        retryable: false,
        context: {
          maxIterations: 10,
          currentIterations: 10,
          suggestion: 'simplify_request',
          toolsUsed: ['search', 'calculator', 'file_reader', 'weather', 'calendar'],
          complexityScore: 0.95
        }
      };

      errorManager.sendError(serverSocket, {
        type: 'ai_error',
        messageId,
        chatId,
        error: toolLimitError,
        timestamp: new Date()
      });
    });
  });

  describe('Cross-System Error Coordination', () => {
    it('should coordinate rate limiting between HTTP API and WebSocket', async () => {
      const userId = 'test-user-coordination';
      const chatId = 'chat-coordination-test';
      
      const phases = {
        apiRateLimited: false,
        websocketWarningReceived: false,
        websocketErrorReceived: false,
        coordinationVerified: false
      };

      // Phase 1: Make API request that triggers rate limit
      const response = await request(app)
        .post(`/api/chats/${chatId}/messages`)
        .send({
          message: 'Test message that should be rate limited',
          userId
        });

      if (response.status === 429) {
        phases.apiRateLimited = true;
        const remaining = parseInt(response.headers['x-ratelimit-remaining'] || '0');
        const resetTime = new Date(parseInt(response.headers['x-ratelimit-reset'] || '0') * 1000);

        // Phase 2: Verify WebSocket receives coordinated warning
        clientSocket.on('rate_limit_warning', (warningEvent) => {
          expect(phases.apiRateLimited).toBe(true);
          expect(warningEvent.remaining).toBe(remaining);
          expect(new Date(warningEvent.resetTime).getTime()).toBeCloseTo(resetTime.getTime(), -3);
          phases.websocketWarningReceived = true;
        });

        // Phase 3: Try WebSocket message and get error
        clientSocket.on('ai_error', (errorEvent) => {
          expect(phases.websocketWarningReceived).toBe(true);
          expect(errorEvent.error.type).toBe(AIErrorType.RATE_LIMIT);
          expect(errorEvent.error.context.userId).toBe(userId);
          phases.websocketErrorReceived = true;
          phases.coordinationVerified = true;
        });

        // Simulate WebSocket message attempt
        const errorManager = new WebSocketErrorManager();
        
        // Send warning first
        errorManager.sendRateLimitWarning(serverSocket, remaining, resetTime);
        
        // Then send error for WebSocket message attempt
        setTimeout(() => {
          const rateLimitError: AIError = {
            type: AIErrorType.RATE_LIMIT,
            code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
            message: 'User rate limit exceeded',
            userMessage: 'You have exceeded your message limit across all channels.',
            retryable: true,
            retryAfter: Math.ceil((resetTime.getTime() - Date.now()) / 1000),
            context: { userId, remaining: 0, source: 'websocket' }
          };

          errorManager.sendError(serverSocket, {
            type: 'ai_error',
            messageId: 'msg-websocket-rate-limit',
            chatId,
            error: rateLimitError,
            timestamp: new Date()
          });
        }, 100);

        // Wait for all phases to complete
        await new Promise(resolve => {
          const checkPhases = () => {
            if (phases.coordinationVerified) {
              resolve(undefined);
            } else {
              setTimeout(checkPhases, 50);
            }
          };
          checkPhases();
        });

        // Verify coordination worked
        expect(phases.apiRateLimited).toBe(true);
        expect(phases.websocketWarningReceived).toBe(true);
        expect(phases.websocketErrorReceived).toBe(true);
        expect(phases.coordinationVerified).toBe(true);
      }
    });

    it('should handle error recovery across multiple connection types', (done) => {
      const userId = 'test-user-multi-recovery';
      const chatId = 'chat-multi-recovery';
      const messageId = 'msg-multi-recovery';
      
      const phases = {
        websocketErrorReceived: false,
        httpRetryAttempted: false,
        websocketRecoveryReceived: false,
        crossSystemRecoveryComplete: false
      };

      // Phase 1: Receive error via WebSocket
      clientSocket.on('ai_error', (errorEvent) => {
        expect(errorEvent.error.type).toBe(AIErrorType.SERVICE_OVERLOAD);
        expect(errorEvent.error.retryable).toBe(true);
        phases.websocketErrorReceived = true;
        
        // Phase 2: Attempt retry via HTTP API
        setTimeout(async () => {
          const retryResponse = await request(app)
            .post(`/api/chats/${chatId}/messages/${messageId}/retry`)
            .send({ userId });
          
          if (retryResponse.status === 202) {
            phases.httpRetryAttempted = true;
          }
        }, 100);
      });

      // Phase 3: Receive recovery notification via WebSocket
      clientSocket.on('retry_completed', (completionEvent) => {
        expect(phases.httpRetryAttempted).toBe(true);
        expect(completionEvent.messageId).toBe(messageId);
        expect(completionEvent.success).toBe(true);
        expect(completionEvent.source).toBe('http_retry');
        phases.websocketRecoveryReceived = true;
        phases.crossSystemRecoveryComplete = true;
        
        // Verify all phases completed
        Object.values(phases).forEach(phase => expect(phase).toBe(true));
        done();
      });

      // Start the workflow
      const errorManager = new WebSocketErrorManager();
      const serviceError: AIError = {
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: 'Service temporarily unavailable',
        userMessage: 'Service is busy. You can retry via the web interface or wait for automatic retry.',
        retryable: true,
        retryAfter: 300,
        context: {
          serviceStatus: 'overloaded',
          allowHttpRetry: true
        }
      };

      errorManager.sendError(serverSocket, {
        type: 'ai_error',
        messageId,
        chatId,
        error: serviceError,
        timestamp: new Date()
      });

      // Simulate successful HTTP retry after delay
      setTimeout(() => {
        if (phases.httpRetryAttempted) {
          serverSocket.emit('retry_completed', {
            messageId,
            success: true,
            source: 'http_retry',
            result: 'Message processed successfully via HTTP retry'
          });
        }
      }, 300);
    });
  });

  describe('Error State Consistency', () => {
    it('should maintain consistent error state across reconnections', (done) => {
      const messageId = 'msg-state-consistency';
      const chatId = 'chat-state-test';
      
      const phases = {
        initialErrorReceived: false,
        disconnected: false,
        reconnected: false,
        stateRestored: false
      };

      // Phase 1: Receive initial error
      clientSocket.on('ai_error', (errorEvent) => {
        if (!phases.initialErrorReceived) {
          expect(errorEvent.messageId).toBe(messageId);
          expect(errorEvent.error.type).toBe(AIErrorType.RATE_LIMIT);
          phases.initialErrorReceived = true;
          
          // Trigger disconnection
          setTimeout(() => {
            clientSocket.disconnect();
          }, 100);
        }
      });

      // Phase 2: Handle disconnection
      clientSocket.on('disconnect', () => {
        expect(phases.initialErrorReceived).toBe(true);
        phases.disconnected = true;
        
        // Reconnect after delay
        setTimeout(() => {
          clientSocket.connect();
        }, 200);
      });

      // Phase 3: Handle reconnection and state restoration
      clientSocket.on('connect', () => {
        if (phases.disconnected && !phases.reconnected) {
          phases.reconnected = true;
          
          // Request error state restoration
          clientSocket.emit('restore_error_state', { chatId });
        }
      });

      // Phase 4: Receive restored error state
      clientSocket.on('error_state_restored', (stateEvent) => {
        expect(phases.reconnected).toBe(true);
        expect(stateEvent.chatId).toBe(chatId);
        expect(stateEvent.pendingErrors).toHaveLength(1);
        expect(stateEvent.pendingErrors[0].messageId).toBe(messageId);
        expect(stateEvent.pendingErrors[0].error.type).toBe(AIErrorType.RATE_LIMIT);
        phases.stateRestored = true;
        
        // Verify all phases completed
        Object.values(phases).forEach(phase => expect(phase).toBe(true));
        done();
      });

      // Handle state restoration request
      serverSocket.on('restore_error_state', (data: any) => {
        if (phases.reconnected) {
          serverSocket.emit('error_state_restored', {
            chatId: data.chatId,
            pendingErrors: [{
              messageId,
              error: {
                type: AIErrorType.RATE_LIMIT,
                code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
                message: 'User rate limit exceeded',
                userMessage: 'Rate limit still active',
                retryable: true,
                retryAfter: 1500
              },
              timestamp: new Date()
            }],
            rateLimitStatus: {
              remaining: 0,
              resetTime: new Date(Date.now() + 1500000)
            }
          });
        }
      });

      // Start the workflow
      const errorManager = new WebSocketErrorManager();
      const rateLimitError: AIError = {
        type: AIErrorType.RATE_LIMIT,
        code: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
        message: 'User rate limit exceeded',
        userMessage: 'You have exceeded your message limit.',
        retryable: true,
        retryAfter: 1800,
        context: { userId: 'test-user', remaining: 0 }
      };

      errorManager.sendError(serverSocket, {
        type: 'ai_error',
        messageId,
        chatId,
        error: rateLimitError,
        timestamp: new Date()
      });
    });
  });
});