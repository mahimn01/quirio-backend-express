/**
 * @file WebSocketService.ts
 * Enterprise-grade WebSocket service with comprehensive support for:
 * - Claude 3.7's extended thinking
 * - Multi-phase knowledge gathering
 * - Tool call positioning
 * - Real-time streaming events
 */

import { Server as HTTPServer } from 'http';
import { Server as WebSocketServer } from 'socket.io';
import auth, { verifyToken } from '../middleware/auth';
import logger from '../lib/logger';
import { wsStateManager } from './websocketStateManager';
import {
	Message,
	MessagePhase,
	MessageStatus,
	KnowledgeSource,
} from '../models/message.model';
import { ClaudeToolCall, ThinkingProgress } from './ai/types';
import { 
	WebSocketErrorManager, 
	webSocketErrorManager,
	WebSocketErrorEvent,
	AIErrorEvent,
	RateLimitWarningEvent,
	RateLimitExceededEvent,
	ErrorRecoveryEvent,
	ServiceStatusEvent
} from './websocketErrorManager';
import { AIError, AIErrorType, aiErrorHandler } from './ai/aiErrorHandler';
import { RateLimitStatus } from './ai/aiRateLimiter';

// Import StreamingService type for proper typing
interface StreamingServiceType {
	cancelStream(messageId: string, chatId: string): Promise<void>;
}

/**
 * Enhanced interface for tracking tool positions in messages
 */
type MessageToolPositions = Record<
	string,
	{
		messageText: string; // Current text content
		toolPositions: {
			id: string; // Tool call ID
			name: string; // Tool name
			position: number; // Position in text
			placeholder: string; // Placeholder text for this tool
		}[]; // Array of tool position objects
		lastSequence: number; // Last sequence number received
	}
>;

export interface ThinkingTextChunk {
	// <-- ADD THIS INTERFACE
	chatId: string;
	messageId: string;
	chunk: string;
	sequence: number;
	timestamp: number;
}

/**
 * Interface for tracking tools' sequence and position information
 */
interface ToolTrackingInfo {
	lastSequence: number;
	toolCallSequences: Record<string, number>; // Maps tool call IDs to their sequence numbers
	toolCallPositions: Record<string, number>; // Maps tool call IDs to their positions in text
}

/**
 * Type for knowledge tool events
 */
interface KnowledgeToolEvent {
	chatId: string;
	messageId: string;
	toolCall: {
		id: string;
		name: string;
		status: string;
		inputPreview?: string;
	};
	progress?: number;
	phase?: string;
	timestamp: number;
}

/**
 * Type for thinking progress updates
 */
interface ThinkingUpdate {
	progress: number;
	status: string;
	totalChars?: number;
	completedBlocks?: number;
	timestamp: number;
}

/**
 * Enhanced WebSocketService with robust support for Claude 3.7 features and AI error handling
 */
class WebSocketService {
	private io: WebSocketServer | null = null;
	private userRooms: Map<string, Set<string>> = new Map<
		string,
		Set<string>
	>();
	private chatRooms: Map<string, Set<string>> = new Map<
		string,
		Set<string>
	>();
	private streamingPhases = new Map<
		string,
		| 'thinking'
		| 'knowledge'
		| 'knowledge_deep'
		| 'synthesizing'
		| 'response'
	>();

	// Track per-message attachment parsing indicator with detailed status
	private readingAttachments = new Map<string, boolean>();
	private attachmentStatus = new Map<string, {
		isReading: boolean;
		currentFile?: string;
		progress: number;
		totalFiles: number;
		processedFiles: string[];
		startTime?: number;
	}>();

	// Snapshot caches for late-join streaming recovery
	private messageSnapshots = new Map<string, {
		chatId: string;
		text: string;
		sequence: number;
		status?: string;
		phase?: string;
		toolCalls?: any[];
		toolCallPositions?: any[];
		timestamp: number;
	}>();

	private chatActiveMessages = new Map<string, Set<string>>();

	// Enhanced tracking for tool positions
	private messageToolPositions: MessageToolPositions = {};

	// Enhanced tracking for tool sequence and position information
	private trackMessageTools: Record<string, ToolTrackingInfo> = {};

	// Cache for thinking progress
	private thinkingProgress = new Map<string, ThinkingProgress>();

	// WebSocket Error Manager for structured error handling
	private errorManager: WebSocketErrorManager;

	constructor() {
		// Initialize the error manager
		this.errorManager = webSocketErrorManager;
	}

	/**
	 * Initialize the WebSocket server
	 */
	initialize(server: HTTPServer) {
		logger.info(`[SOCKET] WebSocketService initializing with HTTP server`);
		this.io = new WebSocketServer(server, {
			cors: {
				origin: [
					'https://quirio.vercel.app',
					'https://quirio-git-optimizing-quirio.vercel.app', 
					'https://quirio.io',
					'https://www.quirio.io',
					...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : [])
				],
				methods: ['GET', 'POST'],
				credentials: true,
			},
			// WebSocket timeout configuration for production load balancers
			pingTimeout: 60000,  // 60 seconds - client must respond to ping
			pingInterval: 25000, // 25 seconds - send ping every 25s to keep connection alive
			upgradeTimeout: 30000, // 30 seconds for WebSocket upgrade
			allowEIO3: true, // Support older clients
		});
		logger.info(
			`[SOCKET] WebSocket server created with CORS settings: origin=${process.env.FRONTEND_URL || '*'}`,
		);

		this.io.use(async (socket, next) => {
			const socketId = socket.id;
			const clientIp = socket.handshake.address;
			logger.info(
				`[SOCKET AUTH] Attempt: Socket=${socketId}, IP=${clientIp}`,
			);

			try {
				const token =
					socket.handshake.auth.token ||
					socket.handshake.headers.authorization?.split(' ')[1];

				if (!token) {
					logger.warn(
						`[SOCKET AUTH] Rejected: No token. Socket=${socketId}, IP=${clientIp}`,
					);
					// Use a more specific error code/message
					return next(new Error('AUTH_NO_TOKEN'));
				}

				logger.debug(
					`[SOCKET AUTH] Verifying Token: Socket=${socketId}, Token Snippet=${token.substring(0, 10)}...`,
				);
				const user = await verifyToken(token); // Assume this might return null/undefined or throw

				// --- *** CRITICAL CHECK *** ---
				// Explicitly check if verifyToken returned a valid user *with* a userId
				if (!user || typeof user !== 'object' || !user.userId) {
					logger.error(
						`[SOCKET AUTH] Rejected: Invalid user object returned by verifyToken (User: ${JSON.stringify(user)}). Socket=${socketId}, IP=${clientIp}`,
					);
					// Signal specific authentication failure
					return next(new Error('AUTH_INVALID_USER_DATA'));
				}
				// --- *** END CRITICAL CHECK *** ---

				// If we reach here, user and user.userId are valid
				socket.data.user = user; // Attach user data
				logger.info(
					`[SOCKET AUTH] Success: Socket=${socketId}, UserID=${user.userId}, IP=${clientIp}`,
				);
				next(); // Authentication successful, allow connection
			} catch (error: any) {
				// Catch errors *thrown* by verifyToken (e.g., invalid signature, expired)
				logger.error(
					`[SOCKET AUTH] Failure during token verification: Socket=${socketId}, IP=${clientIp}, Error=${error.message || error}`,
				);
				// Signal specific authentication failure
				next(new Error('AUTH_VERIFY_FAILED'));
			}
		});

		// Initialize the error manager with the WebSocket server
		this.errorManager.initialize(this.io);

