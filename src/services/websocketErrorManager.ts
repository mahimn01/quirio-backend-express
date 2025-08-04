/**
 * @file websocketErrorManager.ts
 * WebSocket Error Manager for structured AI error communication
 * Implements requirements 5.1, 5.2, 5.3, 5.4
 */

import { Socket, Server as WebSocketServer } from 'socket.io';
import logger from '../lib/logger';
import { AIError, AIErrorType, AIErrorCode } from './ai/aiErrorHandler';
import { RateLimitStatus } from './ai/aiRateLimiter';
import { UserTier } from '../config/rateLimitTiers.config';

/**
 * WebSocket Error Event Types
 */
export enum WebSocketErrorEventType {
  AI_ERROR = 'ai_error',
  RATE_LIMIT_WARNING = 'rate_limit_warning',
  RATE_LIMIT_EXCEEDED = 'rate_limit_exceeded',
  ERROR_RECOVERY = 'error_recovery',
  SERVICE_STATUS = 'service_status'
}

/**
 * Base WebSocket Error Event interface
 */
export interface BaseWebSocketErrorEvent {
  type: WebSocketErrorEventType;
  timestamp: Date;
  requestId?: string;
  userId?: string;
}

/**
 * AI Error Event - sent when AI operations fail
 * Requirement 5.1: Structured error messages to frontend
 */
export interface AIErrorEvent extends BaseWebSocketErrorEvent {
  type: WebSocketErrorEventType.AI_ERROR;
  messageId: string;
  chatId: string;
  error: {
    type: AIErrorType;
    code: AIErrorCode;
    message: string;
    userMessage: string;
    retryable: boolean;
    retryAfter?: number;
    context?: Record<string, any>;
  };
  retryInfo?: {
    canRetry: boolean;
    retryDelay: number;
    maxAttempts: number;
    currentAttempt: number;
  };
}

/**
 * Rate Limit Warning Event - sent when approaching limits
 * Requirement 5.2: Rate limit status and quota communication
 */
export interface RateLimitWarningEvent extends BaseWebSocketErrorEvent {
  type: WebSocketErrorEventType.RATE_LIMIT_WARNING;
  remaining: {
    hour: number;
    day: number;
    month: number;
    burst: number;
  };
  resetTime: {
    hour: Date;
    day: Date;
    month: Date;
    burst: Date;
  };
  tier: UserTier;
  warningLevel: 'low' | 'medium' | 'high' | 'critical';
  message: string;
}

/**
 * Rate Limit Exceeded Event - sent when limits are exceeded
 * Requirement 5.2: Rate limit exceeded communication
 */
export interface RateLimitExceededEvent extends BaseWebSocketErrorEvent {
  type: WebSocketErrorEventType.RATE_LIMIT_EXCEEDED;
  messageId?: string;
  chatId?: string;
  limitType: 'hour' | 'day' | 'month' | 'burst';
  retryAfter: number;
  resetTime: Date;
  tier: UserTier;
  message: string;
  upgradeInfo?: {
    canUpgrade: boolean;
    nextTier: UserTier;
    benefits: string[];
  };
}

/**
 * Error Recovery Event - sent when errors are resolved or retry is possible
 * Requirement 5.4: Error recovery and reconnection logic
 */
export interface ErrorRecoveryEvent extends BaseWebSocketErrorEvent {
  type: WebSocketErrorEventType.ERROR_RECOVERY;
  messageId?: string;
  chatId?: string;
  recoveryType: 'automatic' | 'manual' | 'service_restored';
  message: string;
  canRetry: boolean;
}

/**
 * Service Status Event - sent when service status changes
 * Requirement 5.3: Service status communication
 */
export interface ServiceStatusEvent extends BaseWebSocketErrorEvent {
  type: WebSocketErrorEventType.SERVICE_STATUS;
  service: 'ai' | 'rate_limiter' | 'websocket' | 'database';
  status: 'healthy' | 'degraded' | 'unavailable' | 'recovering';
  message: string;
  affectedOperations?: string[];
  estimatedRecovery?: Date;
}

/**
 * Union type for all WebSocket error events
 */
