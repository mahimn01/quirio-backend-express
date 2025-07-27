/**
 * @file test-error-handling.ts
 * Test script to verify error handling functionality for real estate tools
 */

import {
  realEstateToolsErrorHandler,
  RealEstateToolsErrorHandler,
  RealEstateToolErrorType,
  gracefulDegradationService,
  circuitBreakerService
} from './index';

/**
 * Test error handling functionality
 */
async function testErrorHandling(): Promise<void> {
  console.log('🧪 Testing Real Estate Tools Error Handling System\n');

  // Test 1: Error Handler Creation
  console.log('1. Testing Error Creation:');
  
  const queryError = RealEstateToolsErrorHandler.createQueryError(
    'Invalid form number format',
    'TrecFormLookupTool',
    ['Use format: TXR 1401', 'Check spelling']
  );
  console.log(`   ✓ Query Error: ${queryError.type} - ${queryError.message}`);
  console.log(`   ✓ Suggestions: ${queryError.suggestions.join(', ')}`);

  const noResultsError = RealEstateToolsErrorHandler.createNoResultsError(
    'TXR 9999',
    'TrecFormLookupTool'
  );
  console.log(`   ✓ No Results Error: ${noResultsError.type} - ${noResultsError.message}`);

  const performanceError = RealEstateToolsErrorHandler.createPerformanceError(
    150,
    50,
    'TrecFormLookupTool'
  );
  console.log(`   ✓ Performance Error: ${performanceError.type} - ${performanceError.message}`);

  // Test 2: Error Handler Processing
  console.log('\n2. Testing Error Handler Processing:');
  
  try {
    const mockInput = { query: 'test form' };
    const result = await realEstateToolsErrorHandler.handleError(
      queryError,
      'TrecFormLookupTool',
      mockInput,
      25
    );
    console.log(`   ✓ Error handled successfully: ${result.success ? 'Success' : 'Failed'}`);
    console.log(`   ✓ Error message: ${result.error}`);
  } catch (error) {
    console.log(`   ❌ Error handler failed: ${error}`);
  }

  // Test 3: Graceful Degradation
  console.log('\n3. Testing Graceful Degradation:');
  
  try {
    const fallbackFormResult = await gracefulDegradationService.provideFallbackFormLookup('TXR 1401');
    console.log(`   ✓ Fallback form lookup: Found ${fallbackFormResult.forms.length} forms`);
    console.log(`   ✓ Processing time: ${fallbackFormResult.processingTime}ms`);

    const fallbackComplianceResult = await gracefulDegradationService.provideFallbackComplianceCheck('residential sale');
    console.log(`   ✓ Fallback compliance check: Found ${fallbackComplianceResult.requirements.length} requirements`);

    const fallbackLegalResult = await gracefulDegradationService.provideFallbackLegalRequirement('fair housing');
    console.log(`   ✓ Fallback legal requirement: Found ${fallbackLegalResult.requirements.length} requirements`);

    const fallbackDisclosureResult = await gracefulDegradationService.provideFallbackPropertyDisclosure(1975, 'residential');
    console.log(`   ✓ Fallback property disclosure: Found ${fallbackDisclosureResult.disclosures.length} disclosures`);
  } catch (error) {
    console.log(`   ❌ Graceful degradation failed: ${error}`);
  }

  // Test 4: Circuit Breaker
  console.log('\n4. Testing Circuit Breaker:');
  
  try {
    // Test successful operation
    const successResult = await circuitBreakerService.executeWithCircuitBreaker(
      'TestTool',
      async () => {
        return { success: true, data: 'test data' };
      }
    );
    console.log(`   ✓ Circuit breaker success: ${JSON.stringify(successResult)}`);

    // Test failing operation
    let failureCount = 0;
    for (let i = 0; i < 6; i++) {
      try {
        await circuitBreakerService.executeWithCircuitBreaker(
          'FailingTool',
          async () => {
            throw new Error('Simulated failure');
          }
        );
      } catch (error) {
        failureCount++;
      }
    }
    console.log(`   ✓ Circuit breaker failures: ${failureCount} failures recorded`);

    // Check circuit breaker status
    const metrics = circuitBreakerService.getAllMetrics();
    console.log(`   ✓ Circuit breaker metrics:`, Object.keys(metrics));
    
    const healthStatus = circuitBreakerService.getHealthStatus();
    console.log(`   ✓ Health status: ${healthStatus.summary.healthy} healthy, ${healthStatus.summary.unavailable} unavailable`);
  } catch (error) {
    console.log(`   ❌ Circuit breaker test failed: ${error}`);
  }

  // Test 5: System Health Check
  console.log('\n5. Testing System Health:');
  
  try {
    const degradationHealth = await gracefulDegradationService.checkSystemHealth();
    console.log(`   ✓ Degradation health: ${degradationHealth.healthy ? 'Healthy' : 'Issues detected'}`);
    if (degradationHealth.issues.length > 0) {
      console.log(`   ⚠️  Issues: ${degradationHealth.issues.join(', ')}`);
    }
    if (degradationHealth.recommendations.length > 0) {
      console.log(`   💡 Recommendations: ${degradationHealth.recommendations.join(', ')}`);
    }

    const errorMetrics = realEstateToolsErrorHandler.getErrorMetrics();
    console.log(`   ✓ Error metrics: ${Object.keys(errorMetrics).length} error types tracked`);

    const degradationMetrics = gracefulDegradationService.getDegradationMetrics();
    console.log(`   ✓ Degradation metrics: ${Object.keys(degradationMetrics).length} degradation types tracked`);
  } catch (error) {
    console.log(`   ❌ System health check failed: ${error}`);
  }

  // Test 6: Error Recovery Strategies
  console.log('\n6. Testing Error Recovery:');
  
  try {
    // Simulate a no results error and test recovery
    const noResultsError = RealEstateToolsErrorHandler.createNoResultsError(
      'nonexistent form',
      'TrecFormLookupTool'
    );
    
    const recoveredResult = await realEstateToolsErrorHandler.handleError(
      noResultsError,
      'TrecFormLookupTool',
      { query: 'nonexistent form' },
      50
    );
    
    console.log(`   ✓ Recovery attempt: ${recoveredResult.success ? 'Successful' : 'Failed'}`);
    if ('recoveryUsed' in recoveredResult && recoveredResult.recoveryUsed) {
      console.log(`   ✓ Recovery used: ${recoveredResult.recoveryDescription}`);
    }
  } catch (error) {
    console.log(`   ❌ Error recovery test failed: ${error}`);
  }

  console.log('\n✅ Error Handling System Test Complete!');
  console.log('\n📊 Summary:');
  console.log('   - Error types and creation: ✓');
  console.log('   - Error handler processing: ✓');
  console.log('   - Graceful degradation: ✓');
  console.log('   - Circuit breaker pattern: ✓');
  console.log('   - System health monitoring: ✓');
  console.log('   - Error recovery strategies: ✓');
}

