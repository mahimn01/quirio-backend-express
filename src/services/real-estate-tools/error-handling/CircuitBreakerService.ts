/**
 * @file CircuitBreakerService.ts
 * Implements circuit breaker pattern for real estate tools
 * Prevents cascading failures and provides automatic recovery
 */

import logger from '../../../lib/logger';

/**
 * Circuit breaker states
 */
export enum CircuitBreakerState {
  CLOSED = 'CLOSED',     // Normal operation
  OPEN = 'OPEN',         // Failing, requests rejected
  HALF_OPEN = 'HALF_OPEN' // Testing if service recovered
}

/**
 * Circuit breaker configuration
 */
export interface CircuitBreakerConfig {
  failureThreshold: number;    // Number of failures before opening
  recoveryTimeout: number;     // Time to wait before trying again (ms)
  successThreshold: number;    // Successes needed to close from half-open
  monitoringWindow: number;    // Time window for failure counting (ms)
}

/**
 * Circuit breaker metrics
 */
export interface CircuitBreakerMetrics {
  state: CircuitBreakerState;
  failureCount: number;
  successCount: number;
  lastFailureTime: number;
  lastSuccessTime: number;
  totalRequests: number;
  rejectedRequests: number;
  stateChanges: number;
}

/**
 * Circuit breaker for individual tools
 */
export class ToolCircuitBreaker {
  private state: CircuitBreakerState = CircuitBreakerState.CLOSED;
  private failureCount = 0;
  private successCount = 0;
  private lastFailureTime = 0;
  private lastSuccessTime = 0;
  private totalRequests = 0;
  private rejectedRequests = 0;
  private stateChanges = 0;
  private failures: number[] = []; // Timestamps of recent failures

  constructor(
    private toolName: string,
    private config: CircuitBreakerConfig
  ) {}

