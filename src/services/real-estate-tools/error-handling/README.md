# Real Estate Tools Error Handling System

This directory contains a comprehensive error handling system for the lightning-fast real estate tools, implementing graceful degradation, error recovery, and circuit breaker patterns to ensure reliable operation even under failure conditions.

## Overview

The error handling system provides:

1. **Enhanced Error Types** - Specific error categories for common failure scenarios
2. **Graceful Degradation** - Fallback functionality when primary data is unavailable
3. **Error Recovery** - Automatic recovery strategies for different error types
4. **Circuit Breaker Pattern** - Prevents cascading failures and provides automatic recovery
5. **Performance Monitoring** - Tracks error rates and system health

## Components

### 1. RealEstateToolsErrorHandler

The main error handler that provides comprehensive error processing with automatic recovery attempts.

```typescript
import { realEstateToolsErrorHandler, RealEstateToolsErrorHandler } from './RealEstateToolsErrorHandler';

// Create specific error types
const queryError = RealEstateToolsErrorHandler.createQueryError(
  'Invalid form number format',
  'TrecFormLookupTool',
  ['Use format: TXR 1401', 'Check spelling']
);

// Handle errors with automatic recovery
const result = await realEstateToolsErrorHandler.handleError(
  error,
  'TrecFormLookupTool',
  originalInput,
  processingTime
);
```

**Features:**
- Automatic error classification
- Recovery strategy execution
- Detailed error logging
- Performance impact tracking
- Graceful error responses

### 2. GracefulDegradationService

Provides fallback functionality when primary data sources are unavailable.

```typescript
import { gracefulDegradationService } from './GracefulDegradationService';

// Check if degradation is needed
if (gracefulDegradationService.shouldDegrade(dataAvailable, errorCount)) {
  const fallbackResult = await gracefulDegradationService.provideFallbackFormLookup(query);
  return fallbackResult;
}
```

**Features:**
- Fallback data for all tool types
- Essential real estate information
- Fast response times (sub-10ms)
- Health monitoring
- Degradation metrics

### 3. CircuitBreakerService

Implements the circuit breaker pattern to prevent cascading failures.

```typescript
import { circuitBreakerService } from './CircuitBreakerService';

// Execute with circuit breaker protection
const result = await circuitBreakerService.executeWithCircuitBreaker(
  'TrecFormLookupTool',
  async () => {
    // Your tool logic here
    return await tool.lookup(input);
  },
  {
    failureThreshold: 5,
    recoveryTimeout: 30000,
    successThreshold: 3
  }
);
```

**Features:**
- Three states: CLOSED, OPEN, HALF_OPEN
- Configurable failure thresholds
- Automatic recovery testing
- Health status monitoring
- Per-tool circuit management

## Error Types

### Query Errors
- `INVALID_QUERY` - Malformed or empty queries
- `AMBIGUOUS_QUERY` - Queries that match multiple interpretations
- `NO_RESULTS` - No matching results found
- `QUERY_TOO_BROAD` - Query scope too wide
- `QUERY_TOO_SPECIFIC` - Query scope too narrow

### Data Errors
- `INDEX_CORRUPTION` - Database index issues
- `MISSING_DOCUMENT` - Required documents unavailable
- `STALE_DATA` - Outdated information
- `DATABASE_CONNECTION_ERROR` - Database connectivity issues
- `DATA_VALIDATION_ERROR` - Invalid data format

### Performance Errors
- `TIMEOUT` - Operation exceeded time limit
- `HIGH_LOAD` - System under heavy load
- `RESOURCE_EXHAUSTION` - System resources depleted
- `PERFORMANCE_DEGRADATION` - Response times degraded

### System Errors
- `TOOL_UNAVAILABLE` - Tool temporarily unavailable
- `INITIALIZATION_ERROR` - Tool initialization failed
- `CONFIGURATION_ERROR` - Invalid configuration
- `DEPENDENCY_ERROR` - External dependency failure

## Recovery Strategies

### 1. FallbackSearchStrategy
Attempts broader searches when specific queries fail.

**Triggers:**
- NO_RESULTS errors
- QUERY_TOO_SPECIFIC errors

**Actions:**
- Extract keywords from original query
- Perform broader search with relaxed criteria
- Return simplified results with recovery notes

### 2. CacheRecoveryStrategy
Uses cached or simplified results for performance issues.

