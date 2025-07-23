/**
 * @file error-simulation.ts
 * Tools for simulating various error conditions in tests
 */

import { AIError, AIErrorType, AIErrorCode } from '../../src/services/ai/aiErrorHandler';
import { RateLimitStatus } from '../../src/services/ai/aiRateLimiter';
import { UserTier } from '../../src/config/rateLimitTiers.config'

export interface ErrorSimulationConfig {
  errorType: AIErrorType;
  errorCode: AIErrorCode;
  message?: string;
  userMessage?: string;
  retryable?: boolean;
  retryAfter?: number;
  context?: Record<string, any>;
}

export interface RateLimitSimulationConfig {
  tier: UserTier;
  allowed: boolean;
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
}

export interface NetworkConditionConfig {
  latency: number; // milliseconds
  packetLoss: number; // percentage (0-100)
  bandwidth: number; // bytes per second
  jitter: number; // milliseconds
}

export class ErrorSimulator {
  private static instance: ErrorSimulator;
  private activeSimulations: Map<string, any> = new Map();

  static getInstance(): ErrorSimulator {
    if (!ErrorSimulator.instance) {
      ErrorSimulator.instance = new ErrorSimulator();
    }
    return ErrorSimulator.instance;
  }

  /**
   * Create a simulated AI error
   */
  createAIError(config: Partial<ErrorSimulationConfig>): AIError {
    const defaults = this.getDefaultErrorConfig(config.errorType || AIErrorType.UNKNOWN);
    
    return {
      type: config.errorType || AIErrorType.UNKNOWN,
      code: config.errorCode || AIErrorCode.UNKNOWN_ERROR,
      message: config.message || defaults.message,
      userMessage: config.userMessage || defaults.userMessage,
      retryable: config.retryable !== undefined ? config.retryable : defaults.retryable,
      retryAfter: config.retryAfter || defaults.retryAfter,
      timestamp: new Date(),
      context: config.context || {}
    };
  }

  /**
   * Create a simulated rate limit status
   */
  createRateLimitStatus(config: Partial<RateLimitSimulationConfig>): RateLimitStatus {
    const now = new Date();
    
    return {
      allowed: config.allowed !== undefined ? config.allowed : true,
      remaining: {
        hour: config.remaining?.hour || 10,
        day: config.remaining?.day || 100,
        month: config.remaining?.month || 1000,
        burst: config.remaining?.burst || 5
      },
      resetTime: {
        hour: config.resetTime?.hour || new Date(now.getTime() + 3600000),
        day: config.resetTime?.day || new Date(now.getTime() + 86400000),
        month: config.resetTime?.month || new Date(now.getTime() + 2592000000),
        burst: config.resetTime?.burst || new Date(now.getTime() + 60000)
      },
      tier: config.tier || UserTier.FREE
    };
  }

  /**
   * Simulate network conditions
   */
  simulateNetworkConditions(config: Partial<NetworkConditionConfig>): Promise<void> {
    const conditions = {
      latency: config.latency || 0,
      packetLoss: config.packetLoss || 0,
      bandwidth: config.bandwidth || Infinity,
      jitter: config.jitter || 0
    };

    return new Promise((resolve, reject) => {
      // Simulate packet loss
      if (Math.random() * 100 < conditions.packetLoss) {
        reject(new Error('Simulated packet loss'));
        return;
      }

      // Calculate delay with jitter
      const jitterAmount = (Math.random() - 0.5) * conditions.jitter;
      const totalDelay = conditions.latency + jitterAmount;

      setTimeout(resolve, Math.max(0, totalDelay));
    });
  }

  /**
   * Create a series of escalating errors
   */
  createErrorSequence(baseConfig: Partial<ErrorSimulationConfig>, count: number): AIError[] {
    const errors: AIError[] = [];
    
    for (let i = 0; i < count; i++) {
      const config = { ...baseConfig };
      
      // Escalate severity
      if (i > 2) {
        config.retryable = false;
      }
      
      if (i > 0 && config.retryAfter) {
        config.retryAfter = config.retryAfter * Math.pow(2, i); // Exponential backoff
      }

      errors.push(this.createAIError(config));
    }

    return errors;
  }

  /**
   * Simulate Redis connection issues
   */
  simulateRedisFailure(failureRate: number = 0.3): jest.MockedFunction<any> {
    return jest.fn().mockImplementation(() => {
      if (Math.random() < failureRate) {
        return Promise.reject(new Error('Redis connection failed'));
      }
      return Promise.resolve('1');
    });
  }