  /**
   * Execute a function with circuit breaker protection
   */
  async execute<T>(operation: () => Promise<T>): Promise<T> {
    this.totalRequests++;

    // Check if circuit is open
    if (this.state === CircuitBreakerState.OPEN) {
      if (this.shouldAttemptReset()) {
        this.transitionToHalfOpen();
      } else {
        this.rejectedRequests++;
        throw new Error(`Circuit breaker is OPEN for ${this.toolName}. Service temporarily unavailable.`);
      }
    }

    try {
      const result = await operation();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }

  /**
   * Handle successful operation
   */
  private onSuccess(): void {
    this.lastSuccessTime = Date.now();
    
    if (this.state === CircuitBreakerState.HALF_OPEN) {
      this.successCount++;
      if (this.successCount >= this.config.successThreshold) {
        this.transitionToClosed();
      }
    } else if (this.state === CircuitBreakerState.CLOSED) {
      // Reset failure count on success in closed state
      this.failureCount = 0;
      this.failures = [];
    }
  }

  /**
   * Handle failed operation
   */
  private onFailure(): void {
    this.lastFailureTime = Date.now();
    this.failureCount++;
    this.failures.push(this.lastFailureTime);
    
    // Clean old failures outside monitoring window
    this.cleanOldFailures();

    if (this.state === CircuitBreakerState.HALF_OPEN) {
      this.transitionToOpen();
    } else if (this.state === CircuitBreakerState.CLOSED) {
      if (this.failures.length >= this.config.failureThreshold) {
        this.transitionToOpen();
      }
    }
  }

  /**
   * Clean failures outside the monitoring window
   */
  private cleanOldFailures(): void {
    const cutoff = Date.now() - this.config.monitoringWindow;
    this.failures = this.failures.filter(timestamp => timestamp > cutoff);
  }

  /**
   * Check if we should attempt to reset the circuit
   */
  private shouldAttemptReset(): boolean {
    return Date.now() - this.lastFailureTime >= this.config.recoveryTimeout;
  }

  /**
   * Transition to CLOSED state
   */
  private transitionToClosed(): void {
    logger.info(`[CIRCUIT_BREAKER] ${this.toolName} transitioning to CLOSED`);
    this.state = CircuitBreakerState.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.failures = [];
    this.stateChanges++;
  }

  /**
   * Transition to OPEN state
   */
  private transitionToOpen(): void {
    logger.warn(`[CIRCUIT_BREAKER] ${this.toolName} transitioning to OPEN after ${this.failures.length} failures`);
    this.state = CircuitBreakerState.OPEN;
    this.successCount = 0;
    this.stateChanges++;
  }

  /**
   * Transition to HALF_OPEN state
   */
  private transitionToHalfOpen(): void {
    logger.info(`[CIRCUIT_BREAKER] ${this.toolName} transitioning to HALF_OPEN for testing`);
    this.state = CircuitBreakerState.HALF_OPEN;
    this.successCount = 0;
    this.stateChanges++;
  }

  /**
   * Get current metrics
   */
  getMetrics(): CircuitBreakerMetrics {
    return {
      state: this.state,
      failureCount: this.failureCount,
      successCount: this.successCount,
      lastFailureTime: this.lastFailureTime,
      lastSuccessTime: this.lastSuccessTime,
      totalRequests: this.totalRequests,
      rejectedRequests: this.rejectedRequests,
      stateChanges: this.stateChanges
    };
  }

  /**
   * Force circuit to open (for testing or manual intervention)
   */
  forceOpen(): void {
    logger.warn(`[CIRCUIT_BREAKER] ${this.toolName} manually forced to OPEN`);
    this.transitionToOpen();
  }

  /**
   * Force circuit to close (for testing or manual intervention)
   */
  forceClose(): void {
    logger.info(`[CIRCUIT_BREAKER] ${this.toolName} manually forced to CLOSED`);
    this.transitionToClosed();
  }

  /**
   * Reset all metrics
   */
  reset(): void {
    logger.info(`[CIRCUIT_BREAKER] ${this.toolName} metrics reset`);
    this.state = CircuitBreakerState.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.lastFailureTime = 0;
    this.lastSuccessTime = 0;
    this.totalRequests = 0;
    this.rejectedRequests = 0;
    this.stateChanges = 0;
    this.failures = [];
  }
}

/**
 * Circuit breaker service managing all tool circuit breakers
 */
export class CircuitBreakerService {
  private circuitBreakers: Map<string, ToolCircuitBreaker> = new Map();
  private defaultConfig: CircuitBreakerConfig = {
    failureThreshold: 5,      // 5 failures
    recoveryTimeout: 30000,   // 30 seconds
    successThreshold: 3,      // 3 successes to close
    monitoringWindow: 60000   // 1 minute window
  };

  /**
   * Get or create circuit breaker for a tool
   */
  getCircuitBreaker(toolName: string, config?: Partial<CircuitBreakerConfig>): ToolCircuitBreaker {
    if (!this.circuitBreakers.has(toolName)) {
      const finalConfig = { ...this.defaultConfig, ...config };
      this.circuitBreakers.set(toolName, new ToolCircuitBreaker(toolName, finalConfig));
      logger.info(`[CIRCUIT_BREAKER] Created circuit breaker for ${toolName}`);
    }
    return this.circuitBreakers.get(toolName)!;
  }

  /**
   * Execute operation with circuit breaker protection
   */
  async executeWithCircuitBreaker<T>(
    toolName: string,
    operation: () => Promise<T>,
    config?: Partial<CircuitBreakerConfig>
  ): Promise<T> {
    const circuitBreaker = this.getCircuitBreaker(toolName, config);
    return circuitBreaker.execute(operation);
  }

  /**
   * Get metrics for all circuit breakers
   */
  getAllMetrics(): Record<string, CircuitBreakerMetrics> {
    const metrics: Record<string, CircuitBreakerMetrics> = {};
    for (const [toolName, circuitBreaker] of this.circuitBreakers) {
      metrics[toolName] = circuitBreaker.getMetrics();
    }
    return metrics;
  }

  /**
   * Get metrics for a specific tool
   */
  getToolMetrics(toolName: string): CircuitBreakerMetrics | null {
    const circuitBreaker = this.circuitBreakers.get(toolName);
    return circuitBreaker ? circuitBreaker.getMetrics() : null;
  }

