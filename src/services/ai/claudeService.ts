/**
 * @file claudeService.ts
 * Enterprise-grade Claude 4 integration service with fine-grained tool streaming,
 * interleaved thinking capabilities, and parallel tool use support
 * Compatible with Claude Sonnet 4, Opus 4, and Opus 4.1
 */

import Anthropic from '@anthropic-ai/sdk';
import logger from '../../lib/logger';
import { ClaudeToolCall, ClaudeResponse, StreamingOptions } from './types';
import { LIORA_SYSTEM_PROMPT } from './prompts/systemPrompt';
import { Message as MessageModel } from '../../models/message.model';
import { v4 as uuidv4 } from 'uuid';
import { Agent as HttpAgent } from 'http';
import { Agent as HttpsAgent } from 'https';
import { aiErrorHandler, AIError, AIErrorType, AIErrorCode } from './aiErrorHandler';
import { aiRateLimiter, RateLimitError } from './aiRateLimiter';
import { circuitBreakerManager, CIRCUIT_BREAKER_CONFIGS } from '../circuitBreaker';
import { promptCacheManager } from './claude/promptCacheManager';
import { estimateMessagesTokens, trimConversation } from './claude/tokenEstimator';

// Global noop utility for default callbacks
const NOOP = () => { /* intentional noop */ };
import { decideModel } from './claude/modelRouter';
import { aiMetricsCollector } from './aiMetricsCollector';

/**
 * Error recovery system interfaces and types
 */
interface ErrorRecoveryOptions {
	enableGracefulDegradation: boolean;
	enableFallbackMechanisms: boolean;
	maxDegradationSteps: number;
	fallbackTimeout: number;
}

interface RecoveryAction {
	type: 'reduce_complexity' | 'fallback_mode' | 'simplified_response' | 'retry_with_changes';
	description: string;
	parameters: Record<string, any>;
}

interface ErrorRecoveryResult {
	canRecover: boolean;
	recoveryActions: RecoveryAction[];
	userMessage: string;
	fallbackResponse?: string;
	degradedParams?: any;
}

/**
 * Comprehensive error recovery system for handling various failure scenarios
 */
class ErrorRecoverySystem {
	private recoveryOptions: ErrorRecoveryOptions;
	private degradationHistory = new Map<string, number>();
	private fallbackResponses = new Map<string, string>();

	constructor(options: Partial<ErrorRecoveryOptions> = {}) {
		this.recoveryOptions = {
			enableGracefulDegradation: true,
			enableFallbackMechanisms: true,
			maxDegradationSteps: 3,
			fallbackTimeout: 30000,
			...options
		};

		this.initializeFallbackResponses();
	}

	/**
	 * Initialize predefined fallback responses for different error scenarios
	 */
	private initializeFallbackResponses(): void {
		this.fallbackResponses.set('timeout', 
			"I apologize, but I'm experiencing some technical difficulties that are causing delays in processing your request. " +
			"This might be due to high system load or network connectivity issues. Please try rephrasing your question in a simpler way, " +
			"or try again in a few moments."
		);

		this.fallbackResponses.set('connection', 
			"I'm having trouble maintaining a stable connection right now. This could be due to network issues or high server load. " +
			"Please try your request again, and if the problem persists, consider breaking down complex questions into smaller parts."
		);

		this.fallbackResponses.set('rate_limit', 
			"I'm currently experiencing high demand and need to slow down my responses. Please wait a moment before sending your next request. " +
			"This helps ensure stable service for all users."
		);

		this.fallbackResponses.set('server_error', 
			"I'm experiencing some internal technical issues right now. The service should recover shortly. " +
			"If you need immediate assistance, please try rephrasing your question more simply or try again in a few minutes."
		);

		this.fallbackResponses.set('resource_exhaustion', 
			"I'm currently handling a high volume of requests and need to process yours in a simplified manner. " +
			"For complex analysis, please try again later when system resources are more available."
		);

		this.fallbackResponses.set('generic', 
			"I encountered an unexpected issue while processing your request. Please try again, and if the problem continues, " +
			"consider simplifying your question or breaking it into smaller parts."
		);
	}

	/**
	 * Analyze error and determine recovery strategy
	 */
	public analyzeErrorForRecovery(
		error: any, 
		requestId: string, 
		context: {
			enableExtendedThinking?: boolean;
			thinkingBudget?: number;
			hasTools?: boolean;
			retryAttempt?: number;
			originalParams?: any;
		}
	): ErrorRecoveryResult {
 		const errorType = this.classifyError(error);
 		const degradationLevel = this.degradationHistory.get(requestId) || 0;
 		logger.info(`[${requestId}] Analyzing error for recovery: ${errorType}, degradation level: ${degradationLevel}`);

		// Determine if recovery is possible
		const canRecover = this.canAttemptRecovery(errorType, degradationLevel, context.retryAttempt || 0);
		
		if (!canRecover) {
			return {
				canRecover: false,
				recoveryActions: [],
				userMessage: this.getUserFriendlyErrorMessage(errorType, error),
				fallbackResponse: this.fallbackResponses.get(errorType) || this.fallbackResponses.get('generic')
			};
		}

		// Generate recovery actions
		const recoveryActions = this.generateRecoveryActions(errorType, degradationLevel, context);
		const userMessage = this.getUserFriendlyErrorMessage(errorType, error, true);
		const degradedParams = this.createDegradedParameters(context.originalParams, recoveryActions);

		// Update degradation history
		this.degradationHistory.set(requestId, degradationLevel + 1);

		return {
			canRecover: true,
			recoveryActions,
			userMessage,
			degradedParams
		};
	}

	/**
	 * Classify error type for recovery purposes
	 */
	private classifyError(error: any): string {
		if (error?.status === 499 || error?.code === 'ECONNRESET') return 'connection';
		if (error?.status === 429) return 'rate_limit';
		if (error?.status >= 500) return 'server_error';
		if (error?.message?.includes('timeout')) return 'timeout';
		if (error?.message?.includes('resource') || error?.message?.includes('memory')) return 'resource_exhaustion';
		return 'generic';
	}

	/**
	 * Determine if recovery should be attempted
	 */
	private canAttemptRecovery(errorType: string, degradationLevel: number, retryAttempt: number): boolean {
		// Don't attempt recovery if we've exceeded degradation limits
		if (degradationLevel >= this.recoveryOptions.maxDegradationSteps) {
			return false;
		}

		// Don't attempt recovery for certain error types after multiple retries
		if (errorType === 'rate_limit' && retryAttempt > 2) {
			return false;
		}

		// Always attempt recovery for connection and timeout issues (they're often transient)
		if (['connection', 'timeout'].includes(errorType)) {
			return true;
		}

		// Attempt recovery for server errors and resource issues with limits
		if (['server_error', 'resource_exhaustion'].includes(errorType) && retryAttempt < 3) {
			return true;
		}

		// Generic errors get one recovery attempt
		return retryAttempt < 1;
	}

	/**
	 * Generate specific recovery actions based on error type and context
	 */
	private generateRecoveryActions(
		errorType: string, 
		degradationLevel: number, 
		context: any
	): RecoveryAction[] {
		const actions: RecoveryAction[] = [];

		switch (errorType) {
			case 'timeout':
				actions.push({
					type: 'reduce_complexity',
					description: 'Reduce thinking budget and timeout to prevent future timeouts',
					parameters: {
						thinkingBudgetReduction: 0.5,
						timeoutReduction: 0.7,
						disableExtendedThinking: degradationLevel > 1
					}
				});
				break;

			case 'connection':
				actions.push({
					type: 'retry_with_changes',
					description: 'Retry with connection-optimized parameters',
					parameters: {
						reduceRequestSize: true,
						simplifyTools: true,
						shorterTimeout: true
					}
				});
				break;

			case 'resource_exhaustion':
				actions.push({
					type: 'reduce_complexity',
					description: 'Significantly reduce resource usage',
					parameters: {
						thinkingBudgetReduction: 0.3,
						disableExtendedThinking: true,
						limitTools: true,
						maxTokensReduction: 0.6
					}
				});
				break;

			case 'server_error':
				actions.push({
					type: 'fallback_mode',
					description: 'Use simplified processing mode',
					parameters: {
						disableAdvancedFeatures: true,
						useBasicMode: true,
						reduceComplexity: true
					}
				});
				break;

			case 'rate_limit':
				actions.push({
					type: 'retry_with_changes',
					description: 'Implement aggressive rate limiting compliance',
					parameters: {
						extendedDelay: true,
						reduceRequestFrequency: true,
						simplifyRequest: true
					}
				});
				break;

			default:
				actions.push({
					type: 'simplified_response',
					description: 'Provide simplified response with reduced features',
					parameters: {
						basicMode: true,
						reducedFeatures: true
					}
				});
		}

		return actions;
	}

	/**
	 * Create degraded parameters based on recovery actions
	 */
	private createDegradedParameters(originalParams: any, recoveryActions: RecoveryAction[]): any {
		if (!originalParams) return null;

		const degradedParams = { ...originalParams };

		for (const action of recoveryActions) {
			switch (action.type) {
				case 'reduce_complexity':
					if (action.parameters.thinkingBudgetReduction && degradedParams.thinking) {
						degradedParams.thinking.budget_tokens = Math.floor(
							degradedParams.thinking.budget_tokens * action.parameters.thinkingBudgetReduction
						);
					}
					if (action.parameters.disableExtendedThinking) {
						delete degradedParams.thinking;
					}
					if (action.parameters.maxTokensReduction) {
						degradedParams.max_tokens = Math.floor(
							degradedParams.max_tokens * action.parameters.maxTokensReduction
						);
					}
					if (action.parameters.limitTools && degradedParams.tools) {
						// Keep only essential tools
						degradedParams.tools = degradedParams.tools.slice(0, 2);
					}
					break;

				case 'fallback_mode':
					if (action.parameters.disableAdvancedFeatures) {
						delete degradedParams.thinking;
						delete degradedParams.tools;
					}
					if (action.parameters.useBasicMode) {
						degradedParams.temperature = 0.3; // More deterministic
						degradedParams.max_tokens = Math.min(degradedParams.max_tokens, 4000);
					}
					break;

				case 'retry_with_changes':
					if (action.parameters.reduceRequestSize) {
						// Truncate messages if too long
						if (degradedParams.messages && degradedParams.messages.length > 5) {
							degradedParams.messages = degradedParams.messages.slice(-3); // Keep last 3 messages
						}
					}
					if (action.parameters.simplifyTools && degradedParams.tools) {
						degradedParams.tools = degradedParams.tools.slice(0, 1); // Keep only first tool
					}
					break;
			}
		}

		return degradedParams;
	}

	/**
	 * Generate user-friendly error messages
	 */
	private getUserFriendlyErrorMessage(errorType: string, error: any, isRecovering: boolean = false): string {
		const baseMessages: Record<string, string> = {
			timeout: isRecovering 
				? "I'm adjusting my processing approach to handle your request more efficiently."
				: "Your request is taking longer than expected to process.",
			connection: isRecovering
				? "I'm optimizing the connection and will retry your request with improved settings."
				: "I'm experiencing connection difficulties that are affecting response delivery.",
			rate_limit: isRecovering
				? "I'm managing the request load and will process your query with appropriate pacing."
				: "I'm currently handling high demand and need to pace my responses.",
			server_error: isRecovering
				? "I'm switching to a more stable processing mode to handle your request."
				: "I'm experiencing some internal technical issues.",
			resource_exhaustion: isRecovering
				? "I'm optimizing resource usage to provide you with the best possible response."
				: "I'm currently managing high system load and need to optimize processing.",
			generic: isRecovering
				? "I'm adjusting my approach to better handle your request."
				: "I encountered an unexpected issue while processing your request."
		};

		return baseMessages[errorType] || baseMessages.generic;
	}

	/**
	 * Clean up degradation history for completed requests
	 */
	public cleanupRequest(requestId: string): void {
		this.degradationHistory.delete(requestId);
	}

	/**
	 * Get current degradation level for a request
	 */
	public getDegradationLevel(requestId: string): number {
		return this.degradationHistory.get(requestId) || 0;
	}
}

/**
 * Connection pool configuration and monitoring interfaces
 */
interface ConnectionPoolConfig {
	maxSockets: number;
	maxFreeSockets: number;
	timeout: number;
	keepAlive: boolean;
	keepAliveMsecs: number;
	maxCachedSessions: number;
	scheduling: 'lifo' | 'fifo';
}

interface ConnectionPoolStats {
	totalConnections: number;
	activeConnections: number;
	freeConnections: number;
	pendingRequests: number;
	createdConnections: number;
	destroyedConnections: number;
	reuseCount: number;
	averageConnectionAge: number;
	lastResetTime: number;
}

interface ConnectionPoolMonitor {
	stats: ConnectionPoolStats;
	healthStatus: 'healthy' | 'degraded' | 'critical';
	lastHealthCheck: number;
	alerts: string[];
}

/**
 * Enhanced connection pool manager for Anthropic API connections
 */
class ConnectionPoolManager {
	private httpAgent!: HttpAgent;
	private httpsAgent!: HttpsAgent;
	private config: ConnectionPoolConfig;
	private monitor!: ConnectionPoolMonitor;
	private monitoringInterval: NodeJS.Timeout | null = null;
	private connectionMetrics = new Map<string, { created: number; requests: number }>();

	constructor(config: Partial<ConnectionPoolConfig> = {}) {
		this.config = {
			maxSockets: parseInt(process.env.ANTHROPIC_MAX_SOCKETS || '50'),
			maxFreeSockets: parseInt(process.env.ANTHROPIC_MAX_FREE_SOCKETS || '10'),
			timeout: parseInt(process.env.ANTHROPIC_SOCKET_TIMEOUT || '60000'),
			keepAlive: process.env.ANTHROPIC_KEEP_ALIVE !== 'false',
			keepAliveMsecs: parseInt(process.env.ANTHROPIC_KEEP_ALIVE_MSECS || '30000'),
			maxCachedSessions: parseInt(process.env.ANTHROPIC_MAX_CACHED_SESSIONS || '100'),
			scheduling: (process.env.ANTHROPIC_SCHEDULING as 'lifo' | 'fifo') || 'lifo',
			...config
		};

		this.initializeAgents();
		this.initializeMonitoring();
		this.startMonitoring();

		logger.info(`ConnectionPoolManager initialized with config: ${JSON.stringify(this.config)}`);
	}

	/**
	 * Initialize HTTP and HTTPS agents with optimized connection pooling
	 */
	private initializeAgents(): void {
		// HTTP Agent configuration
		this.httpAgent = new HttpAgent({
			maxSockets: this.config.maxSockets,
			maxFreeSockets: this.config.maxFreeSockets,
			timeout: this.config.timeout,
			keepAlive: this.config.keepAlive,
			keepAliveMsecs: this.config.keepAliveMsecs,
			scheduling: this.config.scheduling
		});

		// HTTPS Agent configuration with additional TLS optimizations
		this.httpsAgent = new HttpsAgent({
			maxSockets: this.config.maxSockets,
			maxFreeSockets: this.config.maxFreeSockets,
			timeout: this.config.timeout,
			keepAlive: this.config.keepAlive,
			keepAliveMsecs: this.config.keepAliveMsecs,
			maxCachedSessions: this.config.maxCachedSessions,
			scheduling: this.config.scheduling,
			// TLS optimizations
			secureProtocol: 'TLSv1_2_method',
			ciphers: 'ECDHE+AESGCM:ECDHE+CHACHA20:DHE+AESGCM:DHE+CHACHA20:!aNULL:!MD5:!DSS',
			honorCipherOrder: true
		});

		// Add event listeners for connection monitoring
		this.setupAgentEventListeners();
	}

	/**
	 * Setup event listeners for connection pool monitoring
	 */
	private setupAgentEventListeners(): void {
		// Monitor HTTP agent events
		this.httpAgent.on('free', (socket, options) => {
			this.updateConnectionMetrics('http_free', options);
		});

		// Monitor HTTPS agent events
		this.httpsAgent.on('free', (socket, options) => {
			this.updateConnectionMetrics('https_free', options);
		});

		// Note: Direct socket tracking is complex with Node.js HTTP agents
		// We'll rely on the 'free' events and periodic monitoring for connection tracking
		// This approach is more reliable and doesn't require overriding internal methods
	}

	/**
	 * Update connection metrics based on agent events
	 */
	private updateConnectionMetrics(event: string, options: any): void {
		const socketId = `${options.host}:${options.port}`;
		const metrics = this.connectionMetrics.get(socketId);
		
		if (metrics) {
			metrics.requests++;
			this.monitor.stats.reuseCount++;
		}

		// Update pool statistics
		this.updatePoolStats();
	}

	/**
	 * Initialize monitoring structure
	 */
	private initializeMonitoring(): void {
		this.monitor = {
			stats: {
				totalConnections: 0,
				activeConnections: 0,
				freeConnections: 0,
				pendingRequests: 0,
				createdConnections: 0,
				destroyedConnections: 0,
				reuseCount: 0,
				averageConnectionAge: 0,
				lastResetTime: Date.now()
			},
			healthStatus: 'healthy',
			lastHealthCheck: Date.now(),
			alerts: []
		};
	}

	/**
	 * Start periodic monitoring of connection pool health
	 */
	private startMonitoring(): void {
		this.monitoringInterval = setInterval(() => {
			this.performHealthCheck();
			this.updatePoolStats();
			this.cleanupStaleAlerts();
		}, 30000); // Check every 30 seconds
	}

	/**
	 * Update pool statistics from agent data
	 */
	private updatePoolStats(): void {
		// Get current socket counts from agents
		const httpSockets = this.getAgentSocketCount(this.httpAgent);
		const httpsSockets = this.getAgentSocketCount(this.httpsAgent);

		this.monitor.stats.totalConnections = httpSockets.total + httpsSockets.total;
		this.monitor.stats.activeConnections = httpSockets.active + httpsSockets.active;
		this.monitor.stats.freeConnections = httpSockets.free + httpsSockets.free;

		// Calculate average connection age
		const now = Date.now();
		let totalAge = 0;
		let connectionCount = 0;

		for (const metrics of this.connectionMetrics.values()) {
			totalAge += now - metrics.created;
			connectionCount++;
		}

		this.monitor.stats.averageConnectionAge = connectionCount > 0 ? totalAge / connectionCount : 0;
	}

	/**
	 * Get socket count information from an agent
	 */
	private getAgentSocketCount(agent: HttpAgent | HttpsAgent): { total: number; active: number; free: number } {
		const sockets = (agent as any).sockets || {};
		const freeSockets = (agent as any).freeSockets || {};
		
		let total = 0;
		let active = 0;
		let free = 0;

		// Count active sockets
		for (const socketList of Object.values(sockets)) {
			if (Array.isArray(socketList)) {
				active += socketList.length;
				total += socketList.length;
			}
		}

		// Count free sockets
		for (const socketList of Object.values(freeSockets)) {
			if (Array.isArray(socketList)) {
				free += socketList.length;
				total += socketList.length;
			}
		}

		return { total, active, free };
	}

