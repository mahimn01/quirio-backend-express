/**
 * Circuit Breaker Implementation for External API Calls
 * Prevents cascading failures and provides graceful degradation
 */

import logger from '../lib/logger';

export enum CircuitState {
  CLOSED = 'CLOSED',
  OPEN = 'OPEN',
  HALF_OPEN = 'HALF_OPEN'
}

export interface CircuitBreakerConfig {
  failureThreshold: number; // Number of failures before opening circuit
  recoveryTimeout: number; // Time before trying to close circuit (ms)
  monitoringWindow: number; // Time window for failure counting (ms)
  successThreshold: number; // Number of successes to close circuit from half-open
  timeout: number; // Request timeout (ms)
}

export interface CircuitBreakerStats {
  state: CircuitState;
  failures: number;
  successes: number;
  requests: number;
  lastFailureTime?: Date;
  lastSuccessTime?: Date;
  nextAttempt?: Date;
}

export class CircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED;
  private failures: number = 0;
  private successes: number = 0;
  private requests: number = 0;
  private lastFailureTime?: Date;
  private lastSuccessTime?: Date;
  private nextAttempt?: Date;
  private name: string;
  private config: CircuitBreakerConfig;
  private failureWindow: Date[] = [];

  constructor(name: string, config: CircuitBreakerConfig) {
    this.name = name;
    this.config = config;
  }

  /**
   * Execute a function with circuit breaker protection
   */
  async execute<T>(operation: () => Promise<T>): Promise<T> {
    if (this.state === CircuitState.OPEN) {
      if (this.shouldAttemptReset()) {
        this.state = CircuitState.HALF_OPEN;
        logger.info(`Circuit breaker [${this.name}] moved to HALF_OPEN state`);
      } else {
        throw new Error(`Circuit breaker [${this.name}] is OPEN. Service unavailable.`);
      }
    }

    this.requests++;
    
    try {
      // Set timeout for the operation
      const result = await Promise.race([
        operation(),
        new Promise<never>((_, reject) => 
          setTimeout(() => reject(new Error('Operation timeout')), this.config.timeout)
        )
      ]);

      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure();
      throw error;
    }
  }

  /**
   * Handle successful execution
   */
  private onSuccess(): void {
    this.successes++;
    this.lastSuccessTime = new Date();
    
    if (this.state === CircuitState.HALF_OPEN) {
      if (this.successes >= this.config.successThreshold) {
        this.reset();
        logger.info(`Circuit breaker [${this.name}] moved to CLOSED state`);
      }
    } else if (this.state === CircuitState.CLOSED) {
      // Clear old failures on success
      this.clearOldFailures();
    }
  }

  /**
   * Handle failed execution
   */
  private onFailure(): void {
    this.failures++;
    this.lastFailureTime = new Date();
    this.failureWindow.push(new Date());
    
    this.clearOldFailures();
    
    if (this.state === CircuitState.HALF_OPEN) {
      this.open();
    } else if (this.state === CircuitState.CLOSED && this.failureWindow.length >= this.config.failureThreshold) {
      this.open();
    }
  }

  /**
   * Open the circuit breaker
   */
  private open(): void {
    this.state = CircuitState.OPEN;
    this.nextAttempt = new Date(Date.now() + this.config.recoveryTimeout);
    logger.warn(`Circuit breaker [${this.name}] OPENED due to failures. Next attempt at ${this.nextAttempt}`);
  }

  /**
   * Reset the circuit breaker to closed state
   */
  private reset(): void {
    this.state = CircuitState.CLOSED;
    this.failures = 0;
    this.successes = 0;
    this.failureWindow = [];
    this.nextAttempt = undefined;
  }

  /**
   * Check if we should attempt to reset the circuit
   */
  private shouldAttemptReset(): boolean {
    return this.nextAttempt ? Date.now() >= this.nextAttempt.getTime() : false;
  }

  /**
   * Clear failures outside the monitoring window
   */
  private clearOldFailures(): void {
    const cutoff = new Date(Date.now() - this.config.monitoringWindow);
    this.failureWindow = this.failureWindow.filter(time => time > cutoff);
  }

  /**
   * Get current circuit breaker statistics
   */
  getStats(): CircuitBreakerStats {
    return {
      state: this.state,
      failures: this.failures,
      successes: this.successes,
      requests: this.requests,
      lastFailureTime: this.lastFailureTime,
      lastSuccessTime: this.lastSuccessTime,
      nextAttempt: this.nextAttempt
    };
  }

  /**
   * Force open the circuit breaker (for maintenance)
   */
  forceOpen(): void {
    this.state = CircuitState.OPEN;
    this.nextAttempt = new Date(Date.now() + this.config.recoveryTimeout);
    logger.warn(`Circuit breaker [${this.name}] FORCE OPENED`);
  }

  /**
   * Force close the circuit breaker (for maintenance)
   */
  forceClose(): void {
    this.reset();
    logger.info(`Circuit breaker [${this.name}] FORCE CLOSED`);
  }
}