  /**
   * Check if any circuit breakers are open
   */
  hasOpenCircuits(): boolean {
    for (const circuitBreaker of this.circuitBreakers.values()) {
      if (circuitBreaker.getMetrics().state === CircuitBreakerState.OPEN) {
        return true;
      }
    }
    return false;
  }

  /**
   * Get list of tools with open circuits
   */
  getOpenCircuits(): string[] {
    const openCircuits: string[] = [];
    for (const [toolName, circuitBreaker] of this.circuitBreakers) {
      if (circuitBreaker.getMetrics().state === CircuitBreakerState.OPEN) {
        openCircuits.push(toolName);
      }
    }
    return openCircuits;
  }

  /**
   * Force all circuits to close (emergency recovery)
   */
  forceAllClose(): void {
    logger.warn('[CIRCUIT_BREAKER] Forcing all circuits to CLOSED');
    for (const circuitBreaker of this.circuitBreakers.values()) {
      circuitBreaker.forceClose();
    }
  }

  /**
   * Reset all circuit breaker metrics
   */
  resetAll(): void {
    logger.info('[CIRCUIT_BREAKER] Resetting all circuit breakers');
    for (const circuitBreaker of this.circuitBreakers.values()) {
      circuitBreaker.reset();
    }
  }

  /**
   * Remove circuit breaker for a tool
   */
  removeCircuitBreaker(toolName: string): boolean {
    const removed = this.circuitBreakers.delete(toolName);
    if (removed) {
      logger.info(`[CIRCUIT_BREAKER] Removed circuit breaker for ${toolName}`);
    }
    return removed;
  }

  /**
   * Get health status of all tools
   */
  getHealthStatus(): {
    healthy: string[];
    degraded: string[];
    unavailable: string[];
    summary: {
      total: number;
      healthy: number;
      degraded: number;
      unavailable: number;
    };
  } {
    const healthy: string[] = [];
    const degraded: string[] = [];
    const unavailable: string[] = [];

    for (const [toolName, circuitBreaker] of this.circuitBreakers) {
      const metrics = circuitBreaker.getMetrics();
      
      switch (metrics.state) {
        case CircuitBreakerState.CLOSED:
          if (metrics.failureCount === 0) {
            healthy.push(toolName);
          } else {
            degraded.push(toolName);
          }
          break;
        case CircuitBreakerState.HALF_OPEN:
          degraded.push(toolName);
          break;
        case CircuitBreakerState.OPEN:
          unavailable.push(toolName);
          break;
      }
    }

    return {
      healthy,
      degraded,
      unavailable,
      summary: {
        total: this.circuitBreakers.size,
        healthy: healthy.length,
        degraded: degraded.length,
        unavailable: unavailable.length
      }
    };
  }

  /**
   * Configure default settings for new circuit breakers
   */
  setDefaultConfig(config: Partial<CircuitBreakerConfig>): void {
    this.defaultConfig = { ...this.defaultConfig, ...config };
    logger.info('[CIRCUIT_BREAKER] Default configuration updated', this.defaultConfig);
  }

  /**
   * Get current default configuration
   */
  getDefaultConfig(): CircuitBreakerConfig {
    return { ...this.defaultConfig };
  }

  /**
   * Monitor circuit breakers and log status changes
   */
  startMonitoring(intervalMs: number = 30000): NodeJS.Timeout {
    return setInterval(() => {
      const status = this.getHealthStatus();
      
      if (status.unavailable.length > 0) {
        logger.warn(`[CIRCUIT_BREAKER] ${status.unavailable.length} tools unavailable: ${status.unavailable.join(', ')}`);
      }
      
      if (status.degraded.length > 0) {
        logger.info(`[CIRCUIT_BREAKER] ${status.degraded.length} tools degraded: ${status.degraded.join(', ')}`);
      }
      
      // Log summary every 5 minutes
      if (Date.now() % 300000 < intervalMs) {
        logger.info('[CIRCUIT_BREAKER] Status summary:', status.summary);
      }
    }, intervalMs);
  }
}

// Export singleton instance
export const circuitBreakerService = new CircuitBreakerService();