export type WebSocketErrorEvent = 
  | AIErrorEvent 
  | RateLimitWarningEvent 
  | RateLimitExceededEvent 
  | ErrorRecoveryEvent 
  | ServiceStatusEvent;

/**
 * Error Recovery Context for tracking recovery attempts
 */
export interface ErrorRecoveryContext {
  messageId: string;
  chatId: string;
  userId: string;
  errorType: AIErrorType;
  attemptCount: number;
  lastAttempt: Date;
  recoveryStrategy: 'retry' | 'fallback' | 'manual';
}

/**
 * WebSocket Error Manager class
 * Handles structured error communication via WebSocket events
 */
export class WebSocketErrorManager {
  private io: WebSocketServer | null = null;
  private errorRecoveryContexts = new Map<string, ErrorRecoveryContext>();
  private rateLimitWarningThresholds = {
    low: 0.8,    // 80% of limit used
    medium: 0.9, // 90% of limit used
    high: 0.95,  // 95% of limit used
    critical: 0.99 // 99% of limit used
  };

  constructor(io?: WebSocketServer) {
    if (io) {
      this.initialize(io);
    }
  }

  /**
   * Initialize the WebSocket Error Manager with WebSocket server
   */
  public initialize(io: WebSocketServer): void {
    this.io = io;
    logger.info('[WEBSOCKET_ERROR_MANAGER] Initialized with WebSocket server');
  }

  /**
   * Send AI error event to frontend
   * Requirement 5.1: Send structured error messages to frontend
   */
  public sendAIError(
    socket: Socket | string,
    messageId: string,
    chatId: string,
    aiError: AIError,
    retryInfo?: {
      canRetry: boolean;
      retryDelay: number;
      maxAttempts: number;
      currentAttempt: number;
    }
  ): void {
    const event: AIErrorEvent = {
      type: WebSocketErrorEventType.AI_ERROR,
      messageId,
      chatId,
      error: {
        type: aiError.type,
        code: aiError.code,
        message: aiError.message,
        userMessage: aiError.userMessage,
        retryable: aiError.retryable,
        retryAfter: aiError.retryAfter,
        // Include only essential context info to avoid massive logs
        context: aiError.context ? {
          model: aiError.context.model,
          temperature: aiError.context.temperature,
          maxTokens: aiError.context.max_tokens,
          messageCount: aiError.context.messages?.length || 0,
          toolCount: aiError.context.tools?.length || 0,
          // Skip the massive messages, system prompt, and tools arrays
        } : undefined
      },
      retryInfo,
      timestamp: new Date(),
      requestId: aiError.requestId,
      userId: aiError.userId
    };

    this.emitEvent(socket, 'ai:error', event);
    
    // Also emit to chat room for other participants
    if (typeof socket !== 'string') {
      this.emitToChat(chatId, 'ai:error', event);
    }

    logger.info(
      `[WEBSOCKET_ERROR_MANAGER] Sent AI error event: ${aiError.type}/${aiError.code} for message ${messageId}`,
      { messageId, chatId, errorType: aiError.type, errorCode: aiError.code }
    );
  }

  /**
   * Send rate limit warning to user
   * Requirement 5.2: Communicate remaining quotas and reset times
   */
  public sendRateLimitWarning(
    socket: Socket | string,
    rateLimitStatus: RateLimitStatus
  ): void {
    const warningLevel = this.calculateWarningLevel(rateLimitStatus);
    
    if (warningLevel === null) {
      return; // No warning needed
    }

    const event: RateLimitWarningEvent = {
      type: WebSocketErrorEventType.RATE_LIMIT_WARNING,
      remaining: rateLimitStatus.remaining,
      resetTime: rateLimitStatus.resetTime,
      tier: rateLimitStatus.tier,
      warningLevel,
      message: this.generateRateLimitWarningMessage(warningLevel, rateLimitStatus),
      timestamp: new Date()
    };

    this.emitEvent(socket, 'rate_limit:warning', event);

    logger.info(
      `[WEBSOCKET_ERROR_MANAGER] Sent rate limit warning: ${warningLevel} level for ${rateLimitStatus.tier} tier`,
      { warningLevel, tier: rateLimitStatus.tier, remaining: rateLimitStatus.remaining }
    );
  }

