export enum AIErrorType {
  RATE_LIMIT = 'rate_limit',
  CONTEXT_LIMIT = 'context_limit',
  SERVICE_OVERLOAD = 'service_overload',
  TOOL_ITERATIONS = 'tool_iterations',
  NETWORK_ERROR = 'network',
  AUTHENTICATION = 'auth',
  UNKNOWN = 'unknown'
}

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
  NETWORK_UNREACHABLE = 'NETWORK_UNREACHABLE'
}

export interface AIError {
  type: AIErrorType;
  code: AIErrorCode;
  message: string;
  userMessage: string;
  retryable: boolean;
  retryAfter?: number;
  context?: Record<string, any>;
}

export interface WebSocketErrorEvent {
  type: 'ai_error';
  messageId: string;
  chatId: string;
  error: AIError;
  timestamp: Date;
}

export interface RateLimitWarningEvent {
  type: 'rate_limit_warning';
  remaining: number;
  resetTime: Date;
  userId?: string;
}

export interface ErrorRecoveryEvent {
  type: 'error_recovery';
  messageId: string;
  status: 'retry_scheduled' | 'retry_acknowledged' | 'retry_rejected';
  reason?: string;
  suggestion?: string;
}