/**
 * @file aiErrorHandler.ts
 * Enhanced AI Error Handler with comprehensive error classification and user-friendly messaging
 * Implements requirements 2.1, 2.2, 2.3, 2.4, 4.1
 */

import logger from '../../lib/logger';

/**
 * AI Error Types - Comprehensive classification of AI-related errors
 */
export enum AIErrorType {
  RATE_LIMIT = 'rate_limit',
  CONTEXT_LIMIT = 'context_limit',
  SERVICE_OVERLOAD = 'service_overload',
  TOOL_ITERATIONS = 'tool_iterations',
  NETWORK_ERROR = 'network',
  AUTHENTICATION = 'auth',
  UNKNOWN = 'unknown'
}

/**
 * AI Error Codes - Specific error codes for detailed classification
 */
export enum AIErrorCode {
  // Rate Limiting
  USER_RATE_LIMIT_EXCEEDED = 'USER_RATE_LIMIT_EXCEEDED',
  GLOBAL_RATE_LIMIT_EXCEEDED = 'GLOBAL_RATE_LIMIT_EXCEEDED',

  // Context Limits
  CONTEXT_TOO_LARGE = 'CONTEXT_TOO_LARGE',
  TOKEN_LIMIT_EXCEEDED = 'TOKEN_LIMIT_EXCEEDED',

  // Service Issues
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  SERVICE_OVERLOADED = 'SERVICE_OVERLOADED',

  // Tool Chain Issues
  MAX_TOOL_ITERATIONS = 'MAX_TOOL_ITERATIONS',
  TOOL_EXECUTION_FAILED = 'TOOL_EXECUTION_FAILED',

  // Network Issues
  CONNECTION_TIMEOUT = 'CONNECTION_TIMEOUT',
  NETWORK_UNREACHABLE = 'NETWORK_UNREACHABLE',
  REQUEST_CANCELLED = 'REQUEST_CANCELLED',

  // Authentication Issues
  API_KEY_INVALID = 'API_KEY_INVALID',
  API_KEY_EXPIRED = 'API_KEY_EXPIRED',

  // Generic
  UNKNOWN_ERROR = 'UNKNOWN_ERROR'
}

/**
 * Structured AI Error interface
 */
export interface AIError {
  type: AIErrorType;
  code: AIErrorCode;
  message: string;
  userMessage: string;
  retryable: boolean;
  retryAfter?: number;
  context?: Record<string, any>;
  timestamp: Date;
  requestId?: string;
  userId?: string;
  originalError?: any; // Store the original error for detailed logging
}

/**
 * Error context for tracking and debugging
 */
export interface ErrorContext {
  requestId?: string;
  userId?: string;
  operation?: string;
  attemptCount?: number;
  originalError?: any;
  additionalData?: Record<string, any>;
}

/**
 * Enhanced AI Error Handler class
 * Provides comprehensive error classification, user-friendly messaging, and retry logic
 */
export class AIErrorHandler {
  private static instance: AIErrorHandler;
  private errorHistory = new Map<string, AIError[]>();
  private maxHistorySize = 100;
  private recentlyLoggedErrors = new Set<string>(); // Track recently logged errors to prevent duplicates

  /**
   * Singleton pattern for consistent error handling across the application
   */
  public static getInstance(): AIErrorHandler {
    if (!AIErrorHandler.instance) {
      AIErrorHandler.instance = new AIErrorHandler();
    }
    return AIErrorHandler.instance;
  }