  /**
   * Simulate database connection issues
   */
  simulateDatabaseFailure(failureRate: number = 0.2): jest.MockedFunction<any> {
    return jest.fn().mockImplementation(() => {
      if (Math.random() < failureRate) {
        return Promise.reject(new Error('Database connection lost'));
      }
      return Promise.resolve({ id: 1, tier: UserTier.FREE });
    });
  }

  /**
   * Simulate Claude API responses
   */
  simulateClaudeAPIResponse(scenario: 'success' | 'rate_limit' | 'context_limit' | 'service_error' | 'timeout'): any {
    switch (scenario) {
      case 'success':
        return Promise.resolve({
          content: [{ text: 'Successful response' }],
          usage: { input_tokens: 100, output_tokens: 50 }
        });

      case 'rate_limit':
        return Promise.reject({
          status: 429,
          message: 'Rate limit exceeded',
          headers: { 'retry-after': '60' }
        });

      case 'context_limit':
        return Promise.reject({
          status: 400,
          message: 'Context length exceeded maximum limit'
        });

      case 'service_error':
        return Promise.reject({
          status: 503,
          message: 'Service temporarily unavailable'
        });

      case 'timeout':
        return Promise.reject({
          code: 'ETIMEDOUT',
          message: 'Request timeout'
        });

      default:
        return Promise.resolve({});
    }
  }

  /**
   * Create a load testing scenario
   */
  createLoadTestScenario(config: {
    userCount: number;
    requestsPerUser: number;
    errorRate: number;
    duration: number;
  }): {
    users: string[];
    requests: Array<{
      userId: string;
      operation: string;
      timestamp: Date;
      shouldError: boolean;
    }>;
  } {
    const users = Array.from({ length: config.userCount }, (_, i) => `load-user-${i}`);
    const requests: any[] = [];
    const operations = ['chat_message', 'tool_call', 'thinking_request'];

    const startTime = new Date();
    const endTime = new Date(startTime.getTime() + config.duration);

    for (const userId of users) {
      for (let i = 0; i < config.requestsPerUser; i++) {
        const timestamp = new Date(
          startTime.getTime() + 
          Math.random() * (endTime.getTime() - startTime.getTime())
        );

        requests.push({
          userId,
          operation: operations[Math.floor(Math.random() * operations.length)],
          timestamp,
          shouldError: Math.random() < config.errorRate
        });
      }
    }

    // Sort by timestamp
    requests.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

    return { users, requests };
  }

  /**
   * Simulate WebSocket connection issues
   */
  simulateWebSocketFailure(scenario: 'disconnect' | 'slow' | 'intermittent'): {
    mockSocket: any;
    mockIo: any;
  } {
    const mockSocket = {
      emit: jest.fn(),
      disconnect: jest.fn(),
      data: { user: { userId: 'test-user' } },
      id: 'socket-123'
    };

    const mockIo = {
      to: jest.fn().mockReturnThis(),
      emit: jest.fn()
    };

    switch (scenario) {
      case 'disconnect':
        mockSocket.emit.mockImplementation(() => {
          throw new Error('Socket disconnected');
        });
        break;

      case 'slow':
        mockSocket.emit.mockImplementation(() => 
          new Promise(resolve => setTimeout(resolve, 5000))
        );
        break;

      case 'intermittent':
        let callCount = 0;
        mockSocket.emit.mockImplementation(() => {
          callCount++;
          if (callCount % 3 === 0) {
            throw new Error('Intermittent connection issue');
          }
          return Promise.resolve();
        });
        break;
    }

    return { mockSocket, mockIo };
  }

  /**
   * Create memory pressure simulation
   */
  createMemoryPressure(sizeInMB: number): Buffer[] {
    const buffers: Buffer[] = [];
    const bufferSize = 1024 * 1024; // 1MB chunks
    
    for (let i = 0; i < sizeInMB; i++) {
      buffers.push(Buffer.alloc(bufferSize, 'memory-pressure-test'));
    }

    return buffers;
  }

  /**
   * Simulate CPU intensive operations
   */
  simulateCPULoad(durationMs: number): Promise<void> {
    return new Promise((resolve) => {
      const startTime = Date.now();
      
      const intensiveTask = () => {
        const currentTime = Date.now();
        if (currentTime - startTime < durationMs) {
          // CPU intensive calculation
          let result = 0;
          for (let i = 0; i < 1000000; i++) {
            result += Math.sqrt(i);
          }
          setImmediate(intensiveTask);
        } else {
          resolve();
        }
      };

      intensiveTask();
    });
  }

