/**
 * @file aiErrorHandlerUsage.ts
 * Example usage of the AIErrorHandler in various AI service scenarios
 */

import { aiErrorHandler, AIError, ErrorContext, AIErrorType } from '../aiErrorHandler';
import logger from '../../../lib/logger';

/**
 * Example: Handling Claude API errors in a service method
 */
export async function handleClaudeAPICall(
  userId: string,
  operation: string,
  apiCall: () => Promise<any>
): Promise<{ success: boolean; data?: any; error?: AIError }> {
  const requestId = `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  let attemptCount = 0;
  const maxAttempts = 3;

  while (attemptCount < maxAttempts) {
    try {
      const result = await apiCall();
      return { success: true, data: result };
    } catch (error) {
      attemptCount++;
      
      // Classify the error using AIErrorHandler
      const context: ErrorContext = {
        requestId,
        userId,
        operation,
        attemptCount,
        originalError: error
      };
      
      const aiError = aiErrorHandler.classifyError(error, context);
      
      // Handle the error (logging, metrics, etc.)
      await aiErrorHandler.handleError(aiError, context);
      
      // Determine if we should retry
      if (aiErrorHandler.shouldRetry(aiError, attemptCount) && attemptCount < maxAttempts) {
        const delay = aiErrorHandler.calculateRetryDelay(aiError, attemptCount);
        logger.info(`Retrying ${operation} for user ${userId} after ${delay}ms delay (attempt ${attemptCount + 1}/${maxAttempts})`);
        
        // Wait before retrying
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }
      
      // No more retries, return the error
      return { success: false, error: aiError };
    }
  }
  
  // This should never be reached, but TypeScript requires it
  throw new Error('Unexpected error in retry logic');
}

/**
 * Example: Handling streaming errors during WebSocket communication
 */
export async function handleStreamingError(
  error: any,
  userId: string,
  messageId: string,
  chatId: string
): Promise<{ shouldContinue: boolean; userMessage: string }> {
  const context: ErrorContext = {
    requestId: `stream_${messageId}`,
    userId,
    operation: 'streaming_response',
    additionalData: { messageId, chatId }
  };
  
  const aiError = aiErrorHandler.classifyError(error, context);
  await aiErrorHandler.handleError(aiError, context);
  
  // For streaming, we typically don't retry but provide user feedback
  return {
    shouldContinue: false,
    userMessage: aiError.userMessage
  };
}

/**
 * Example: Batch error handling for multiple AI operations
 */
export async function handleBatchOperationErrors(
  errors: Array<{ operation: string; error: any; userId: string }>,
  batchId: string
): Promise<Array<{ operation: string; aiError: AIError; shouldRetry: boolean }>> {
  const results = [];
  
  for (const { operation, error, userId } of errors) {
    const context: ErrorContext = {
      requestId: `batch_${batchId}_${operation}`,
      userId,
      operation,
      additionalData: { batchId }
    };
    
    const aiError = aiErrorHandler.classifyError(error, context);
    await aiErrorHandler.handleError(aiError, context);
    
    results.push({
      operation,
      aiError,
      shouldRetry: aiErrorHandler.shouldRetry(aiError, 1)
    });
  }
  
  return results;
}

/**
 * Example: Error recovery with graceful degradation
 */
export async function handleWithGracefulDegradation<T>(
  primaryOperation: () => Promise<T>,
  fallbackOperation: () => Promise<T>,
  userId: string,
  operationName: string
): Promise<{ result: T; usedFallback: boolean; error?: AIError }> {
  try {
    const result = await primaryOperation();
    return { result, usedFallback: false };
  } catch (error) {
    const context: ErrorContext = {
      requestId: `graceful_${Date.now()}`,
      userId,
      operation: operationName,
      originalError: error
    };
    
    const aiError = aiErrorHandler.classifyError(error, context);
    await aiErrorHandler.handleError(aiError, context);
    
    // If the error is retryable and it's a service issue, try fallback
    if (aiError.retryable && (aiError.type === 'service_overload' || aiError.type === 'network')) {
      try {
        const fallbackResult = await fallbackOperation();
        logger.info(`Used fallback operation for ${operationName} due to ${aiError.type}`);
        return { result: fallbackResult, usedFallback: true };
      } catch (fallbackError) {
        // Fallback also failed, return original error
        return { result: null as any, usedFallback: true, error: aiError };
      }
    }
    
    // Error is not suitable for fallback
    return { result: null as any, usedFallback: false, error: aiError };
  }
}

/**
 * Example: Error monitoring and alerting
 */
export async function monitorErrorPatterns(userId?: string): Promise<{
  criticalErrors: number;
  rateLimitErrors: number;
  serviceErrors: number;
  recommendations: string[];
}> {
  const history = userId ? 
    aiErrorHandler.getErrorHistory(userId) : 
    aiErrorHandler.getErrorHistory('global');
  
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  
  // Filter recent errors
  const recentErrors = history.filter(error => error.timestamp > oneHourAgo);
  
  const criticalErrors = recentErrors.filter(error => 
    !error.retryable || error.type === AIErrorType.AUTHENTICATION
  ).length;
  
  const rateLimitErrors = recentErrors.filter(error => 
    error.type === 'rate_limit'
  ).length;
  
  const serviceErrors = recentErrors.filter(error => 
    error.type === 'service_overload' || error.type === 'network'
  ).length;
  
  const recommendations = [];
  
  if (rateLimitErrors > 5) {
    recommendations.push('Consider upgrading user plan due to frequent rate limiting');
  }
  
  if (serviceErrors > 10) {
    recommendations.push('Service stability issues detected - consider maintenance window');
  }
  
  if (criticalErrors > 0) {
    recommendations.push('Critical errors detected - immediate attention required');
  }
  
  return {
    criticalErrors,
    rateLimitErrors,
    serviceErrors,
    recommendations
  };
}

/**
 * Example: Custom error classification for domain-specific errors
 */
export function classifyDomainSpecificError(error: any, domain: string): AIError {
  // Add domain-specific context
  const context: ErrorContext = {
    operation: `${domain}_operation`,
    additionalData: { domain, customClassification: true }
  };
  
  // Use the standard classifier but add domain context
  const aiError = aiErrorHandler.classifyError(error, context);
  
  // Enhance user message with domain-specific guidance
  if (domain === 'real_estate' && aiError.type === 'context_limit') {
    aiError.userMessage = "Your property search criteria or document is too complex. " +
      "Try focusing on specific neighborhoods or property types, or break your request into smaller parts.";
  }
  
  return aiError;
}