**Triggers:**
- TIMEOUT errors
- PERFORMANCE_DEGRADATION errors

**Actions:**
- Return cached results if available
- Provide simplified responses
- Maintain performance targets

### 3. DataValidationRecoveryStrategy
Cleans and validates input data for validation errors.

**Triggers:**
- DATA_VALIDATION_ERROR
- STALE_DATA errors

**Actions:**
- Clean and normalize input data
- Apply default values where appropriate
- Retry operation with cleaned data

## Integration with Tools

All real estate tools are integrated with the error handling system:

```typescript
// In tool implementation
async lookup(input: TrecFormLookupInput): Promise<TrecFormLookupOutput> {
  return circuitBreakerService.executeWithCircuitBreaker(
    'TrecFormLookupTool',
    async () => {
      try {
        // Tool logic here
        const result = await this.performLookup(input);
        return result;
      } catch (error) {
        // Comprehensive error handling
        return await realEstateToolsErrorHandler.handleError(
          error,
          'TrecFormLookupTool',
          input,
          processingTime
        );
      }
    }
  );
}
```

## Monitoring and Metrics

### Error Metrics
```typescript
// Get error statistics
const errorMetrics = realEstateToolsErrorHandler.getErrorMetrics();
console.log('Error counts by type:', errorMetrics);
```

### Degradation Metrics
```typescript
// Get degradation usage
const degradationMetrics = gracefulDegradationService.getDegradationMetrics();
console.log('Fallback usage:', degradationMetrics);
```

### Circuit Breaker Health
```typescript
// Get circuit breaker status
const healthStatus = circuitBreakerService.getHealthStatus();
console.log('Tool health:', healthStatus);
```

### System Health Check
```typescript
// Comprehensive health check
const health = await gracefulDegradationService.checkSystemHealth();
if (!health.healthy) {
  console.log('Issues:', health.issues);
  console.log('Recommendations:', health.recommendations);
}
```

## Performance Characteristics

- **Error Processing**: < 1ms average
- **Fallback Responses**: < 10ms
- **Circuit Breaker Overhead**: < 0.1ms
- **Recovery Attempts**: < 50ms
- **Memory Usage**: Minimal (< 10MB)

## Configuration

### Default Circuit Breaker Settings
```typescript
{
  failureThreshold: 5,      // Failures before opening
  recoveryTimeout: 30000,   // 30 seconds recovery wait
  successThreshold: 3,      // Successes to close circuit
  monitoringWindow: 60000   // 1 minute failure window
}
```

### Tool-Specific Settings
- **TrecFormLookupTool**: 3 failures, 15s recovery
- **ComplianceCheckerTool**: 4 failures, 20s recovery
- **LegalRequirementTool**: 3 failures, 18s recovery
- **PropertyDisclosureTool**: 4 failures, 25s recovery

## Testing

Run the comprehensive test suite:

```bash
npx ts-node src/services/real-estate-tools/error-handling/test-error-handling.ts
```

**Test Coverage:**
- Error type creation and classification
- Error handler processing and recovery
- Graceful degradation functionality
- Circuit breaker state management
- Performance under error conditions
- System health monitoring

## Best Practices

1. **Always Use Circuit Breakers** - Wrap tool operations in circuit breaker protection
2. **Provide Helpful Suggestions** - Include actionable suggestions in error responses
3. **Monitor Error Rates** - Track error metrics for system health
4. **Test Recovery Paths** - Regularly test fallback and recovery mechanisms
5. **Log Appropriately** - Use appropriate log levels for different error types
6. **Update Fallback Data** - Keep fallback data current and relevant

## Troubleshooting

### High Error Rates
1. Check system load and resource usage
2. Verify database connectivity
3. Review recent configuration changes
4. Check data source availability

### Circuit Breakers Opening
1. Identify root cause of failures
2. Check tool-specific logs
3. Verify external dependencies
4. Consider temporary manual circuit closure

### Degradation Usage
1. Monitor degradation metrics
2. Investigate primary data issues
3. Update fallback data if needed
4. Check system health recommendations

## Future Enhancements

- **Machine Learning Recovery** - Learn from error patterns to improve recovery
- **Predictive Circuit Breaking** - Anticipate failures before they occur
- **Dynamic Fallback Data** - Automatically update fallback data from successful operations
- **Cross-Tool Error Correlation** - Identify system-wide issues affecting multiple tools
- **Advanced Monitoring** - Integration with external monitoring systems