  /**
   * Send rate limit exceeded event
   * Requirement 5.2: Communicate rate limit exceeded with retry information
   */
  public sendRateLimitExceeded(
    socket: Socket | string,
    rateLimitStatus: RateLimitStatus,
    messageId?: string,
    chatId?: string
  ): void {
    const limitType = this.determineLimitType(rateLimitStatus);
    const retryAfter = this.calculateRetryAfter(rateLimitStatus, limitType);
    const resetTime = rateLimitStatus.resetTime[limitType];

    const event: RateLimitExceededEvent = {
      type: WebSocketErrorEventType.RATE_LIMIT_EXCEEDED,
      messageId,
      chatId,
      limitType,
      retryAfter,
      resetTime,
      tier: rateLimitStatus.tier,
      message: this.generateRateLimitExceededMessage(limitType, retryAfter, rateLimitStatus.tier),
      upgradeInfo: this.getUpgradeInfo(rateLimitStatus.tier),
      timestamp: new Date()
    };

    this.emitEvent(socket, 'rate_limit:exceeded', event);

    // Also emit to chat room if message context is provided
    if (chatId && typeof socket !== 'string') {
      this.emitToChat(chatId, 'rate_limit:exceeded', event);
    }

    logger.warn(
      `[WEBSOCKET_ERROR_MANAGER] Sent rate limit exceeded: ${limitType} limit for ${rateLimitStatus.tier} tier`,
      { limitType, tier: rateLimitStatus.tier, retryAfter, messageId, chatId }
    );
  }

  /**
   * Send error recovery event
   * Requirement 5.4: Handle error recovery and retry coordination
   */
  public sendErrorRecovery(
    socket: Socket | string,
    messageId: string,
    chatId: string,
    recoveryType: 'automatic' | 'manual' | 'service_restored',
    canRetry: boolean = true
  ): void {
    const event: ErrorRecoveryEvent = {
      type: WebSocketErrorEventType.ERROR_RECOVERY,
      messageId,
      chatId,
      recoveryType,
      message: this.generateRecoveryMessage(recoveryType, canRetry),
      canRetry,
      timestamp: new Date()
    };

    this.emitEvent(socket, 'error:recovery', event);
    
    // Also emit to chat room
    if (typeof socket !== 'string') {
      this.emitToChat(chatId, 'error:recovery', event);
    }

    // Clean up recovery context if automatic recovery
    if (recoveryType === 'automatic') {
      this.errorRecoveryContexts.delete(`${messageId}:${chatId}`);
    }

    logger.info(
      `[WEBSOCKET_ERROR_MANAGER] Sent error recovery event: ${recoveryType} for message ${messageId}`,
      { messageId, chatId, recoveryType, canRetry }
    );
  }

  /**
   * Send service status update
   * Requirement 5.3: Communicate service status changes
   */
  public sendServiceStatus(
    service: 'ai' | 'rate_limiter' | 'websocket' | 'database',
    status: 'healthy' | 'degraded' | 'unavailable' | 'recovering',
    message: string,
    affectedOperations?: string[],
    estimatedRecovery?: Date
  ): void {
    const event: ServiceStatusEvent = {
      type: WebSocketErrorEventType.SERVICE_STATUS,
      service,
      status,
      message,
      affectedOperations,
      estimatedRecovery,
      timestamp: new Date()
    };

    // Broadcast to all connected clients
    this.broadcastEvent('service:status', event);

    logger.info(
      `[WEBSOCKET_ERROR_MANAGER] Sent service status update: ${service} is ${status}`,
      { service, status, affectedOperations, estimatedRecovery }
    );
  }

