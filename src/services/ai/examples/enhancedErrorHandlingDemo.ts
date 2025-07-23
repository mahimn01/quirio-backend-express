/**
 * @file enhancedErrorHandlingDemo.ts
 * Demonstration of enhanced error handling in Claude service
 * This file shows how the enhanced error handling works in practice
 */

import { aiErrorHandler, AIErrorType, AIErrorCode } from '../aiErrorHandler';
import { aiRateLimiter, RateLimitError } from '../aiRateLimiter';
import { UserTier } from '../../../config/rateLimitTiers.config';

/**
 * Demo function to show enhanced error handling capabilities
 */
export async function demonstrateEnhancedErrorHandling() {
  console.log('=== Enhanced Error Handling Demo ===\n');

  // 1. Rate Limiting Error Handling
  console.log('1. Rate Limiting Error Handling:');
  try {
    const rateLimitStatus = {
      allowed: false,
      remaining: { hour: 0, day: 5, month: 100, burst: 0 },
      resetTime: {
        hour: new Date(Date.now() + 3600000),
        day: new Date(Date.now() + 86400000),
        month: new Date(Date.now() + 2592000000),
        burst: new Date(Date.now() + 60000)
      },
      tier: UserTier.FREE
    };

    const rateLimitError = new RateLimitError('Rate limit exceeded', rateLimitStatus, 3600);
    const aiError = aiErrorHandler.classifyError(rateLimitError, {
      requestId: 'demo-req-1',
      userId: 'demo-user',
      operation: 'claude_api_call'
    });

    console.log(`  Error Type: ${aiError.type}`);
    console.log(`  Error Code: ${aiError.code}`);
    console.log(`  User Message: ${aiError.userMessage}`);
    console.log(`  Retryable: ${aiError.retryable}`);
    console.log(`  Retry After: ${aiError.retryAfter} seconds\n`);

  } catch (error) {
    console.log(`  Error in rate limiting demo: ${error}\n`);
  }

  // 2. Context Limit Error Handling
  console.log('2. Context Limit Error Handling:');
  try {
    const contextError = new Error('Context too large: 250000 characters (max: 200000)');
    const aiError = aiErrorHandler.classifyError(contextError, {
      requestId: 'demo-req-2',
      userId: 'demo-user',
      operation: 'context_validation'
    });

    console.log(`  Error Type: ${aiError.type}`);
    console.log(`  Error Code: ${aiError.code}`);
    console.log(`  User Message: ${aiError.userMessage}`);
    console.log(`  Retryable: ${aiError.retryable}\n`);

  } catch (error) {
    console.log(`  Error in context limit demo: ${error}\n`);
  }

  // 3. Tool Iteration Error Handling
  console.log('3. Tool Iteration Error Handling:');
  try {
    const toolError = new Error('Maximum tool iterations exceeded: 10/10');
    const aiError = aiErrorHandler.classifyError(toolError, {
      requestId: 'demo-req-3',
      userId: 'demo-user',
      operation: 'tool_iteration_check'
    });

    console.log(`  Error Type: ${aiError.type}`);
    console.log(`  Error Code: ${aiError.code}`);
    console.log(`  User Message: ${aiError.userMessage}`);
    console.log(`  Retryable: ${aiError.retryable}\n`);

  } catch (error) {
    console.log(`  Error in tool iteration demo: ${error}\n`);
  }

  // 4. Network Error Handling
  console.log('4. Network Error Handling:');
  try {
    const networkError = new Error('Connection timeout');
    (networkError as any).code = 'ETIMEDOUT';
    
    const aiError = aiErrorHandler.classifyError(networkError, {
      requestId: 'demo-req-4',
      userId: 'demo-user',
      operation: 'claude_api_call'
    });

    console.log(`  Error Type: ${aiError.type}`);
    console.log(`  Error Code: ${aiError.code}`);
    console.log(`  User Message: ${aiError.userMessage}`);
    console.log(`  Retryable: ${aiError.retryable}`);
    
    const retryDelay = aiErrorHandler.calculateRetryDelay(aiError, 1);
    console.log(`  Retry Delay: ${retryDelay}ms\n`);

  } catch (error) {
    console.log(`  Error in network error demo: ${error}\n`);
  }

  // 5. Service Overload Error Handling
  console.log('5. Service Overload Error Handling:');
  try {
    const serviceError = new Error('Service temporarily overloaded');
    (serviceError as any).status = 503;
    
    const aiError = aiErrorHandler.classifyError(serviceError, {
      requestId: 'demo-req-5',
      userId: 'demo-user',
      operation: 'claude_api_call'
    });

    console.log(`  Error Type: ${aiError.type}`);
    console.log(`  Error Code: ${aiError.code}`);
    console.log(`  User Message: ${aiError.userMessage}`);
    console.log(`  Retryable: ${aiError.retryable}\n`);

  } catch (error) {
    console.log(`  Error in service overload demo: ${error}\n`);
  }

  // 6. Retry Logic Demonstration
  console.log('6. Retry Logic Demonstration:');
  try {
    const retryableError = aiErrorHandler.classifyError(
      new Error('Temporary network issue'),
      { requestId: 'demo-req-6' }
    );

    console.log('  Retry decisions for different attempt counts:');
    for (let attempt = 1; attempt <= 5; attempt++) {
      const shouldRetry = aiErrorHandler.shouldRetry(retryableError, attempt);
      const delay = aiErrorHandler.calculateRetryDelay(retryableError, attempt);
      console.log(`    Attempt ${attempt}: Retry=${shouldRetry}, Delay=${delay}ms`);
    }
    console.log();

  } catch (error) {
    console.log(`  Error in retry logic demo: ${error}\n`);
  }

  // 7. Rate Limiter Health Check
  console.log('7. Rate Limiter Health Check:');
  try {
    const health = await aiRateLimiter.healthCheck();
    console.log(`  Status: ${health.status}`);
    console.log(`  Redis Connected: ${health.redis}\n`);

  } catch (error) {
    console.log(`  Error in health check demo: ${error}\n`);
  }

  console.log('=== Demo Complete ===');
}