  /**
   * Classify error into specific AI error type and code
   * Requirement 2.1: Error type detection for rate limits, context limits, service overload, and tool iterations
   */
  public classifyError(error: any, context?: ErrorContext): AIError {
    const timestamp = new Date();
    const requestId = context?.requestId || this.generateRequestId();

    // Normalize the error object at the beginning
    const normalizedError = this.getNormalizedError(error);

    // Rate limiting errors
    if (this.isRateLimitError(normalizedError)) {
      return this.createAIError({
        type: AIErrorType.RATE_LIMIT,
        code: normalizedError.status === 429 ? AIErrorCode.USER_RATE_LIMIT_EXCEEDED : AIErrorCode.GLOBAL_RATE_LIMIT_EXCEEDED,
        message: error.message || 'Rate limit exceeded',
        retryable: true,
        retryAfter: this.extractRetryAfter(error),
        timestamp,
        requestId,
        context
      });
    }

    // Context limit errors
    if (this.isContextLimitError(normalizedError)) {
      return this.createAIError({
        type: AIErrorType.CONTEXT_LIMIT,
        code: this.getContextLimitCode(normalizedError),
        message: error.message || 'Context limit exceeded',
        retryable: false,
        timestamp,
        requestId,
        context
      });
    }

    // Service overload errors
    if (this.isServiceOverloadError(normalizedError)) {
      return this.createAIError({
        type: AIErrorType.SERVICE_OVERLOAD,
        code: AIErrorCode.SERVICE_OVERLOADED,
        message: error.message || 'Service is currently overloaded',
        retryable: true,
        retryAfter: 60, // Default 60 seconds
        timestamp,
        requestId,
        context
      });
    }

    // Tool iteration errors
    if (this.isToolIterationError(normalizedError)) {
      return this.createAIError({
        type: AIErrorType.TOOL_ITERATIONS,
        code: AIErrorCode.MAX_TOOL_ITERATIONS,
        message: error.message || 'Maximum tool iterations exceeded',
        retryable: false,
        timestamp,
        requestId,
        context
      });
    }

    // Request cancellation/abort errors (handle before network errors)
    if (this.isRequestAbortedError(normalizedError)) {
      return this.createAIError({
        type: AIErrorType.NETWORK_ERROR,
        code: AIErrorCode.REQUEST_CANCELLED,
        message: 'Request was cancelled by user',
        retryable: false, // Don't retry cancelled requests
        timestamp,
        requestId,
        context
      });
    }

    // Network errors
    if (this.isNetworkError(normalizedError)) {
      return this.createAIError({
        type: AIErrorType.NETWORK_ERROR,
        code: this.getNetworkErrorCode(error),
        message: error.message || 'Network error occurred',
        retryable: true,
        retryAfter: 30,
        timestamp,
        requestId,
        context
      });
    }

    // Authentication errors
    if (this.isAuthenticationError(normalizedError)) {
      return this.createAIError({
        type: AIErrorType.AUTHENTICATION,
        code: this.getAuthErrorCode(error),
        message: error.message || 'Authentication failed',
        retryable: false,
        timestamp,
        requestId,
        context
      });
    }

    // Unknown/generic errors
    return this.createAIError({
      type: AIErrorType.UNKNOWN,
      code: AIErrorCode.UNKNOWN_ERROR,
      message: (error && error.message) || 'An unknown error occurred',
      retryable: true,
      retryAfter: 30,
      timestamp,
      requestId,
      context
    });
  }

  /**
   * Generate user-friendly error messages
   * Requirement 2.2: User-friendly error message generation for each error type
   */
  public generateUserMessage(aiError: AIError): string {
    switch (aiError.type) {
      case AIErrorType.RATE_LIMIT:
        return this.generateRateLimitMessage(aiError);

      case AIErrorType.CONTEXT_LIMIT:
        return this.generateContextLimitMessage(aiError);

      case AIErrorType.SERVICE_OVERLOAD:
        return this.generateServiceOverloadMessage(aiError);

      case AIErrorType.TOOL_ITERATIONS:
        return this.generateToolIterationMessage(aiError);

      case AIErrorType.NETWORK_ERROR:
        return this.generateNetworkErrorMessage(aiError);

      case AIErrorType.AUTHENTICATION:
        return this.generateAuthErrorMessage(aiError);

      default:
        return "I encountered an unexpected issue while processing your request. Please try again, and if the problem continues, consider simplifying your question.";
    }
  }

  /**
   * Determine if error should be retried based on type and attempt count
   * Requirement 2.3: Retry logic determination based on error type and attempt count
   */
  public shouldRetry(aiError: AIError, attemptCount: number): boolean {
    // Never retry if error is not retryable
    if (!aiError.retryable) {
      return false;
    }

    // Rate limit errors - retry with exponential backoff up to 3 attempts
    if (aiError.type === AIErrorType.RATE_LIMIT) {
      return attemptCount < 3;
    }

    // Service overload - retry up to 5 attempts with longer delays
    if (aiError.type === AIErrorType.SERVICE_OVERLOAD) {
      return attemptCount < 5;
    }

    // Network errors - retry up to 3 attempts
    if (aiError.type === AIErrorType.NETWORK_ERROR) {
      return attemptCount < 3;
    }

    // Unknown errors - retry once
    if (aiError.type === AIErrorType.UNKNOWN) {
      return attemptCount < 1;
    }

    return false;
  }