	/**
	 * Perform health check on connection pool
	 */
	private performHealthCheck(): void {
		const stats = this.monitor.stats;
		const config = this.config;
		
		// Clear previous alerts
		this.monitor.alerts = [];

		// Check for high connection usage
		if (stats.activeConnections > config.maxSockets * 0.8) {
			this.monitor.alerts.push(`High connection usage: ${stats.activeConnections}/${config.maxSockets}`);
		}

		// Check for connection leaks
		if (stats.createdConnections - stats.destroyedConnections > config.maxSockets * 2) {
			this.monitor.alerts.push(`Potential connection leak detected`);
		}

		// Check for low reuse rate
		const reuseRate = stats.reuseCount / Math.max(stats.createdConnections, 1);
		if (reuseRate < 0.5 && stats.createdConnections > 10) {
			this.monitor.alerts.push(`Low connection reuse rate: ${(reuseRate * 100).toFixed(1)}%`);
		}

		// Check for old connections
		if (stats.averageConnectionAge > 300000) { // 5 minutes
			this.monitor.alerts.push(`Connections aging: average ${Math.round(stats.averageConnectionAge / 1000)}s`);
		}

		// Determine health status
		if (this.monitor.alerts.length === 0) {
			this.monitor.healthStatus = 'healthy';
		} else if (this.monitor.alerts.length <= 2) {
			this.monitor.healthStatus = 'degraded';
		} else {
			this.monitor.healthStatus = 'critical';
		}

		this.monitor.lastHealthCheck = Date.now();

		// Log health status if not healthy
		if (this.monitor.healthStatus !== 'healthy') {
			logger.warn(`Connection pool health: ${this.monitor.healthStatus}, alerts: ${this.monitor.alerts.join(', ')}`);
		}
	}

	/**
	 * Clean up old alerts to prevent memory buildup
	 */
	private cleanupStaleAlerts(): void {
		// Keep only recent alerts (last 10)
		if (this.monitor.alerts.length > 10) {
			this.monitor.alerts = this.monitor.alerts.slice(-10);
		}
	}

	/**
	 * Get HTTP agent for requests
	 */
	public getHttpAgent(): HttpAgent {
		return this.httpAgent;
	}

	/**
	 * Get HTTPS agent for requests
	 */
	public getHttpsAgent(): HttpsAgent {
		return this.httpsAgent;
	}

	/**
	 * Get current connection pool statistics
	 */
	public getStats(): ConnectionPoolStats {
		this.updatePoolStats();
		return { ...this.monitor.stats };
	}

	/**
	 * Get connection pool health status
	 */
	public getHealthStatus(): ConnectionPoolMonitor {
		return { ...this.monitor };
	}

	/**
	 * Reset connection pool statistics
	 */
	public resetStats(): void {
		this.monitor.stats = {
			...this.monitor.stats,
			createdConnections: 0,
			destroyedConnections: 0,
			reuseCount: 0,
			lastResetTime: Date.now()
		};
		logger.info('Connection pool statistics reset');
	}

	/**
	 * Optimize connection pool based on current usage patterns
	 */
	public optimizePool(): void {
		const stats = this.monitor.stats;
		const currentConfig = this.config;

		// Adjust maxSockets based on usage
		if (stats.activeConnections > currentConfig.maxSockets * 0.9) {
			const newMaxSockets = Math.min(currentConfig.maxSockets * 1.2, 100);
			logger.info(`Increasing maxSockets from ${currentConfig.maxSockets} to ${newMaxSockets}`);
			this.config.maxSockets = newMaxSockets;
			this.httpsAgent.maxSockets = newMaxSockets;
			this.httpAgent.maxSockets = newMaxSockets;
		}

		// Adjust keepAlive settings based on reuse rate
		const reuseRate = stats.reuseCount / Math.max(stats.createdConnections, 1);
		if (reuseRate < 0.3 && this.config.keepAlive) {
			logger.info('Low reuse rate detected, adjusting keepAlive settings');
			this.config.keepAliveMsecs = Math.min(this.config.keepAliveMsecs * 1.5, 60000);
		}
	}

	/**
	 * Cleanup and destroy connection pool
	 */
	public destroy(): void {
		if (this.monitoringInterval) {
			clearInterval(this.monitoringInterval);
			this.monitoringInterval = null;
		}

		// Destroy agents
		this.httpAgent.destroy();
		this.httpsAgent.destroy();

		// Clear metrics
		this.connectionMetrics.clear();

		logger.info('ConnectionPoolManager destroyed');
	}
}

/**
 * Safely stringify objects for logging with size limits
 */
function safeJsonStringify(obj: any, maxLength = 2000): string {
	try {
		const stringified = JSON.stringify(obj, null, 2);
		if (stringified.length <= maxLength) {
			return stringified;
		}
		return (
			stringified.substring(0, maxLength) +
			`... [truncated, total length: ${stringified.length}]`
		);
	} catch (error) {
		return `[Error stringifying object: ${error}]`;
	}
}

/**
 * ClaudeService provides an optimized interface to the Anthropic Claude API
 * with enterprise-grade support for extended thinking, stream processing, and parallel tool calls.
 */
export class ClaudeService {
	private anthropic: Anthropic;
	private model: string;
	// Cache last tool schema hash per conversation (thread) to enable stubbing
	private static lastToolSchemaHashPerThread = new Map<string, string>();
	private simpleModel?: string; // model routing target
	private maxTokens: number;
	private maxRetries: number;
	private initialRetryDelay: number;
	private streamTimeout: number;
	private maxRetryDelay: number;
	private connectionRetryMultiplier: number;
	private circuitBreakerFailureCount: number = 0;
	private circuitBreakerLastFailureTime: number = 0;
	private circuitBreakerThreshold: number = 5;
	private circuitBreakerResetTime: number = 60000; // 1 minute
	private circuitBreaker;
	private contentBlocksMap = new Map<string, any>();
	private toolCallsMap = new Map<string, any>(); // Map to track all tool calls in the current request
	private latestThinkingSignature?: string;

	// Stop message functionality for Claude 4
	private activeStreams = new Map<string, {
		controller: AbortController;
		claudeMessageId?: string;
		startTime: number;
		requestId: string;
		lastActivity: number;
	}>();

	// Resource cleanup and memory management
	private cleanupInterval: NodeJS.Timeout | null = null;
	private readonly STALE_STREAM_TIMEOUT = 15 * 60 * 1000; // 15 minutes
	private readonly CLEANUP_INTERVAL = 5 * 60 * 1000; // 5 minutes
	private readonly MAX_ACTIVE_STREAMS = 100; // Prevent memory exhaustion

	// Pattern library for complex query detection to determine when to use extended thinking
	private complexQueryPatterns = {
		financial: [
			/roi|return on investment|cash flow|cap rate|yield|internal rate of return|irr|cash on cash|appreciation/i,
			/profit|loss|income|expense|revenue|cost|budget|finance|investment|investor/i,
		],
		market: [
			/market trend|forecast|prediction|projected growth|historical performance|comparison|analyze the market/i,
			/property values|price trends|market conditions|housing market|inventory level/i,
			/days on market|months of inventory|absorption rate|seller's market|buyer's market/i,
		],
		analysis: [
			/compare|evaluation|assess|analyze|calculate|estimate|quantify|determine|measure|evaluate/i,
			/should I|would it be|better option|best choice|optimal|maximize|strategic|decision/i,
		],
		investment: [
			/scenario|what if|investment strategy|portfolio|diversification|leverage|passive income/i,
			/rental property|cash flow|equity|flip|rehab|buy and hold|landlord|tenant|airbnb/i,
		],
		mathematical: [
			/calculate|compute|ratio|percentage|formula|equation|projection|trend|estimate|quantify/i,
			/forecast|statistical|regression|correlation|variance|deviation|probability|average|median/i,
		],
		complex: [
			/complex|multifaceted|nuanced|intricate|sophisticated|elaborate|comprehensive|thorough/i,
			/detailed analysis|in-depth|exhaustive|multi-step|strategic|long-term|planning/i,
		],
	};

	// Error recovery system properties
	private errorRecoverySystem: ErrorRecoverySystem;

	// Connection pool manager
	private connectionPoolManager: ConnectionPoolManager;

	// Enhanced error handling and rate limiting
	private toolIterationCounts = new Map<string, number>(); // Track tool iterations per request
	private readonly MAX_TOOL_ITERATIONS = 10; // Maximum tool iterations per request

	/**
	 * Creates a new ClaudeService instance with optimized configuration.
	 */
	constructor() {
		try {
			// Initialize Anthropic client with validation
			const apiKey = process.env.ANTHROPIC_API_KEY;
			if (!apiKey) {
				throw new Error(
					'ANTHROPIC_API_KEY environment variable is required',
				);
			}

			// Initialize connection pool manager
			this.connectionPoolManager = new ConnectionPoolManager();

			// Initialize circuit breaker for Claude API
			this.circuitBreaker = circuitBreakerManager.getBreaker('CLAUDE_API', CIRCUIT_BREAKER_CONFIGS.CLAUDE_API);

			// Initialize Anthropic client with optimized HTTP agent
			this.anthropic = new Anthropic({ 
				apiKey,
				httpAgent: this.connectionPoolManager.getHttpsAgent()
			});

			// Configuration with production-ready defaults
			this.model = process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514'; // Updated model name
			this.simpleModel = process.env.CLAUDE_SIMPLE_MODEL; // optional lightweight model for routing
			this.maxTokens = this.parseEnvInt('CLAUDE_MAX_TOKENS', 64000); // Increased max tokens
			this.maxRetries = this.parseEnvInt('MAX_RETRIES', 3);
			this.initialRetryDelay = this.parseEnvInt(
				'INITIAL_RETRY_DELAY',
				1000,
			);
			this.maxRetryDelay = this.parseEnvInt('MAX_RETRY_DELAY', 30000); // 30 seconds max
			this.connectionRetryMultiplier = this.parseEnvInt('CONNECTION_RETRY_MULTIPLIER', 2);
			this.streamTimeout = this.parseEnvInt('STREAM_TIMEOUT', 600000); // 10 minutes default

			// Initialize error recovery system
			this.errorRecoverySystem = new ErrorRecoverySystem({
				enableGracefulDegradation: true,
				enableFallbackMechanisms: true,
				maxDegradationSteps: 3,
				fallbackTimeout: 30000
			});

			// Initialize resource cleanup system
			this.initializeResourceCleanup();

			logger.info(
				`ClaudeService initialized with model: ${this.model}, max tokens: ${this.maxTokens}`,
			);
		} catch (error) {
			logger.error('Error initializing ClaudeService:', error);
			throw new Error(
				'Failed to initialize Claude service: API key missing or invalid',
			);
		}
	}

	getLatestThinkingSignature(): string | undefined {
		return this.latestThinkingSignature;
	}

	/**
	 * Check rate limits before making Claude API calls
	 * Requirement 1.1, 1.2: Rate limiting checks before AI operations
	 */
	private async checkRateLimits(userId: string, userRole?: string, requestId?: string): Promise<void> {
		try {
			const rateLimitStatus = await aiRateLimiter.checkRateLimit(userId, userRole);
			
			if (!rateLimitStatus.allowed) {
				const retryAfter = this.calculateRetryAfter(rateLimitStatus.resetTime);
				const aiError = aiErrorHandler.classifyError(
					new RateLimitError('Rate limit exceeded', rateLimitStatus, retryAfter),
					{
						requestId,
						userId,
						operation: 'claude_api_call',
						attemptCount: 1
					}
				);

				// Handle the error through our error handler
				await aiErrorHandler.handleError(aiError, {
					requestId,
					userId,
					operation: 'claude_api_call',
					attemptCount: 1
				});

				throw new RateLimitError('Rate limit exceeded', rateLimitStatus, retryAfter);
			}

			logger.debug(`[${requestId}] Rate limit check passed for user ${userId}`, {
				remaining: rateLimitStatus.remaining,
				tier: rateLimitStatus.tier
			});
		} catch (error) {
			if (error instanceof RateLimitError) {
				throw error;
			}
			
			// Log rate limit check failure but don't block the request
			logger.warn(`[${requestId}] Rate limit check failed for user ${userId}:`, error);
		}
	}

	/**
	 * Track and enforce tool iteration limits
	 * Requirement 2.4: Tool iteration tracking and limit enforcement
	 */
	private checkToolIterationLimit(requestId: string, toolName?: string): void {
		const currentCount = this.toolIterationCounts.get(requestId) || 0;
		
		if (currentCount >= this.MAX_TOOL_ITERATIONS) {
			const aiError = aiErrorHandler.classifyError(
				new Error(`Maximum tool iterations exceeded: ${currentCount}/${this.MAX_TOOL_ITERATIONS}`),
				{
					requestId,
					operation: 'tool_iteration_check',
					additionalData: { 
						currentCount, 
						maxIterations: this.MAX_TOOL_ITERATIONS,
						toolName 
					}
				}
			);

			logger.warn(`[${requestId}] Tool iteration limit exceeded`, {
				currentCount,
				maxIterations: this.MAX_TOOL_ITERATIONS,
				toolName
			});

			throw new Error(aiError.userMessage);
		}
	}

	/**
	 * Increment tool iteration count
	 */
	private incrementToolIteration(requestId: string, toolName?: string): void {
		const currentCount = this.toolIterationCounts.get(requestId) || 0;
		const newCount = currentCount + 1;
		this.toolIterationCounts.set(requestId, newCount);

		logger.debug(`[${requestId}] Tool iteration incremented`, {
			toolName,
			count: newCount,
			maxIterations: this.MAX_TOOL_ITERATIONS
		});
	}

	/**
	 * Clean up tool iteration tracking for completed requests
	 */
	private cleanupToolIterations(requestId: string): void {
		this.toolIterationCounts.delete(requestId);
	}

	/**
	 * Enhanced error handling with AI Error Handler integration
	 * Requirements 2.1, 2.2, 2.3, 4.1: Comprehensive error classification and handling
	 */
	private async handleEnhancedError(
		error: any, 
		requestId: string, 
		context: {
			userId?: string;
			operation?: string;
			attemptCount?: number;
			originalParams?: any;
		}
	): Promise<AIError> {
		// Classify the error using AI Error Handler
		const aiError = aiErrorHandler.classifyError(error, {
			requestId,
			userId: context.userId,
			operation: context.operation || 'claude_api_call',
			attemptCount: context.attemptCount || 1,
			originalError: error,
			additionalData: context.originalParams
		});

		// Handle the error (logging, metrics, etc.)
		await aiErrorHandler.handleError(aiError, {
			requestId,
			userId: context.userId,
			operation: context.operation || 'claude_api_call',
			attemptCount: context.attemptCount || 1,
			originalError: error,
			additionalData: context.originalParams
		});

		return aiError;
	}

	/**
	 * Calculate retry after time from reset time
	 */
	private calculateRetryAfter(resetTime: { hour: Date; day: Date; month: Date; burst: Date }): number {
		const now = new Date();
		const nextReset = Math.min(
			resetTime.burst.getTime(),
			resetTime.hour.getTime(),
			resetTime.day.getTime()
		);
		return Math.ceil((nextReset - now.getTime()) / 1000); // Return seconds
	}

	/**
	 * Initialize resource cleanup system with periodic monitoring
	 */
	private initializeResourceCleanup(): void {
		// Start periodic cleanup of stale streams
		this.cleanupInterval = setInterval(() => {
			this.performResourceCleanup();
		}, this.CLEANUP_INTERVAL);

		logger.info(`Resource cleanup system initialized with ${this.CLEANUP_INTERVAL}ms interval`);
	}

	/**
	 * Perform comprehensive resource cleanup
	 */
	private performResourceCleanup(): void {
		const now = Date.now();
		const initialStreamCount = this.activeStreams.size;
		let cleanedStreams = 0;
		let staleStreams = 0;
		let erroredCleanups = 0;

		// Check memory usage and log warning if high
		this.checkMemoryUsage();

		// Clean up stale streams
		for (const [requestId, streamData] of this.activeStreams.entries()) {
			const streamAge = now - streamData.startTime;
			const timeSinceActivity = now - (streamData.lastActivity || streamData.startTime);

			// Mark as stale if older than timeout or no recent activity
			if (streamAge > this.STALE_STREAM_TIMEOUT || timeSinceActivity > this.STALE_STREAM_TIMEOUT) {
				staleStreams++;
				try {
					logger.warn(`[${requestId}] Cleaning up stale stream (age: ${streamAge}ms, inactive: ${timeSinceActivity}ms)`);
					
					// Abort the controller if not already aborted
					if (streamData.controller && !streamData.controller.signal.aborted) {
						streamData.controller.abort();
					}
					
					// Remove from tracking
					this.activeStreams.delete(requestId);
					cleanedStreams++;
				} catch (error: any) {
					erroredCleanups++;
					logger.error(`[${requestId}] Error during stale stream cleanup: ${error?.message || error}`);
				}
			}
		}

		// Enforce maximum stream limit
		if (this.activeStreams.size > this.MAX_ACTIVE_STREAMS) {
			const excessStreams = this.activeStreams.size - this.MAX_ACTIVE_STREAMS;
			logger.warn(`Active streams (${this.activeStreams.size}) exceed limit (${this.MAX_ACTIVE_STREAMS}), cleaning up ${excessStreams} oldest streams`);
			
			// Sort by start time and clean up oldest
			const sortedStreams = Array.from(this.activeStreams.entries())
				.sort(([, a], [, b]) => a.startTime - b.startTime)
				.slice(0, excessStreams);

			for (const [requestId, streamData] of sortedStreams) {
				try {
					if (streamData.controller && !streamData.controller.signal.aborted) {
						streamData.controller.abort();
					}
					this.activeStreams.delete(requestId);
					cleanedStreams++;
				} catch (error: any) {
					erroredCleanups++;
					logger.error(`[${requestId}] Error during excess stream cleanup: ${error?.message || error}`);
				}
			}
		}

		// Log cleanup summary if any action was taken
		if (cleanedStreams > 0 || staleStreams > 0) {
			logger.info(`Resource cleanup completed: ${cleanedStreams} streams cleaned, ${staleStreams} stale streams found, ${erroredCleanups} errors, ${this.activeStreams.size} active streams remaining`);
		}
	}