/**
 * Demo function to show error handling workflow
 */
export async function demonstrateErrorHandlingWorkflow() {
  console.log('\n=== Error Handling Workflow Demo ===\n');

  const userId = 'demo-user-workflow';
  const requestId = 'workflow-demo-1';

  try {
    // Step 1: Check rate limits
    console.log('Step 1: Checking rate limits...');
    const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId);
    console.log(`  Rate limit check: ${rateLimitStatus.allowed ? 'PASSED' : 'FAILED'}`);
    console.log(`  User tier: ${rateLimitStatus.tier}`);
    console.log(`  Remaining requests: ${rateLimitStatus.remaining.hour}/hour\n`);

    // Step 2: Simulate context validation
    console.log('Step 2: Validating context size...');
    const contextSize = 150000; // Example context size
    const maxContextSize = 200000;
    
    if (contextSize > maxContextSize) {
      throw new Error(`Context too large: ${contextSize} characters (max: ${maxContextSize})`);
    }
    console.log(`  Context validation: PASSED (${contextSize} chars)\n`);

    // Step 3: Simulate tool iteration tracking
    console.log('Step 3: Tool iteration tracking...');
    const toolIterations = 3;
    const maxToolIterations = 10;
    
    if (toolIterations > maxToolIterations) {
      throw new Error(`Tool iterations exceeded: ${toolIterations}/${maxToolIterations}`);
    }
    console.log(`  Tool iterations: ${toolIterations}/${maxToolIterations} - OK\n`);

    // Step 4: Simulate successful API call
    console.log('Step 4: Simulating successful API call...');
    await aiRateLimiter.incrementUsage(userId);
    console.log('  API call: SUCCESS');
    console.log('  Rate limit usage incremented\n');

    console.log('=== Workflow Complete: SUCCESS ===');

  } catch (error: any) {
    console.log('\n=== Error Occurred in Workflow ===');
    
    // Handle error with enhanced error handler
    const aiError = aiErrorHandler.classifyError(error, {
      requestId,
      userId,
      operation: 'workflow_demo'
    });

    await aiErrorHandler.handleError(aiError, {
      requestId,
      userId,
      operation: 'workflow_demo'
    });

    console.log(`Error Type: ${aiError.type}`);
    console.log(`Error Code: ${aiError.code}`);
    console.log(`User Message: ${aiError.userMessage}`);
    console.log(`Retryable: ${aiError.retryable}`);
    
    if (aiError.retryable) {
      const delay = aiErrorHandler.calculateRetryDelay(aiError, 1);
      console.log(`Suggested retry delay: ${delay}ms`);
    }
    
    console.log('=== Workflow Complete: ERROR HANDLED ===');
  }
}

// Export for potential use in other files
export { aiErrorHandler, aiRateLimiter };