/**
 * Circuit Breaker Manager for managing multiple circuit breakers
 */
export class CircuitBreakerManager {
  private static instance: CircuitBreakerManager;
  private breakers = new Map<string, CircuitBreaker>();

  private constructor() {
    // Private constructor for singleton pattern
  }

  static getInstance(): CircuitBreakerManager {
    if (!CircuitBreakerManager.instance) {
      CircuitBreakerManager.instance = new CircuitBreakerManager();
    }
    return CircuitBreakerManager.instance;
  }

  /**
   * Get or create a circuit breaker
   */
  getBreaker(name: string, config?: CircuitBreakerConfig): CircuitBreaker {
    if (!this.breakers.has(name)) {
      const defaultConfig: CircuitBreakerConfig = {
        failureThreshold: 5,
        recoveryTimeout: 60000, // 1 minute
        monitoringWindow: 300000, // 5 minutes
        successThreshold: 3,
        timeout: 30000 // 30 seconds
      };
      
      this.breakers.set(name, new CircuitBreaker(name, config || defaultConfig));
    }
    
    return this.breakers.get(name)!;
  }

  /**
   * Get all circuit breaker statistics
   */
  getAllStats(): Record<string, CircuitBreakerStats> {
    const stats: Record<string, CircuitBreakerStats> = {};
    
    for (const [name, breaker] of this.breakers) {
      stats[name] = breaker.getStats();
    }
    
    return stats;
  }

  /**
   * Reset all circuit breakers
   */
  resetAll(): void {
    for (const breaker of this.breakers.values()) {
      breaker.forceClose();
    }
    logger.info('All circuit breakers have been reset');
  }
}

// Export default instance
export const circuitBreakerManager = CircuitBreakerManager.getInstance();

// Predefined configurations for different services
export const CIRCUIT_BREAKER_CONFIGS = {
  CLAUDE_API: {
    failureThreshold: 3,
    recoveryTimeout: 30000, // 30 seconds
    monitoringWindow: 180000, // 3 minutes
    successThreshold: 2,
    timeout: 60000 // 60 seconds for AI calls
  },
  TAVILY_SEARCH: {
    failureThreshold: 5,
    recoveryTimeout: 60000, // 1 minute
    monitoringWindow: 300000, // 5 minutes
    successThreshold: 3,
    timeout: 30000 // 30 seconds
  },
  PROPERTY_API: {
    failureThreshold: 4,
    recoveryTimeout: 45000, // 45 seconds
    monitoringWindow: 240000, // 4 minutes
    successThreshold: 2,
    timeout: 25000 // 25 seconds
  },
  RIVULET_AI: {
    failureThreshold: 3,
    recoveryTimeout: 30000, // 30 seconds
    monitoringWindow: 180000, // 3 minutes
    successThreshold: 2,
    timeout: 45000 // 45 seconds
  }
} as const;