	/**
	 * Check memory usage and log warnings if high
	 */
	private checkMemoryUsage(): void {
		try {
			if (typeof process !== 'undefined' && process.memoryUsage) {
				const memUsage = process.memoryUsage();
				const heapUsedMB = memUsage.heapUsed / 1024 / 1024;
				const heapTotalMB = memUsage.heapTotal / 1024 / 1024;
				const externalMB = memUsage.external / 1024 / 1024;

				// Log warning if heap usage is high
				if (heapUsedMB > 512) { // 512MB threshold
					logger.warn(`High memory usage detected: heap ${heapUsedMB.toFixed(2)}MB/${heapTotalMB.toFixed(2)}MB, external ${externalMB.toFixed(2)}MB, active streams: ${this.activeStreams.size}`);
				}

				// Log stream tracking memory usage
				const streamTrackingMemory = this.activeStreams.size * 200; // Rough estimate: 200 bytes per stream entry
				if (streamTrackingMemory > 1024 * 1024) { // 1MB threshold
					logger.warn(`Stream tracking using significant memory: ~${(streamTrackingMemory / 1024 / 1024).toFixed(2)}MB for ${this.activeStreams.size} streams`);
				}
			}
		} catch (error: any) {
			logger.error(`Error checking memory usage: ${error?.message || error}`);
		}
	}

	/**
	 * Update stream activity timestamp
	 * @param requestId - Request identifier
	 */
	private updateStreamActivity(requestId: string): void {
		const streamData = this.activeStreams.get(requestId);
		if (streamData) {
			streamData.lastActivity = Date.now();
		}
	}

	/**
	 * Track a new stream with AbortController and requestId
	 * @param requestId - Unique identifier for the request
	 * @param controller - AbortController for the stream
	 */
	private trackStream(requestId: string, controller: AbortController): void {
		// Check if we're at the stream limit before adding
		if (this.activeStreams.size >= this.MAX_ACTIVE_STREAMS) {
			logger.warn(`Maximum active streams (${this.MAX_ACTIVE_STREAMS}) reached, forcing cleanup before adding new stream`);
			this.performResourceCleanup();
		}

		const now = Date.now();
		this.activeStreams.set(requestId, {
			controller,
			startTime: now,
			requestId,
			lastActivity: now
		});
		
		logger.debug(`[${requestId}] Stream tracking started (${this.activeStreams.size} active streams)`);
	}

	/**
	 * Update stream with Claude message ID when available
	 * @param requestId - Request identifier
	 * @param claudeMessageId - Claude's internal message ID
	 */
	private updateStreamWithClaudeId(requestId: string, claudeMessageId: string): void {
		const streamData = this.activeStreams.get(requestId);
		if (streamData) {
			streamData.claudeMessageId = claudeMessageId;
			logger.debug(`[${requestId}] Updated stream with Claude message ID: ${claudeMessageId}`);
		}
	}

	/**
	 * Clean up stream tracking data with comprehensive resource cleanup
	 * @param requestId - Request identifier
	 */
	private cleanupStream(requestId: string): void {
		const streamData = this.activeStreams.get(requestId);
		if (streamData) {
			const duration = Date.now() - streamData.startTime;
			
			try {
				// Ensure AbortController is properly cleaned up
				if (streamData.controller && !streamData.controller.signal.aborted) {
					streamData.controller.abort();
				}
				
				// Remove from tracking map
				this.activeStreams.delete(requestId);
				
				// Clean up error recovery system state
				this.errorRecoverySystem.cleanupRequest(requestId);
				
				logger.debug(`[${requestId}] Stream cleanup completed after ${duration}ms (${this.activeStreams.size} active streams remaining)`);
			} catch (error: any) {
				logger.error(`[${requestId}] Error during stream cleanup: ${error?.message || error}`);
				// Force removal even if cleanup failed
				this.activeStreams.delete(requestId);
			}
		}
	}

	/**
	 * Stop an active stream using Claude 4's stop message API with AbortController fallback
	 * Enhanced with comprehensive error handling and detailed logging
	 * @param requestId - Unique identifier for the request to stop
	 * @returns Promise<boolean> - true if stop was attempted, false if stream not found
	 */
	public async stopStream(requestId: string): Promise<boolean> {
		const stopStartTime = Date.now();
		
		// Enhanced validation: Check if stream exists
		const streamData = this.activeStreams.get(requestId);
		if (!streamData) {
			logger.warn(
				`[${requestId}] Stream not found for stop request - may have already completed or been cleaned up`,
				{
					requestId,
					activeStreamsCount: this.activeStreams.size,
					activeStreamIds: Array.from(this.activeStreams.keys()),
				}
			);
			
			// CRITICAL FIX: Even if stream not found, try to abort any pending requests
			// This handles the case where the request is in early phases or just completed
			try {
				// Look for any pending requests that might be associated with this requestId
				// by checking if any active streams have this requestId in their metadata
				let foundRelatedStream = false;
				
				for (const [activeRequestId, activeStreamData] of this.activeStreams.entries()) {
					if (activeStreamData.controller && !activeStreamData.controller.signal.aborted) {
						// Check if this might be related to our target request
						// This is a fallback mechanism for early-phase cancellations
						const isRelated = activeRequestId.includes(requestId.substring(0, 6)) || 
										 requestId.includes(activeRequestId.substring(0, 6)) ||
										 activeRequestId === requestId;
						
						if (isRelated) {
							logger.info(`[${requestId}] Found potentially related stream ${activeRequestId}, aborting as fallback`);
							activeStreamData.controller.abort('Stream cancelled by user request');
							this.activeStreams.delete(activeRequestId);
							foundRelatedStream = true;
						}
					}
				}
				
				if (foundRelatedStream) {
					return true;
				}
				
				// Additional fallback: If we still haven't found anything, try to abort the most recent stream
				// This handles cases where the requestId mapping might be inconsistent
				if (this.activeStreams.size > 0) {
					const mostRecentStream = Array.from(this.activeStreams.entries())
						.sort(([,a], [,b]) => b.startTime - a.startTime)[0];
					
					if (mostRecentStream && mostRecentStream[1].controller && !mostRecentStream[1].controller.signal.aborted) {
						const [recentRequestId, recentStreamData] = mostRecentStream;
						logger.info(`[${requestId}] No exact match found, aborting most recent stream ${recentRequestId} as last resort`);
						recentStreamData.controller.abort('Stream cancelled by user request - fallback abort');
						this.activeStreams.delete(recentRequestId);
						return true;
					}
				}
			} catch (fallbackError) {
				logger.warn(`[${requestId}] Error in fallback abort mechanism: ${fallbackError}`);
			}
			
			return false;
		}

		const streamAge = Date.now() - streamData.startTime;
		logger.info(
			`[${requestId}] Attempting to stop stream (age: ${streamAge}ms, Claude ID: ${streamData.claudeMessageId || 'none'})`,
			{
				requestId,
				streamAge,
				claudeMessageId: streamData.claudeMessageId,
				hasController: !!streamData.controller,
				controllerAborted: streamData.controller?.signal.aborted,
			}
		);

		let stopMethod = 'none';
		let abortControllerUsed = false;
		let abortError: any = null;

		try {
			// Use AbortController directly since Anthropic API doesn't have a messages.stop method
			logger.debug(
				`[${requestId}] Using AbortController to stop stream${streamData.claudeMessageId ? ` (Claude ID: ${streamData.claudeMessageId})` : ''}`,
				{
					requestId,
					claudeMessageId: streamData.claudeMessageId,
					streamAge,
				}
			);
			stopMethod = 'abort_controller';

			// Enhanced error handling: Always use AbortController as well (either as fallback or primary method)
			if (streamData.controller) {
				if (!streamData.controller.signal.aborted) {
					const abortStartTime = Date.now();
					try {
						logger.debug(`[${requestId}] Aborting stream via AbortController`);
						streamData.controller.abort();
						abortControllerUsed = true;
						
						const abortDuration = Date.now() - abortStartTime;
						logger.debug(
							`[${requestId}] AbortController executed in ${abortDuration}ms`,
							{
								requestId,
								abortDuration,
								streamAge,
							}
						);
						
						stopMethod = 'abort_controller';
					} catch (abortErr: any) {
						abortError = abortErr;
						logger.error(
							`[${requestId}] Error using AbortController: ${abortErr?.message || abortErr}`,
							{
								requestId,
								streamAge,
								error: abortErr.stack || abortErr.message || abortErr,
							}
						);
					}
				} else {
					logger.debug(
						`[${requestId}] AbortController already aborted`,
						{
							requestId,
							streamAge,
						}
					);
				}
			} else {
				logger.warn(
					`[${requestId}] No AbortController available for stream`,
					{
						requestId,
						streamAge,
					}
				);
			}

			// Enhanced error handling: Clean up stream tracking data with error handling
			try {
				this.cleanupStream(requestId);
				logger.debug(`[${requestId}] Successfully cleaned up stream tracking data`);
			} catch (cleanupError: any) {
				logger.error(
					`[${requestId}] Error during stream cleanup: ${cleanupError?.message || cleanupError}`,
					{
						requestId,
						streamAge,
						error: cleanupError.stack || cleanupError.message || cleanupError,
					}
				);
			}

			// Enhanced logging: Log the successful stop operation with comprehensive details
			const totalStopDuration = Date.now() - stopStartTime;
			const success = abortControllerUsed;
			
			if (success) {
				logger.info(
					`[${requestId}] Stream stopped successfully using ${stopMethod} after ${totalStopDuration}ms (stream age: ${streamAge}ms)`,
					{
						requestId,
						stopMethod,
						abortControllerUsed,
						totalStopDuration,
						streamAge,
						claudeMessageId: streamData.claudeMessageId,
					}
				);
			} else {
				logger.warn(
					`[${requestId}] Stream stop completed but no method succeeded after ${totalStopDuration}ms (stream age: ${streamAge}ms)`,
					{
						requestId,
						stopMethod,
						abortControllerUsed,
						totalStopDuration,
						streamAge,
						abortError: abortError?.message,
					}
				);
			}

			return success;

		} catch (error: any) {
			const totalStopDuration = Date.now() - stopStartTime;
			logger.error(
				`[${requestId}] Error during stream stop operation after ${totalStopDuration}ms: ${error?.message || error}`,
				{
					requestId,
					totalStopDuration,
					streamAge,
					error: error.stack || error.message || error,
					errorType: this.classifyStopError(error),
					claudeMessageId: streamData.claudeMessageId,
					stopMethod,
					abortControllerUsed,
				}
			);
			
			// Enhanced error handling: Ensure cleanup even if there were errors (fallback cleanup)
			try {
				logger.info(`[${requestId}] Attempting fallback cleanup after stop error`);
				
				if (streamData.controller && !streamData.controller.signal.aborted) {
					try {
						streamData.controller.abort();
						logger.debug(`[${requestId}] Successfully aborted controller during error cleanup`);
					} catch (abortErr: any) {
						logger.error(
							`[${requestId}] Error aborting controller during error cleanup: ${abortErr?.message || abortErr}`,
						);
					}
				}
				
				this.cleanupStream(requestId);
				logger.debug(`[${requestId}] Successfully cleaned up stream during error recovery`);
			} catch (cleanupError: any) {
				logger.error(
					`[${requestId}] Error during cleanup after failed stop: ${cleanupError?.message || cleanupError}`,
					{
						requestId,
						error: cleanupError.stack || cleanupError.message || cleanupError,
					}
				);
			}

			// Return true because we attempted the stop operation (this prevents cascading errors)
			return true;
		}
	}

	/**
	 * Classify stop error types for better error handling and logging
	 */
	private classifyStopError(error: any): string {
		if (!error) return 'unknown';
		
		const message = error.message || error.toString();
		
		if (message.includes('not found') || message.includes('404')) return 'not_found';
		if (message.includes('already stopped') || message.includes('already completed')) return 'already_stopped';
		if (message.includes('timeout') || message.includes('ETIMEDOUT')) return 'timeout';
		if (message.includes('network') || message.includes('ECONNREFUSED') || message.includes('ENOTFOUND')) return 'network_error';
		if (message.includes('abort') || message.includes('cancelled')) return 'abort_error';
		if (error.status === 404) return 'not_found';
		if (error.status === 409) return 'already_stopped';
		if (error.status >= 500) return 'server_error';
		if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') return 'network_error';
		if (error.code === 'ETIMEDOUT') return 'timeout';
		
		return 'generic';
	}

	/**
	 * Parse environment variable to integer with fallback
	 */
	private parseEnvInt(name: string, defaultValue: number): number {
		const value = process.env[name];
		if (!value) return defaultValue;

		const parsed = parseInt(value, 10);
		return isNaN(parsed) ? defaultValue : parsed;
	}

	/**
	 * Calculate retry delay with enhanced exponential backoff strategy
	 * @param retryAttempt - Current retry attempt (0-based)
	 * @param errorType - Type of error for specialized backoff
	 * @returns Delay in milliseconds
	 */
	private calculateRetryDelay(retryAttempt: number, errorType: 'connection' | 'rate_limit' | 'server' | 'timeout' | 'generic' = 'generic'): number {
		// Base delay with exponential backoff: delay = initialDelay * (multiplier ^ attempt)
		let baseDelay = this.initialRetryDelay * Math.pow(this.connectionRetryMultiplier, retryAttempt);
		
		// Apply error-type specific multipliers and backoff strategies
		switch (errorType) {
			case 'connection':
				// Faster initial retry for connection issues, but still exponential
				baseDelay *= 0.8;
				// Additional exponential growth for persistent connection issues
				if (retryAttempt > 2) {
					baseDelay *= Math.pow(1.3, retryAttempt - 2);
				}
				break;
			case 'rate_limit':
				// Aggressive exponential backoff for rate limiting
				baseDelay *= 2.0 * Math.pow(1.8, retryAttempt);
				// Add extra delay for rate limit errors to respect API limits
				baseDelay += 5000; // Additional 5 second base delay
				break;
			case 'server':
				// Standard exponential backoff for server errors
				baseDelay *= Math.pow(1.5, retryAttempt);
				break;
			case 'timeout':
				// Longer delays for timeouts with exponential growth
				baseDelay *= 1.5 * Math.pow(1.4, retryAttempt);
				break;
			default:
				// Standard exponential backoff for generic errors
				baseDelay *= Math.pow(1.2, retryAttempt);
		}

		// Add jitter to prevent thundering herd (±25%)
		const jitter = 0.25;
		const jitterMultiplier = 1 + (Math.random() - 0.5) * 2 * jitter;
		baseDelay *= jitterMultiplier;

		// Ensure minimum delay to prevent too rapid retries
		const minDelay = Math.max(500, this.initialRetryDelay * 0.5);
		baseDelay = Math.max(baseDelay, minDelay);

		// Cap at maximum retry delay
		return Math.min(baseDelay, this.maxRetryDelay);
	}

	/**
	 * Check circuit breaker status and update failure count
	 * @param isFailure - Whether the current operation failed
	 * @returns Whether the circuit breaker allows the operation
	 */
	private checkCircuitBreaker(isFailure: boolean = false): boolean {
		const now = Date.now();
		
		// Reset circuit breaker if enough time has passed
		if (now - this.circuitBreakerLastFailureTime > this.circuitBreakerResetTime) {
			this.circuitBreakerFailureCount = 0;
		}
		
		if (isFailure) {
			this.circuitBreakerFailureCount++;
			this.circuitBreakerLastFailureTime = now;
			
			logger.warn(`Circuit breaker failure count: ${this.circuitBreakerFailureCount}/${this.circuitBreakerThreshold}`);
		}
		
		// Check if circuit breaker should trip
		if (this.circuitBreakerFailureCount >= this.circuitBreakerThreshold) {
			const timeSinceLastFailure = now - this.circuitBreakerLastFailureTime;
			if (timeSinceLastFailure < this.circuitBreakerResetTime) {
				logger.error(`Circuit breaker OPEN - too many failures (${this.circuitBreakerFailureCount}). Blocking requests for ${Math.round((this.circuitBreakerResetTime - timeSinceLastFailure) / 1000)}s`);
				return false;
			}
		}
		
		return true;
	}

	/**
	 * Monitor system resources and determine if graceful degradation is needed
	 * @returns Object with resource status and recommended actions
	 */
	private checkSystemResources(): { 
		allowRequest: boolean; 
		shouldReduceComplexity: boolean; 
		recommendedTimeout: number;
		reason?: string;
	} {
		try {
			// Check memory usage if available
			if (typeof process !== 'undefined' && process.memoryUsage) {
				const memUsage = process.memoryUsage();
				const memUsageMB = memUsage.heapUsed / 1024 / 1024;
				const memLimitMB = 1024; // 1GB threshold
				
				if (memUsageMB > memLimitMB) {
					logger.warn(`High memory usage detected: ${memUsageMB.toFixed(2)}MB`);
					return {
						allowRequest: true,
						shouldReduceComplexity: true,
						recommendedTimeout: Math.min(this.streamTimeout * 0.5, 300000), // Reduce timeout to 5 minutes max
						reason: 'high_memory_usage'
					};
				}
			}
			
			// Check if too many active connections (simplified check)
			// In a real implementation, you'd track active connections more precisely
			const estimatedActiveConnections = this.contentBlocksMap.size + this.toolCallsMap.size;
			if (estimatedActiveConnections > 50) {
				logger.warn(`High connection count detected: ${estimatedActiveConnections}`);
				return {
					allowRequest: true,
					shouldReduceComplexity: true,
					recommendedTimeout: Math.min(this.streamTimeout * 0.7, 420000), // Reduce timeout to 7 minutes max
					reason: 'high_connection_count'
				};
			}
			
			// Normal resource levels
			return {
				allowRequest: true,
				shouldReduceComplexity: false,
				recommendedTimeout: this.streamTimeout
			};
			
		} catch (error) {
			logger.warn(`Error checking system resources: ${error}`);
			// Default to allowing request but with reduced complexity as safety measure
			return {
				allowRequest: true,
				shouldReduceComplexity: true,
				recommendedTimeout: Math.min(this.streamTimeout * 0.8, 480000), // 8 minutes max
				reason: 'resource_check_error'
			};
		}
	}