  /**
   * Calculate retry delay with exponential backoff
   */
  public calculateRetryDelay(aiError: AIError, attemptCount: number): number {
    if (aiError.retryAfter) {
      return aiError.retryAfter * 1000; // Convert to milliseconds
    }

    const baseDelay = this.getBaseDelay(aiError.type);
    return Math.min(baseDelay * Math.pow(2, attemptCount), 300000); // Max 5 minutes
  }

  /**
   * Centralized error logging method to prevent duplicate logs
   * Requirement 4.1: Error context tracking and logging capabilities
   */
  public logError(aiError: AIError, context?: ErrorContext, skipDuplicateCheck: boolean = false): void {
    const errorId = `${aiError.requestId}-${aiError.code}-${aiError.timestamp.getTime()}`;
    
    // Skip if this exact error was already logged (prevents duplicate logging)
    if (!skipDuplicateCheck && this.recentlyLoggedErrors.has(errorId)) {
      return;
    }
    
    this.recentlyLoggedErrors.add(errorId);
    
    // Clean up old entries periodically (keep last 100 errors for 5 minutes)
    if (this.recentlyLoggedErrors.size > 100) {
      const oldEntries = Array.from(this.recentlyLoggedErrors).slice(0, 50);
      oldEntries.forEach(entry => this.recentlyLoggedErrors.delete(entry));
    }

    // Log error with structured information
    logger.error('AI Error occurred', {
      requestId: aiError.requestId,
      errorType: aiError.type,
      errorCode: aiError.code,
      message: aiError.message,
      userMessage: aiError.userMessage || this.generateUserMessage(aiError),
      retryable: aiError.retryable,
      retryAfter: aiError.retryAfter,
      timestamp: aiError.timestamp,
      operation: context?.operation || 'unknown',
      userId: context?.userId || 'anonymous',
      originalError: aiError.originalError ? {
        message: aiError.originalError.message,
        stack: aiError.originalError.stack
      } : undefined
    });
  }

  /**
   * Handle error with comprehensive logging and context tracking
   * Requirement 4.1: Error context tracking and logging capabilities
   */
  public async handleError(aiError: AIError, context?: ErrorContext): Promise<void> {
    // Add to error history for tracking
    this.addToErrorHistory(aiError);

    // Use centralized logging (will skip if already logged)
    this.logError(aiError, context);

    // Update error metrics (if monitoring system is available)
    this.updateErrorMetrics(aiError);
  }

  /**
   * Get error history for a specific request or user
   */
  public getErrorHistory(key: string): AIError[] {
    return this.errorHistory.get(key) || [];
  }

  /**
   * Clear error history for a specific key
   */
  public clearErrorHistory(key: string): void {
    this.errorHistory.delete(key);
  }

  // Private helper methods

  private createAIError(params: {
    type: AIErrorType;
    code: AIErrorCode;
    message: string;
    retryable: boolean;
    retryAfter?: number;
    timestamp: Date;
    requestId: string;
    context?: ErrorContext;
  }): AIError {
    const userMessage = this.generateUserMessage({
      type: params.type,
      code: params.code,
      message: params.message,
      userMessage: '', // Will be generated
      retryable: params.retryable,
      retryAfter: params.retryAfter,
      timestamp: params.timestamp,
      requestId: params.requestId,
      userId: params.context?.userId,
      context: params.context?.additionalData
    });

    return {
      type: params.type,
      code: params.code,
      message: params.message,
      userMessage,
      retryable: params.retryable,
      retryAfter: params.retryAfter,
      timestamp: params.timestamp,
      requestId: params.requestId,
      userId: params.context?.userId,
      context: params.context?.additionalData,
      originalError: params.context?.originalError
    };
  }

  private isRateLimitError(normalizedError: ReturnType<typeof this.getNormalizedError>): boolean {
    return normalizedError.status === 429 ||
      normalizedError.type.includes('rate_limit') ||
      normalizedError.message.includes('rate limit') ||
      normalizedError.message.includes('request limit') ||
      normalizedError.message.includes('reached your request limit') ||
      (normalizedError.details && normalizedError.details.name === 'RateLimitError');
  }

