/**
 * @file websocketErrorManagerDemo.ts
 * Demonstration of WebSocket Error Manager integration with AI services
 * Shows how to use the error manager in real scenarios
 */

import { WebSocketErrorManager } from '../../websocketErrorManager';
import { AIErrorHandler, AIErrorType, AIErrorCode } from '../aiErrorHandler';
import { aiRateLimiter, RateLimitError } from '../aiRateLimiter';
import { Socket } from 'socket.io';
import logger from '../../../lib/logger';

/**
 * Demo class showing WebSocket Error Manager integration
 */
export class WebSocketErrorManagerDemo {
  private errorManager: WebSocketErrorManager;
  private aiErrorHandler: AIErrorHandler;

  constructor(errorManager: WebSocketErrorManager) {
    this.errorManager = errorManager;
    this.aiErrorHandler = AIErrorHandler.getInstance();
  }

  /**
   * Demo: Handle AI request with comprehensive error handling
   */
  async handleAIRequest(
    socket: Socket,
    messageId: string,
    chatId: string,
    userId: string,
    userRole?: string
  ): Promise<void> {
    try {
      logger.info(`[DEMO] Processing AI request for message ${messageId}`);

      // 1. Check rate limits first
      const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId, userRole);
      
      // Send rate limit warning if approaching limits
      this.errorManager.sendRateLimitWarning(socket, rateLimitStatus);

      if (!rateLimitStatus.allowed) {
        // Rate limit exceeded - send error event
        this.errorManager.sendRateLimitExceeded(socket, rateLimitStatus, messageId, chatId);
        
        // Track recovery context for retry coordination
        this.errorManager.trackErrorRecovery(
          messageId,
          chatId,
          userId,
          AIErrorType.RATE_LIMIT,
          'retry'
        );
        return;
      }

      // 2. Simulate AI processing with potential errors
      await this.simulateAIProcessing(socket, messageId, chatId, userId);

      // 3. Increment usage on success
      await aiRateLimiter.incrementUsage(userId);

      logger.info(`[DEMO] Successfully processed AI request for message ${messageId}`);

    } catch (error: any) {
      logger.error(`[DEMO] Error processing AI request: ${error.message}`);
      await this.handleAIError(socket, messageId, chatId, userId, error);
    }
  }

  /**
   * Demo: Simulate AI processing with various error scenarios
   */
  private async simulateAIProcessing(
    socket: Socket,
    messageId: string,
    chatId: string,
    userId: string
  ): Promise<void> {
    // Simulate random errors for demonstration
    const errorScenarios = [
      null, // Success
      { type: 'context_limit', message: 'Context too large' },
      { type: 'service_overload', message: 'Service overloaded' },
      { type: 'tool_iterations', message: 'Max tool iterations exceeded' },
      { type: 'network_error', message: 'Connection timeout' }
    ];

    const scenario = errorScenarios[Math.floor(Math.random() * errorScenarios.length)];

    if (scenario) {
      // Simulate error
      const error = new Error(scenario.message);
      (error as any).type = scenario.type;
      throw error;
    }

    // Simulate successful processing delay
    await new Promise(resolve => setTimeout(resolve, 100));
  }

  /**
   * Demo: Comprehensive AI error handling
   */
  private async handleAIError(
    socket: Socket,
    messageId: string,
    chatId: string,
    userId: string,
    error: any
  ): Promise<void> {
    // Classify the error
    const aiError = this.aiErrorHandler.classifyError(error, {
      requestId: `req_${Date.now()}`,
      userId,
      operation: 'ai_chat_completion',
      attemptCount: 1
    });

    // Handle the error with logging
    await this.aiErrorHandler.handleError(aiError, {
      userId,
      operation: 'ai_chat_completion',
      originalError: error
    });

    // Determine retry information
    const retryInfo = aiError.retryable ? {
      canRetry: this.aiErrorHandler.shouldRetry(aiError, 1),
      retryDelay: this.aiErrorHandler.calculateRetryDelay(aiError, 1),
      maxAttempts: this.getMaxAttempts(aiError.type),
      currentAttempt: 1
    } : undefined;

    // Send error event via WebSocket
    this.errorManager.sendAIError(socket, messageId, chatId, aiError, retryInfo);

    // Track error recovery context if retryable
    if (aiError.retryable) {
      this.errorManager.trackErrorRecovery(
        messageId,
        chatId,
        userId,
        aiError.type,
        'retry'
      );
    }
  }

  /**
   * Demo: Handle retry request from frontend
   */
  async handleRetryRequest(
    socket: Socket,
    messageId: string,
    chatId: string,
    userId: string,
    userRole?: string
  ): Promise<void> {
    try {
      logger.info(`[DEMO] Processing retry request for message ${messageId}`);

      // Get recovery context
      const recoveryContext = this.errorManager.getErrorRecoveryContext(messageId, chatId);
      
      if (!recoveryContext) {
        logger.warn(`[DEMO] No recovery context found for message ${messageId}`);
        return;
      }

      // Check if retry is still valid
      const maxAttempts = this.getMaxAttempts(recoveryContext.errorType);
      if (recoveryContext.attemptCount >= maxAttempts) {
        logger.warn(`[DEMO] Max retry attempts exceeded for message ${messageId}`);
        this.errorManager.clearErrorRecoveryContext(messageId, chatId);
        return;
      }

      // Update recovery context
      this.errorManager.trackErrorRecovery(
        messageId,
        chatId,
        userId,
        recoveryContext.errorType,
        recoveryContext.recoveryStrategy
      );

      // Retry the AI request
      await this.handleAIRequest(socket, messageId, chatId, userId, userRole);

    } catch (error: any) {
      logger.error(`[DEMO] Error processing retry request: ${error.message}`);
      await this.handleAIError(socket, messageId, chatId, userId, error);
    }
  }

  /**
   * Demo: Handle service recovery notification
   */
  handleServiceRecovery(service: 'ai' | 'rate_limiter' | 'websocket' | 'database'): void {
    logger.info(`[DEMO] Service ${service} has recovered`);

    // Notify all clients about service recovery
    this.errorManager.sendServiceStatus(
      service,
      'healthy',
      `${service} service has been restored and is operating normally`,
      undefined,
      undefined
    );

    // Send recovery events for any pending error contexts
    // In a real implementation, you would track which messages were affected
    // and send recovery events for those specific messages
  }

  /**
   * Demo: Handle connection errors
   */
  handleConnectionError(socket: Socket, error: any): void {
    logger.error(`[DEMO] WebSocket connection error: ${error.message}`);
    
    // Use the error manager to handle connection errors
    this.errorManager.handleConnectionError(socket, error);
  }

  /**
   * Demo: Monitor and report service health
   */
  async monitorServiceHealth(): Promise<void> {
    try {
      // Check AI rate limiter health
      const rateLimiterHealth = await aiRateLimiter.healthCheck();
      
      if (!rateLimiterHealth.redis) {
        this.errorManager.sendServiceStatus(
          'rate_limiter',
          'degraded',
          'Rate limiter Redis connection is down. Rate limiting may not work correctly.',
          ['rate_limiting', 'quota_tracking']
        );
      }

      // In a real implementation, you would check other services too
      // and send appropriate status updates

    } catch (error: any) {
      logger.error(`[DEMO] Error monitoring service health: ${error.message}`);
    }
  }

  /**
   * Get maximum retry attempts for different error types
   */
  private getMaxAttempts(errorType: AIErrorType): number {
    switch (errorType) {
      case AIErrorType.RATE_LIMIT:
        return 3;
      case AIErrorType.SERVICE_OVERLOAD:
        return 5;
      case AIErrorType.NETWORK_ERROR:
        return 3;
      case AIErrorType.UNKNOWN:
        return 1;
      default:
        return 0; // Non-retryable errors
    }
  }
}