		this.io.on('connection', (socket) => {
			const socketId = socket.id;
			logger.info(
				`[SOCKET CONNECT] Connection Event: Socket=${socketId}, IP=${socket.handshake.address}`,
			);

			// This check should now be redundant if the middleware is correct, but keep as safety net
			const userId = socket.data.user?.userId;
			if (!userId) {
				logger.error(
					`[SOCKET CONNECT] Critical Error: User data missing on socket ${socketId} AFTER auth middleware. Disconnecting.`,
				);
				socket.disconnect(true);
				return;
			}
			logger.info(
				`[SOCKET CONNECT] Success: User ${userId} connected. Socket=${socketId}, IP=${socket.handshake.address}`,
			);

			// Register socket with Redis state manager
			wsStateManager.registerSocket(socketId, userId).catch(error => {
				logger.error(`[SOCKET CONNECT] Failed to register socket in Redis: ${error.message}`);
			});

			// Add error event listeners for AI operations
			this.setupErrorEventListeners(socket, userId);

			try {
				socket.join(`user:${userId}`);
				this.trackRoom('user', userId, socket.id);
				// Also register user room in Redis
				wsStateManager.joinRoom(socketId, `user:${userId}`).catch(error => {
					logger.error(`[SOCKET CONNECT] Failed to join user room in Redis: ${error.message}`);
				});
				logger.info(
					`[SOCKET CONNECT] User ${userId} joined user room.`,
				);
			} catch (e: any) {
				logger.error(
					`[SOCKET CONNECT] Error joining user room for ${userId} (Socket=${socketId}): ${e.message}`,
				);
				socket.disconnect(true);
				return;
			}

			// Handle joining chat rooms
			socket.on('join:chat', (chatId) => {
				logger.info(
					`[SOCKET] User ${userId} joining chat ${chatId} with socket ${socketId}`,
				);
				socket.join(`chat:${chatId}`);
				this.trackRoom('chat', chatId, socket.id);
				// Also register in Redis
				wsStateManager.joinRoom(socketId, `chat:${chatId}`).catch(error => {
					logger.error(`[SOCKET] Failed to join chat room in Redis: ${error.message}`);
				});
				logger.debug(
					`[SOCKET] Room tracking updated: chat ${chatId} now has ${this.chatRooms.get(chatId)?.size || 0} connected sockets`,
				);

				// Snapshot-on-join: emit latest streaming state for active messages in this chat (if any)
				try {
					for (const [msgId, snap] of this.messageSnapshots.entries()) {
						if (snap.chatId !== chatId) continue;
						this.io?.to(`chat:${chatId}`).emit('message:update', {
							chatId,
							messageId: msgId,
							status: snap.status || 'streaming',
							phase: snap.phase || 'response',
							text: snap.text,
							sequence: snap.sequence,
							toolCalls: snap.toolCalls,
							toolCallPositions: snap.toolCallPositions,
							timestamp: Date.now(),
						});
					}
				} catch { /* noop */ }
			});

			// Handle leaving chat rooms
			socket.on('leave:chat', (chatId) => {
				logger.info(
					`[SOCKET] User ${userId} leaving chat ${chatId} with socket ${socketId}`,
				);
				socket.leave(`chat:${chatId}`);
				this.untrackRoom('chat', chatId, socket.id);
				// Also remove from Redis
				wsStateManager.leaveRoom(socketId, `chat:${chatId}`).catch(error => {
					logger.error(`[SOCKET] Failed to leave chat room in Redis: ${error.message}`);
				});
				logger.debug(
					`[SOCKET] Room tracking updated: chat ${chatId} now has ${this.chatRooms.get(chatId)?.size || 0} connected sockets`,
				);
			});

			// No-op knowledge toggle in simplified protocol
			socket.on('toggle:knowledge_view', (_data: any) => {
				logger.debug(`[SOCKET] toggle:knowledge_view ignored in simplified protocol (user ${userId})`);
			});

			// No-op thinking toggle in simplified protocol
			socket.on('toggle:thinking_view', (_data: any) => {
				logger.debug(`[SOCKET] toggle:thinking_view ignored in simplified protocol (user ${userId})`);
			});

			// Handle stop message requests
			socket.on('stop:message', async (data: { messageId: string; chatId: string }) => {
				const requestStartTime = Date.now();
				const requestId = `stop-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
				
				try {
					logger.info(
						`[SOCKET] [${requestId}] User ${userId} requesting to stop message ${data.messageId} in chat ${data.chatId}`,
					);

					// Validate request data exists
					if (!data || typeof data !== 'object') {
						logger.warn(
							`[SOCKET] [${requestId}] Invalid stop message request from user ${userId}: invalid data object`,
						);
						socket.emit('message:error', {
							error: 'Invalid request: data object is required',
							timestamp: Date.now(),
							requestId,
						});
						return;
					}

					// Validate messageId is provided and not empty
					if (!data.messageId || typeof data.messageId !== 'string' || data.messageId.trim().length === 0) {
						logger.warn(
							`[SOCKET] [${requestId}] Invalid messageId from user ${userId}: ${data.messageId}`,
						);
						socket.emit('message:error', {
							messageId: data.messageId,
							chatId: data.chatId,
							error: typeof data.messageId !== 'string' ? 'Invalid messageId format' : 'Invalid request: messageId and chatId are required',
							timestamp: Date.now(),
							requestId,
						});
						return;
					}

					// Validate chatId is provided and not empty
					if (!data.chatId || typeof data.chatId !== 'string' || data.chatId.trim().length === 0) {
						logger.warn(
							`[SOCKET] [${requestId}] Invalid chatId from user ${userId}: ${data.chatId}`,
						);
						socket.emit('message:error', {
							messageId: data.messageId,
							chatId: data.chatId,
							error: typeof data.chatId !== 'string' ? 'Invalid chatId format' : 'Invalid request: messageId and chatId are required',
							timestamp: Date.now(),
							requestId,
						});
						return;
					}

					// Enhanced validation: Check if message exists and get its current status
					const message = await Message.findByPk(data.messageId);
					
					if (!message) {
						logger.warn(
							`[SOCKET] [${requestId}] Stop request for non-existent message ${data.messageId} from user ${userId}`,
						);
						socket.emit('message:error', {
							messageId: data.messageId,
							chatId: data.chatId,
							error: 'Message not found',
							type: 'message_not_found',
							timestamp: Date.now(),
							requestId,
						});
						return;
					}

					// Enhanced validation: Check if message is already completed
					const completedStatuses = ['SENT', 'COMPLETE', 'ERROR', 'CANCELLED'];
					if (completedStatuses.includes(message.status)) {
						logger.info(
							`[SOCKET] [${requestId}] No-op: Stop request for already completed message ${data.messageId} (status: ${message.status}) from user ${userId}`,
						);
						
						// Emit a no-op completion event instead of an error
						this.emitCancellationComplete(
							data.chatId,
							data.messageId,
							'no_op_already_complete',
							false,
							{
								originalStatus: message.status,
								reason: `Message already in ${message.status} status`,
								requestId,
							}
						);
						return;
					}

                    // Enhanced validation: Check for duplicate stop requests (treat as idempotent success)
                    const { default: streamingService } = await import('./streamingService');
                    if (streamingService.isDuplicateStopRequest && streamingService.isDuplicateStopRequest(data.messageId)) {
                        logger.warn(
                            `[SOCKET] [${requestId}] Duplicate stop request detected for message ${data.messageId} from user ${userId} — treating as idempotent no-op`,
                        );
                        // Re-emit cancelling state so UI remains consistent
                        this.emitCancellationStart(data.chatId, data.messageId, userId);
                        return;
                    }

					// Emit immediate feedback to indicate cancellation is starting
					this.emitCancellationStart(data.chatId, data.messageId, userId);

					logger.info(
						`[SOCKET] [${requestId}] Emitted cancelling event for message ${data.messageId}, forwarding to StreamingService`,
					);

					// Forward stop request to StreamingService with enhanced context
					await streamingService.cancelStream(data.messageId, data.chatId, {
						requestId,
						userId,
						requestStartTime,
						source: 'websocket',
					});

					const requestDuration = Date.now() - requestStartTime;
					logger.info(
						`[SOCKET] [${requestId}] Successfully processed stop request for message ${data.messageId} in ${requestDuration}ms`,
					);

				} catch (error: any) {
					const requestDuration = Date.now() - requestStartTime;
					logger.error(
						`[SOCKET] [${requestId}] Error handling stop message request from user ${userId} after ${requestDuration}ms: ${error.message || error}`,
						{
							messageId: data?.messageId,
							chatId: data?.chatId,
							userId,
							requestId,
							duration: requestDuration,
							error: error.stack || error.message || error,
						}
					);

					// Enhanced error handling with proper context
					if (data?.chatId && data?.messageId) {
						this.emitCancellationError(
							data.chatId, 
							data.messageId, 
							this.getErrorMessage(error),
							{ 
								userId,
								requestId,
								duration: requestDuration,
								originalError: error.message || error,
								errorType: this.classifyError(error),
							}
						);
					} else {
						// Fallback for cases where we don't have proper data
						socket.emit('message:error', {
							messageId: data?.messageId,
							chatId: data?.chatId,
							error: this.getErrorMessage(error),
							type: 'cancellation_error',
							timestamp: Date.now(),
							requestId,
							duration: requestDuration,
						});
					}
				}
			});

			// Handle disconnection
			socket.on('disconnect', (reason) => {
				logger.info(
					`[SOCKET] User ${userId} disconnected from WebSocket. Socket: ${socketId}, Reason: ${reason}`,
				);
				// Immediate Redis cleanup to prevent state drift
				wsStateManager.unregisterSocket(socketId).then(() => {
					logger.debug(`[SOCKET] Successfully unregistered socket ${socketId} from Redis`);
				}).catch(error => {
					logger.error(`[SOCKET] Failed to unregister socket from Redis: ${error.message}`);
				});
				
				this.cleanupSocket(userId, socket.id);
				logger.debug(
					`[SOCKET] Cleanup completed for socket ${socketId}, user ${userId}`,
				);
			});
		});

		// Start periodic Redis state cleanup
		this.startPeriodicCleanup();

		logger.info('[SOCKET] WebSocket service fully initialized and ready');
	}

	/**
	 * Start periodic cleanup of stale Redis state
	 */
	private startPeriodicCleanup(): void {
		setInterval(async () => {
			try {
				await wsStateManager.cleanupStaleConnections(300000); // 5 minutes
				logger.debug('[SOCKET] Periodic Redis state cleanup completed');
			} catch (error) {
				logger.error(`[SOCKET] Periodic cleanup failed: ${error}`);
			}
		}, 60000); // Run every minute
	}

	/**
	 * Setup error event listeners for AI operations
	 * Requirement 5.1: Add error event listeners and handlers for AI operations
	 */
	private setupErrorEventListeners(socket: any, userId: string): void {
		logger.debug(`[SOCKET] Setting up error event listeners for user ${userId}`);

		// Handle connection errors
		socket.on('error', (error: any) => {
			logger.error(`[SOCKET] Socket error for user ${userId}:`, error);
			this.errorManager.handleConnectionError(socket, error);
		});

		// Handle AI error acknowledgments from frontend
		socket.on('ai:error:ack', (data: { messageId: string; chatId: string; errorId?: string }) => {
			logger.debug(`[SOCKET] AI error acknowledged by user ${userId} for message ${data.messageId}`);
			
			// Clear error recovery context if acknowledged
			if (data.messageId && data.chatId) {
				this.errorManager.clearErrorRecoveryContext(data.messageId, data.chatId);
			}
		});

		// Handle retry requests from frontend
		socket.on('ai:retry', async (data: { messageId: string; chatId: string; attemptCount?: number }) => {
			logger.info(`[SOCKET] Retry request from user ${userId} for message ${data.messageId}`);
			
			try {
				// Track the retry attempt
				this.errorManager.trackErrorRecovery(
					data.messageId,
					data.chatId,
					userId,
					AIErrorType.UNKNOWN, // Will be updated based on actual error
					'retry'
				);

				// Emit retry acknowledgment
				socket.emit('ai:retry:ack', {
					messageId: data.messageId,
					chatId: data.chatId,
					timestamp: Date.now()
				});

				logger.debug(`[SOCKET] Retry acknowledged for message ${data.messageId}`);
			} catch (error: any) {
				logger.error(`[SOCKET] Error handling retry request:`, error);
				
				// Send error back to client
				socket.emit('ai:retry:error', {
					messageId: data.messageId,
					chatId: data.chatId,
					error: 'Failed to process retry request',
					timestamp: Date.now()
				});
			}
		});

		// Handle error recovery status requests
		socket.on('ai:recovery:status', (data: { messageId: string; chatId: string }) => {
			const recoveryContext = this.errorManager.getErrorRecoveryContext(data.messageId, data.chatId);
			
			socket.emit('ai:recovery:status:response', {
				messageId: data.messageId,
				chatId: data.chatId,
				hasRecoveryContext: !!recoveryContext,
				recoveryContext: recoveryContext ? {
					attemptCount: recoveryContext.attemptCount,
					lastAttempt: recoveryContext.lastAttempt,
					recoveryStrategy: recoveryContext.recoveryStrategy,
					errorType: recoveryContext.errorType
				} : null,
				timestamp: Date.now()
			});
		});

		logger.debug(`[SOCKET] Error event listeners setup complete for user ${userId}`);
	}

	/**
	 * Handle AI errors during message streaming
	 * Requirement 5.3: Implement graceful error handling during message streaming
	 */
	public handleAIError(
		chatId: string,
		messageId: string,
		error: any,
		context?: {
			userId?: string;
			operation?: string;
			attemptCount?: number;
		}
	): void {
		// Use centralized error logging to prevent duplicates - the AIError handler will log it properly
		
		try {
			// Check if error is already a classified AIError to avoid double-classification
			let aiError: any;
			if (error && typeof error === 'object' && error.type && error.code && error.userMessage) {
				// This is already a classified AIError, use it directly
				aiError = error;
				logger.debug(`[SOCKET] Using pre-classified AIError: ${aiError.type}/${aiError.code}`);
			} else {
				// Classify the error using the AI error handler
				aiError = aiErrorHandler.classifyError(error, {
					requestId: `ws_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
					userId: context?.userId,
					operation: context?.operation || 'message_streaming',
					attemptCount: context?.attemptCount || 1,
					originalError: error
				});
				logger.debug(`[SOCKET] Classified error as: ${aiError.type}/${aiError.code}`);
			}

			// Handle the error with logging and context tracking only if it wasn't already handled
			if (!error.alreadyHandled) {
				aiErrorHandler.handleError(aiError, {
					userId: context?.userId,
					operation: context?.operation || 'message_streaming',
					attemptCount: context?.attemptCount || 1,
					originalError: error,
					additionalData: { chatId, messageId }
				});
			}

			// Send structured error to frontend via WebSocket
			this.errorManager.sendAIError(
				`user:${context?.userId}`, // Send to user room
				messageId,
				chatId,
				aiError,
				{
					canRetry: aiError.retryable,
					retryDelay: aiErrorHandler.calculateRetryDelay(aiError, context?.attemptCount || 1),
					maxAttempts: this.getMaxRetryAttempts(aiError.type),
					currentAttempt: context?.attemptCount || 1
				}
			);

			// Track error recovery context
			if (context?.userId) {
				this.errorManager.trackErrorRecovery(
					messageId,
					chatId,
					context.userId,
					aiError.type,
					aiError.retryable ? 'retry' : 'manual'
				);
			}

			logger.info(`[SOCKET] AI error handled and sent to frontend: ${aiError.type}/${aiError.code}`);
		} catch (handlingError: any) {
			logger.error(`[SOCKET] Error while handling AI error:`, handlingError);
			
			// Fallback error handling - send basic error message
			this.emitToChat(chatId, 'message:error', {
				messageId,
				chatId,
				error: 'An unexpected error occurred while processing your request',
				type: 'ai_error',
				timestamp: Date.now()
			});
		}
	}

	/**
	 * Handle rate limit warnings and exceeded events
	 * Requirement 5.2: Communicate rate limit status and warnings
	 */
	public handleRateLimitStatus(
		userId: string,
		rateLimitStatus: RateLimitStatus,
		messageId?: string,
		chatId?: string
	): void {
		logger.debug(`[SOCKET] Handling rate limit status for user ${userId}`);

		try {
			// Send rate limit warning if approaching limits
			this.errorManager.sendRateLimitWarning(userId, rateLimitStatus);

			// Send rate limit exceeded if limits are exceeded
			if (!rateLimitStatus.allowed) {
				this.errorManager.sendRateLimitExceeded(
					userId,
					rateLimitStatus,
					messageId,
					chatId
				);

				logger.warn(`[SOCKET] Rate limit exceeded for user ${userId}, tier: ${rateLimitStatus.tier}`);
			}
		} catch (error: any) {
			logger.error(`[SOCKET] Error handling rate limit status:`, error);
		}
	}

	/**
	 * Handle connection recovery after errors
	 * Requirement 5.4: Add connection recovery logic for error scenarios
	 */
	public handleConnectionRecovery(
		chatId: string,
		messageId: string,
		recoveryType: 'automatic' | 'manual' | 'service_restored' = 'automatic'
	): void {
		logger.info(`[SOCKET] Handling connection recovery for message ${messageId}: ${recoveryType}`);

		try {
			// Send recovery event to frontend
			this.errorManager.sendErrorRecovery(
				`chat:${chatId}`,
				messageId,
				chatId,
				recoveryType,
				true // canRetry
			);

			// Clean up any error tracking for this message
			this.errorManager.clearErrorRecoveryContext(messageId, chatId);

			logger.info(`[SOCKET] Connection recovery handled for message ${messageId}`);
		} catch (error: any) {
			logger.error(`[SOCKET] Error handling connection recovery:`, error);
		}
	}

	/**
	 * Send service status updates
	 * Requirement 5.3: Communicate service status changes
	 */
	public sendServiceStatus(
		service: 'ai' | 'rate_limiter' | 'websocket' | 'database',
		status: 'healthy' | 'degraded' | 'unavailable' | 'recovering',
		message: string,
		affectedOperations?: string[],
		estimatedRecovery?: Date
	): void {
		logger.info(`[SOCKET] Sending service status update: ${service} is ${status}`);

		try {
			this.errorManager.sendServiceStatus(
				service,
				status,
				message,
				affectedOperations,
				estimatedRecovery
			);
		} catch (error: any) {
			logger.error(`[SOCKET] Error sending service status:`, error);
		}
	}

	/**
	 * Enhanced message streaming with error handling
	 * Requirement 5.3: Graceful error handling during message streaming
	 */
	public emitMessageUpdateWithErrorHandling(
		chatId: string,
		messageId: string,
		update: any,
		context?: { userId?: string; operation?: string }
	): void {
		try {
			// Call the original message update method
			this.emitMessageUpdate(chatId, messageId, update);
		} catch (error: any) {
			logger.error(`[SOCKET] Error during message update emission:`, error);
			
			// Handle the error gracefully
			this.handleAIError(chatId, messageId, error, {
				userId: context?.userId,
				operation: context?.operation || 'message_update',
				attemptCount: 1
			});
		}
	}

	// Private helper methods

	private getMaxRetryAttempts(errorType: AIErrorType): number {
		switch (errorType) {
			case AIErrorType.RATE_LIMIT:
				return 3;
			case AIErrorType.SERVICE_OVERLOAD:
				return 5;
			case AIErrorType.NETWORK_ERROR:
				return 3;
			case AIErrorType.CONTEXT_LIMIT:
			case AIErrorType.TOOL_ITERATIONS:
			case AIErrorType.AUTHENTICATION:
				return 0; // Not retryable
			default:
				return 1;
		}
	}

	/**
	 * Track a room for a socket
	 */
	private trackRoom(type: 'user' | 'chat', id: string, socketId: string) {
		logger.debug(
			`[SOCKET] Tracking ${type} room: ${id} for socket ${socketId}`,
		);
		const map = type === 'user' ? this.userRooms : this.chatRooms;
		if (!map.has(id)) {
			logger.debug(
				`[SOCKET] Creating new ${type} room tracking set for ID: ${id}`,
			);
			map.set(id, new Set());
		}
		map.get(id)?.add(socketId);
		logger.debug(
			`[SOCKET] ${type} room ${id} now has ${map.get(id)?.size || 0} connected sockets`,
		);
	}

	/**
	 * Remove a socket from a room
	 */
	private untrackRoom(type: 'user' | 'chat', id: string, socketId: string) {
		logger.debug(
			`[SOCKET] Untracking ${type} room: ${id} for socket ${socketId}`,
		);
		const map = type === 'user' ? this.userRooms : this.chatRooms;
		map.get(id)?.delete(socketId);
		logger.debug(
			`[SOCKET] After removal, ${type} room ${id} has ${map.get(id)?.size || 0} connected sockets`,
		);

		if (map.get(id)?.size === 0) {
			logger.debug(
				`[SOCKET] Removing empty ${type} room: ${id} from tracking`,
			);
			map.delete(id);
		}
	}

	/**
	 * Cleanup a socket when disconnected
	 */
	private cleanupSocket(userId: string, socketId: string) {
		logger.debug(
			`[SOCKET] Beginning cleanup for socket ${socketId}, user ${userId}`,
		);

		this.untrackRoom('user', userId, socketId);
		logger.debug(
			`[SOCKET] Removed socket ${socketId} from user ${userId} room`,
		);

		// Clean up any chat rooms this socket was in
		let chatRoomsCleanedCount = 0;
		for (const [chatId, sockets] of this.chatRooms.entries()) {
			if (sockets.has(socketId)) {
				logger.debug(
					`[SOCKET] Removing socket ${socketId} from chat room ${chatId}`,
				);
				this.untrackRoom('chat', chatId, socketId);
				chatRoomsCleanedCount++;
			}
		}
		logger.debug(
			`[SOCKET] Socket ${socketId} removed from ${chatRoomsCleanedCount} chat rooms`,
		);
	}

	/**
	 * Emit an event to a specific user across all their connected devices
	 */
	async emitToUser(userId: string, event: string, data: any) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit ${event} to user ${userId}: WebSocket server not initialized`,
			);
			return;
		}

		logger.info(`[SOCKET] Emitting ${event} to user ${userId}`);
		logger.debug(
			`[SOCKET] Event data for user ${userId}: ${JSON.stringify(data).substring(0, 200)}${JSON.stringify(data).length > 200 ? '...' : ''}`,
		);

		try {
			// Get all sockets for this user from Redis (across all pods)
			const userSockets = await wsStateManager.getUserSockets(userId);
			
			// Filter for sockets on current pod and emit to them
			let localEmissions = 0;
			for (const socketState of userSockets) {
				const socket = this.io.sockets.sockets.get(socketState.socketId);
				if (socket) {
					socket.emit(event, data);
					localEmissions++;
				}
			}

			logger.info(
				`[SOCKET] Event ${event} sent to user ${userId} (${localEmissions} local sockets, ${userSockets.length} total across all pods)`,
			);
		} catch (error) {
			logger.error(`[SOCKET] Failed to emit to user ${userId} via Redis: ${error}. Falling back to local emit.`);
			// Fallback to original method
			this.io.to(`user:${userId}`).emit(event, data);
			const connectedSockets = this.userRooms.get(userId)?.size || 0;
			logger.info(`[SOCKET] Fallback: Event ${event} sent to user ${userId} (${connectedSockets} connected sockets)`);
		}
	}

	/**
	 * Emit an event to all users in a chat
	 */
	async emitToChat(chatId: string, event: string, data: any) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit ${event} to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		logger.info(`[SOCKET] Emitting ${event} to chat ${chatId}`);
		logger.debug(
			`[SOCKET] Event data for chat ${chatId}: ${JSON.stringify(data).substring(0, 200)}${JSON.stringify(data).length > 200 ? '...' : ''}`,
		);

		try {
			// Get all sockets in this chat room from Redis (across all pods)
			const roomSockets = await wsStateManager.getRoomSockets(`chat:${chatId}`);
			
			// Get currently active local sockets for validation
			const activeLocalSocketIds = Array.from(this.io.sockets.sockets.keys());
			
			// Validate and clean up stale Redis entries
			await wsStateManager.validateRoomSockets(`chat:${chatId}`, activeLocalSocketIds);
			
			// Filter for sockets on current pod and emit to them
			let localEmissions = 0;
			let validatedSockets = 0;
			for (const socketState of roomSockets) {
				const socket = this.io.sockets.sockets.get(socketState.socketId);
				if (socket) {
					socket.emit(event, data);
					localEmissions++;
				}
				validatedSockets++;
			}

			logger.info(
				`[SOCKET] Event ${event} sent to chat ${chatId} (${localEmissions} local sockets, ${roomSockets.length} total across all pods, ${validatedSockets} validated)`,
			);
		} catch (error) {
			logger.error(`[SOCKET] Failed to emit to chat ${chatId} via Redis: ${error}. Falling back to local emit.`);
			// Fallback to original method
			this.io.to(`chat:${chatId}`).emit(event, data);
			const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
			logger.info(`[SOCKET] Fallback: Event ${event} sent to chat ${chatId} (${connectedSockets} connected sockets)`);
		}
	}

	/**
	 * Emit cancellation start event with proper payload structure
	 */
	emitCancellationStart(chatId: string, messageId: string, userId?: string) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit cancellation start to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const payload = {
			messageId,
			chatId,
			userId,
			timestamp: Date.now(),
			status: 'cancelling',
		};

		logger.info(
			`[SOCKET] Emitting message:cancelling for message ${messageId} in chat ${chatId}`,
		);

		this.emitToChat(chatId, 'message:cancelling', payload);
	}

	/**
	 * Emit cancellation completion event with proper payload structure
	 */
	emitCancellationComplete(
		chatId: string, 
		messageId: string, 
		method: string = 'unknown',
		claudeStopSuccess: boolean = false,
		additionalData?: any
	) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit cancellation complete to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const payload = {
			messageId,
			chatId,
			timestamp: Date.now(),
			status: 'cancelled',
			method,
			claudeStopSuccess,
			...additionalData,
		};

		logger.info(
			`[SOCKET] Emitting message:cancelled for message ${messageId} in chat ${chatId} (method: ${method})`,
		);

		// CRITICAL FIX: Also emit thinking_complete event if thinking was in progress
		if (additionalData?.thinkingStatus === 'thinking_complete' || additionalData?.thinkingComplete) {
			this.emitToChat(chatId, 'message:thinking_complete', {
				messageId,
				chatId,
				thinkingProgress: 100,
				thinkingStatus: 'thinking_complete',
				thinkingComplete: true,
				timestamp: Date.now(),
			});
			logger.debug(`[SOCKET] Emitted thinking_complete event for cancelled message ${messageId}`);
		}

		this.emitToChat(chatId, 'message:cancelled', payload);
	}

	/**
	 * Emit cancellation error event with proper payload structure
	 */
	emitCancellationError(
		chatId: string, 
		messageId: string, 
		error: string,
		additionalData?: any
	) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit cancellation error to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const payload = {
			messageId,
			chatId,
			timestamp: Date.now(),
			error,
			type: 'cancellation_error',
			...additionalData,
		};

		logger.error(
			`[SOCKET] Emitting message:error for cancellation failure - message ${messageId} in chat ${chatId}: ${error}`,
		);

		this.emitToChat(chatId, 'message:error', payload);
	}

	/**
	 * Get user-friendly error message from error object
	 */
	private getErrorMessage(error: any): string {
		if (typeof error === 'string') {
			return error;
		}
		
		if (error?.message) {
			// Handle specific error types with user-friendly messages
			if (error.message.includes('not found')) {
				return 'Message not found';
			}
			if (error.message.includes('already completed') || error.message.includes('already cancelled')) {
				return 'Message has already been completed';
			}
			if (error.message.includes('duplicate')) {
				return 'Stop request already in progress';
			}
			if (error.message.includes('timeout')) {
				return 'Request timed out';
			}
			if (error.message.includes('network') || error.message.includes('connection')) {
				return 'Network connection error';
			}
			return error.message;
		}
		
		return 'An unexpected error occurred';
	}

	/**
	 * Classify error type for better error handling
	 */
	private classifyError(error: any): string {
		if (typeof error === 'string') {
			if (error.includes('not found')) return 'not_found';
			if (error.includes('already completed')) return 'already_completed';
			if (error.includes('duplicate')) return 'duplicate_request';
			if (error.includes('timeout')) return 'timeout';
			if (error.includes('network') || error.includes('connection')) return 'network_error';
			return 'generic';
		}

		if (error?.message) {
			if (error.message.includes('not found')) return 'not_found';
			if (error.message.includes('already completed') || error.message.includes('already cancelled')) return 'already_completed';
			if (error.message.includes('duplicate')) return 'duplicate_request';
			if (error.message.includes('timeout')) return 'timeout';
			if (error.message.includes('network') || error.message.includes('connection')) return 'network_error';
		}

		if (error?.code) {
			if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED') return 'network_error';
			if (error.code === 'ETIMEDOUT') return 'timeout';
		}

		if (error?.status) {
			if (error.status === 404) return 'not_found';
			if (error.status === 409) return 'duplicate_request';
			if (error.status === 408 || error.status === 504) return 'timeout';
			if (error.status >= 500) return 'server_error';
		}

		return 'generic';
	}

	/**
	 * Initialize tracking for a new message
	 */
	private initializeMessageTracking(messageId: string) {
		logger.debug(
			`[SOCKET] Initializing tool tracking for message ${messageId}`,
		);

		// Initialize sequence and position tracking
		this.trackMessageTools[messageId] = {
			lastSequence: 0,
			toolCallSequences: {},
			toolCallPositions: {},
		};

		// Initialize tool position tracking
		this.messageToolPositions[messageId] = {
			messageText: '',
			toolPositions: [],
			lastSequence: 0,
		};

		logger.debug(`[SOCKET] Tracking initialized for message ${messageId}`);
		// Ensure chatActiveMessages maps message to its chat on first update via emit calls
	}

	/**
	 * Clean up message tracking when done
	 */
	cleanupMessageTracking(messageId: string) {
		logger.debug(
			`[SOCKET] Cleaning up tool position tracking for message ${messageId}`,
		);
		// eslint-disable-next-line @typescript-eslint/no-dynamic-delete
		delete this.messageToolPositions[messageId];
		// eslint-disable-next-line @typescript-eslint/no-dynamic-delete
		delete this.trackMessageTools[messageId];
		this.streamingPhases.delete(messageId);
		this.thinkingProgress.delete(messageId); // Clean up thinking progress
		logger.debug(`[SOCKET] Tracking cleaned up for message ${messageId}`);
	}

	/**
	 * Emit a message update with comprehensive data
	 */
	emitMessageUpdate(chatId: string, messageId: string, update: any) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit message update to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const startTime = Date.now();

		// Enhanced logging with knowledge phase and thinking phase information
		const isKnowledgePhase =
			update.phase === MessagePhase.KNOWLEDGE ||
			update.phase === MessagePhase.KNOWLEDGE_DEEP ||
			update.knowledgePhase === true;

		const isThinkingPhase =
			update.status === MessageStatus.THINKING ||
			update.status === MessageStatus.THINKING_BLOCK_COMPLETE ||
			update.status === MessageStatus.THINKING_COMPLETE ||
			update.thinkingProgress !== undefined;

		logger.info(
			`[SOCKET] MESSAGE_UPDATE: Chat=${chatId}, Message=${messageId}, Status=${update.status}, ` +
				`Phase=${update.phase || 'standard'}, Knowledge=${isKnowledgePhase ? 'yes' : 'no'}, ` +
				`Thinking=${isThinkingPhase ? 'yes' : 'no'}, ` +
				`Progress=${isKnowledgePhase ? update.knowledgeProgress : isThinkingPhase ? update.thinkingProgress : 'N/A'}, ` +
				`Complete=${!!update.complete}`,
		);

		logger.debug(
			`[SOCKET] MESSAGE_UPDATE full details: ${JSON.stringify(update).substring(0, 300)}${JSON.stringify(update).length > 300 ? '...' : ''}`,
		);

		// Track current phase if provided
		if (update.phase) {
			this.streamingPhases.set(messageId, update.phase);
			logger.debug(
				`[SOCKET] Updated phase for message ${messageId}: ${update.phase}`,
			);
		}

		// Track readingAttachments toggle if provided
		if (typeof update.readingAttachments === 'boolean') {
			this.readingAttachments.set(messageId, !!update.readingAttachments);
		}

		// Handle detailed attachment status updates
		if ((update as any).attachmentStatus) {
			const status = (update as any).attachmentStatus;
			this.attachmentStatus.set(messageId, {
				isReading: status.isReading || false,
				currentFile: status.currentFile,
				progress: status.progress || 0,
				totalFiles: status.totalFiles || 0,
				processedFiles: status.processedFiles || [],
				startTime: status.startTime
			});
		}

		// Track thinking progress if provided
		if (update.thinkingProgress !== undefined && update.thinkingStatus) {
			const prev = this.thinkingProgress.get(messageId);
			const prevProg = prev?.progress ?? 0;
			const incoming = typeof update.thinkingProgress === 'number' ? update.thinkingProgress : prevProg;
			const clamped = Math.max(prevProg, Math.min(100, incoming));
			this.thinkingProgress.set(messageId, {
				progress: clamped,
				status: update.thinkingStatus,
				totalChars: update.totalChars,
				completedBlocks: update.completedBlocks,
			});
			update.thinkingProgress = clamped;
		}

		// Add more contextual information
		const enhancedUpdate = {
			...update,
			// Guard: do not allow blank text to overwrite non-empty snapshot during streaming
			text: (() => {
				try {
					const incoming = typeof update.text === 'string' ? update.text : undefined;
					const snap = this.messageSnapshots.get(messageId);
					if (incoming === undefined) return update.text;
					if (!snap || !snap.text) return incoming;
					return incoming.length >= snap.text.length ? incoming : snap.text;
				} catch { return update.text; }
			})(),
			// Reflect current readingAttachments state if provided
			readingAttachments:
				typeof update.readingAttachments === 'boolean'
					? update.readingAttachments
					: this.readingAttachments.get(messageId) || false,
			// Include detailed attachment status
			attachmentStatus: this.attachmentStatus.get(messageId),
			// Include human-readable context based on status and phase
			contextInfo: this.getStatusContext(update.status, update),
			// Include the current phase if available
			phase:
				update.phase ||
				this.streamingPhases.get(messageId) ||
				'standard',
			timestamp: Date.now(),
			// IMPROVED: Always include hasKnowledge flag based on data presence
			hasKnowledge: !!(
				(update.gatheredKnowledge &&
					update.gatheredKnowledge.length > 0) ||
				(update.knowledgeSources && update.knowledgeSources.length > 0)
			),
			// IMPROVED: Include hasThinking flag based on data presence
			hasThinking: !!(
				update.thinkingContent ||
				update.thinkingProgress !== undefined ||
				update.thinkingStatus
			),
			thinkingSignature: update.thinkingSignature,
			// IMPROVED: Ensure consistent visible flag
			visibleInDropdown:
				update.visibleInDropdown ||
				isKnowledgePhase ||
				!!update.knowledgePhase ||
				isThinkingPhase ||
				update.hasThinking ||
				false,
		};

		// For live streaming text updates, bypass throttling for maximum responsiveness
		const isStreamingTextUpdate = (
			(enhancedUpdate.status === 'streaming' || enhancedUpdate.phase === 'response') &&
			typeof (enhancedUpdate as any).text === 'string'
		);
		if (isStreamingTextUpdate) {
			if (this.io) {
				this.io.to(`chat:${chatId}`).emit('message:update', {
					chatId,
					messageId,
					...enhancedUpdate,
				});
			}
			// Do not return; continue to throttle path for any trailing consumers
		}

		// Throttle standard updates per message to reduce bursts (leading + trailing)
		const emitKey = `${chatId}:${messageId}`;
		const minInterval = parseInt(process.env.WS_EMIT_MIN_INTERVAL_MS || '150');
		(this as any)._lastEmit = (this as any)._lastEmit || new Map<string, number>();
		(this as any)._emitTimers = (this as any)._emitTimers || new Map<string, any>();
		const lastTime = (this as any)._lastEmit.get(emitKey) || 0;
		const nowTs = Date.now();
		const doEmit = () => {
			if (!this.io) return;
			this.io.to(`chat:${chatId}`).emit('message:update', {
				chatId,
				messageId,
				...enhancedUpdate,
			});
			(this as any)._lastEmit.set(emitKey, Date.now());
		};
		const delta = nowTs - lastTime;
		if (delta < minInterval) {
			// Schedule a trailing emit only if not already scheduled
			if (!(this as any)._emitTimers.get(emitKey)) {
				const wait = Math.max(0, minInterval - delta);
				const timer = setTimeout(() => {
					doEmit();
					(this as any)._emitTimers.delete(emitKey);
				}, wait);
				(this as any)._emitTimers.set(emitKey, timer);
			}
		} else {
			// Leading edge: emit immediately
			doEmit();
		}

		// Clean up tracking when message completes
		if (
			update.complete ||
			['sent', 'complete', 'error'].includes(update.status)
		) {
			logger.debug(
				`[SOCKET] Message ${messageId} complete, cleaning up tracking`,
			);
			this.cleanupMessageTracking(messageId);
		}

		logger.info(
			`[SOCKET] Emitted message:update for message ${messageId} in ${Date.now() - startTime}ms`,
		);

		// Maintain a lightweight snapshot for gating future updates and late joiners
		try {
			const prevSnap = this.messageSnapshots.get(messageId) || { chatId, text: '', sequence: 0, timestamp: 0 };
			const nextText = typeof enhancedUpdate.text === 'string' ? enhancedUpdate.text : prevSnap.text;
			const nextSeq = Math.max(Number(enhancedUpdate.streamSequence || 0), Number(prevSnap.sequence || 0));
			if (!this.messageSnapshots.has(messageId) || nextText.length >= (prevSnap.text || '').length || nextSeq > (prevSnap.sequence || 0)) {
				this.messageSnapshots.set(messageId, {
					chatId,
					text: nextText,
					sequence: nextSeq,
					status: enhancedUpdate.status,
					phase: enhancedUpdate.phase,
					timestamp: Date.now(),
					toolCalls: enhancedUpdate.toolCalls || prevSnap.toolCalls,
					toolCallPositions: enhancedUpdate.toolCallPositions || prevSnap.toolCallPositions,
				});
			}
		} catch { /* noop */ }
	}

	/**
	 * Enhanced thinking text chunk emission for interleaved thinking
	 */
	emitThinkingTextChunk(
		chatId: string,
		messageId: string,
		chunk: string,
		sequence: number,
		isInterleaved: boolean = false, // NEW PARAMETER
	): void {
		try {
			const payload = {
				chatId,
				messageId,
				chunk,
				sequence,
				chunkLength: chunk.length,
				timestamp: Date.now(),
				isInterleaved, // Flag to indicate interleaved thinking
				type: isInterleaved
					? 'interleaved_thinking_chunk'
					: 'thinking_chunk',
			};

			// Emit to all sockets in the chat
			this.emitToChat(chatId, 'message:thinking_text_chunk', payload);

			// Emit specific interleaved event if applicable
			if (isInterleaved) {
				this.emitToChat(
					chatId,
					'message:interleaved_thinking_chunk',
					payload,
				);
			}

			logger.debug(
				`[WS] Emitted ${isInterleaved ? 'interleaved ' : ''}thinking text chunk for ${messageId}: ${chunk.length} chars`,
			);
		} catch (error) {
			logger.error(`[WS] Error emitting thinking text chunk: ${error}`);
		}
	}

	/**
	 * Emit a phase transition event
	 */
	emitPhaseTransition(
		chatId: string,
		messageId: string,
		fromPhase: any,
		toPhase: any,
	) {
		if (!this.io) {
			return;
		}

		// Log transition
		logger.info(
			`[SOCKET] Emitting phase transition event: ${fromPhase || 'initial'} to ${toPhase} for message ${messageId}`,
		);

		// Knowledge phase transitions
		if (
			toPhase === MessagePhase.KNOWLEDGE &&
			fromPhase !== MessagePhase.KNOWLEDGE
		) {
			// Starting knowledge gathering
			this.io.to(`chat:${chatId}`).emit('message:knowledge_start', {
				chatId,
				messageId,
				timestamp: Date.now(),
			});
			logger.debug(`[SOCKET] Emitted knowledge start event`);
		} else if (
			toPhase === MessagePhase.KNOWLEDGE_DEEP &&
			fromPhase === MessagePhase.KNOWLEDGE
		) {
			// Moving to deep knowledge gathering
			this.io.to(`chat:${chatId}`).emit('message:knowledge_deepen', {
				chatId,
				messageId,
				timestamp: Date.now(),
			});
			logger.debug(`[SOCKET] Emitted knowledge deepen event`);
		} else if (
			toPhase === MessagePhase.RESPONSE &&
			(fromPhase === MessagePhase.KNOWLEDGE ||
				fromPhase === MessagePhase.KNOWLEDGE_DEEP)
		) {
			// Knowledge to response transition
			this.io.to(`chat:${chatId}`).emit('message:knowledge_complete', {
				chatId,
				messageId,
				fromPhase: fromPhase || 'knowledge',
				toPhase: 'response',
				timestamp: Date.now(),
			});
			logger.debug(`[SOCKET] Emitted knowledge complete event`);
		}

		// Thinking phase transitions
		else if (
			toPhase === MessagePhase.RESPONSE &&
			fromPhase === MessagePhase.THINKING
		) {
			// Thinking to response transition
			this.io.to(`chat:${chatId}`).emit('message:thinking_complete', {
				chatId,
				messageId,
				fromPhase: 'thinking',
				toPhase: 'response',
				timestamp: Date.now(),
			});
			logger.debug(`[SOCKET] Emitted thinking complete event`);
		}

		// Standard phase transition (always sent)
		this.io.to(`chat:${chatId}`).emit('message:phase_transition', {
			chatId,
			messageId,
			fromPhase: fromPhase || 'initial',
			toPhase: toPhase,
			timestamp: Date.now(),
		});
	}

	/**
	 * Emit a specialized thinking progress update event
	 */
	emitThinkingUpdate(
		chatId: string,
		messageId: string,
		update: ThinkingProgress,
	) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit thinking update to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		logger.info(
			`[SOCKET] THINKING_UPDATE: Chat=${chatId}, Message=${messageId}, Progress=${update.progress}%, Status=${update.status}`,
		);

		// Cache the thinking progress
		this.thinkingProgress.set(messageId, update);

		// Send specific thinking update event
		this.io.to(`chat:${chatId}`).emit('message:thinking_update', {
			chatId,
			messageId,
			progress: update.progress,
			status: update.status,
			totalChars: update.totalChars,
			completedBlocks: update.completedBlocks,
			timestamp: Date.now(),
		});
	}

	/**
	 * Emit a thinking chunk (only for debug/development purposes)
	 */
	emitThinkingChunk(
		chatId: string,
		messageId: string,
		chunk: string,
		chunkLength: number,
	) {
		if (!this.io || process.env.EMIT_THINKING_CHUNKS !== 'true') {
			return;
		}

		// Only emit minimized chunks to avoid overwhelming the client
		this.io.to(`chat:${chatId}`).emit('message:thinking_text_chunk', {
			messageId,
			chunk: chunk.substring(0, 100) + (chunk.length > 100 ? '...' : ''),
			chunkLength: chunkLength,
			timestamp: Date.now(),
		});
	}

	/**
	 * Enhanced tool call update with full position tracking
	 */
	emitToolCallUpdate(chatId: string, messageId: string, update: any) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit tool call update to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const startTime = Date.now();
		logger.info(
			`[SOCKET] TOOL_CALL_UPDATE: Chat=${chatId}, Message=${messageId}, Tool=${update.toolCall?.name}, Status=${update.status || 'unknown'}`,
		);

		const toolCall = update.toolCall;
		if (!toolCall) {
			logger.warn(
				`[SOCKET] No tool call provided in update for message ${messageId}`,
			);
			return;
		}

		logger.debug(
			`[SOCKET] Tool call details: ${JSON.stringify({
				id: toolCall.id,
				name: toolCall.name,
				status: toolCall.status || update.status,
				inputKeys: Object.keys(toolCall.input || {}),
				inputSize: JSON.stringify(toolCall.input || {}).length,
				position: toolCall.position, // Log position if available
			})}`,
		);

		// Initialize tracking if needed
		if (!this.trackMessageTools[messageId]) {
			this.initializeMessageTracking(messageId);
		}

		// CRITICAL: Track the current sequence number when tool call starts
		if (update.status === 'starting' && this.trackMessageTools[messageId]) {
			// Record the current sequence number for this tool call
			const currentSequence =
				this.trackMessageTools[messageId].lastSequence;
			this.trackMessageTools[messageId].toolCallSequences[toolCall.id] =
				currentSequence;

			logger.debug(
				`[SOCKET] Tool call ${toolCall.id} started at sequence ${currentSequence}`,
			);

			// Enhance the tool call with sequence info
			toolCall.sequence = currentSequence;
		} else if (
			this.trackMessageTools[messageId]?.toolCallSequences[toolCall.id]
		) {
			// For subsequent updates, preserve the original sequence
			toolCall.sequence =
				this.trackMessageTools[messageId].toolCallSequences[
					toolCall.id
				];

			logger.debug(
				`[SOCKET] Using recorded sequence ${toolCall.sequence} for tool call ${toolCall.id}`,
			);
		}

		// ENHANCED: Track tool call position if provided
		if (toolCall.position !== undefined) {
			// Store position in our tracking
			this.trackMessageTools[messageId].toolCallPositions[toolCall.id] =
				toolCall.position;

			// Create structured position information
			const toolPosition = {
				id: toolCall.id,
				name: toolCall.name,
				position: toolCall.position,
				placeholder: `[TOOL_CALL:${toolCall.id}]`,
			};

			// Add to our toolPositions array if not already there
			if (!this.messageToolPositions[messageId]) {
				this.initializeMessageTracking(messageId);
			}

			// Check if this tool call already has a position entry
			const existingPosition = this.messageToolPositions[
				messageId
			].toolPositions.findIndex((p) => p.id === toolCall.id);

			if (existingPosition >= 0) {
				// Update existing position
				this.messageToolPositions[messageId].toolPositions[
					existingPosition
				] = toolPosition;
			} else {
				// Add new position
				this.messageToolPositions[messageId].toolPositions.push(
					toolPosition,
				);
			}

			logger.debug(
				`[SOCKET] Tracked tool call ${toolCall.id} at position ${toolCall.position}`,
			);
		}

		const enhancedToolCall = {
			...toolCall,
			// Add human-readable descriptions
			readableStatus: this.getReadableToolStatus(
				toolCall.status || update.status,
			),
			contextDescription: this.getToolDescription(
				toolCall.name,
				toolCall.input,
			),
			estimatedCompletion: this.estimateToolCompletion(toolCall),
			// Ensure sequence number is included
			sequence:
				toolCall.sequence ||
				this.trackMessageTools[messageId]?.lastSequence ||
				0,
		};

		logger.debug(
			`[SOCKET] Enhanced tool call with sequence ${enhancedToolCall.sequence} and position ${toolCall.position}`,
		);

		// Check room status before emitting
		const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
		logger.info(
			`[SOCKET] Sending message:tool_call to ${connectedSockets} sockets in chat ${chatId}`,
		);

		// ENHANCED: Prepare tool call positions to include in update
		const toolCallPositions =
			this.messageToolPositions[messageId]?.toolPositions || [];

		// Prepare payload and attach canonical renderPlan for inline placement
		const payload: any = {
			chatId,
			messageId,
			toolCall: enhancedToolCall,
			toolCalls: update.toolCalls || [],
			// Include the latest sequence for context
			streamSequence: this.trackMessageTools[messageId]?.lastSequence,
			// Include all tool call sequences for proper ordering
			toolCallSequences:
				this.trackMessageTools[messageId]?.toolCallSequences || {},
			// Include tool call positions for accurate placement
			toolCallPositions,
			status: update.status || toolCall.status || 'processing',
			timestamp: Date.now(),
			phase:
				update.phase ||
				this.streamingPhases.get(messageId) ||
				'response',
		};

		// Attach renderPlan from streamingService canonicalBlocks (robust inline rendering)
		try {
			/* eslint-disable @typescript-eslint/no-var-requires */
			/* eslint-disable global-require */
			const streamingModule = require('./streamingService');
			const streamingSvc = streamingModule.default || streamingModule;
			const stream = streamingSvc?.activeStreams?.get?.(messageId);
			const blocks = (stream as any)?.canonicalBlocks as any[];
			if (Array.isArray(blocks)) {
				const posById = new Map<string, number>(
					(toolCallPositions || []).map((p: any) => [p.id, p.position])
				);
				payload.renderPlan = blocks.map((b: any) => {
					if (b?.type === 'tool_use') {
						const tool: any = b.tool || b.toolCall;
						const id: string | undefined = tool?.id;
						const toolPos = id ? posById.get(id) : undefined;
						return toolPos !== undefined ? { ...b, position: toolPos } : b;
					}
					return b;
				});
			}
			/* eslint-enable global-require */
			/* eslint-enable @typescript-eslint/no-var-requires */
		} catch { /* noop */ }

		// Send the tool call update
		this.io.to(`chat:${chatId}`).emit('message:tool_call', payload);

		logger.info(
			`[SOCKET] Tool call update for ${toolCall.name} emitted in ${Date.now() - startTime}ms with ${toolCallPositions.length} tool positions`,
		);
	}

	/**
	 * Emit knowledge source update event
	 */
	emitKnowledgeSourceUpdate(
		chatId: string,
		messageId: string,
		sources: KnowledgeSource[],
		progress = 0,
	) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit knowledge source update to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const startTime = Date.now();
		logger.info(
			`[SOCKET] KNOWLEDGE_UPDATE: Chat=${chatId}, Message=${messageId}, Sources=${sources.length}, Progress=${progress}%`,
		);

		// Check room status before emitting
		const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
		logger.info(
			`[SOCKET] Sending knowledge:sources to ${connectedSockets} sockets in chat ${chatId}`,
		);

		// Emit new knowledge sources event
		this.io.to(`chat:${chatId}`).emit('knowledge:sources', {
			chatId,
			messageId,
			sources,
			progress,
			timestamp: Date.now(),
		});

		logger.info(
			`[SOCKET] Emitted knowledge:sources for message ${messageId} with ${sources.length} sources in ${Date.now() - startTime}ms`,
		);
	}

	/**
	 * Handle special tool call events during knowledge phase
	 */
	emitKnowledgeToolEvent(
		chatId: string,
		messageId: string,
		toolCall: any,
		status: string,
		progress = 0,
	) {
		if (!this.io) {
			return;
		}

		logger.info(
			`[SOCKET] KNOWLEDGE_TOOL: Chat=${chatId}, Message=${messageId}, Tool=${toolCall.name}, Status=${status}`,
		);

		// Emit the knowledge tool event
		this.io.to(`chat:${chatId}`).emit('knowledge:tool', {
			chatId,
			messageId,
			toolCall: {
				id: toolCall.id,
				name: toolCall.name,
				status: status,
				// Don't include the full input to keep events small
				inputPreview:
					typeof toolCall.input === 'object'
						? Object.keys(toolCall.input).join(', ') + ' parameters'
						: 'No parameters',
			},
			progress,
			timestamp: Date.now(),
			phase: this.streamingPhases.get(messageId) || 'knowledge',
		});
	}

	/**
	 * Emit stream chunk with enhanced position tracking
	 */
	emitStreamChunk(
		chatId: string,
		messageId: string,
		chunk: string,
		fullText: string,
		sequence: number,
		position?: number, // Added position parameter
	) {
		if (!this.io) {
			logger.warn(
				`[SOCKET] Cannot emit stream chunk to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const chunkStartTime = Date.now();
		const chunkPreview = chunk.substring(0, 30).replace(/\n/g, '\\n');
		logger.info(
			`[SOCKET] CHUNK: Chat=${chatId}, Message=${messageId}, Sequence=${sequence}, Position=${position === undefined ? 'N/A' : position}, Size=${chunk.length}, Preview="${chunkPreview}${chunk.length > 30 ? '...' : ''}"`,
		);
		logger.debug(
			`[SOCKET] Full text length: ${fullText.length}, Latest chunk length: ${chunk.length}`,
		);

		// Initialize tracking if needed
		if (!this.trackMessageTools[messageId]) {
			this.initializeMessageTracking(messageId);
		}

		// Update the sequence tracking
		this.trackMessageTools[messageId].lastSequence = sequence;

		// Update the full text tracking
		if (this.messageToolPositions[messageId]) {
			this.messageToolPositions[messageId].messageText = fullText;
			this.messageToolPositions[messageId].lastSequence = sequence;
		}

		// Check room status before emitting
		const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
		if (connectedSockets === 0) {
			logger.warn(
				`[SOCKET] No connected sockets in chat ${chatId} to receive chunk ${sequence}`,
			);
			return;
		}

		// Get current thinking progress for context if available
		const thinkingData = this.thinkingProgress.get(messageId);

		// Emit the chunk with sequence and position information
		const payload: any = {
			chatId,
			messageId,
			chunk,
			sequence,
			// Include the last sequence for context
			lastSequence: this.trackMessageTools[messageId].lastSequence,
			// Include position information if available
			position,
			// Always include current tool positions so UI can align during streaming
			toolCallPositions: (this.messageToolPositions[messageId]?.toolPositions || []).slice(),
			// Include thinking information if available
			thinking: thinkingData,
			// Include current phase
			phase: this.streamingPhases.get(messageId) || 'response',
			timestamp: Date.now(),
		};

		// If we have a canonical block sequence in stream cache, include a render plan
		try {
			/* eslint-disable @typescript-eslint/no-var-requires */
			/* eslint-disable global-require */
			const streamingModule = require('./streamingService');
			const streamingSvc = streamingModule.default || streamingModule;
			const stream = streamingSvc?.activeStreams?.get?.(messageId);
			const blocks = (stream as any)?.canonicalBlocks as any[];
			if (Array.isArray(blocks)) {
				// Enrich tool_use blocks with position when available
				const posById = new Map<string, number>((this.messageToolPositions[messageId]?.toolPositions || []).map((p: any) => [p.id, p.position]));
				payload.renderPlan = blocks.map((b: any) => {
					if (b?.type === 'tool_use') {
						const tool: any = b.tool || b.toolCall;
						const id: string | undefined = tool?.id;
						const toolPos = id ? posById.get(id) : undefined;
						return toolPos !== undefined ? { ...b, position: toolPos } : b;
					}
					return b;
				});
			}
			/* eslint-enable global-require */
			/* eslint-enable @typescript-eslint/no-var-requires */
		} catch { /* noop */ }

		// Snapshot latest state for late join recovery
		try {
			const prev = this.messageSnapshots.get(messageId) || { chatId, text: '', sequence: 0, timestamp: 0 };
			const toolCalls = this.trackMessageTools[messageId] ? undefined : undefined; // keep lightweight
			const toolCallPositions = this.messageToolPositions[messageId]?.toolPositions || prev.toolCallPositions;
			this.messageSnapshots.set(messageId, {
				chatId,
				text: fullText,
				sequence,
				status: 'streaming',
				phase: this.streamingPhases.get(messageId) || 'response',
				timestamp: Date.now(),
				toolCalls: toolCalls || prev.toolCalls,
				toolCallPositions,
			});
		} catch { /* noop */ }

		this.io.to(`chat:${chatId}`).emit('message:chunk', payload);

		// Log sequence milestones for longer responses
		if (sequence % 10 === 0) {
			logger.info(
				`[SOCKET] Milestone: Emitted ${sequence} chunks for message ${messageId}, current text length: ${fullText.length}`,
			);
		}

		// Log performance metrics
		const emitTime = Date.now() - chunkStartTime;
		if (emitTime > 50) {
			// Log slow chunk emissions
			logger.warn(
				`[SOCKET] Slow chunk emission detected: ${emitTime}ms for chunk ${sequence} of message ${messageId}`,
			);
		} else {
			logger.debug(`[SOCKET] Chunk ${sequence} emitted in ${emitTime}ms`);
		}
	}

	/**
	 * Enhanced getStatusContext to be knowledge phase-aware and thinking-aware
	 */
	private getStatusContext(status: string, data: any): any {
		const isKnowledgePhase =
			data.phase === MessagePhase.KNOWLEDGE ||
			data.phase === MessagePhase.KNOWLEDGE_DEEP ||
			data.knowledgePhase === true;

		const isThinkingPhase =
			data.status === MessageStatus.THINKING ||
			data.status === MessageStatus.THINKING_BLOCK_COMPLETE ||
			data.status === MessageStatus.THINKING_COMPLETE ||
			data.thinkingProgress !== undefined;

		logger.debug(
			`[SOCKET] Getting status context for status: ${status}, phase: ${data.phase || 'standard'}, knowledge: ${isKnowledgePhase}, thinking: ${isThinkingPhase}`,
		);

		// First handle thinking-specific statuses
		if (isThinkingPhase) {
			switch (status) {
				case 'thinking':
					return {
						message: 'Thinking about your question...',
						icon: 'brain',
						phase: 'thinking',
						progress: data.thinkingProgress || 0,
					};

				case 'thinking_block_complete':
					return {
						message: 'Processing thoughts...',
						icon: 'brain',
						phase: 'thinking',
						progress: data.thinkingProgress || 50,
					};

				case 'thinking_complete':
					return {
						message: 'Thinking complete, formulating response...',
						icon: 'check-circle',
						phase: 'thinking',
						progress: 100,
					};
			}
		}

		// Then handle knowledge-specific statuses
		if (isKnowledgePhase) {
			switch (status) {
				case 'thinking':
				case 'gathering':
					return {
						message:
							data.knowledgeSummary || 'Gathering information...',
						icon: 'search',
						phase: 'knowledge',
						progress: data.knowledgeProgress || 0,
					};

				case 'gathering_deep':
					return {
						message:
							data.knowledgeSummary ||
							'Exploring deeper knowledge...',
						icon: 'database',
						phase: 'knowledge_deep',
						progress: data.knowledgeProgress || 50,
					};

				case 'synthesizing':
					return {
						message:
							data.knowledgeSummary ||
							'Synthesizing knowledge...',
						icon: 'git-merge',
						phase: 'knowledge',
						progress: data.knowledgeProgress || 80,
					};

				case 'tool_starting':
				case 'tool_running':
				case 'tool_complete': {
					// In knowledge phase, make tool calls visible but with knowledge context
					const toolName =
						this.formatToolName(data.toolName) ||
						'information source';
					return {
						message: `Accessing ${toolName}...`,
						icon: 'database',
						phase: 'knowledge',
						progress: data.knowledgeProgress || null,
						toolName: data.toolName,
						knowledgePhase: true,
					};
				}
			}
		} else if (data.phase === 'response') {
			if (status === 'forming') {
				return {
					message: 'Forming response...',
					icon: 'pen-tool',
					phase: 'response',
				};
			}
		}

		// Fall back to standard status contexts
		const context = (() => {
			switch (status) {
				case 'summarizing':
					return {
						message: 'Summarizing context...',
						icon: 'git-merge',
						phase: 'response',
					};
				case 'thinking':
					return {
						message: 'Thinking about your question...',
						icon: 'brain',
					};
				case 'gathering':
					return {
						message: 'Gathering information...',
						icon: 'search',
					};
				case 'gathering_deep':
					return {
						message: 'Exploring deeper knowledge...',
						icon: 'database',
					};
				case 'synthesizing':
					return {
						message: 'Synthesizing knowledge...',
						icon: 'git-merge',
					};
				case 'forming':
					return {
						message: 'Crafting response...',
						icon: 'pen-tool',
					};
				case 'streaming':
					return {
						message: 'Writing a response...',
						icon: 'pen',
					};
				case 'tool_starting':
					return {
						message: `Preparing to use ${this.formatToolName(data.toolName)}...`,
						icon: 'tool',
						toolName: data.toolName,
					};
				case 'tool_running':
					return {
						message: `Using ${this.formatToolName(data.toolName)}...`,
						icon: 'cog',
						toolName: data.toolName,
						toolAction: data.toolAction,
					};
				case 'tool_complete':
					return {
						message: `Completed task with ${this.formatToolName(data.toolName)}`,
						icon: 'check-circle',
						toolName: data.toolName,
					};
				case 'finishing':
					return {
						message: 'Finalizing response...',
						icon: 'check',
					};
				default:
					logger.debug(
						`[SOCKET] No specific context found for status: ${status}`,
					);
					return {};
			}
		})();

		logger.debug(
			`[SOCKET] Created context for status ${status}: ${JSON.stringify(context)}`,
		);
		return context;
	}

	/**
	 * Format tool name for display
	 */
	private formatToolName(name = ''): string {
		if (!name) {
			logger.debug(`[SOCKET] Empty tool name provided, using default`);
			return 'tool';
		}
		const formatted = name
			.replace(/_/g, ' ')
			.replace(/\b\w/g, (c) => c.toUpperCase());
		logger.debug(
			`[SOCKET] Formatted tool name: "${name}" -> "${formatted}"`,
		);
		return formatted;
	}

	/**
	 * Get readable tool status
	 */
	private getReadableToolStatus(status: string): string {
		if (!status) {
			logger.debug(`[SOCKET] Empty tool status provided, using default`);
			return 'Processing';
		}

		const readableStatus = (() => {
			switch (status) {
				case 'starting':
					return 'Starting';
				case 'in_progress':
					return 'In progress';
				case 'processing':
					return 'Processing';
				case 'ready':
					return 'Ready';
				case 'complete':
					return 'Complete';
				default:
					return status || 'Processing';
			}
		})();

		logger.debug(
			`[SOCKET] Converted tool status: "${status}" -> "${readableStatus}"`,
		);
		return readableStatus;
	}

	/**
	 * Get human-readable tool description
	 */
	public getToolDescription(toolName: string, input?: any): string {
		if (!toolName) {
			logger.debug(`[SOCKET] No tool name provided for description`);
			return 'Processing your request';
		}

		logger.debug(
			`[SOCKET] Getting description for tool ${toolName} with input: ${JSON.stringify(input || {})}`,
		);

		const description = (() => {
			switch (toolName) {
				case 'lookup_property_data':
					if (input?.action === 'get_active_listings') {
						return 'Searching for active property listings';
					} else if (input?.propertyId) {
						return `Getting details for property #${input.propertyId}`;
					}
					return 'Looking up property information';

				case 'manage_client_information':
					if (input?.action === 'update_client_details') {
						return 'Updating client information';
					} else if (input?.action === 'get_client_details') {
						return 'Retrieving client details';
					}
					return 'Managing client information';

				case 'retrieve_real_estate_knowledge':
					if (input?.query) {
						const queryPreview =
							input.query.length > 30
								? input.query.substring(0, 30) + '...'
								: input.query;
						return `Retrieving knowledge about: ${queryPreview}`;
					}
					return 'Retrieving real estate knowledge';

				case 'retrieve_document_content':
					return 'Retrieving document contents';

				case 'generate_ui_controls':
					return 'Preparing interactive controls';

				default:
					return `Using ${toolName.replace(/_/g, ' ')}`;
			}
		})();

		logger.debug(
			`[SOCKET] Generated description for tool ${toolName}: "${description}"`,
		);
		return description;
	}

	/**
	 * Provide estimated completion time based on tool
	 */
	private estimateToolCompletion(toolCall: any): string {
		// This could be based on historical data or complexity
		const toolName = toolCall.name || '';
		logger.debug(
			`[SOCKET] Estimating completion time for tool: ${toolName}`,
		);

		const estimates: Record<string, string> = {
			lookup_property_data: '5-10 seconds',
			manage_client_information: '3-5 seconds',
			retrieve_real_estate_knowledge: '5-15 seconds',
			retrieve_document_content: '5-8 seconds',
			generate_ui_controls: '2-3 seconds',
		};

		const estimate = estimates[toolName] || 'a moment';
		logger.debug(
			`[SOCKET] Estimated completion time for ${toolName}: "${estimate}"`,
		);
		return estimate;
	}

	/**
	 * Start attachment reading for a message with detailed tracking
	 */
	startAttachmentReading(chatId: string, messageId: string, totalFiles: number): void {
		const status = {
			isReading: true,
			progress: 0,
			totalFiles,
			processedFiles: [],
			startTime: Date.now()
		};

		this.attachmentStatus.set(messageId, status);
		this.readingAttachments.set(messageId, true);

		// Emit update immediately
		this.emitMessageUpdate(chatId, messageId, { 
			readingAttachments: true,
			attachmentStatus: status
		});

		logger.info(`[SOCKET] Started attachment reading for message ${messageId}: ${totalFiles} files`);
	}

	/**
	 * Update attachment reading progress with current file name
	 */
	updateAttachmentProgress(chatId: string, messageId: string, currentFile: string, completed: number): void {
		const existing = this.attachmentStatus.get(messageId);
		if (!existing || !existing.isReading) return;

		const status = {
			...existing,
			currentFile,
			progress: Math.round((completed / existing.totalFiles) * 100),
			processedFiles: [...new Set([...existing.processedFiles, ...Array.from({ length: completed }, (_, i) => `file_${i + 1}`)])]
		};

		this.attachmentStatus.set(messageId, status);

		// Emit progress update
		this.emitMessageUpdate(chatId, messageId, { 
			readingAttachments: true,
			attachmentStatus: status
		});

		logger.info(`[SOCKET] Attachment progress for ${messageId}: ${currentFile} (${completed}/${existing.totalFiles})`);
	}

	/**
	 * Complete attachment reading
	 */
	completeAttachmentReading(chatId: string, messageId: string): void {
		const existing = this.attachmentStatus.get(messageId);
		
		// Clear the attachment status
		this.attachmentStatus.delete(messageId);
		this.readingAttachments.set(messageId, false);

		// Emit completion
		this.emitMessageUpdate(chatId, messageId, { 
			readingAttachments: false,
			attachmentStatus: null
		});

		const duration = existing?.startTime ? Date.now() - existing.startTime : 0;
		logger.info(`[SOCKET] Completed attachment reading for message ${messageId} in ${duration}ms`);
	}

	/**
	 * Send current attachment status to a specific socket (for reconnections)
	 */
	sendAttachmentStatusToSocket(socket: any, chatId: string, messageId: string): void {
		const status = this.attachmentStatus.get(messageId);
		if (status?.isReading) {
			socket.emit('message:attachment_progress', {
				chatId,
				messageId,
				...status,
				timestamp: Date.now()
			});
		}
	}

	// Get instance (singleton pattern)
	static getInstance(): WebSocketService {
		if (!WebSocketService.instance) {
			logger.info(`[SOCKET] Creating new WebSocketService instance`);
			WebSocketService.instance = new WebSocketService();
		}
		return WebSocketService.instance;
	}

	private static instance: WebSocketService;
}

export default WebSocketService.getInstance();