  /**
   * Start a simulation
   */
  startSimulation(name: string, simulation: any): void {
    this.activeSimulations.set(name, simulation);
  }

  /**
   * Stop a simulation
   */
  stopSimulation(name: string): void {
    const simulation = this.activeSimulations.get(name);
    if (simulation && simulation.stop) {
      simulation.stop();
    }
    this.activeSimulations.delete(name);
  }

  /**
   * Stop all simulations
   */
  stopAllSimulations(): void {
    for (const [name] of this.activeSimulations) {
      this.stopSimulation(name);
    }
  }

  /**
   * Get default error configuration for error type
   */
  private getDefaultErrorConfig(errorType: AIErrorType): {
    message: string;
    userMessage: string;
    retryable: boolean;
    retryAfter?: number;
  } {
    switch (errorType) {
      case AIErrorType.RATE_LIMIT:
        return {
          message: 'Rate limit exceeded',
          userMessage: 'You have exceeded your rate limit. Please wait before trying again.',
          retryable: true,
          retryAfter: 60
        };

      case AIErrorType.CONTEXT_LIMIT:
        return {
          message: 'Context too large',
          userMessage: 'Your message is too long. Please try breaking it into smaller parts.',
          retryable: false
        };

      case AIErrorType.SERVICE_OVERLOAD:
        return {
          message: 'Service overloaded',
          userMessage: 'Our AI service is experiencing high demand. Please be patient and try again.',
          retryable: true,
          retryAfter: 30
        };

      case AIErrorType.TOOL_ITERATIONS:
        return {
          message: 'Max tool iterations exceeded',
          userMessage: 'Your request requires too many complex operations. Please try simplifying it.',
          retryable: false
        };

      case AIErrorType.NETWORK_ERROR:
        return {
          message: 'Network error',
          userMessage: 'Connection issue occurred. Please check your internet connection.',
          retryable: true
        };

      case AIErrorType.AUTHENTICATION:
        return {
          message: 'Authentication failed',
          userMessage: 'Authentication error. Please try logging in again.',
          retryable: false
        };

      default:
        return {
          message: 'Unknown error occurred',
          userMessage: 'An unexpected error occurred. Please try again.',
          retryable: true
        };
    }
  }
}

/**
 * Utility functions for common error simulation scenarios
 */
export const ErrorScenarios = {
  /**
   * Rate limiting scenarios
   */
  rateLimiting: {
    exceeded: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.RATE_LIMIT,
      errorCode: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
      retryAfter: 60
    }),

    nearLimit: () => ErrorSimulator.getInstance().createRateLimitStatus({
      allowed: true,
      remaining: { hour: 1, day: 10, month: 100, burst: 0 },
      tier: UserTier.FREE
    }),

    burstExceeded: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.RATE_LIMIT,
      errorCode: AIErrorCode.USER_RATE_LIMIT_EXCEEDED,
      retryAfter: 30
    })
  },

  /**
   * Service error scenarios
   */
  service: {
    overload: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.SERVICE_OVERLOAD,
      errorCode: AIErrorCode.SERVICE_OVERLOADED,
      retryAfter: 60
    }),

    unavailable: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.SERVICE_OVERLOAD,
      errorCode: AIErrorCode.SERVICE_UNAVAILABLE,
      retryAfter: 300
    }),

    timeout: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.NETWORK_ERROR,
      errorCode: AIErrorCode.CONNECTION_TIMEOUT
    })
  },

  /**
   * Context limit scenarios
   */
  context: {
    tooLarge: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.CONTEXT_LIMIT,
      errorCode: AIErrorCode.CONTEXT_TOO_LARGE
    }),

    tokenLimit: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.CONTEXT_LIMIT,
      errorCode: AIErrorCode.TOKEN_LIMIT_EXCEEDED
    })
  },

  /**
   * Network error scenarios
   */
  network: {
    connectionReset: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.NETWORK_ERROR,
      errorCode: AIErrorCode.NETWORK_UNREACHABLE
    }),

    timeout: () => ErrorSimulator.getInstance().createAIError({
      errorType: AIErrorType.NETWORK_ERROR,
      errorCode: AIErrorCode.CONNECTION_TIMEOUT
    })
  }
};

export default ErrorSimulator;