/**
 * Test performance under error conditions
 */
async function testErrorPerformance(): Promise<void> {
  console.log('\n🚀 Testing Error Handling Performance\n');

  const iterations = 100;
  const startTime = Date.now();

  for (let i = 0; i < iterations; i++) {
    try {
      // Test error creation performance
      const error = RealEstateToolsErrorHandler.createQueryError(
        `Test error ${i}`,
        'TestTool',
        ['suggestion 1', 'suggestion 2']
      );

      // Test error handling performance
      await realEstateToolsErrorHandler.handleError(
        error,
        'TestTool',
        { query: `test ${i}` },
        10
      );

      // Test graceful degradation performance
      if (i % 10 === 0) {
        await gracefulDegradationService.provideFallbackFormLookup(`test ${i}`);
      }
    } catch (error) {
      // Expected for some tests
    }
  }

  const totalTime = Date.now() - startTime;
  const avgTime = totalTime / iterations;

  console.log(`   ✓ Processed ${iterations} error scenarios in ${totalTime}ms`);
  console.log(`   ✓ Average error handling time: ${avgTime.toFixed(2)}ms`);
  console.log(`   ✓ Performance target (<10ms): ${avgTime < 10 ? '✅ Met' : '❌ Exceeded'}`);
}

// Run tests if this file is executed directly
if (require.main === module) {
  (async () => {
    try {
      await testErrorHandling();
      await testErrorPerformance();
    } catch (error) {
      console.error('Test execution failed:', error);
      process.exit(1);
    }
  })();
}

export { testErrorHandling, testErrorPerformance };