  private isContextLimitError(normalizedError: ReturnType<typeof this.getNormalizedError>): boolean {
    return normalizedError.type.includes('context_length_exceeded') ||
      normalizedError.message.includes('context') ||
      normalizedError.message.includes('token limit') ||
      normalizedError.message.includes('too long');
  }

  private isServiceOverloadError(normalizedError: ReturnType<typeof this.getNormalizedError>): boolean {
    return normalizedError.status === 503 ||
      normalizedError.status === 502 ||
      normalizedError.type.includes('overloaded_error') ||
      normalizedError.message.includes('overload') ||
      normalizedError.message.includes('capacity') ||
      normalizedError.message.includes('high demand');
  }

  private isToolIterationError(normalizedError: ReturnType<typeof this.getNormalizedError>): boolean {
    return normalizedError.type.includes('max_tool_iterations') ||
      normalizedError.message.includes('tool iteration') ||
      normalizedError.message.includes('max tools');
  }

  private isRequestAbortedError(normalizedError: ReturnType<typeof this.getNormalizedError>): boolean {
    return normalizedError.message.includes('Request was aborted') ||
      normalizedError.message.includes('aborted') ||
      normalizedError.message.includes('cancelled') ||
      normalizedError.message.includes('AbortError') ||
      (normalizedError.details as any)?.name === 'AbortError';
  }

  private isNetworkError(normalizedError: ReturnType<typeof this.getNormalizedError>): boolean {
    const code = (normalizedError.details as any)?.code; // Check original error code if present
    return code === 'ECONNRESET' ||
      code === 'ENOTFOUND' ||
      code === 'ETIMEDOUT' ||
      normalizedError.message.includes('network') ||
      normalizedError.message.includes('connection');
  }

  private isAuthenticationError(normalizedError: ReturnType<typeof this.getNormalizedError>): boolean {
    return normalizedError.status === 401 ||
      normalizedError.status === 403 ||
      normalizedError.message.includes('unauthorized') ||
      normalizedError.message.includes('api key');
  }

  private getContextLimitCode(error: any): AIErrorCode {
    if (error?.message?.toLowerCase().includes('token')) {
      return AIErrorCode.TOKEN_LIMIT_EXCEEDED;
    }
    return AIErrorCode.CONTEXT_TOO_LARGE;
  }

  private getNetworkErrorCode(error: any): AIErrorCode {
    if (error?.code === 'ETIMEDOUT' || error?.message?.includes('timeout')) {
      return AIErrorCode.CONNECTION_TIMEOUT;
    }
    return AIErrorCode.NETWORK_UNREACHABLE;
  }

  private getAuthErrorCode(error: any): AIErrorCode {
    if (error?.message?.toLowerCase().includes('expired')) {
      return AIErrorCode.API_KEY_EXPIRED;
    }
    return AIErrorCode.API_KEY_INVALID;
  }

  private extractRetryAfter(error: any): number | undefined {
    // Try to extract retry-after from headers or error message
    if (error?.headers?.['retry-after']) {
      return parseInt(error.headers['retry-after'], 10);
    }
    if (error?.retryAfter) {
      return error.retryAfter;
    }
    // Check in cause for RateLimitError
    if (error?.cause?.retryAfter) {
      return error.cause.retryAfter;
    }
    // Check in nested error structures
    if (error?.error?.retryAfter) {
      return error.error.retryAfter;
    }
    // Try to parse from message (like "wait 52 seconds")
    const retryMatch = error?.message?.match(/wait (\d+) seconds?/i);
    if (retryMatch) {
      return parseInt(retryMatch[1], 10);
    }
    return undefined;
  }

  private generateRateLimitMessage(aiError: AIError): string {
    const retryTime = aiError.retryAfter ? `Please wait ${aiError.retryAfter} seconds before trying again.` : 'Please wait a moment before trying again.';

    if (aiError.code === AIErrorCode.USER_RATE_LIMIT_EXCEEDED) {
      // Custom message for alpha free tier users
      return `You have been limited due to using the free prompts given to you. We are working on scaling our systems and are trying to give more usage. Please be patient. ${retryTime} Thank you!`;
    }

    return `The service is currently experiencing high demand and needs to slow down responses. ${retryTime}`;
  }