  /**
   * Track error recovery context for coordinated retry attempts
   * Requirement 5.4: Error recovery handling and retry coordination
   */
  public trackErrorRecovery(
    messageId: string,
    chatId: string,
    userId: string,
    errorType: AIErrorType,
    recoveryStrategy: 'retry' | 'fallback' | 'manual' = 'retry'
  ): void {
    const contextKey = `${messageId}:${chatId}`;
    const existingContext = this.errorRecoveryContexts.get(contextKey);

    const context: ErrorRecoveryContext = {
      messageId,
      chatId,
      userId,
      errorType,
      attemptCount: existingContext ? existingContext.attemptCount + 1 : 1,
      lastAttempt: new Date(),
      recoveryStrategy
    };

    this.errorRecoveryContexts.set(contextKey, context);

    logger.debug(
      `[WEBSOCKET_ERROR_MANAGER] Tracking error recovery: attempt ${context.attemptCount} for message ${messageId}`,
      { messageId, chatId, errorType, recoveryStrategy, attemptCount: context.attemptCount }
    );
  }

  /**
   * Get error recovery context
   */
  public getErrorRecoveryContext(messageId: string, chatId: string): ErrorRecoveryContext | undefined {
    return this.errorRecoveryContexts.get(`${messageId}:${chatId}`);
  }

  /**
   * Clear error recovery context
   */
  public clearErrorRecoveryContext(messageId: string, chatId: string): void {
    this.errorRecoveryContexts.delete(`${messageId}:${chatId}`);
  }

  /**
   * Handle WebSocket connection errors
   * Requirement 5.4: Handle reconnection and error recovery gracefully
   */
  public handleConnectionError(socket: Socket, error: any): void {
    const userId = socket.data?.user?.userId;
    
    logger.error(
      `[WEBSOCKET_ERROR_MANAGER] WebSocket connection error for user ${userId}`,
      { userId, socketId: socket.id, error: error.message || error }
    );

    // Send connection error event
    const event: ServiceStatusEvent = {
      type: WebSocketErrorEventType.SERVICE_STATUS,
      service: 'websocket',
      status: 'degraded',
      message: 'Connection experiencing issues. Attempting to reconnect...',
      timestamp: new Date(),
      userId
    };

    this.emitEvent(socket, 'service:status', event);
  }

  // Private helper methods

  private emitEvent(socket: Socket | string, eventName: string, event: WebSocketErrorEvent): void {
    if (!this.io) {
      logger.warn('[WEBSOCKET_ERROR_MANAGER] Cannot emit event: WebSocket server not initialized');
      return;
    }

    try {
      if (typeof socket === 'string') {
        // Emit to user room
        this.io.to(`user:${socket}`).emit(eventName, event);
      } else {
        // Emit to specific socket
        socket.emit(eventName, event);
      }
    } catch (error) {
      logger.error(`[WEBSOCKET_ERROR_MANAGER] Error emitting event ${eventName}:`, error);
    }
  }

  private emitToChat(chatId: string, eventName: string, event: WebSocketErrorEvent): void {
    if (!this.io) {
      logger.warn('[WEBSOCKET_ERROR_MANAGER] Cannot emit to chat: WebSocket server not initialized');
      return;
    }

    try {
      this.io.to(`chat:${chatId}`).emit(eventName, event);
    } catch (error) {
      logger.error(`[WEBSOCKET_ERROR_MANAGER] Error emitting to chat ${chatId}:`, error);
    }
  }

  private broadcastEvent(eventName: string, event: WebSocketErrorEvent): void {
    if (!this.io) {
      logger.warn('[WEBSOCKET_ERROR_MANAGER] Cannot broadcast event: WebSocket server not initialized');
      return;
    }

    try {
      this.io.emit(eventName, event);
    } catch (error) {
      logger.error(`[WEBSOCKET_ERROR_MANAGER] Error broadcasting event ${eventName}:`, error);
    }
  }

  private calculateWarningLevel(rateLimitStatus: RateLimitStatus): 'low' | 'medium' | 'high' | 'critical' | null {
    const { remaining } = rateLimitStatus;
    
    // Calculate the most restrictive usage percentage
    const hourUsage = 1 - (remaining.hour / this.getTierConfig(rateLimitStatus.tier).requestsPerHour);
    const dayUsage = 1 - (remaining.day / this.getTierConfig(rateLimitStatus.tier).requestsPerDay);
    const burstUsage = 1 - (remaining.burst / this.getTierConfig(rateLimitStatus.tier).burstLimit);
    
    const maxUsage = Math.max(hourUsage, dayUsage, burstUsage);

    if (maxUsage >= this.rateLimitWarningThresholds.critical) return 'critical';
    if (maxUsage >= this.rateLimitWarningThresholds.high) return 'high';
    if (maxUsage >= this.rateLimitWarningThresholds.medium) return 'medium';
    if (maxUsage >= this.rateLimitWarningThresholds.low) return 'low';
    
    return null; // No warning needed
  }