	/**
	 * Handle connection-specific retry logic with enhanced strategies
	 * @param requestId - Request identifier for logging
	 * @param retryAttempt - Current retry attempt number
	 * @param error - The connection error that occurred
	 */
	private async handleConnectionRetry(requestId: string, retryAttempt: number, error: any): Promise<void> {
		logger.info(`[${requestId}] Handling connection retry for attempt ${retryAttempt + 1}`);
		
		// Connection reset or client disconnect errors
		if (error?.code === 'ECONNRESET' || error?.status === 499) {
			logger.warn(`[${requestId}] Connection reset detected, implementing connection-specific retry strategy`);
			
			// Progressive delay for connection resets with exponential backoff
			const connectionDelay = Math.min(5000, 500 * Math.pow(2, retryAttempt));
			logger.debug(`[${requestId}] Applying connection reset delay: ${connectionDelay}ms`);
			await this.executeRetryDelay(connectionDelay, requestId, retryAttempt + 1);
		}
		
		// Timeout errors - may indicate network congestion or server load
		else if (error?.code === 'ETIMEDOUT') {
			logger.warn(`[${requestId}] Timeout detected, connection may be unstable`);
			
			// Longer delay for timeouts as they may indicate resource constraints
			const timeoutDelay = Math.min(8000, 1000 * Math.pow(1.8, retryAttempt));
			logger.debug(`[${requestId}] Applying timeout delay: ${timeoutDelay}ms`);
			await this.executeRetryDelay(timeoutDelay, requestId, retryAttempt + 1);
		}
		
		// DNS or network routing issues
		else if (error?.code === 'ENOTFOUND' || error?.code === 'EHOSTUNREACH') {
			logger.warn(`[${requestId}] Network connectivity issue detected: ${error.code}`);
			
			// Longer delay for network issues with exponential backoff
			const networkDelay = Math.min(10000, 2000 * Math.pow(2, retryAttempt));
			logger.debug(`[${requestId}] Applying network connectivity delay: ${networkDelay}ms`);
			await this.executeRetryDelay(networkDelay, requestId, retryAttempt + 1);
		}
		
		// Connection refused - server may be temporarily unavailable
		else if (error?.code === 'ECONNREFUSED') {
			logger.warn(`[${requestId}] Connection refused, server may be temporarily unavailable`);
			
			// Progressive delay for connection refused
			const refusedDelay = Math.min(15000, 3000 * Math.pow(2, retryAttempt));
			logger.debug(`[${requestId}] Applying connection refused delay: ${refusedDelay}ms`);
			await this.executeRetryDelay(refusedDelay, requestId, retryAttempt + 1);
		}
		
		// Socket hang up - connection was terminated unexpectedly
		else if (error?.code === 'EPIPE' || error?.message?.includes('socket hang up')) {
			logger.warn(`[${requestId}] Socket hang up detected, connection terminated unexpectedly`);
			
			// Moderate delay for socket issues
			const socketDelay = Math.min(6000, 800 * Math.pow(2, retryAttempt));
			logger.debug(`[${requestId}] Applying socket hang up delay: ${socketDelay}ms`);
			await this.executeRetryDelay(socketDelay, requestId, retryAttempt + 1);
		}
		
		// SSL/TLS errors
		else if (error?.code === 'CERT_HAS_EXPIRED' || error?.code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') {
			logger.warn(`[${requestId}] SSL/TLS error detected: ${error.code}`);
			
			// Shorter delay for SSL issues as they may be transient
			const sslDelay = Math.min(3000, 1000 * Math.pow(1.5, retryAttempt));
			logger.debug(`[${requestId}] Applying SSL error delay: ${sslDelay}ms`);
			await this.executeRetryDelay(sslDelay, requestId, retryAttempt + 1);
		}
		
		// Generic connection errors
		else {
			logger.warn(`[${requestId}] Generic connection error: ${error?.code || error?.message || 'Unknown'}`);
			
			// Standard exponential backoff for unknown connection issues
			const genericDelay = Math.min(4000, 1000 * Math.pow(1.6, retryAttempt));
			logger.debug(`[${requestId}] Applying generic connection delay: ${genericDelay}ms`);
			await this.executeRetryDelay(genericDelay, requestId, retryAttempt + 1);
		}
	}

	/**
	 * Calculate timeout for retry attempts
	 * @param retryAttempt - Current retry attempt number
	 * @param baseTimeout - Base timeout value
	 * @returns Adjusted timeout for retry
	 */
	private calculateRetryTimeout(retryAttempt: number, baseTimeout: number): number {
		// Reduce timeout for retry attempts to fail faster on subsequent attempts
		const timeoutReductionFactor = Math.pow(0.9, retryAttempt); // 10% reduction per retry
		const minTimeout = 30000; // Minimum 30 seconds
		
		return Math.max(minTimeout, Math.floor(baseTimeout * timeoutReductionFactor));
	}

	/**
	 * Execute retry delay with exponential backoff and logging
	 * @param delay - Delay in milliseconds
	 * @param requestId - Request identifier for logging
	 * @param retryAttempt - Current retry attempt number
	 */
	private async executeRetryDelay(delay: number, requestId: string, retryAttempt: number): Promise<void> {
		logger.info(`[${requestId}] Waiting ${Math.round(delay)}ms before retry attempt ${retryAttempt}`);
		
		// Implement interruptible delay for better resource management
		return new Promise((resolve) => {
			const timeoutId = setTimeout(() => {
				logger.debug(`[${requestId}] Retry delay completed, proceeding with attempt ${retryAttempt}`);
				resolve();
			}, delay);
			
			// Store timeout ID for potential cleanup (could be extended for cancellation)
			// In a more advanced implementation, you might want to track these for cleanup
		});
	}

	/**
	 * Comprehensive retry strategy manager that coordinates all retry logic
	 * @param requestId - Request identifier for logging
	 * @param error - The error that occurred
	 * @param retryAttempt - Current retry attempt number
	 * @param maxRetries - Maximum allowed retries
	 * @param enableExtendedThinking - Whether extended thinking is enabled
	 * @param actualThinkingBudget - Current thinking budget
	 * @returns Object with retry decision and updated parameters
	 */
	private async executeRetryStrategy(
		requestId: string,
		error: any,
		retryAttempt: number,
		maxRetries: number,
		enableExtendedThinking: boolean,
		actualThinkingBudget: number
	): Promise<{
		shouldRetry: boolean;
		updatedThinkingBudget: number;
		retryDelay: number;
		retryTimeout: number;
		retryReason: string;
	}> {
		// Analyze the error to determine retry strategy
		const errorAnalysis = this.analyzeError(error);
		
		// Check if we should continue retrying
		const shouldRetry = errorAnalysis.isRetryable && 
			this.shouldContinueRetrying(errorAnalysis.errorType, retryAttempt, maxRetries);

		if (!shouldRetry) {
			return {
				shouldRetry: false,
				updatedThinkingBudget: actualThinkingBudget,
				retryDelay: 0,
				retryTimeout: 0,
				retryReason: `Retry not allowed: ${errorAnalysis.isRetryable ? 'retry limit exceeded' : 'non-retryable error'}`
			};
		}

		// Calculate retry delay with enhanced exponential backoff
		const retryDelay = this.calculateRetryDelay(retryAttempt, errorAnalysis.errorType);

		// Calculate adjusted timeout for retry
		const baseTimeout = this.streamTimeout;
		const retryTimeout = this.calculateRetryTimeout(retryAttempt, baseTimeout);

		// Apply complexity reduction if suggested by error analysis
		let updatedThinkingBudget = actualThinkingBudget;
		if (errorAnalysis.shouldReduceComplexity && enableExtendedThinking) {
			// Progressive reduction: more aggressive reduction for later retries
			const reductionFactor = Math.pow(0.8, retryAttempt + 1); // 20% reduction per retry
			updatedThinkingBudget = Math.max(1024, Math.floor(actualThinkingBudget * reductionFactor));
			
			logger.info(
				`[${requestId}] Reducing thinking budget from ${actualThinkingBudget} to ${updatedThinkingBudget} tokens for retry attempt ${retryAttempt + 1} due to ${errorAnalysis.errorType} error`
			);
		}

		// Execute connection-specific retry handling
		if (errorAnalysis.errorType === 'connection') {
			await this.handleConnectionRetry(requestId, retryAttempt, error);
		}

		// Log comprehensive retry information
		const retryReason = `${errorAnalysis.errorType} error detected - implementing retry strategy`;
		logger.warn(
			`[${requestId}] ${retryReason}. Retrying after ${Math.round(retryDelay)}ms (attempt ${retryAttempt + 1}/${maxRetries})`,
			{
				errorType: errorAnalysis.errorType,
				errorCode: error.code,
				errorStatus: error.status,
				errorMessage: error.message?.substring(0, 100),
				retryDelay: Math.round(retryDelay),
				retryAttempt: retryAttempt + 1,
				maxRetries: maxRetries,
				reducedComplexity: errorAnalysis.shouldReduceComplexity,
				originalThinkingBudget: enableExtendedThinking ? actualThinkingBudget : 'N/A',
				adjustedThinkingBudget: enableExtendedThinking ? updatedThinkingBudget : 'N/A',
				retryTimeout: retryTimeout,
				circuitBreakerStatus: this.circuitBreakerFailureCount < this.circuitBreakerThreshold ? 'closed' : 'open'
			}
		);

		// Execute the retry delay
		await this.executeRetryDelay(retryDelay, requestId, retryAttempt + 1);

		return {
			shouldRetry: true,
			updatedThinkingBudget,
			retryDelay,
			retryTimeout,
			retryReason
		};
	}

	/**
	 * Determine if an error is retryable and classify its type
	 * @param error - The error to analyze
	 * @returns Object with retryable status and error type
	 */
	private analyzeError(error: any): { isRetryable: boolean; errorType: 'connection' | 'rate_limit' | 'server' | 'timeout' | 'generic'; shouldReduceComplexity: boolean } {
		// Connection-related errors
		const connectionErrors = [
			'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 
			'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH'
		];
		
		// Check for connection errors
		if (connectionErrors.includes(error?.code) || 
			error?.message?.includes('Client disconnected') ||
			error?.message?.includes('Connection closed') ||
			error?.message?.includes('socket hang up')) {
			return { isRetryable: true, errorType: 'connection', shouldReduceComplexity: false };
		}

		// Rate limiting errors
		if (error?.status === 429 || error?.error?.error?.type === 'rate_limit_error') {
			return { isRetryable: true, errorType: 'rate_limit', shouldReduceComplexity: false };
		}

		// Server errors (5xx)
		if ([500, 502, 503, 504, 529].includes(error?.status) || 
			error?.error?.error?.type === 'overloaded_error') {
			return { isRetryable: true, errorType: 'server', shouldReduceComplexity: true };
		}

		// Timeout errors
		if (error?.message?.includes('timeout') || error?.message?.includes('Request timeout')) {
			return { isRetryable: true, errorType: 'timeout', shouldReduceComplexity: true };
		}

		// Client errors (4xx) - generally not retryable except for specific cases
		if (error?.status >= 400 && error?.status < 500) {
			// Special case: 499 Client Disconnected can be retried
			if (error?.status === 499) {
				return { isRetryable: true, errorType: 'connection', shouldReduceComplexity: true };
			}
			return { isRetryable: false, errorType: 'generic', shouldReduceComplexity: false };
		}

		// Check for explicit retry headers
		if (error?.headers?.['x-should-retry'] === 'true') {
			return { isRetryable: true, errorType: 'generic', shouldReduceComplexity: false };
		}

		// Default: not retryable
		return { isRetryable: false, errorType: 'generic', shouldReduceComplexity: false };
	}

	/**
	 * Determine if we should continue retrying based on error type and attempt count
	 * @param errorType - Type of error encountered
	 * @param retryAttempt - Current retry attempt number
	 * @param maxRetries - Maximum allowed retries
	 * @returns Whether to continue retrying
	 */
	private shouldContinueRetrying(errorType: 'connection' | 'rate_limit' | 'server' | 'timeout' | 'generic', retryAttempt: number, maxRetries: number): boolean {
		// Check circuit breaker status first
		if (!this.checkCircuitBreaker()) {
			logger.warn(`Circuit breaker is open, stopping retries for ${errorType} error`);
			return false;
		}

		// Clean error-type specific retry limits
		switch (errorType) {
			case 'connection': { // transient network
				const limit = Math.min(maxRetries + 2, 5);
				if (retryAttempt >= limit) {
					logger.warn(`Connection retry limit reached: ${retryAttempt}/${limit}`);
					return false;
				}
				return true;
			}
			case 'rate_limit': { // respect remote quotas
				if (retryAttempt >= maxRetries) {
					logger.warn(`Rate limit retry limit reached: ${retryAttempt}/${maxRetries}`);
					return false;
				}
				return true;
			}
			case 'server': { // provider instability
				const limit = Math.min(maxRetries, 2);
				if (retryAttempt >= limit) {
					logger.warn(`Server error retry limit reached: ${retryAttempt}/${limit}`);
					return false;
				}
				return true;
			}
			case 'timeout': { // network congestion
				const limit = Math.min(maxRetries, 3);
				if (retryAttempt >= limit) {
					logger.warn(`Timeout retry limit reached: ${retryAttempt}/${limit}`);
					return false;
				}
				return true;
			}
			case 'generic':
			default: {
				if (retryAttempt >= maxRetries) {
					logger.warn(`Generic error retry limit reached: ${retryAttempt}/${maxRetries}`);
					return false;
				}
				return true;
			}
		}
	}

// (removed inline noop; using global NOOP)

	/**
	 * Determines if extended thinking should be used for the given query
	 * based on its complexity and domain-specific patterns.
	 *
	 * @param query - The user's query text
	 * @param intentData - Optional intent classification to help decision
	 * @returns Boolean indicating if extended thinking should be enabled
	 */
	public shouldEnableExtendedThinking(
		query: string,
		intentData?: any,
	): boolean {
		// Check length - longer queries often benefit from extended thinking
		if (query.length > 300) {
			logger.debug(
				'Enabling extended thinking due to query length > 300 chars',
			);
			return true;
		}

		// Check complexity markers
		for (const [category, patterns] of Object.entries(
			this.complexQueryPatterns,
		)) {
			// Count how many patterns match
			const matchCount = patterns.filter((pattern) =>
				pattern.test(query),
			).length;

			// If multiple patterns match within a category, it's likely complex
			if (matchCount >= 2) {
				logger.debug(
					`Enabling extended thinking due to complex ${category} patterns`,
				);
				return true;
			}
		}

		// If we have intent data, use it to make better decisions
		if (intentData) {
			// Complex intents that benefit from extended thinking
			const complexIntents = [
				'investment_analysis',
				'market_analysis',
				'property_evaluation',
			];

			if (complexIntents.includes(intentData.primaryIntent)) {
				logger.debug(
					`Enabling extended thinking due to complex intent: ${intentData.primaryIntent}`,
				);
				return true;
			}
		}

		// Default to not using extended thinking for simple queries
		return false;
	}

	/**
	 * Calculates an appropriate thinking budget based on query complexity
	 *
	 * @param query - The user's query text
	 * @param intentData - Optional intent classification to help decision
	 * @param maxBudget - Maximum thinking budget to consider
	 * @returns The recommended thinking budget in tokens
	 */
	public getThinkingBudget(
		query: string,
		intentData?: any,
		maxBudget = 64000, // Increased from 32000 for Claude 4
	): number {
		// Base budget - minimum required by Anthropic API
		const baseBudget = 1024;

		// Length-based scaling
		const lengthFactor = Math.min(1.0, query.length / 500);

		// Pattern-based complexity scaling
		let complexityScore = 0;
		for (const patterns of Object.values(this.complexQueryPatterns)) {
			patterns.forEach((pattern) => {
				if (pattern.test(query)) {
					complexityScore += 0.2; // Increase score for each matching pattern
				}
			});
		}

		// Cap complexity score at 1.0
		complexityScore = Math.min(1.0, complexityScore);

		// Intent-based scaling
		let intentFactor = 0.5; // Default medium priority

		if (intentData) {
			// Map intents to priority factors
			const intentPriorities: Record<string, number> = {
				investment_analysis: 1.0,
				market_analysis: 0.9,
				property_evaluation: 0.8,
				transaction_guidance: 0.7,
				financing_advice: 0.6,
				renovation_assessment: 0.6,
				property_search: 0.4,
				legal_compliance: 0.5,
				client_communication: 0.3,
				general: 0.5,
			};

			intentFactor = intentPriorities[intentData.primaryIntent] || 0.5;
		}

		// Calculate total factor (weighted combination of all factors)
		const totalFactor =
			0.3 * lengthFactor + 0.4 * complexityScore + 0.3 * intentFactor;

		// Scale budget based on total factor (between baseBudget and maxBudget)
		const budget = Math.round(
			baseBudget + totalFactor * (maxBudget - baseBudget),
		);

		logger.info(
			`Calculated thinking budget: ${budget} tokens (complexity: ${complexityScore.toFixed(2)}, intent: ${intentFactor.toFixed(2)}, length: ${lengthFactor.toFixed(2)})`,
		);

		return budget;
	}