  private generateContextLimitMessage(aiError: AIError): string {
    if (aiError.code === AIErrorCode.TOKEN_LIMIT_EXCEEDED) {
      return "Your message is too long for me to process. Please try breaking it into smaller parts or reducing the amount of text in your request.";
    }

    return "The conversation has become too long for me to process effectively. Please start a new conversation or try summarizing your previous messages.";
  }

  private generateServiceOverloadMessage(aiError: AIError): string {
    return "I'm currently experiencing high demand and may respond more slowly than usual. Please be patient, and I'll get back to you as soon as possible.";
  }

  private generateToolIterationMessage(aiError: AIError): string {
    return "Your request requires too many complex operations for me to complete. Please try simplifying your request or breaking it into smaller, more specific questions.";
  }

  private generateNetworkErrorMessage(aiError: AIError): string {
    if (aiError.code === AIErrorCode.REQUEST_CANCELLED) {
      return "Your request was cancelled. Feel free to start a new request when you're ready.";
    }
    
    if (aiError.code === AIErrorCode.CONNECTION_TIMEOUT) {
      return "I'm experiencing connection issues that are causing delays. Please try your request again in a moment.";
    }

    return "I'm having trouble connecting to my services right now. Please check your internet connection and try again.";
  }

  private generateAuthErrorMessage(aiError: AIError): string {
    return "There's an authentication issue preventing me from processing your request. Please contact support if this problem persists.";
  }

  private getBaseDelay(errorType: AIErrorType): number {
    switch (errorType) {
      case AIErrorType.RATE_LIMIT:
        return 5000; // 5 seconds
      case AIErrorType.SERVICE_OVERLOAD:
        return 10000; // 10 seconds
      case AIErrorType.NETWORK_ERROR:
        return 3000; // 3 seconds
      default:
        return 5000; // 5 seconds
    }
  }

  private addToErrorHistory(aiError: AIError): void {
    const key = aiError.userId || aiError.requestId || 'global';

    if (!this.errorHistory.has(key)) {
      this.errorHistory.set(key, []);
    }

    const history = this.errorHistory.get(key)!;
    history.push(aiError);

    // Keep only recent errors
    if (history.length > this.maxHistorySize) {
      history.shift();
    }
  }


  private updateErrorMetrics(aiError: AIError): void {
    // This would integrate with a metrics system like Prometheus
    // For now, we'll just log the metric
    logger.info('AI Error Metric', {
      type: 'ai_error_count',
      errorType: aiError.type,
      errorCode: aiError.code,
      timestamp: aiError.timestamp,
      userId: aiError.userId
    });
  }

  private generateRequestId(): string {
    return `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private getNormalizedError(error: any): { type: string; message: string; status: number | undefined; details: any } {
    let normalizedType = '';
    let normalizedMessage = '';
    let normalizedStatus: number | undefined = undefined;
    let normalizedDetails: any = null;

    if (!error) {
      return { type: 'unknown', message: 'An unknown error occurred', status: undefined, details: null };
    }

    // Handle rate limit errors with cause structure (from your logs)
    if (error.cause && error.cause.name === 'RateLimitError') {
      normalizedType = 'rate_limit';
      normalizedMessage = error.message || 'Rate limit exceeded';
      normalizedStatus = 429;
      normalizedDetails = error.cause;
    }
    // Handle nested AI service errors (like the one in your log)
    else if (error.error && typeof error.error === 'object') {
      normalizedType = error.error.type || '';
      normalizedMessage = error.error.message || error.message || '';
      normalizedDetails = error.error.details || null;
      normalizedStatus = error.status || error.error.status;
    } 
    // Handle direct rate limit errors
    else if (error.name === 'RateLimitError' || error.type === 'rate_limit' || error.status === 429) {
      normalizedType = 'rate_limit';
      normalizedMessage = error.message || 'Rate limit exceeded';
      normalizedStatus = 429;
      normalizedDetails = error;
    }
    else {
      // Handle flatter error objects
      normalizedType = error.type || error.code || '';
      normalizedMessage = error.message || '';
      normalizedStatus = error.status;
    }

    return {
      type: normalizedType.toLowerCase(),
      message: normalizedMessage.toLowerCase(),
      status: normalizedStatus,
      details: normalizedDetails || error.context || error
    };
  }
}

// Export singleton instance
export const aiErrorHandler = AIErrorHandler.getInstance();