  private determineLimitType(rateLimitStatus: RateLimitStatus): 'hour' | 'day' | 'month' | 'burst' {
    const { remaining } = rateLimitStatus;
    
    if (remaining.burst <= 0) return 'burst';
    if (remaining.hour <= 0) return 'hour';
    if (remaining.day <= 0) return 'day';
    if (remaining.month <= 0) return 'month';
    
    return 'hour'; // Default
  }

  private calculateRetryAfter(rateLimitStatus: RateLimitStatus, limitType: 'hour' | 'day' | 'month' | 'burst'): number {
    const resetTime = rateLimitStatus.resetTime[limitType];
    const now = new Date();
    return Math.ceil((resetTime.getTime() - now.getTime()) / 1000); // Seconds until reset
  }

  private getTierConfig(tier: UserTier) {
    // Adjusted for agentic system: single user message can generate up to 10 API calls
    const configs = {
      [UserTier.FREE]: { requestsPerHour: 200, requestsPerDay: 800, requestsPerMonth: 8000, burstLimit: 60 },
      [UserTier.PREMIUM]: { requestsPerHour: 100, requestsPerDay: 500, requestsPerMonth: 10000, burstLimit: 10 },
      [UserTier.ENTERPRISE]: { requestsPerHour: 1000, requestsPerDay: 5000, requestsPerMonth: 100000, burstLimit: 50 }
    };
    return configs[tier];
  }

  private getUpgradeInfo(currentTier: UserTier) {
    const upgradeMap = {
      [UserTier.FREE]: {
        canUpgrade: true,
        nextTier: UserTier.PREMIUM,
        benefits: ['10x more requests per hour', '10x more daily requests', 'Priority support']
      },
      [UserTier.PREMIUM]: {
        canUpgrade: true,
        nextTier: UserTier.ENTERPRISE,
        benefits: ['10x more requests', 'Unlimited burst capacity', 'Dedicated support']
      },
      [UserTier.ENTERPRISE]: {
        canUpgrade: false,
        nextTier: UserTier.ENTERPRISE,
        benefits: ['Contact sales for custom limits']
      }
    };
    return upgradeMap[currentTier];
  }

  private generateRateLimitWarningMessage(level: 'low' | 'medium' | 'high' | 'critical', status: RateLimitStatus): string {
    const messages = {
      low: `You're approaching your ${status.tier} tier limits. Consider upgrading for higher limits.`,
      medium: `You've used most of your ${status.tier} tier requests. Upgrade to avoid interruptions.`,
      high: `You're very close to your ${status.tier} tier limits. Upgrade now to continue uninterrupted service.`,
      critical: `You're about to reach your ${status.tier} tier limits. Upgrade immediately to avoid service interruption.`
    };
    return messages[level];
  }

  private generateRateLimitExceededMessage(limitType: string, retryAfter: number, tier: UserTier): string {
    const timeUnit = limitType === 'burst' ? 'minute' : limitType;
    const waitTime = retryAfter < 60 ? `${retryAfter} seconds` : `${Math.ceil(retryAfter / 60)} minutes`;
    
    return `You've exceeded your ${tier} tier ${timeUnit}ly limit. Please wait ${waitTime} or upgrade for higher limits.`;
  }

  private generateRecoveryMessage(recoveryType: 'automatic' | 'manual' | 'service_restored', canRetry: boolean): string {
    const messages = {
      automatic: canRetry ? 'The error has been resolved automatically. You can continue.' : 'The error has been resolved, but this request cannot be retried.',
      manual: canRetry ? 'You can now retry your request.' : 'The issue has been addressed, but this specific request cannot be retried.',
      service_restored: canRetry ? 'Service has been restored. You can retry your request.' : 'Service has been restored.'
    };
    return messages[recoveryType];
  }
}

// Export singleton instance
export const webSocketErrorManager = new WebSocketErrorManager();