	/**
	 * Stream a message from the Claude API with enhanced support for parallel tool calls
	 * and extended thinking
	 *
	 * @param params - API call parameters
	 * @param options - Streaming options with callbacks
	 * @returns Promise with Claude response
	 */
	async streamMessage(
		params: {
			model: string;
			max_tokens: number;
			messages: any[];
			system?: string;
			temperature?: number;
			tools?: any[];
			thinking?: {
				type: 'enabled';
				budget_tokens: number;
			};
			[key: string]: any;
		},
		options: StreamingOptions = {},
	): Promise<ClaudeResponse> {
		const {
			onStart = NOOP,
			onChunk = NOOP,
			onContentBlock = (contentBlock: any) => {
				// Track positions for tool use blocks
				if (contentBlock.type === 'tool_use') {
					// REMOVED: position conversion - use API ordering directly
					const toolCallWithIndex = {
						...contentBlock,
						// REMOVED: position field - canonicalBlocks handles ordering
					};

					// Keep track of tool calls (no position data)
					this.toolCallsMap.set(
						contentBlock.id,
						toolCallWithIndex,
					);

					// Notify via callback
					if (options.onContentBlock) {
						options.onContentBlock(toolCallWithIndex);
					}
				} else if (options.onContentBlock) {
					// For non-tool blocks, just pass through
					options.onContentBlock(contentBlock);
				}
			},

			// Then update the onToolCall callback:
			onToolCall = (toolCall: any) => {
				// REMOVED: position assignment - canonicalBlocks handles ordering

				// Track tool iterations and enforce limits
				try {
					this.checkToolIterationLimit(requestId, toolCall.name);
					this.incrementToolIteration(requestId, toolCall.name);
				} catch (error) {
					logger.error(`[${requestId}] Tool iteration limit exceeded:`, error);
					// Don't throw here as it would break the stream, let the error be handled by the main error handler
				}

				if (options.onToolCall) {
					options.onToolCall(toolCall);
				}
			},

			onToolCallUpdate = NOOP,
			onToolCallComplete = NOOP,
			onComplete = NOOP,
			onError = NOOP,
			onThinkingProgress = NOOP, // Callback for thinking progress
			onThinkingChunk = (chunk, fullThinking, signature) => {
				// Prevent leaking raw thinking to frontend unless explicitly enabled
				const allowThinkingStream = (process.env.EXPOSE_THINKING_STREAM || 'false') === 'true';
				if (!allowThinkingStream) {
					return; // silently suppress
				}
				logger.debug(`[${requestId}] Received thinking chunk${signature ? ' with signature' : ''}. Chunk length: ${chunk.length}`);
				const thinkingContentBuffer = fullThinking; // Keep track of full thinking content

				// CRITICAL: Store the signature if provided
				if (typeof signature === 'string' && signature.trim().length > 0) {
					const thinkingSignatureBuffer = signature;
					logger.debug(`[${requestId}] Updated thinkingSignatureBuffer with value: ${signature.substring(0, 20)}...`);
				} else if (signature !== undefined) {
					logger.warn(`[${requestId}] Received non-string signature: ${typeof signature}`);
				}

				// Call original callback PASSING THE SIGNATURE
				if (options.onThinkingChunk && process.env.EXPOSE_THINKING_STREAM === 'true') {
					options.onThinkingChunk(chunk, fullThinking, signature);
				}
			},
			messageId = '',
			enableExtendedThinking = false,
			thinkingBudget: initialThinkingBudget = 16000,
			requestId: providedRequestId = '', // Extract requestId from options
		} = options;

		// Reset tracking maps for this request
		this.contentBlocksMap = new Map();
		this.toolCallsMap = new Map();

		let actualThinkingBudget = initialThinkingBudget;

		let retries = 0;
		let lastError: Error | null = null;

		// Use provided requestId or generate a unique request ID for tracking
		const requestId = providedRequestId || uuidv4().substring(0, 8);

		logger.info(
			`Starting Claude request ${requestId} ${enableExtendedThinking ? 'with extended thinking' : 'standard mode'}`,
		);

		if (enableExtendedThinking) {
			params.temperature = 1;
		}

		// Prepare system message
		logger.info(`System message: ${params.system}`);

		let systemContent = params.system || LIORA_SYSTEM_PROMPT;
		params.messages = params.messages.filter((msg) => {
			if (msg.role === 'system') {
				if (typeof msg.content === 'string' && msg.content.trim()) {
					systemContent = systemContent
						? `${systemContent}\n\n${msg.content}`
						: msg.content;
				}
				return false;
			}
			return true;
		});

		// Set the combined system content
		if (systemContent) {
			params.system = systemContent;
		}

		// If tools are provided and we're using a complex query, add instructions to generate multiple tool calls
		// This encourages Claude to generate parallel tool calls when appropriate
		// Add this section to your streamMessage method where you prepare API parameters
		if (params.tools && params.tools.length > 0) {
			// Check if the last message hints at a complex query needing multiple tools
			const lastMessage = params.messages[params.messages.length - 1];
			const lastMessageContent =
				typeof lastMessage?.content === 'string'
					? lastMessage.content
					: Array.isArray(lastMessage?.content)
						? lastMessage.content
							.map((c: any) =>
								typeof c === 'string' ? c : '',
							)
							.join(' ')
						: '';

			// Add parallel tool use instructions to system message if query is complex
			if (this.isComplexQueryNeedingMultipleTools(lastMessageContent)) {
				const parallelToolInstructions = `
  # PARALLEL TOOL USE INSTRUCTIONS
  When appropriate, you may make multiple tool calls at once to gather information efficiently, but avoid excessive parallelization. Specifically:
  
  1. If a user query requires data from multiple sources, make the minimum necessary tool calls simultaneously in your first response.
  2. Do not serialize calls unnecessarily, but also do not exceed the cap or duplicate effort.
  3. Generate only the tool calls you need in a single response when they address different aspects of the query.
  4. If using retrieve_real_estate_knowledge, create multiple specialized calls rather than one general call.
  5. When analyzing data with multiple components, call tools for each component in parallel.
  
  Think carefully about what combination of tool calls would most efficiently address the user's needs.
  
  SOFT CAP: You should remain under the total tool-call cap for this turn.`;

				params.system = `${params.system}\n\n${parallelToolInstructions}`;

				logger.info(
					`Added parallel tool use instructions to system message for request ${requestId}`,
				);
			}
		}
		// Setup extended thinking if enabled
		if (enableExtendedThinking) {
			logger.info(
				`Enabling extended thinking for request ${requestId} with budget ${actualThinkingBudget} tokens`,
			);

			// Validate thinkingBudget is at least 1024 tokens (Anthropic's minimum requirement)
			if (actualThinkingBudget < 1024) {
				actualThinkingBudget = 1024;
				logger.warn(
					`Adjusting thinking budget to minimum required: 1024 tokens`,
				);
			}

			// Ensure thinking budget is less than max_tokens
			if (actualThinkingBudget >= params.max_tokens) {
				logger.warn(
					`Thinking budget (${actualThinkingBudget}) must be less than max_tokens (${params.max_tokens}). Adjusting thinking budget.`,
				);
				actualThinkingBudget = Math.floor(params.max_tokens * 0.8); // Set to 80% of max_tokens as a fallback
			}

			// Use the correct structure for the thinking parameter
			params.thinking = {
				type: 'enabled',
				budget_tokens: actualThinkingBudget,
			};

			// Extended thinking tends to work better with higher temperature
			if (params.temperature !== undefined && params.temperature < 0.5) {
				params.temperature = Math.min(0.7, params.temperature + 0.2); // Increase temperature for extended thinking
				logger.info(
					`Adjusted temperature to ${params.temperature} for extended thinking`,
				);
			}

			// Create or update database entry to track thinking phase
			if (messageId && enableExtendedThinking) {
				try {
					await this.updateThinkingStatus(
						messageId,
						'thinking_started',
						0,
					);
				} catch (error) {
					logger.warn(
						`Failed to update thinking status in database: ${error}`,
					);
				}
			}
		} else {
			// Ensure thinking is not passed when not enabled
			delete params.thinking;
		}

		// Set beta headers for Claude 4 features
		const betaHeaders: Record<string, string> = {};
		const betaFeatures: string[] = [];

		// Enable fine-grained tool streaming for all tool calls (Claude 4 feature)
		if (params.tools && params.tools.length > 0) {
			betaFeatures.push('fine-grained-tool-streaming-2025-05-14');
			logger.info(`Enabling fine-grained tool streaming for Claude 4`);
		}

		// Enable interleaved thinking (tools + thinking together)
		if (enableExtendedThinking && params.tools && params.tools.length > 0) {
			betaFeatures.push('interleaved-thinking-2025-05-14');
			logger.info(`Enabling interleaved thinking for Claude 4 with tools`);
		}

		// Combine beta features into single header
		if (betaFeatures.length > 0) {
			betaHeaders['anthropic-beta'] = betaFeatures.join(',');
		}

		// Claude 4 Parameter Validation: Opus 4.1 cannot have both temperature and top_p
		if (params.model?.includes('claude-opus-4-1') && params.temperature !== undefined && params.top_p !== undefined) {
			logger.warn(`Claude Opus 4.1 cannot specify both temperature and top_p. Removing top_p parameter.`);
			delete params.top_p;
		}

		// Apply Claude 4 enhanced top_p defaults (changed from 0.999 to 0.99)
		if (!params.top_p && !params.temperature) {
			params.top_p = 0.99; // Claude 4 default for better answer quality
		}

		// Enable long output for Claude 4 (64K tokens)
		if (params.max_tokens > 8192) {
			// Note: Claude 4 natively supports up to 64K, no special header needed
			logger.info(`Claude 4 supports up to 64K output tokens natively`);
		}


		// Set adjusted timeout based on thinking budget and max tokens
		// Cap the timeout to prevent excessive wait times
		const calculatedTimeout = enableExtendedThinking
			? Math.min(900000, Math.max(600000, actualThinkingBudget * 5)) // Max 15 minutes, 5ms per token
			: this.streamTimeout; // default for standard

		while (retries <= this.maxRetries) {
			try {
				// Check circuit breaker before attempting request
				if (!this.checkCircuitBreaker()) {
					throw new Error(`Circuit breaker is OPEN - too many recent failures. Please wait before retrying.`);
				}

				// Initialize per-attempt optimization tracking vars (first attempt accumulates meaningful metrics)
				const originalModelForMetric = params.model;
				const initialModel = params.model;
				let newRoutedModel: string | undefined;
				let newRoutingReason: string | undefined;
				let originalTokenEstimate: number | undefined;
				let trimmedTokenEstimate: number | undefined;
				let messagesRemoved: number | undefined;
				let stubApplied = false; // toggled if schema stub used
				let originalToolBytes: number | undefined;
				let stubToolBytes: number | undefined;
				const cacheSegments: { name: string; hash: string; length: number }[] = [];

				// Enhanced error handling: Rate limiting checks
				// Extract userId from params first, then options, then fallback to anonymous
				// ---------------------------
				// Preflight: model routing + prompt caching + token trimming
				// ---------------------------
				try {
					// 1. Decide model (simple vs complex) only on first retry attempt
					if (retries === 0) {
						const userLastMessage = Array.isArray(params.messages) ? params.messages[params.messages.length - 1] : undefined;
						const userQueryText = typeof userLastMessage?.content === 'string' ? userLastMessage.content : (Array.isArray(userLastMessage?.content) ? userLastMessage.content.map((c:any)=>c.text||'').join(' ') : '');
						const routing = decideModel({
							userQuery: userQueryText,
							hasTools: (params.tools?.length || 0) > 0,
							enableExtendedThinking: !!enableExtendedThinking
						});
						if (routing.model && routing.model !== params.model) {
							logger.info(`[${requestId}] Routing model override ${params.model} -> ${routing.model} (${routing.reason})`);
							newRoutedModel = routing.model;
							newRoutingReason = routing.reason;
							params.model = routing.model; // mutate params for downstream
						}
					}

					// 2. Prompt cache segment tagging (system + tool schemas) if not already processed
					// Selective caching policy: System prompt + 3 largest/most-stable tool schemas (property, client, user documents)
					try {
						const cacheableToolNames = new Set<string>([
							'lookup_property_data',
							'manage_client_information',
							// Attempt to discover user documents function name dynamically (imported as userDocumentsTool.function earlier)
							// Fallback common names
							'user_documents', 'user_documents_tool', 'list_user_documents'
						]);

						// 1) System prompt caching
						if (Array.isArray(params.messages)) {
							const systemMsg = params.messages.find((m: any) => m.role === 'system');
							if (systemMsg) {
								// Anthropic currently only supports cache_control type 'ephemeral'. Replace any previous 'persistent' usage.
								if (typeof systemMsg.content === 'string') {
									// Transform into block structure with cache_control
									systemMsg.content = [{ type: 'text', text: systemMsg.content, cache_control: { type: 'ephemeral' } }];
								} else if (Array.isArray(systemMsg.content) && systemMsg.content.length > 0) {
									// Attach cache_control only to first text block if not already present
									const first = systemMsg.content[0];
									if (first && typeof first === 'object') {
										// Normalize any existing unsupported type
										first.cache_control = { type: 'ephemeral' };
									}
								} else if (!systemMsg.content) {
									systemMsg.content = [{ type: 'text', text: '', cache_control: { type: 'ephemeral' } }];
								}
								cacheSegments.push({ name: 'system', hash: 'dynamic', length: Array.isArray(systemMsg.content) ? JSON.stringify(systemMsg.content).length : (systemMsg.content?.length || 0) });
							}
						}

						// 2) Tool schema selective caching
						if (params.tools && Array.isArray(params.tools) && params.tools.length > 0) {
							let cachedToolCount = 0;
							params.tools = params.tools.map((t: any) => {
								const { cache_control: _discard, ...rest } = t; // start from clean state
								if (cacheableToolNames.has(rest.name) && cachedToolCount < 3) {
									cachedToolCount++;
									// Always use ephemeral (Anthropic only supports this currently)
									return { ...rest, cache_control: { type: 'ephemeral' } };
								}
								return rest;
							});

							// Build hash metrics for cached tools only
							const cachedSchemas: string[] = [];
							for (const tool of params.tools) {
								if (tool.cache_control) {
									cachedSchemas.push(JSON.stringify({ name: tool.name, input_schema: tool.input_schema }));
								}
							}
							if (cachedSchemas.length) {
								const combined = cachedSchemas.join('\n');
								const prepared = promptCacheManager.prepareSegments([
									{ id: 'selected_tools', content: combined, ttlMs: 60 * 60 * 1000 }
								]);
								const seg = prepared[0];
								cacheSegments.push({ name: seg.id, hash: seg.hash, length: combined.length });
								logger.debug(`[${requestId}] Selectively cached ${cachedSchemas.length} tool schemas (<=3 policy).`);
							}

							// Optional tool schema stubbing re-application (unchanged logic) respecting new hash (selected only)
							try {
								const enableStubbing = process.env.CLAUDE_TOOL_SCHEMA_STUB === 'true';
								if (enableStubbing) {
									const threadId = (params as any).thread_id || (params as any).chat_id || 'global';
									const segId = 'selected_tools';
									const previousHash = ClaudeService.lastToolSchemaHashPerThread.get(threadId + ':' + segId);
									const currentHash = promptCacheManager.getDebugState().find(s => s.id === segId)?.hash;
									if (previousHash && currentHash && previousHash === currentHash) {
										const ORIGINAL_TOTAL = params.tools.reduce((sum: number, t: any) => sum + JSON.stringify(t).length, 0);
										originalToolBytes = ORIGINAL_TOTAL;
										params.tools = params.tools.map((t: any) => {
											if (!t.cache_control) return t; // only stub cached ones
											return {
												name: t.name,
												description: `Schema unchanged (hash=${currentHash.substring(0,8)}) – refer to prior definition.`,
												input_schema: t.input_schema || { type: 'object', properties: {}, additionalProperties: true },
												cache_control: t.cache_control
											};
										});
										const STUB_TOTAL = params.tools.reduce((sum: number, t: any) => sum + JSON.stringify(t).length, 0);
										stubToolBytes = STUB_TOTAL;
										stubApplied = true;
										logger.info(`[${requestId}] Selective tool schema stubbing applied. Size ${ORIGINAL_TOTAL} -> ${STUB_TOTAL}`);
									} else if (currentHash) {
										ClaudeService.lastToolSchemaHashPerThread.set(threadId + ':' + segId, currentHash);
									}
								}
							} catch (stubErr) {
								logger.warn(`[${requestId}] Selective tool schema stubbing evaluation failed:`, stubErr);
							}
						}

						// Final safeguard: ensure we never exceed 4 cache_control blocks (1 system + up to 3 tools)
						const cacheControlToolCount = (params.tools || []).filter((t: any) => t.cache_control).length;
						if (cacheControlToolCount > 3) {
							logger.warn(`[${requestId}] Detected ${cacheControlToolCount} tool cache_control blocks; trimming to 3 to satisfy Anthropic limit.`);
							let kept = 0;
							params.tools = params.tools!.map((t: any) => {
								if (t.cache_control) {
									if (kept < 3) { kept++; return t; }
									const { cache_control: _rem, ...rest } = t; return rest;
								}
								return t;
							});
						}

						// Metrics log summary
						const cachedNames = (params.tools || []).filter((t: any) => t.cache_control).map((t: any) => t.name);
						logger.info(`[${requestId}] Selective prompt caching applied. System cached=${!!cacheSegments.find(s=>s.name==='system')} tools=${cachedNames.join(',') || 'none'}`);
					} catch (cacheErr) {
						logger.warn(`[${requestId}] Selective prompt cache preparation failed`, cacheErr);
					}

					// 3. Token estimation & trimming (only if messages exist)
					if (Array.isArray(params.messages) && params.messages.length > 0) {
						originalTokenEstimate = estimateMessagesTokens(params.messages);
						const maxContextBudget = 180000; // leave margin under 200k
						if (originalTokenEstimate > maxContextBudget) {
							// Keep a copy before trim for summarization
							const preTrimMessages = [...params.messages];
							// Reserve 4000 tokens for output/thinking headroom
							const { messages: trimmed, decision } = trimConversation(params.messages, { maxInputTokens: maxContextBudget, reserveForOutput: 4000 });
							if (decision.removedMessages > 0) {
								logger.warn(`[${requestId}] Trimmed conversation messages due to token estimate ${originalTokenEstimate} > ${maxContextBudget}. Removed ${decision.removedMessages} older turns.`);
								params.messages = trimmed;
								messagesRemoved = decision.removedMessages;
								trimmedTokenEstimate = decision.trimmedTokens;
								// Create lightweight inline summary of removed context (avoid extra API call)
								try {
									const removed = preTrimMessages.slice(0, decision.removedMessages).filter(m => m.role !== 'system');
									if (removed.length) {
										const summaryPieces = removed.slice(-10).map((m: any) => {
											const content = typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.map((c:any)=>c.text||'').join(' ') : JSON.stringify(m.content));
											return `${m.role === 'user' ? 'User' : 'Assistant'}: ${content.substring(0,160).replace(/\s+/g,' ').trim()}`;
										});
										const syntheticSummary = `Previous ${removed.length} turns summarized (trimmed for context budget):\n` + summaryPieces.join('\n');
										params.messages.unshift({ role: 'system', content: syntheticSummary, synthetic: true });
										trimmedTokenEstimate = estimateMessagesTokens(params.messages);
										logger.info(`[${requestId}] Injected synthetic summary for trimmed turns (len=${syntheticSummary.length}).`);
									}
								} catch (sumErr) {
									logger.error(`[${requestId}] Failed to build synthetic trimmed summary:`, sumErr);
								}
							}
						}
					}

					// Record optimization metric
					aiMetricsCollector.recordRoutingOptimization({
						timestamp: new Date(),
						requestId,
						originalModel: originalModelForMetric,
						routedModel: newRoutedModel || initialModel,
						reason: newRoutingReason || 'unchanged',
						originalTokenEstimate,
						trimmedTokenEstimate,
						messagesRemoved,
						toolCount: params.tools?.length,
						cacheSegments,
						stubApplied,
						originalToolBytes,
						stubToolBytes
					});

					// Adaptive parameter tuning (temperature & thinking budget) using complexity + trimming signals
					try {
						const baseTemp = typeof params.temperature === 'number' ? params.temperature : 0.5;
						let temp = baseTemp;
						// If many messages removed => lower temperature for precision
						if ((messagesRemoved || 0) > 0) temp = Math.max(0.3, temp - 0.1);
						// If tools present and not stubbed (new schemas) encourage exploration slightly
						if ((params.tools?.length || 0) > 3 && !stubApplied) temp = Math.min(0.9, temp + 0.1);
						// If routed to lightweight model keep temperature modest
						if (newRoutingReason && newRoutingReason.includes('simple')) temp = Math.min(temp, 0.6);
						// Apply only if changed significantly
						if (Math.abs(temp - baseTemp) >= 0.05) {
							params.temperature = parseFloat(temp.toFixed(2));
							logger.info(`[${requestId}] Adaptive temperature adjusted ${baseTemp} -> ${params.temperature}`);
						}

						// Adaptive thinking budget contraction if heavy trimming already occurred to save latency
						if (enableExtendedThinking && params.thinking && originalTokenEstimate && trimmedTokenEstimate) {
							const trimRatio = trimmedTokenEstimate / originalTokenEstimate;
							if (trimRatio < 0.85 && params.thinking.budget_tokens > 4096) {
								const oldBudget = params.thinking.budget_tokens;
								params.thinking.budget_tokens = Math.max(2048, Math.floor(oldBudget * 0.75));
								logger.info(`[${requestId}] Adaptive thinking budget reduced ${oldBudget} -> ${params.thinking.budget_tokens} due to trimming (ratio=${trimRatio.toFixed(2)})`);
							}
							// If no trimming and complex tools, allow slight budget increase (cap)
							else if (!messagesRemoved && (params.tools?.length || 0) >= 4 && params.thinking.budget_tokens < 24000) {
								const oldBudget = params.thinking.budget_tokens;
								params.thinking.budget_tokens = Math.min(24000, Math.floor(oldBudget * 1.15));
								logger.info(`[${requestId}] Adaptive thinking budget increased ${oldBudget} -> ${params.thinking.budget_tokens} (tools=${params.tools?.length})`);
							}
						}
					} catch (adaptiveErr) {
						logger.warn(`[${requestId}] Adaptive tuning failed:`, adaptiveErr);
					}
				} catch (preflightErr) {
					logger.error(`[${requestId}] Preflight processing error (continuing with unmodified params):`, preflightErr);
				}

				// FINAL TEMPERATURE SANITIZATION: comply with Anthropic rule
				try {
					const thinkingEnabled = !!enableExtendedThinking || !!params.thinking;
					if (thinkingEnabled) {
						// When thinking is enabled, force temperature to 1
						params.temperature = 1;
					} else {
						// When thinking is not enabled, remove temperature entirely
						if ('temperature' in params) delete (params as any).temperature;
					}
				} catch (sanitizeTempErr) {
					logger.warn(`[${requestId}] Temperature sanitization failed (continuing)`, sanitizeTempErr);
				}

				// Ensure streaming is enabled and all parameters are properly formatted AFTER preflight modifications
				const streamParams = { ...params, stream: true };
				
				// DEBUG: Log the exact content being sent to Claude API
				const debugContent = streamParams.messages?.map((msg: any, i: number) => ({
					messageIndex: i,
					role: msg.role,
					contentType: Array.isArray(msg.content) ? 'array' : typeof msg.content,
					contentStructure: Array.isArray(msg.content) 
						? msg.content.map((c: any) => ({
							type: c.type,
							hasText: !!c.text,
							hasSource: !!c.source,
							mediaType: c.source?.media_type,
							dataLength: c.source?.data?.length || c.text?.length || 0
						}))
						: { textLength: typeof msg.content === 'string' ? msg.content.length : 0 }
				}));
				logger.info(`[${requestId}] CLAUDE API CONTENT DEBUG:`, { 
					messageCount: streamParams.messages?.length || 0,
					contentStructure: debugContent
				});

				// FINAL CACHE_CONTROL SANITIZATION: remove/normalize any unsupported types (allow only 'ephemeral')
				try {
					if (Array.isArray(streamParams.messages)) {
						for (const m of streamParams.messages) {
							if (Array.isArray(m?.content)) {
								for (const block of m.content) {
									if (block && typeof block === 'object' && block.cache_control) {
										if (!block.cache_control.type || block.cache_control.type !== 'ephemeral') {
											block.cache_control = { type: 'ephemeral' };
										}
									}
								}
							}
						}
					}
					if (Array.isArray(streamParams.tools)) {
						streamParams.tools = streamParams.tools.map((t: any) => {
							if (t && t.cache_control) {
								if (!t.cache_control.type || t.cache_control.type !== 'ephemeral') {
									return { ...t, cache_control: { type: 'ephemeral' } };
								}
							}
							return t;
						});
					}
				} catch (sanitizeErr) {
					logger.warn(`[${requestId}] Cache control sanitization failed (continuing)`, sanitizeErr);
				}
				// Define currentTimeout (was previously referenced without definition)
				const currentTimeout = calculatedTimeout;

				// Call onStart callback
				onStart();

				// Create AbortController for stream cancellation
				const abortController = new AbortController();
				
				// Track the stream with requestId and AbortController
				this.trackStream(requestId, abortController);

				const provider = 'anthropic';
				logger.info(`Starting AI stream (provider=${provider}, model=${(streamParams as any)?.model || this.model}, requestId=${requestId})`);

				// Initialize the stream with appropriate timeout, headers, and abort signal
				const stream = (await this.circuitBreaker.execute(async () => {
					return await this.anthropic.messages.create(
						streamParams as any,
						{
							timeout: currentTimeout,
							headers: betaHeaders, // Ensure headers are passed here
							signal: abortController.signal, // Add abort signal for cancellation
						},
					);
				})) as unknown as AsyncIterable<any>;

				// Add connection monitoring
				let lastEventTime = Date.now();
				let eventProcessingErrors = 0;
				const MAX_PROCESSING_ERRORS = 5;

				const connectionCheckInterval = setInterval(() => {
					const timeSinceLastEvent = Date.now() - lastEventTime;
					if (timeSinceLastEvent > 30000) { // 30 seconds without events
						logger.warn(`[${requestId}] No stream events for ${timeSinceLastEvent}ms (provider=anthropic, model=${(streamParams as any)?.model || this.model})`);
					}

					// Check for too many processing errors
					if (eventProcessingErrors >= MAX_PROCESSING_ERRORS) {
						logger.error(`[${requestId}] Too many event processing errors (${eventProcessingErrors}), terminating stream`);
						clearInterval(connectionCheckInterval);
						onError(new Error(`Stream terminated due to excessive processing errors`));
					}
				}, 15000); // Check every 15 seconds

				// Track response content
				const fullMessage: ClaudeResponse = {
					id: '',
					content: [],
					model: this.model,
					role: 'assistant',
					type: 'message',
					usage: { input_tokens: 0, output_tokens: 0 },
				};

				// Track thinking content for database storage
				const thinkingContent: string[] = [];
				let thinkingProgress = 0;
				let totalThinkingChars = 0;
				let activeThinkingBlock = '';
				let hasSafetyRedactions = false;

				// Set timeout protection
				const streamTimeout = setTimeout(() => {
					logger.warn(
						`Claude API stream timeout reached for request ${requestId} (timeout: ${currentTimeout}ms)`,
					);
					// Clear connection monitoring
					if (connectionCheckInterval) {
						clearInterval(connectionCheckInterval);
					}
					onError(
						new Error(
							`Stream timeout reached for request ${requestId} after ${currentTimeout}ms`,
						),
					);
				}, currentTimeout);

				let heartbeatInterval: NodeJS.Timeout | null = null;

				try {
					// Process stream events
					let eventCount = 0;
					let lastProgressUpdate = Date.now();

					// Setup heartbeat for long-running extended thinking operations
					if (enableExtendedThinking) {
						heartbeatInterval = setInterval(() => {
							logger.debug(
								`Heartbeat for request ${requestId}, thinking in progress`,
							);
							// Send thinking progress update every 5 seconds
							if (messageId) {
								this.updateThinkingStatus(
									messageId,
									'thinking_in_progress',
									thinkingProgress,
								).catch((err) => {
									logger.warn(
										`Failed to update thinking heartbeat: ${err}`,
									);
								});
							}
						}, 5000);
					}

					for await (const event of stream) {
						eventCount++;
						lastEventTime = Date.now(); // Update last event time for connection monitoring
						
						// Update stream activity for resource management
						this.updateStreamActivity(requestId);

						try {
							// Process events based on type
							switch (event.type) {
								case 'message_start':
									fullMessage.id = event.message.id;
									
									// Capture Claude message ID for stream tracking
									if (event.message?.id) {
										this.updateStreamWithClaudeId(requestId, event.message.id);
									}
									
									logger.info(
										`Message started: ${event.message.id} for request ${requestId}`,
									);
									break;

								case 'content_block_start':
									// Track the content block
									this.contentBlocksMap.set(
										event.content_block.id,
										{
											type: event.content_block.type,
											index:
												event.index ||
												this.contentBlocksMap.size,
											id: event.content_block.id,
											// Additional properties depend on block type
											...(event.content_block.type ===
												'tool_use'
												? {
													name: event.content_block
														.name,
													input: {},
													status: 'starting',
												}
												: {}),
											...(event.content_block.type ===
												'thinking'
												? {
													thinking: '',
													signature: '',
												}
												: {}),
											...(event.content_block.type ===
												'redacted_thinking'
												? {
													redacted_thinking: '',
													signature: '',
												}
												: {}),
											...(event.content_block.type === 'text'
												? {
													text: '',
												}
												: {}),
										},
									);

									// notify streamingService of every new block
									onContentBlock({
										...event.content_block,
										index: event.index,
									});

									// For tool use blocks, add to the tool calls map for parallel tracking
									if (event.content_block.type === 'tool_use') {
										this.toolCallsMap.set(
											event.content_block.id,
											{
												id: event.content_block.id,
												name: event.content_block.name,
												input: {},
												status: 'starting',
												type: 'tool_use',
												startTime: Date.now(),
											},
										);

										logger.info(
											`Tool use block started: ${event.content_block.name} for request ${requestId}`,
										);

										// Trigger the onToolCall callback with the starting state
										onToolCall({
											id: event.content_block.id,
											name: event.content_block.name,
											input: {},
											type: 'tool_use',
											status: 'starting',
										});
									} else if (
										event.content_block.type === 'thinking'
									) {
										logger.info(
											`Thinking block started for request ${requestId}`,
										);
										activeThinkingBlock = '';

										// Update database with thinking start if we have a message ID
										if (messageId && enableExtendedThinking) {
											thinkingProgress = 5; // Just started
											await this.updateThinkingStatus(
												messageId,
												'thinking_in_progress',
												thinkingProgress,
											);

											// Call thinking progress callback
											onThinkingProgress({
												progress: thinkingProgress,
												status: 'thinking_in_progress',
												totalChars: totalThinkingChars,
											});
										}
									} else if (
										event.content_block.type ===
										'redacted_thinking'
									) {
										logger.info(
											`Redacted thinking block detected for request ${requestId}`,
										);
										hasSafetyRedactions = true;
									}
									break;

			 					case 'content_block_delta': {
									const delta = event.delta as Record<string, any>;
									const blockId = event.content_block?.id; // Prefer ID if available
									const blockIndex = event.index; // Use index as fallback

									// --- Text Delta Handling ---
									if (delta.type === 'text_delta') {
										const textContent = delta.text || '';
										if (textContent) {
											// --- Update internal contentBlocksMap ---
											let blockUpdated = false;
											let targetBlockId: string | undefined =
												undefined;

											// 1. Try finding block by ID
											if (blockId) {
												const block =
													this.contentBlocksMap.get(
														blockId,
													);
												if (
													block &&
													block.type === 'text'
												) {
													block.text =
														(block.text || '') +
														textContent;
													this.contentBlocksMap.set(
														blockId,
														block,
													);
													blockUpdated = true;
													targetBlockId = blockId;
												}
											}

											// 2. Try finding block by Index if ID didn't work or wasn't present
											if (
												!blockUpdated &&
												blockIndex !== undefined
											) {
												// Iterate to find the block with the matching index and type
												for (const [
													id,
													block,
												] of this.contentBlocksMap.entries()) {
													if (
														block.index ===
														blockIndex &&
														block.type === 'text'
													) {
														block.text =
															(block.text || '') +
															textContent;
														this.contentBlocksMap.set(
															id,
															block,
														);
														blockUpdated = true;
														targetBlockId = id;
														break; // Found and updated
													}
												}
											}

											// 3. Log if block couldn't be reliably identified
											if (!blockUpdated) {
												logger.warn(
													`Could not find target text block for delta. ID: ${blockId}, Index: ${blockIndex}. Text delta might be orphaned. Content: "${textContent.substring(0, 50)}..."`,
												);
											} else if (targetBlockId) {
												// Log successful update for debugging
												const currentLength =
													this.contentBlocksMap.get(
														targetBlockId,
													)?.text?.length || 0;
												logger.debug(
													`Updated text block ${targetBlockId} (Index: ${blockIndex ?? 'N/A'}) with ${textContent.length} chars, now at ${currentLength} total`,
												);
											}

											// --- Trigger onChunk callback ---
											// The caller needs the raw delta stream. We assume the caller handles its own accumulation if needed.
											// Find the most recently added text block to provide context for accumulation if needed,
											// but the primary callback argument is the delta chunk itself.
											let accumulatedTextContext = '';
											const lastTextChunkBlock = targetBlockId
												? this.contentBlocksMap.get(
													targetBlockId,
												)
												: undefined;
											if (
												lastTextChunkBlock?.type === 'text'
											) {
												accumulatedTextContext =
													lastTextChunkBlock.text;
											}
											onChunk(
												textContent,
												accumulatedTextContext,
											); // Pass current chunk and the block's total text so far
										}
									}
									// --- Thinking Delta Handling ---
									else if (delta.type === 'thinking_delta') {
										// Process thinking delta for extended thinking mode
										const thinkingText = delta.thinking || '';

										activeThinkingBlock += thinkingText;
										totalThinkingChars +=
											thinkingText.length;

										logger.debug(
											`CLAUDE THINKING CHUNK: ${thinkingText}`,
										);

										// Retrieve the current signature stored for THIS block ID from the map
										const blockData =
											this.contentBlocksMap.get(blockId);
										let currentBlockSignature:
											| string
											| undefined = blockData?.signature;

										// Check if THIS delta ALSO contains a signature (might be initial or update)
										if (delta.signature) {
											logger.debug(
												`Signature found *within* thinking_delta for ${blockId}: ${delta.signature}`,
											);
											// Update the block map immediately if the delta provides it
											if (blockData) {
												blockData.signature =
													delta.signature;
												this.contentBlocksMap.set(
													blockId,
													blockData,
												);
												currentBlockSignature =
													delta.signature; // Use the latest one received
											}
										}

										logger.debug(
											`Calling onThinkingChunk for block ${blockId} with signature: ${currentBlockSignature}.`,
										);

										// Pass the signature currently known for this block
										if (options.onThinkingChunk) {
											options.onThinkingChunk(
												thinkingText,
												activeThinkingBlock, // Pass accumulated content for THIS block
												currentBlockSignature, // Pass signature associated with the block
											);
										}

										// Additionally, if we got a signature in this delta and onSignatureUpdate exists, call it directly
										if (
											delta.signature &&
											options.onSignatureUpdate
										) {
											options.onSignatureUpdate(
												blockId,
												delta.signature,
											);
										}

										// Update thinking progress (estimate progress based on thinking size)
										const now = Date.now();
										if (
											now - lastProgressUpdate > 1000 &&
											messageId &&
											enableExtendedThinking
										) {
											thinkingProgress = Math.min(
												95,
												5 +
												Math.floor(
													totalThinkingChars /
													100,
												),
											);
											this.updateThinkingStatus(
												messageId,
												'thinking_in_progress',
												thinkingProgress,
											).catch((err) =>
												logger.warn(
													`Failed background status update: ${err}`,
												),
											);

											onThinkingProgress({
												progress: thinkingProgress,
												status: 'thinking_in_progress',
												totalChars: totalThinkingChars,
											});
											lastProgressUpdate = now;
										}
									}
									// --- Signature Delta Handling ---
									// In claudeService.ts, update the signature_delta handling
									else if (delta.type === 'signature_delta') {
										// This explicitly handles signatures arriving separately.
										if (blockId) {
											const block =
												this.contentBlocksMap.get(blockId);
											if (
												block &&
												(block.type === 'thinking' ||
													block.type ===
													'redacted_thinking')
											) {
												// IMPORTANT: Make sure to properly set (not append) the signature
												// If the API expects a complete signature token, don't append partial ones
												block.signature =
													delta.signature || '';
												this.contentBlocksMap.set(
													blockId,
													block,
												);
												logger.debug(
													`Stored/Updated signature on block ${blockId} via signature_delta: ${block.signature}`,
												);

												// CRITICAL FIX: Check if the callback exists before calling it
												if (options.onSignatureUpdate) {
													options.onSignatureUpdate(
														blockId,
														block.signature,
													);
												} else {
													// Alternative: Pass signature through thinking chunk callback as fallback
													if (
														options.onThinkingChunk &&
														block.thinking
													) {
														// Re-send the full thinking content with the latest signature
														options.onThinkingChunk(
															'',
															block.thinking,
															block.signature,
														);
														logger.debug(
															`No onSignatureUpdate callback available, used onThinkingChunk as fallback for signature`,
														);
													} else {
														logger.warn(
															`Unable to deliver signature update - no appropriate callbacks registered`,
														);
													}
												}
											} else {
												logger.warn(
													`Received signature_delta for non-thinking block or unknown blockId: ${blockId}`,
												);
											}
										} else {
											logger.warn(
												'Received signature_delta without blockId.',
											);
										}
									} // --- Tool Input Delta Handling ---
									else if (delta.type === 'input_json_delta') {
										const inputChunk = delta.partial_json || '';
										if (inputChunk) {
											// --- Update internal contentBlocksMap ---
											let blockUpdated = false;
											let targetBlockId: string | undefined =
												undefined;

											// 1. Try finding block by ID
											if (blockId) {
												const block =
													this.contentBlocksMap.get(
														blockId,
													);
												if (
													block &&
													block.type === 'tool_use'
												) {
													block.partialInputString =
														(block.partialInputString ||
															'') + inputChunk;
													this.contentBlocksMap.set(
														blockId,
														block,
													);
													blockUpdated = true;
													targetBlockId = blockId;
												}
											}

											// 2. Try finding block by Index if ID didn't work or wasn't present
											if (
												!blockUpdated &&
												blockIndex !== undefined
											) {
												for (const [
													id,
													block,
												] of this.contentBlocksMap.entries()) {
													if (
														block.index ===
														blockIndex &&
														block.type === 'tool_use'
													) {
														block.partialInputString =
															(block.partialInputString ||
																'') + inputChunk;
														this.contentBlocksMap.set(
															id,
															block,
														);
														blockUpdated = true;
														targetBlockId = id;
														break; // Found and updated
													}
												}
											}

											// Matching update to the tool calls map
											if (
												targetBlockId &&
												this.toolCallsMap.has(targetBlockId)
											) {
												const toolCall =
													this.toolCallsMap.get(
														targetBlockId,
													);
												toolCall.partialInputString =
													(toolCall.partialInputString ||
														'') + inputChunk;
												toolCall.status = 'in_progress';
												this.toolCallsMap.set(
													targetBlockId,
													toolCall,
												);
											}

											// 3. Log if block couldn't be reliably identified
											if (!blockUpdated) {
												logger.warn(
													`Could not find target tool_use block for input delta. ID: ${blockId}, Index: ${blockIndex}. Input delta might be orphaned. Content: "${inputChunk.substring(0, 50)}..."`,
												);
											} else if (targetBlockId) {
												logger.debug(
													`Updated tool_use block ${targetBlockId} with input chunk: ${inputChunk.length} chars`,
												);
											}

											// --- ENHANCED Tool Call Update Processing ---
											// CRITICAL FIX: Keep granular updates but fix the underlying issues:
											// 1. Ensure correct tool call ID mapping
											// 2. Prevent race conditions from rapid updates
											// 3. Maintain state consistency across updates
											// 4. Implement proper deduplication
											
											const toolBlock = targetBlockId
												? this.contentBlocksMap.get(targetBlockId)
												: undefined;
											
											if (toolBlock && toolBlock.type === 'tool_use') {
												// Ensure we have a valid, consistent tool call ID
												const toolCallId = toolBlock.id || String(toolBlock.index);
												
												// Only proceed if we have essential data
												if (toolCallId && toolBlock.name) {
													const toolCallUpdate: ClaudeToolCall = {
														id: toolCallId,
														name: toolBlock.name,
														input: {}, // Keep empty - input accumulation handled elsewhere
														type: 'tool_use',
														status: 'in_progress',
														// Enhanced metadata for granular updates
														partialInputChunk: inputChunk,
														accumulatedInput: toolBlock.partialInputString || '',
														// Add position tracking for proper text insertion
														position: toolBlock.position,
														contentBlockId: targetBlockId,
														// Add update sequence to prevent race conditions
														updateSequence: (toolBlock.updateSequence || 0) + 1
													};
													
													// Update the block's sequence counter
													toolBlock.updateSequence = toolCallUpdate.updateSequence;
													if (targetBlockId) {
														this.contentBlocksMap.set(targetBlockId, toolBlock);
													}
													
													// Send the granular update
													onToolCallUpdate(toolCallUpdate);
												} else {
													logger.warn(
														`Skipping tool call update due to missing essential data. ID: ${toolCallId}, Name: ${toolBlock.name}`,
													);
												}
											}
										}
									}
			 						break; // End of content_block_delta case
								}

			 					case 'content_block_stop': {
									// No changes needed here specifically for text delta, but ensure thinking block logic is correct
									const stoppedBlockId = event.content_block?.id;
									const stoppedBlockIndex = event.index; // (unused but kept for potential future logic)
									const stoppedBlock = stoppedBlockId
										? this.contentBlocksMap.get(stoppedBlockId)
										: undefined;

									// Check if this is a thinking block that's completed
									if (
										stoppedBlock &&
										stoppedBlock.type === 'thinking' &&
										messageId &&
										enableExtendedThinking
									) {
										if (activeThinkingBlock) {
											// Ensure we have active content for this block
											thinkingContent.push(
												activeThinkingBlock,
											);
											logger.debug(
												`COMPLETE THINKING BLOCK:\n${activeThinkingBlock}\n${'='.repeat(80)}`,
											);

											// Store the thinking block (existing logic seems okay, ensure await)
											thinkingProgress = Math.min(
												98,
												thinkingProgress + 3,
											);
											await this.updateThinkingContent(
												messageId,
												thinkingContent.join('\n\n'), // Store all completed blocks so far
												thinkingProgress,
											);

											onThinkingProgress({
												progress: thinkingProgress,
												status: 'thinking_block_complete',
												totalChars: totalThinkingChars,
												completedBlocks:
													thinkingContent.length,
											});

											// Reset active thinking block for the next potential one
											activeThinkingBlock = '';
										}
									}
									// Check if this is a tool use block that's completed (final input parsing happens later in extractResponseContent)
									else if (
										stoppedBlock &&
										stoppedBlock.type === 'tool_use'
									) {
										logger.info(
											`Tool use block ${stoppedBlockId || stoppedBlockIndex} stopped.`,
										);
										// Mark status as potentially ready for execution?
										stoppedBlock.status = 'input_complete'; // Custom status to indicate stream end
										if (stoppedBlockId) {
											this.contentBlocksMap.set(
												stoppedBlockId,
												stoppedBlock,
											);

											// Update the tool calls map as well
											if (
												this.toolCallsMap.has(
													stoppedBlockId,
												)
											) {
												const toolCall =
													this.toolCallsMap.get(
														stoppedBlockId,
													);
												toolCall.status = 'input_complete';

												// Try to parse the complete input if possible
												if (toolCall.partialInputString) {
													try {
														toolCall.input = JSON.parse(
															toolCall.partialInputString,
														);
														logger.debug(
															`Successfully parsed complete input for tool ${toolCall.name}`,
														);
													} catch (error) {
														logger.error(
															`Failed to parse input for tool ${toolCall.name}: ${error}`,
														);
														toolCall.input = {}; // Reset to empty if parse fails
													}
												}

												this.toolCallsMap.set(
													stoppedBlockId,
													toolCall,
												);

												// fire onToolCallComplete so StreamingService can record final tool call
												const finalToolCall =
													this.toolCallsMap.get(
														stoppedBlockId,
													)!;
												onToolCallComplete(finalToolCall);
											}
										}
									}
			 						break; // End of content_block_stop case
								}

			 					case 'message_delta': {
									// Update usage stats
									const usageDelta = event.delta as { usage?: { input_tokens: number; output_tokens: number } };
									if (usageDelta?.usage) {
										fullMessage.usage = usageDelta.usage;
									}
									break;
								}

								case 'message_stop':
									// Handle Claude 4 refusal stop reason
									if (fullMessage && fullMessage.stop_reason === 'refusal') {
										const refusalMessage = "I cannot provide a response to this request due to content policy restrictions. Please rephrase your request or ask something else I can help with.";
										logger.warn(`[${requestId}] Claude 4 refusal stop reason encountered`);
										
										// Call error handler with specific refusal error
										onError(new Error(`REFUSAL: ${refusalMessage}`));
										break; // Exit the case, not the function
									}
									
									logger.info(
										`Message stop event received for request ${requestId} - Stop reason: ${fullMessage?.stop_reason || 'unknown'}`,
									);

									// Complete thinking storage if enabled
									if (messageId && enableExtendedThinking) {
										// *** START OF FIX ***
										// Check if there's pending content in the active block when the message stops
										if (activeThinkingBlock) {
											logger.debug(
												`Pushing final activeThinkingBlock content to thinkingContent array before saving.`,
											);
											thinkingContent.push(
												activeThinkingBlock,
											);
											// Optionally clear it, though it's about to go out of scope anyway
											// activeThinkingBlock = '';
										}
										// *** END OF FIX ***

										const finalThinkingContent =
											thinkingContent.join('\n\n');
										await this.updateThinkingContent(
											messageId,
											finalThinkingContent,
											100,
										);

										// Store token usage statistics if available
										if (
											fullMessage.usage &&
											fullMessage.usage.output_tokens
										) {
											await MessageModel.update(
												{
													thinkingTokens:
														fullMessage.usage
															.output_tokens,
													hasSafetyRedactions:
														hasSafetyRedactions,
													thinkingCompletedAt: new Date(),
													thinkingStatus:
														'thinking_complete',
												},
												{ where: { id: messageId } },
											);
										} else {
											// Handle case where usage might be missing (less likely but good practice)
											logger.warn(
												`[${requestId}] Output token usage missing in message_stop event.`,
											);
											await MessageModel.update(
												// Add await here
												{
													hasSafetyRedactions:
														hasSafetyRedactions,
													thinkingCompletedAt: new Date(),
													thinkingStatus:
														'thinking_complete',
												},
												{ where: { id: messageId } },
											);
										}

										// Call final thinking progress callback
										onThinkingProgress({
											progress: 100,
											status: 'thinking_complete',
											totalChars: totalThinkingChars,
											completedBlocks: thinkingContent.length,
										});

										logger.info(
											`Stored ${finalThinkingContent.length} chars of thinking content for message ${messageId}${hasSafetyRedactions ? ' (includes redacted content)' : ''}`,
										);
									}
									break;
							}
						} catch (eventError) {
							eventProcessingErrors++;
							logger.error(`[${requestId}] Error processing event ${event.type}:`, eventError);

							// If too many errors, let the connection monitoring handle it
							if (eventProcessingErrors >= MAX_PROCESSING_ERRORS) {
								logger.error(`[${requestId}] Too many event processing errors, will terminate stream`);
								break;
							}
						}
					}

					// Clear timeout as stream completed successfully
					clearTimeout(streamTimeout);

					// Clear connection monitoring
					if (connectionCheckInterval) {
						clearInterval(connectionCheckInterval);
					}

					// Clear heartbeat interval if set
					if (heartbeatInterval) {
						clearInterval(heartbeatInterval);
					}

					// Extract full response content for return
					fullMessage.content = await this.extractResponseContent();

					logger.info(
						`Claude API usage for request ${requestId}: ${fullMessage.usage.input_tokens} input tokens, ${fullMessage.usage.output_tokens} output tokens`,
					);

					// Additional logging for parallel tool calls if any
					if (this.toolCallsMap.size > 0) {
						logger.info(
							`Generated ${this.toolCallsMap.size} parallel tool calls in this response`,
						);
					}

					// Enhanced error handling: Increment rate limiting usage after successful API call
					const userId = params.userId || options.userId || 'anonymous';
					try {
						await aiRateLimiter.incrementUsage(userId);
						logger.debug(`[${requestId}] Rate limiting usage incremented for user ${userId}`);
					} catch (rateLimitError) {
						logger.warn(`[${requestId}] Failed to increment rate limiting usage:`, rateLimitError);
						// Don't fail the request if rate limiting increment fails
					}

					// Clean up tool iteration tracking for successful request
					this.cleanupToolIterations(requestId);

					// Call onComplete callback (attach provider request id for iteration tracking)
					try { (fullMessage as any).streamProviderRequestId = requestId; } catch { /* noop */ }
					onComplete(fullMessage);

					logger.info(
						`Claude stream completed successfully for request ${requestId}`,
					);

					return fullMessage;
				} finally {
					clearTimeout(streamTimeout);

					// Clear connection monitoring
					if (connectionCheckInterval) {
						clearInterval(connectionCheckInterval);
					}

					if (heartbeatInterval) {
						clearInterval(heartbeatInterval);
					}

					// Clean up stream tracking data
					this.cleanupStream(requestId);
				}
			} catch (error: any) {
				lastError = error;

				// Enhanced error handling with AI Error Handler integration
				const userId = params.userId || options.userId || 'anonymous';
				const aiError = await this.handleEnhancedError(error, requestId, {
					userId,
					operation: 'claude_api_call',
					attemptCount: retries + 1,
					originalParams: params
				});

				// Create enhanced error with user-friendly message
				const enhancedError = new Error(aiError.userMessage);
				(enhancedError as any).cause = error;
				(enhancedError as any).aiError = aiError;

				// Log detailed error with enhanced context
				const errorContext = {
					aiErrorType: aiError.type,
					aiErrorCode: aiError.code,
					message: error.message,
					userMessage: aiError.userMessage,
					status: error.status,
					type: error.error?.error?.type,
					retry: retries + 1,
					model: this.model,
					requestId: requestId,
					userId: userId,
					errorCode: error.code,
					retryable: aiError.retryable,
					retryAfter: aiError.retryAfter,
					isConnectionError: error.code === 'ECONNRESET' || error.code === 'ENOTFOUND' || error.code === 'ETIMEDOUT',
					isClientDisconnect: error.status === 499,
					requestSize: JSON.stringify(params).length,
					timeout: calculatedTimeout,
					enabledFeatures: {
						extendedThinking: enableExtendedThinking,
						hasTools: (params.tools?.length ?? 0) > 0,
						thinkingBudget: actualThinkingBudget,
					},
				};

				logger.error(
					`Enhanced AI error handling for request ${requestId}:`,
					errorContext,
				);

				// Call error callback with enhanced error
				onError(enhancedError);

				// Update database with error status if we have a message ID
				if (messageId && enableExtendedThinking) {
					await this.updateThinkingStatus(messageId, 'error', -1);

					// Call thinking progress callback with error
					onThinkingProgress({
						progress: -1,
						status: 'error',
						error: error.message,
					});
				}

				// Update circuit breaker on failure
				this.checkCircuitBreaker(true);

				// Use the comprehensive error recovery system
				const recoveryResult = this.errorRecoverySystem.analyzeErrorForRecovery(
					error,
					requestId,
					{
						enableExtendedThinking,
						thinkingBudget: actualThinkingBudget,
						hasTools: (params.tools?.length ?? 0) > 0,
						retryAttempt: retries,
						originalParams: params
					}
				);

				if (recoveryResult.canRecover) {
					logger.info(
						`[${requestId}] Error recovery system recommends recovery: ${recoveryResult.userMessage}`,
						{
							recoveryActions: recoveryResult.recoveryActions.map(a => a.type),
							degradationLevel: this.errorRecoverySystem.getDegradationLevel(requestId)
						}
					);

					// Apply degraded parameters if available
					if (recoveryResult.degradedParams) {
						// Update parameters for retry with degraded settings
						Object.assign(params, recoveryResult.degradedParams);
						
						// Update thinking budget if it was modified
						if (recoveryResult.degradedParams.thinking?.budget_tokens) {
							actualThinkingBudget = recoveryResult.degradedParams.thinking.budget_tokens;
						} else if (!recoveryResult.degradedParams.thinking && enableExtendedThinking) {
							// Extended thinking was disabled - create new variable since enableExtendedThinking is const
							const wasExtendedThinkingDisabled = true;
							logger.info(`[${requestId}] Extended thinking disabled for recovery`);
						}
					}

					// Execute comprehensive retry strategy with recovery context
					const retryStrategy = await this.executeRetryStrategy(
						requestId,
						error,
						retries,
						this.maxRetries,
						enableExtendedThinking,
						actualThinkingBudget
					);

					if (retryStrategy.shouldRetry) {
						// Update thinking budget based on retry strategy
						actualThinkingBudget = retryStrategy.updatedThinkingBudget;
						
						// Update timeout for this retry attempt
						if (retryStrategy.retryTimeout < calculatedTimeout) {
							logger.info(
								`[${requestId}] Adjusting timeout from ${calculatedTimeout}ms to ${retryStrategy.retryTimeout}ms for retry attempt ${retries + 1}`
							);
						}

						// Increment retry counter and continue
						retries++;
						lastError = enhancedError;
						continue;
					}
				} else {
					logger.warn(
						`[${requestId}] Error recovery system determined recovery not possible: ${recoveryResult.userMessage}`,
						{
							errorType: 'classified',
							degradationLevel: this.errorRecoverySystem.getDegradationLevel(requestId),
							fallbackAvailable: !!recoveryResult.fallbackResponse
						}
					);

					// If we have a fallback response, we could potentially return it instead of throwing
					// For now, we'll log it and continue with the original error handling
					if (recoveryResult.fallbackResponse) {
						logger.info(
							`[${requestId}] Fallback response available: ${recoveryResult.fallbackResponse.substring(0, 100)}...`
						);
					}
				}

				// Clean up recovery system state for this request
				this.errorRecoverySystem.cleanupRequest(requestId);

				// Log final failure after all retries exhausted or retry not allowed
				logger.error(
					`[${requestId}] All recovery attempts exhausted. Final error details:`,
					{
						totalRetries: retries,
						maxRetries: this.maxRetries,
						lastErrorCode: error.code,
						lastErrorStatus: error.status,
						lastErrorMessage: error.message?.substring(0, 100),
						recoveryAttempted: recoveryResult.canRecover,
						userFriendlyMessage: recoveryResult.userMessage
					}
				);

				// Enhance the error with user-friendly message
				const finalError = new Error(
					`${recoveryResult.userMessage} (Technical details: ${error.message || 'Unknown error'})`
				);
				(finalError as any).cause = error;
				(finalError as any).userMessage = recoveryResult.userMessage;
				(finalError as any).fallbackResponse = recoveryResult.fallbackResponse;

				throw finalError;
			}
		}

