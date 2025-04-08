// Enhanced WebSocketService with complete tool position tracking

import { Server as HTTPServer } from 'http';
import { Server as WebSocketServer } from 'socket.io';
import auth, { verifyToken } from '../middleware/auth';
import logger from '../lib/logger';
import { MessagePhase, KnowledgeSource } from '../models/message.model';

// Enhanced interface for tracking tool positions in messages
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

// Interface for tracking tools' sequence and position information
interface ToolTrackingInfo {
	lastSequence: number;
	toolCallSequences: Record<string, number>; // Maps tool call IDs to their sequence numbers
	toolCallPositions: Record<string, number>; // Maps tool call IDs to their positions in text
}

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
		'thinking' | 'knowledge' | 'response'
	>();

	// Enhanced tracking for tool positions
	private messageToolPositions: MessageToolPositions = {};

	// Enhanced tracking for tool sequence and position information
	private trackMessageTools: Record<string, ToolTrackingInfo> = {};

	initialize(server: HTTPServer) {
		logger.info(`[STREAM] WebSocketService initializing with HTTP server`);
		this.io = new WebSocketServer(server, {
			cors: {
				origin: process.env.FRONTEND_URL || '*',
				methods: ['GET', 'POST'],
				credentials: true,
			},
		});
		logger.info(
			`[STREAM] WebSocket server created with CORS settings: origin=${process.env.FRONTEND_URL || '*'}`,
		);

		this.io.use(async (socket, next) => {
			const socketId = socket.id;
			logger.info(
				`[STREAM] Socket ${socketId} authentication attempt started`,
			);
			try {
				const token =
					socket.handshake.auth.token ||
					socket.handshake.headers.authorization?.split(' ')[1];

				if (!token) {
					logger.warn(
						`[STREAM] Socket ${socketId} rejected: No authentication token provided`,
					);
					return next(
						new Error('Authentication error: Token required'),
					);
				}

				logger.debug(
					`[STREAM] Socket ${socketId} verifying token: ${token.substring(0, 10)}...`,
				);
				// Use the verifyToken function instead of the middleware
				const user = await verifyToken(token);
				socket.data.user = user;
				logger.info(
					`[STREAM] Socket ${socketId} authenticated successfully for user ${user.userId}`,
				);
				next();
			} catch (error) {
				logger.error(
					`[STREAM] Socket ${socketId} authentication failed:`,
					error,
				);
				next(new Error('Authentication error'));
			}
		});

		this.io.on('connection', (socket) => {
			const socketId = socket.id;
			const userId = socket.data.user?.userId;
			if (!userId) {
				logger.warn(
					`[STREAM] Socket ${socketId} connected without valid user ID, disconnecting`,
				);
				socket.disconnect(true);
				return;
			}

			logger.info(
				`[STREAM] User ${userId} connected to WebSocket with socket ${socketId}`,
			);

			// Join user's room for user-specific messages
			socket.join(`user:${userId}`);
			this.trackRoom('user', userId, socket.id);
			logger.info(
				`[STREAM] User ${userId} joined their user-specific room`,
			);

			// Handle joining chat rooms
			socket.on('join:chat', (chatId) => {
				logger.info(
					`[STREAM] User ${userId} joining chat ${chatId} with socket ${socketId}`,
				);
				socket.join(`chat:${chatId}`);
				this.trackRoom('chat', chatId, socket.id);
				logger.debug(
					`[STREAM] Room tracking updated: chat ${chatId} now has ${this.chatRooms.get(chatId)?.size || 0} connected sockets`,
				);
			});

			// Handle leaving chat rooms
			socket.on('leave:chat', (chatId) => {
				logger.info(
					`[STREAM] User ${userId} leaving chat ${chatId} with socket ${socketId}`,
				);
				socket.leave(`chat:${chatId}`);
				this.untrackRoom('chat', chatId, socket.id);
				logger.debug(
					`[STREAM] Room tracking updated: chat ${chatId} now has ${this.chatRooms.get(chatId)?.size || 0} connected sockets`,
				);
			});

			// Handle disconnection
			socket.on('disconnect', (reason) => {
				logger.info(
					`[STREAM] User ${userId} disconnected from WebSocket. Socket: ${socketId}, Reason: ${reason}`,
				);
				this.cleanupSocket(userId, socket.id);
				logger.debug(
					`[STREAM] Cleanup completed for socket ${socketId}, user ${userId}`,
				);
			});
		});

		logger.info('[STREAM] WebSocket service fully initialized and ready');
	}

	private trackRoom(type: 'user' | 'chat', id: string, socketId: string) {
		logger.debug(
			`[STREAM] Tracking ${type} room: ${id} for socket ${socketId}`,
		);
		const map = type === 'user' ? this.userRooms : this.chatRooms;
		if (!map.has(id)) {
			logger.debug(
				`[STREAM] Creating new ${type} room tracking set for ID: ${id}`,
			);
			map.set(id, new Set());
		}
		map.get(id)?.add(socketId);
		logger.debug(
			`[STREAM] ${type} room ${id} now has ${map.get(id)?.size || 0} connected sockets`,
		);
	}

	private untrackRoom(type: 'user' | 'chat', id: string, socketId: string) {
		logger.debug(
			`[STREAM] Untracking ${type} room: ${id} for socket ${socketId}`,
		);
		const map = type === 'user' ? this.userRooms : this.chatRooms;
		map.get(id)?.delete(socketId);
		logger.debug(
			`[STREAM] After removal, ${type} room ${id} has ${map.get(id)?.size || 0} connected sockets`,
		);

		if (map.get(id)?.size === 0) {
			logger.debug(
				`[STREAM] Removing empty ${type} room: ${id} from tracking`,
			);
			map.delete(id);
		}
	}

	private cleanupSocket(userId: string, socketId: string) {
		logger.debug(
			`[STREAM] Beginning cleanup for socket ${socketId}, user ${userId}`,
		);

		this.untrackRoom('user', userId, socketId);
		logger.debug(
			`[STREAM] Removed socket ${socketId} from user ${userId} room`,
		);

		// Clean up any chat rooms this socket was in
		let chatRoomsCleanedCount = 0;
		for (const [chatId, sockets] of this.chatRooms.entries()) {
			if (sockets.has(socketId)) {
				logger.debug(
					`[STREAM] Removing socket ${socketId} from chat room ${chatId}`,
				);
				this.untrackRoom('chat', chatId, socketId);
				chatRoomsCleanedCount++;
			}
		}
		logger.debug(
			`[STREAM] Socket ${socketId} removed from ${chatRoomsCleanedCount} chat rooms`,
		);
	}

	// Emit events to clients
	emitToUser(userId: string, event: string, data: any) {
		if (!this.io) {
			logger.warn(
				`[STREAM] Cannot emit ${event} to user ${userId}: WebSocket server not initialized`,
			);
			return;
		}

		logger.info(`[STREAM] Emitting ${event} to user ${userId}`);
		logger.debug(
			`[STREAM] Event data for user ${userId}: ${JSON.stringify(data).substring(0, 200)}${JSON.stringify(data).length > 200 ? '...' : ''}`,
		);

		this.io.to(`user:${userId}`).emit(event, data);

		const connectedSockets = this.userRooms.get(userId)?.size || 0;
		logger.info(
			`[STREAM] Event ${event} sent to user ${userId} (${connectedSockets} connected sockets)`,
		);
	}

	emitToChat(chatId: string, event: string, data: any) {
		if (!this.io) {
			logger.warn(
				`[STREAM] Cannot emit ${event} to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
		logger.info(
			`[STREAM] Emitting ${event} to chat ${chatId} with ${connectedSockets} connected sockets`,
		);
		logger.debug(
			`[STREAM] Event data for chat ${chatId}: ${JSON.stringify(data).substring(0, 200)}${JSON.stringify(data).length > 200 ? '...' : ''}`,
		);

		this.io.to(`chat:${chatId}`).emit(event, data);
		logger.info(`[STREAM] Event ${event} sent to chat ${chatId}`);
	}

	// Initialize tracking for a new message
	private initializeMessageTracking(messageId: string) {
		logger.debug(
			`[STREAM] Initializing tool tracking for message ${messageId}`,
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

		logger.debug(`[STREAM] Tracking initialized for message ${messageId}`);
	}

	// Clean up message tracking when done
	cleanupMessageTracking(messageId: string) {
		logger.debug(
			`[STREAM] Cleaning up tool position tracking for message ${messageId}`,
		);
		delete this.messageToolPositions[messageId];
		delete this.trackMessageTools[messageId];
		this.streamingPhases.delete(messageId);
		logger.debug(`[STREAM] Tracking cleaned up for message ${messageId}`);
	}

	/**
	 * Emit message update with advanced knowledge phase support
	 */
	emitMessageUpdate(chatId: string, messageId: string, update: any) {
		if (!this.io) {
			logger.warn(
				`[STREAM] Cannot emit message update to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}
	
		const startTime = Date.now();
	
		// Enhanced logging with knowledge phase information
		const isKnowledgePhase =
			update.phase === MessagePhase.KNOWLEDGE ||
			update.phase === MessagePhase.KNOWLEDGE_DEEP ||
			update.knowledgePhase === true;
	
		logger.info(
			`[STREAM] MESSAGE_UPDATE: Chat=${chatId}, Message=${messageId}, Status=${update.status}, ` +
				`Phase=${update.phase || 'standard'}, Knowledge=${isKnowledgePhase ? 'yes' : 'no'}, ` +
				`Progress=${update.knowledgeProgress || 'N/A'}, Complete=${!!update.complete}`,
		);
	
		logger.debug(
			`[STREAM] MESSAGE_UPDATE full details: ${JSON.stringify(update).substring(0, 300)}${JSON.stringify(update).length > 300 ? '...' : ''}`,
		);
	
		// Track current phase if provided
		if (update.phase) {
			this.streamingPhases.set(messageId, update.phase);
			logger.debug(
				`[STREAM] Updated phase for message ${messageId}: ${update.phase}`,
			);
		}
	
		// Add more contextual information
		const enhancedUpdate = {
			...update,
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
				(update.gatheredKnowledge && update.gatheredKnowledge.length > 0) || 
				(update.knowledgeSources && update.knowledgeSources.length > 0)
			),
			// IMPROVED: Ensure consistent visible flag
			visibleInDropdown: update.visibleInDropdown || isKnowledgePhase || !!update.knowledgePhase || false
		};
	
		// Enhanced knowledge phase information
		if (isKnowledgePhase || update.knowledgePhase === true || enhancedUpdate.hasKnowledge) {
			// Ensure all knowledge data is included in the event
			const knowledgeUpdate = {
				chatId,
				messageId,
				phase: enhancedUpdate.phase || 'knowledge',
				progress: enhancedUpdate.knowledgeProgress || 0,
				summary:
					enhancedUpdate.knowledgeSummary ||
					'Gathering information...',
				// Include both new sources and all existing sources
				sources: enhancedUpdate.newKnowledgeSources || [],
				allKnowledgeSources: enhancedUpdate.knowledgeSources || [],
				// Include full gathered knowledge if available
				gatheredKnowledge: enhancedUpdate.gatheredKnowledge || '',
				toolResults: enhancedUpdate.knowledgeToolResults || [],
				knowledgeContext: enhancedUpdate.knowledgeContext || {
					isGathering: enhancedUpdate.knowledgeProgress < 100,
					progress: enhancedUpdate.knowledgeProgress || 0,
					phase: enhancedUpdate.phase || 'knowledge',
					sourceCount: (enhancedUpdate.knowledgeSources || []).length,
					displaySummary:
						enhancedUpdate.knowledgeSummary ||
						'Gathering information...',
				},
				status: enhancedUpdate.status,
				timestamp: Date.now(),
				// Additional flags for the frontend to properly process
				knowledgePhase: true,
				isComplete: enhancedUpdate.knowledgeProgress === 100,
				visibleInDropdown: true, // Flag to ensure it's displayed in dropdown
				hasKnowledge: enhancedUpdate.hasKnowledge
			};
	
			// Send a specialized knowledge update event - this ensures knowledge appears in dropdown
			this.io
				.to(`chat:${chatId}`)
				.emit('message:knowledge_update', knowledgeUpdate);
	
			// For knowledge complete events, send a specific completion event
			if (knowledgeUpdate.isComplete) {
				this.io
					.to(`chat:${chatId}`)
					.emit('message:knowledge_complete', {
						chatId,
						messageId,
						summary: knowledgeUpdate.summary,
						sourceCount: knowledgeUpdate.allKnowledgeSources.length,
						timestamp: Date.now(),
						hasKnowledge: true
					});
			}
	
			logger.debug(
				`[STREAM] Sent knowledge-specific update event with ${knowledgeUpdate.sources.length} sources, ` +
					`progress: ${knowledgeUpdate.progress}%, summary: "${knowledgeUpdate.summary?.substring(0, 50) || 'N/A'}..."`,
			);
		}
	
		// For completed messages, ensure we always include knowledge data in the update
		if (update.complete || update.status === 'sent') {
			// Ensure knowledge data is preserved in complete messages for dropdown visibility
			enhancedUpdate.visibleInDropdown = true;
	
			// IMPROVED: Always emit a knowledge data event for completed messages
			// This ensures knowledge data is available in the dropdown for all messages
			this.io.to(`chat:${chatId}`).emit('message:knowledge_saved', {
				chatId,
				messageId,
				hasKnowledge: enhancedUpdate.hasKnowledge,
				knowledgeSummary: enhancedUpdate.knowledgeSummary,
				timestamp: Date.now(),
			});
		}
	
		// Include sequence and position information
		if (this.trackMessageTools[messageId]) {
			// Include the latest sequence number
			enhancedUpdate.lastSequence =
				this.trackMessageTools[messageId].lastSequence;
	
			// Include tool call sequences for proper ordering
			enhancedUpdate.toolCallSequences =
				this.trackMessageTools[messageId].toolCallSequences;
	
			// Include tool call positions for accurate placement
			if (
				this.messageToolPositions[messageId]?.toolPositions.length > 0
			) {
				enhancedUpdate.toolCallPositions =
					this.messageToolPositions[messageId].toolPositions;
	
				logger.debug(
					`[STREAM] Including ${enhancedUpdate.toolCallPositions.length} tool positions in message update`,
				);
			}
		}
	
		// Check room status before emitting
		const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
		logger.info(
			`[STREAM] Sending message:update to ${connectedSockets} sockets in chat ${chatId}`,
		);
	
		// Standard message update event (always sent)
		this.io.to(`chat:${chatId}`).emit('message:update', {
			chatId,
			messageId,
			...enhancedUpdate,
		});
	
		// Emit phase transition events
		const previousPhase = this.streamingPhases.get(messageId);
		if (update.phase && update.phase !== previousPhase) {
			this.emitPhaseTransition(
				chatId,
				messageId,
				previousPhase,
				update.phase,
			);
		}
	
		// Clean up tracking when message completes
		if (
			update.complete ||
			['sent', 'complete', 'error'].includes(update.status)
		) {
			logger.debug(
				`[STREAM] Message ${messageId} complete, cleaning up tracking`,
			);
			this.cleanupMessageTracking(messageId);
			// Also clean up phase tracking
			this.streamingPhases.delete(messageId);
		}
	
		logger.info(
			`[STREAM] Emitted message:update for message ${messageId} in ${Date.now() - startTime}ms`,
		);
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
			`[STREAM] Emitting phase transition event: ${fromPhase || 'initial'} to ${toPhase} for message ${messageId}`,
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
			logger.debug(`[STREAM] Emitted knowledge start event`);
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
			logger.debug(`[STREAM] Emitted knowledge deepen event`);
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
			logger.debug(`[STREAM] Emitted knowledge complete event`);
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

	// Enhanced tool call update with full position tracking
	emitToolCallUpdate(chatId: string, messageId: string, toolCall: any) {
		if (!this.io) {
			logger.warn(
				`[STREAM] Cannot emit tool call update to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const startTime = Date.now();
		logger.info(
			`[STREAM] TOOL_CALL_UPDATE: Chat=${chatId}, Message=${messageId}, Tool=${toolCall.name}, Status=${toolCall.status || 'unknown'}`,
		);
		logger.debug(
			`[STREAM] Tool call details: ${JSON.stringify({
				id: toolCall.id,
				name: toolCall.name,
				status: toolCall.status,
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
		if (
			toolCall.status === 'starting' &&
			this.trackMessageTools[messageId]
		) {
			// Record the current sequence number for this tool call
			const currentSequence =
				this.trackMessageTools[messageId].lastSequence;
			this.trackMessageTools[messageId].toolCallSequences[toolCall.id] =
				currentSequence;

			logger.debug(
				`[STREAM] Tool call ${toolCall.id} started at sequence ${currentSequence}`,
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
				`[STREAM] Using recorded sequence ${toolCall.sequence} for tool call ${toolCall.id}`,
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
				`[STREAM] Tracked tool call ${toolCall.id} at position ${toolCall.position}`,
			);
		}

		const enhancedToolCall = {
			...toolCall,
			// Add human-readable descriptions
			readableStatus: this.getReadableToolStatus(toolCall.status),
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
			`[STREAM] Enhanced tool call with sequence ${enhancedToolCall.sequence} and position ${toolCall.position}`,
		);

		// Check room status before emitting
		const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
		logger.info(
			`[STREAM] Sending message:tool_call to ${connectedSockets} sockets in chat ${chatId}`,
		);

		// ENHANCED: Prepare tool call positions to include in update
		const toolCallPositions =
			this.messageToolPositions[messageId]?.toolPositions || [];

		// Send the tool call update with position information
		this.io.to(`chat:${chatId}`).emit('message:tool_call', {
			chatId,
			messageId,
			toolCall: enhancedToolCall,
			toolCalls: toolCall.toolCalls || [],
			// Include the latest sequence for context
			streamSequence: this.trackMessageTools[messageId]?.lastSequence,
			// Include all tool call sequences for proper ordering
			toolCallSequences:
				this.trackMessageTools[messageId]?.toolCallSequences || {},
			// Include tool call positions for accurate placement
			toolCallPositions,
			status: toolCall.status || 'processing',
			timestamp: Date.now(),
		});

		logger.info(
			`[STREAM] Tool call update for ${toolCall.name} emitted in ${Date.now() - startTime}ms with ${toolCallPositions.length} tool positions`,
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
				`[STREAM] Cannot emit knowledge source update to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const startTime = Date.now();
		logger.info(
			`[STREAM] KNOWLEDGE_UPDATE: Chat=${chatId}, Message=${messageId}, Sources=${sources.length}, Progress=${progress}%`,
		);

		// Check room status before emitting
		const connectedSockets = this.chatRooms.get(chatId)?.size || 0;
		logger.info(
			`[STREAM] Sending knowledge:sources to ${connectedSockets} sockets in chat ${chatId}`,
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
			`[STREAM] Emitted knowledge:sources for message ${messageId} with ${sources.length} sources in ${Date.now() - startTime}ms`,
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
			`[STREAM] KNOWLEDGE_TOOL: Chat=${chatId}, Message=${messageId}, Tool=${toolCall.name}, Status=${status}`,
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
						? Object.keys(toolCall.input).length + ' parameters'
						: 'No parameters',
			},
			progress,
			timestamp: Date.now(),
		});
	}

	/**
	 * Enhanced getStatusContext to be knowledge phase-aware
	 */
	private getStatusContext(status: string, data: any): any {
		const isKnowledgePhase =
			data.phase === MessagePhase.KNOWLEDGE ||
			data.phase === MessagePhase.KNOWLEDGE_DEEP ||
			data.knowledgePhase === true;

		logger.debug(
			`[STREAM] Getting status context for status: ${status}, phase: ${data.phase || 'standard'}, knowledge: ${isKnowledgePhase}`,
		);

		// First handle knowledge-specific statuses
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
						`[STREAM] No specific context found for status: ${status}`,
					);
					return {};
			}
		})();

		logger.debug(
			`[STREAM] Created context for status ${status}: ${JSON.stringify(context)}`,
		);
		return context;
	}
	// Format tool name for display
	private formatToolName(name = ''): string {
		if (!name) {
			logger.debug(`[STREAM] Empty tool name provided, using default`);
			return 'tool';
		}
		const formatted = name
			.replace(/_/g, ' ')
			.replace(/\b\w/g, (c) => c.toUpperCase());
		logger.debug(
			`[STREAM] Formatted tool name: "${name}" -> "${formatted}"`,
		);
		return formatted;
	}

	// Get readable tool status
	private getReadableToolStatus(status: string): string {
		if (!status) {
			logger.debug(`[STREAM] Empty tool status provided, using default`);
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
			`[STREAM] Converted tool status: "${status}" -> "${readableStatus}"`,
		);
		return readableStatus;
	}

	// Get human-readable tool description
	public getToolDescription(toolName: string, input?: any): string {
		if (!toolName) {
			logger.debug(`[STREAM] No tool name provided for description`);
			return 'Processing your request';
		}

		logger.debug(
			`[STREAM] Getting description for tool ${toolName} with input: ${JSON.stringify(input || {})}`,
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

				case 'retrieve_document_content':
					return 'Retrieving document contents';

				case 'generate_ui_controls':
					return 'Preparing interactive controls';

				default:
					return `Using ${toolName.replace(/_/g, ' ')}`;
			}
		})();

		logger.debug(
			`[STREAM] Generated description for tool ${toolName}: "${description}"`,
		);
		return description;
	}

	// Provide estimated completion time based on tool
	private estimateToolCompletion(toolCall: any): string {
		// This could be based on historical data or complexity
		const toolName = toolCall.name || '';
		logger.debug(
			`[STREAM] Estimating completion time for tool: ${toolName}`,
		);

		const estimates: Record<string, string> = {
			lookup_property_data: '5-10 seconds',
			manage_client_information: '3-5 seconds',
			retrieve_document_content: '5-8 seconds',
			generate_ui_controls: '2-3 seconds',
		};

		const estimate = estimates[toolName] || 'a moment';
		logger.debug(
			`[STREAM] Estimated completion time for ${toolName}: "${estimate}"`,
		);
		return estimate;
	}

	// Enhanced emitStreamChunk with position tracking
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
				`[STREAM] Cannot emit stream chunk to chat ${chatId}: WebSocket server not initialized`,
			);
			return;
		}

		const chunkStartTime = Date.now();
		const chunkPreview = chunk.substring(0, 30).replace(/\n/g, '\\n');
		logger.info(
			`[STREAM] CHUNK: Chat=${chatId}, Message=${messageId}, Sequence=${sequence}, Position=${position || 'N/A'}, Size=${chunk.length}, Preview="${chunkPreview}${chunk.length > 30 ? '...' : ''}"`,
		);
		logger.debug(
			`[STREAM] Full text length: ${fullText.length}, Latest chunk length: ${chunk.length}`,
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
				`[STREAM] No connected sockets in chat ${chatId} to receive chunk ${sequence}`,
			);
		} else {
			logger.debug(
				`[STREAM] Sending chunk to ${connectedSockets} connected sockets in chat ${chatId}`,
			);
		}

		// Emit the chunk with sequence and position information
		this.io.to(`chat:${chatId}`).emit('message:chunk', {
			chatId,
			messageId,
			chunk,
			fullText,
			sequence,
			// Include the last sequence for context
			lastSequence: this.trackMessageTools[messageId].lastSequence,
			// Include position information if available
			position,
			timestamp: Date.now(),
		});

		// Log sequence milestones for longer responses
		if (sequence % 10 === 0) {
			logger.info(
				`[STREAM] Milestone: Emitted ${sequence} chunks for message ${messageId}, current text length: ${fullText.length}`,
			);
		}

		// Log performance metrics
		const emitTime = Date.now() - chunkStartTime;
		if (emitTime > 50) {
			// Log slow chunk emissions
			logger.warn(
				`[STREAM] Slow chunk emission detected: ${emitTime}ms for chunk ${sequence} of message ${messageId}`,
			);
		} else {
			logger.debug(`[STREAM] Chunk ${sequence} emitted in ${emitTime}ms`);
		}
	}

	// Get instance (singleton pattern)
	static getInstance(): WebSocketService {
		if (!WebSocketService.instance) {
			logger.info(`[STREAM] Creating new WebSocketService instance`);
			WebSocketService.instance = new WebSocketService();
		}
		return WebSocketService.instance;
	}

	private static instance: WebSocketService;
}

export default WebSocketService.getInstance();