/**
 * Example usage of the WebSocket Error Manager Demo
 */
export function createWebSocketErrorManagerDemo(errorManager: WebSocketErrorManager): WebSocketErrorManagerDemo {
  return new WebSocketErrorManagerDemo(errorManager);
}

/**
 * Example integration with existing WebSocket service
 */
export function integrateWithWebSocketService(
  webSocketService: any,
  errorManager: WebSocketErrorManager
): void {
  const demo = new WebSocketErrorManagerDemo(errorManager);

  // Example: Add error handling to existing WebSocket events
  webSocketService.on('ai:request', async (socket: Socket, data: any) => {
    await demo.handleAIRequest(
      socket,
      data.messageId,
      data.chatId,
      socket.data.user.userId,
      socket.data.user.role
    );
  });

  webSocketService.on('ai:retry', async (socket: Socket, data: any) => {
    await demo.handleRetryRequest(
      socket,
      data.messageId,
      data.chatId,
      socket.data.user.userId,
      socket.data.user.role
    );
  });

  webSocketService.on('connection_error', (socket: Socket, error: any) => {
    demo.handleConnectionError(socket, error);
  });

  // Monitor service health periodically
  setInterval(() => {
    demo.monitorServiceHealth();
  }, 30000); // Every 30 seconds
}