		// Clean up tool iteration tracking before throwing error
		this.cleanupToolIterations(requestId);

		// This ensures there's always a return path
		throw (
			lastError ||
			new Error(`Maximum retries exceeded for request ${requestId}`)
		);
	}

	/**
	 * Determine if a query likely needs multiple tool calls
	 * This helps decide when to add parallel tool instructions to the system message
	 */
	private isComplexQueryNeedingMultipleTools(query: string): boolean {
		if (!query) return false;

		// Queries with explicit multiple questions
		if (query.includes('?') && query.split('?').length > 2) {
			return true;
		}

		// Queries with multiple distinct requests
		const multiRequestPatterns = [
			/and also/i,
			/additionally/i,
			/as well as/i,
			/furthermore/i,
			/moreover/i,
			/in addition/i,
			/multiple|several|various|different/i,
			/compare|comparison|versus|vs\./i,
			/step[s]? by step/i,
			/first.*then.*finally/i,
		];

		for (const pattern of multiRequestPatterns) {
			if (pattern.test(query)) {
				return true;
			}
		}

		// Queries asking for comprehensive analysis
		const comprehensivePatterns = [
			/comprehensive|thorough|detailed|complete|full|in-depth/i,
			/analyze all|full analysis|detailed analysis/i,
			/multi-?faceted|multi-?dimensional/i,
		];

		let comprehensiveMatches = 0;
		for (const pattern of comprehensivePatterns) {
			if (pattern.test(query)) {
				comprehensiveMatches++;
			}
		}

		if (comprehensiveMatches >= 2) {
			return true;
		}

		// Long queries are likely to have multiple components
		if (query.length > 400) {
			return true;
		}

		return false;
	}

	/**
	 * Extract the complete response content from Claude's message stream
	 * Aggregates all content blocks (text, tool calls, thinking) into their final format
	 *
	 * @returns Properly structured content blocks for Claude response
	 */
	private async extractResponseContent(): Promise<any[]> {
		// Check contentBlocksMap is initialized
		if (!this.contentBlocksMap || this.contentBlocksMap.size === 0) {
			logger.warn(
				'Content blocks map is empty or not initialized, returning empty content',
			);
			return [];
		}

		const contentBlocks: any[] = [];

		// Convert the map of blocks to an array and sort by index to maintain correct order
		const sortedBlockEntries = [...this.contentBlocksMap.entries()].sort(
			(a, b) => {
				const indexA = a[1]?.index || 0;
				const indexB = b[1]?.index || 0;
				return indexA - indexB;
			},
		);

		// Track all text blocks for proper reconstruction
		const textBlocks: { index: number; text: string; id: string }[] = [];
		const toolBlocks: { index: number; tool: any; id: string }[] = [];

		// First pass - separate text and tool blocks while preserving order
		for (const [blockId, block] of sortedBlockEntries) {
			if (!block) continue;

			if (block.type === 'text') {
				textBlocks.push({
					index: block.index || 0,
					text: block.text || '',
					id: blockId,
				});
			} else if (block.type === 'tool_use') {
				let parsedInput = {};
				// Try parsing the accumulated partial input string
				if (block.partialInputString) {
					try {
						parsedInput = JSON.parse(block.partialInputString);
					} catch (error) {
						logger.error(
							`Failed to parse tool input for block ${blockId}. Error: ${error}`,
						);
						parsedInput = {
							_parsing_error: `Failed to parse input: ${error}`,
							_raw_input: block.partialInputString,
						};
					}
				}

				toolBlocks.push({
					index: block.index || 0,
					tool: {
						type: 'tool_use',
						id: blockId,
						name: block.name,
						input: parsedInput,
						status: block.status,
					},
					id: blockId,
				});
			}
		}

		// Second pass - reconstruction in order
		const allBlocks = [...textBlocks, ...toolBlocks].sort(
			(a, b) => a.index - b.index,
		);

		for (const block of allBlocks) {
			if ('text' in block) {
				contentBlocks.push({
					type: 'text',
					text: block.text,
					id: block.id,
				});
			} else if ('tool' in block) {
				contentBlocks.push(block.tool);
			}
		}

		logger.info(
			`Extracted ${contentBlocks.length} content blocks from stream response for final output.`,
		);

		return contentBlocks;
	}

	/**
	 * Update thinking status in the database
	 */
	private async updateThinkingStatus(
		messageId: string,
		status: string,
		progress: number,
	): Promise<void> {
		try {
			await MessageModel.update(
				{
					thinkingStatus: status,
					thinkingProgress: progress,
					hasThinking: true,
					thinkingUpdatedAt: new Date(),
				},
				{ where: { id: messageId } },
			);
		} catch (error) {
			logger.error(
				`Failed to update thinking status for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Update thinking content in the database
	 */
	private async updateThinkingContent(
		// Ensure this function is async
		messageId: string,
		content: string,
		progress: number,
	): Promise<void> {
		// Add return type Promise<void>
		try {
			logger.info(
				`Saving ${content.length} chars of thinking content to message ${messageId}`,
			);
			if (content.length > 0) {
				const preview = content.substring(0, 100);
				logger.debug(
					`Thinking content preview: ${preview}${content.length > 100 ? '...' : ''}`,
				);
			} else {
				logger.warn(
					`Attempting to save 0 chars of thinking content for message ${messageId}.`,
				);
			}

			await MessageModel.update(
				// Ensure await is used
				{
					thinkingContent: content,
					thinkingProgress: progress,
					hasThinking: true, // Ensure this is set
					thinkingUpdatedAt: new Date(),
				},
				{ where: { id: messageId } },
			);

			logger.info(
				`Successfully updated thinking content for message ${messageId} with progress ${progress}%`,
			);
		} catch (error) {
			logger.error(
				`Failed to update thinking content for message ${messageId}:`,
				error,
			);
			// Optionally re-throw or handle more gracefully
			// throw error;
		}
	}

	/**
	 * Extract tool calls from Claude response content
	 * Enhanced to better handle multiple parallel tool calls
	 *
	 * @param content Response content array
	 * @returns Array of tool calls
	 */
	extractToolCalls(content: ClaudeResponse['content']): ClaudeToolCall[] {
		if (!content || content.length === 0) {
			return [];
		}

		try {
			// Extract tool calls using custom type guard
			const toolCalls = content
				.filter(
					(
						block,
					): block is ClaudeToolCall => // Use custom type guard
						block !== null &&
						typeof block === 'object' &&
						block.type === 'tool_use' &&
						!!block.id &&
						!!block.name,
				)
				.map((block) => ({
					id: block.id,
					name: block.name,
					input: block.input || {},
					type: block.type, // Keep 'tool_use'
					status: block.status, // Include the status property
				}));

			// Log details about parallel tool calls for analytics
			if (toolCalls.length > 1) {
				logger.info(
					`Extracted ${toolCalls.length} parallel tool calls from Claude response`,
				);

				// Group tools by type for better understanding of parallel call patterns
				const toolsByName = toolCalls.reduce(
					(acc, tool) => {
						acc[tool.name] = (acc[tool.name] || 0) + 1;
						return acc;
					},
					{} as Record<string, number>,
				);

				logger.debug(
					`Tool call distribution: ${JSON.stringify(toolsByName)}`,
				);
			}

			return toolCalls;
		} catch (error) {
			logger.error('Error extracting tool calls:', error);
			return [];
		}
	}

	/**
	 * Extract thinking content from Claude response
	 */
	extractThinkingContent(content: ClaudeResponse['content']): string {
		if (!content || !Array.isArray(content) || content.length === 0) {
			return '';
		}

		try {
			// Extract thinking blocks from the content
			const thinkingContent: string[] = [];
			let thinkingSignature: string | undefined;

			content.forEach((block) => {
				if (
					block !== null &&
					typeof block === 'object' &&
					'type' in block &&
					block.type === 'thinking' &&
					'thinking' in block &&
					typeof block.thinking === 'string'
				) {
					thinkingContent.push(block.thinking);

					// CRITICAL: Capture the signature from the thinking block
					if ('signature' in block && typeof block.signature === 'string') {
						thinkingSignature = block.signature;
						logger.debug(`Extracted thinking signature: ${thinkingSignature.substring(0, 20)}...`);

						// Store the signature where it can be retrieved later
						// This could be in a class property or in the message DB record
						this.latestThinkingSignature = thinkingSignature;
					}
				}
			});

			if (thinkingContent.length === 0) {
				return '';
			}

			// Join all thinking blocks
			return thinkingContent.join('\n\n');
		} catch (error) {
			logger.error('Error extracting thinking content:', error);
			return '';
		}
	}

	/**
	 * Extract text content from Claude response
	 */
	extractTextContent(content: ClaudeResponse['content']): string {
		if (!content || !Array.isArray(content) || content.length === 0) {
			return '';
		}

		const textParts: string[] = [];
		try {
			for (const block of content) {
				// Explicitly check if the block is of type 'text' and has a 'text' property
				if (
					block !== null &&
					typeof block === 'object' &&
					block.type === 'text' && // Check the type discriminant
					typeof block.text === 'string' // Ensure the text property exists and is a string
					// No check for 'id' here
				) {
					// If it meets the criteria, add its text to our list
					textParts.push(block.text);
				}
				// Silently ignore other block types (tool_use, thinking, etc.) for this function
			}

			// Join the collected text parts
			return textParts.join('\n');
		} catch (error) {
			logger.error('Error during text content extraction:', error);
			return ''; // Return empty on error
		}
	}

	/**
	 * Process response content to ensure proper citation formatting.
	 * This version validates the index attribute of <cite> tags
	 * and removes the tags (keeping inner content) if the index is malformed.
	 *
	 * @param content The text content potentially containing citations.
	 * @returns Processed text content.
	 */
	processCitationsInResponse(content: string): string {
		if (
			!content ||
			typeof content !== 'string' ||
			!content.includes('<cite')
		) {
			return content;
		}

		try {
			// Regex to find <cite index="...">...</cite> tags
			// It captures:
			// 1: The value of the index attribute (non-greedy)
			// 2: The inner content between the tags (non-greedy)
			const citationRegex =
				/<cite\s+index="([^"]*?)"\s*>(.*?)<\/antml:cite>/gs;

			// Pattern to validate the index format (e.g., "1-10", "1-10:5", "1-10,12-20")
			const validIndexPattern =
				/^\d+-\d+(?::\d+)?(?:,\s*\d+-\d+(?::\d+)?)*$/;

			const processedContent = content.replace(
				citationRegex,
				(match, indexValue, innerText) => {
					// Validate the captured index attribute value
					if (
						indexValue &&
						validIndexPattern.test(indexValue.trim())
					) {
						// Index looks valid, keep the original tag unchanged
						// logger.debug(`Valid citation found: ${match}`);
						return match;
					} else {
						// Index is missing, empty, or invalid format
						logger.warn(
							`Found malformed or invalid citation index: "${indexValue}". Removing tags, keeping content: "${innerText.substring(0, 50)}..."`,
						);
						// Return only the inner text, effectively removing the invalid tags
						return innerText;
					}
				},
			);

			// Optional: Add checks for stray opening/closing tags if needed

			return processedContent;
		} catch (error) {
			logger.error('Error processing citations in response:', error);
			return content; // Return original content if regex processing fails
		}
	}

	/**
	 * Convert tools to Claude format with enhanced support for parallel tool execution
	 */
	convertToolsToClaudeFormat(tools: any[], toolType?: string): any[] {
		try {
			if (!Array.isArray(tools) || tools.length === 0) {
				return [];
			}

			// Filter by tool type if specified
			let filteredTools = tools;
			if (toolType) {
				filteredTools = tools.filter(
					(tool) => tool.toolType === toolType,
				);
			}

			// Convert filtered tools to Claude format with improved schema handling
			const claudeTools = filteredTools
				.filter(
					(tool) =>
						tool?.function?.name && tool?.function?.parameters,
				)
				.map((tool) => {
					const { name, description, parameters, examples } =
						tool.function;
					const schema = { ...parameters };
					if (!schema.type) schema.type = 'object';

					// Ensure required field is preserved (this might already be handled by spread)
					if (!schema.required && tool.function.required) {
						schema.required = tool.function.required;
					}

					// Enhance property descriptions for required params
					if (
						schema.properties &&
						schema.required &&
						Array.isArray(schema.required)
					) {
						schema.required.forEach((requiredParam: string) => {
							// Added type :string
							if (
								schema.properties[requiredParam] &&
								typeof schema.properties[requiredParam]
									.description === 'string'
							) {
								// Prefix description only if not already prefixed
								if (
									!schema.properties[
										requiredParam
									].description.startsWith('REQUIRED:')
								) {
									schema.properties[
										requiredParam
									].description =
										`REQUIRED: ${schema.properties[requiredParam].description}`;
								}
							} else if (schema.properties[requiredParam]) {
								// If description is missing, add a basic one noting requirement
								schema.properties[requiredParam].description =
									`REQUIRED. (No description provided)`;
							}
						});
					}

					// Add parallel guidance to tool description for knowledge tools
					let enhancedDescription = description;
					if (name === 'retrieve_real_estate_knowledge') {
						enhancedDescription = `${description} For complex queries, multiple calls to this tool with different specific parameters may be needed to gather comprehensive information.`;
					}

					// Build the tool definition
					const toolDefinition: any = {
						name,
						// Use the enhanced description function
						description: this.enhanceToolDescription(
							enhancedDescription,
							schema.required,
						),
						input_schema: schema,
					};

					// Add examples if available
					if (
						examples &&
						Array.isArray(examples) &&
						examples.length > 0
					) {
						// Ensure examples are correctly formatted for Claude (usually just the input part)
						toolDefinition.examples = examples.map((ex) => ({
							input: ex.input || ex,
						})); // Adjust if needed
					}

					logger.debug(
						`Converted tool ${name} to Claude format: ${JSON.stringify(toolDefinition.input_schema.required)}`,
					);
					return toolDefinition;
				});

			logger.debug(
				`Converted ${claudeTools.length} tools to Claude format`,
			);
			return claudeTools;
		} catch (error) {
			logger.error('Error converting tools to Claude format:', error);
			return [];
		}
	}

	/**
	 * Enhance tool description to highlight required parameters
	 */
	private enhanceToolDescription(
		description: string,
		requiredParams?: string[],
	): string {
		if (
			!requiredParams ||
			!Array.isArray(requiredParams) ||
			requiredParams.length === 0
		) {
			return description;
		}
		// Add required parameters to description for clarity only if not already present
		const requiredListString = `Required parameters: [${requiredParams.join(', ')}]`;
		if (
			!description.includes(requiredListString) &&
			!description.includes('Required parameters:')
		) {
			return `${description} ${requiredListString}.`;
		}
		return description;
	}

	/**
	 * Connection Pool Management Methods
	 */

	/**
	 * Get current connection pool statistics
	 * @returns Connection pool statistics including active/free connections, reuse rates, etc.
	 */
	public getConnectionPoolStats(): ConnectionPoolStats {
		return this.connectionPoolManager.getStats();
	}

	/**
	 * Get connection pool health status and monitoring information
	 * @returns Health status, alerts, and monitoring data
	 */
	public getConnectionPoolHealth(): ConnectionPoolMonitor {
		return this.connectionPoolManager.getHealthStatus();
	}

	/**
	 * Reset connection pool statistics (useful for monitoring resets)
	 */
	public resetConnectionPoolStats(): void {
		this.connectionPoolManager.resetStats();
		logger.info('Connection pool statistics reset via ClaudeService');
	}

	/**
	 * Optimize connection pool settings based on current usage patterns
	 * This method analyzes current connection usage and adjusts pool settings automatically
	 */
	public optimizeConnectionPool(): void {
		this.connectionPoolManager.optimizePool();
		logger.info('Connection pool optimization performed');
	}

	/**
	 * Get detailed connection pool configuration
	 * @returns Current connection pool configuration
	 */
	public getConnectionPoolConfig(): ConnectionPoolConfig {
		const agent = this.connectionPoolManager.getHttpsAgent() as any;
		return {
			maxSockets: agent.maxSockets || 50,
			maxFreeSockets: agent.maxFreeSockets || 10,
			timeout: agent.timeout || 60000,
			keepAlive: agent.keepAlive !== false,
			keepAliveMsecs: agent.keepAliveMsecs || 30000,
			maxCachedSessions: agent.maxCachedSessions || 100,
			scheduling: agent.scheduling || 'lifo'
		};
	}

	/**
	 * Log current connection pool status for debugging
	 */
	public logConnectionPoolStatus(): void {
		const stats = this.getConnectionPoolStats();
		const health = this.getConnectionPoolHealth();
		const config = this.getConnectionPoolConfig();

		logger.info('=== Connection Pool Status ===');
		logger.info(`Health: ${health.healthStatus}`);
		logger.info(`Active Connections: ${stats.activeConnections}/${config.maxSockets}`);
		logger.info(`Free Connections: ${stats.freeConnections}/${config.maxFreeSockets}`);
		logger.info(`Connection Reuse Rate: ${((stats.reuseCount / Math.max(stats.createdConnections, 1)) * 100).toFixed(1)}%`);
		logger.info(`Average Connection Age: ${Math.round(stats.averageConnectionAge / 1000)}s`);
		
		if (health.alerts.length > 0) {
			logger.warn(`Alerts: ${health.alerts.join(', ')}`);
		}
		
		logger.info('=== End Connection Pool Status ===');
	}

	/**
	 * Perform connection pool health check and return recommendations
	 * @returns Object with health status and recommended actions
	 */
	public performConnectionPoolHealthCheck(): {
		health: 'healthy' | 'degraded' | 'critical';
		recommendations: string[];
		stats: ConnectionPoolStats;
	} {
		const health = this.getConnectionPoolHealth();
		const stats = this.getConnectionPoolStats();
		const config = this.getConnectionPoolConfig();
		const recommendations: string[] = [];

		// Analyze and provide recommendations
		if (stats.activeConnections > config.maxSockets * 0.8) {
			recommendations.push('Consider increasing maxSockets to handle higher load');
		}

		const reuseRate = stats.reuseCount / Math.max(stats.createdConnections, 1);
		if (reuseRate < 0.5 && stats.createdConnections > 10) {
			recommendations.push('Low connection reuse detected - consider adjusting keepAlive settings');
		}

		if (stats.averageConnectionAge > 300000) { // 5 minutes
			recommendations.push('Connections are aging - consider reducing keepAliveMsecs');
		}

		if (stats.createdConnections - stats.destroyedConnections > config.maxSockets * 2) {
			recommendations.push('Potential connection leak detected - investigate connection cleanup');
		}

		if (recommendations.length === 0) {
			recommendations.push('Connection pool is operating optimally');
		}

		return {
			health: health.healthStatus,
			recommendations,
			stats
		};
	}

	/**
	 * Cleanup connection pool resources (called during service shutdown)
	 */
	public cleanupConnectionPool(): void {
		if (this.connectionPoolManager) {
			this.connectionPoolManager.destroy();
			logger.info('Connection pool cleaned up');
		}
	}

	/**
	 * Destroy the ClaudeService and clean up all resources
	 * This method should be called during application shutdown
	 */
	public destroy(): void {
		logger.info('ClaudeService shutdown initiated');

		// Stop the cleanup interval
		if (this.cleanupInterval) {
			clearInterval(this.cleanupInterval);
			this.cleanupInterval = null;
			logger.debug('Resource cleanup interval stopped');
		}

		// Clean up all active streams
		const activeStreamCount = this.activeStreams.size;
		if (activeStreamCount > 0) {
			logger.info(`Cleaning up ${activeStreamCount} active streams during shutdown`);
			
			for (const [requestId, streamData] of this.activeStreams.entries()) {
				try {
					if (streamData.controller && !streamData.controller.signal.aborted) {
						streamData.controller.abort();
					}
					this.errorRecoverySystem.cleanupRequest(requestId);
				} catch (error: any) {
					logger.error(`[${requestId}] Error during shutdown cleanup: ${error?.message || error}`);
				}
			}
			
			this.activeStreams.clear();
		}

		// Clean up connection pool
		this.cleanupConnectionPool();

		// Clear other maps to prevent memory leaks
		this.contentBlocksMap.clear();
		this.toolCallsMap.clear();

		logger.info('ClaudeService shutdown completed');
	}

	/**
	 * Get current resource usage statistics
	 */
	public getResourceStats(): {
		activeStreams: number;
		memoryUsage?: NodeJS.MemoryUsage;
		oldestStreamAge?: number;
		connectionPoolStats?: any;
	} {
		const stats: any = {
			activeStreams: this.activeStreams.size
		};

		// Add memory usage if available
		if (typeof process !== 'undefined' && process.memoryUsage) {
			stats.memoryUsage = process.memoryUsage();
		}

		// Find oldest stream age
		if (this.activeStreams.size > 0) {
			const now = Date.now();
			let oldestAge = 0;
			for (const streamData of this.activeStreams.values()) {
				const age = now - streamData.startTime;
				if (age > oldestAge) {
					oldestAge = age;
				}
			}
			stats.oldestStreamAge = oldestAge;
		}

		// Add connection pool stats
		if (this.connectionPoolManager) {
			stats.connectionPoolStats = this.connectionPoolManager.getStats();
		}

		return stats;
	}

	/**
	 * Cleanup all resources and intervals to prevent memory leaks
	 * Should be called when shutting down or in tests
	 */
	public cleanup(): void {
		try {
			// Clear cleanup interval
			if (this.cleanupInterval) {
				clearInterval(this.cleanupInterval);
				this.cleanupInterval = null;
			}

			// Cleanup connection pool manager
			if (this.connectionPoolManager) {
				this.connectionPoolManager.destroy();
			}

			// Clear all active streams
			for (const [requestId, streamData] of this.activeStreams.entries()) {
				try {
					if (streamData.controller) {
						streamData.controller.abort();
					}
				} catch (error) {
					// Ignore cleanup errors
				}
			}
			this.activeStreams.clear();

			// Clear other maps
			this.contentBlocksMap.clear();
			this.toolCallsMap.clear();
			this.toolIterationCounts.clear();

			logger.info('ClaudeService cleanup completed');
		} catch (error) {
			logger.error('Error during ClaudeService cleanup:', error);
		}
	}
}

// Create singleton instance
export const claudeService = new ClaudeService();