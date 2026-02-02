/**
 * @file StreamingService.ts
 * Enterprise-grade service for handling Claude 3.7 streaming with parallel tool calls,
 * knowledge integration, and extended thinking capabilities
 */

import {
	Message,
	MessageStatus,
	MessagePhase,
	WebSearchBatchResult,
} from '../models/message.model';
import { Chat } from '../models/chat.model';
import { Op } from 'sequelize';
import logger from '../lib/logger';
import websocketService from './websocketService';
import redisClient from '../lib/redisClient';
import { MessageEvent } from '../models/messageEvent.model';
import {
	ClaudeToolCall,
	StreamingOptions,
	ThinkingProgress,
	ToolResult,
} from './ai/types';
import { KnowledgeSource } from '../models/message.model';
import { claudeService } from './ai/claudeService';
import handleToolCalls from './ai/tools/handlers'; // Using the central handler for parallel tool calls
import knowledgeGatheringService from './ai/knowledgeGatheringService';
import { EventEmitter } from 'events';
import { PropertyDetail } from './property';

/**
 * Interface for active streaming sessions
 */
/**
 * SINGLE SOURCE OF TRUTH: CanonicalBlocks-driven streaming session
 * canonicalBlocks is the ONLY ordering system - no positions, no calculations
 */
interface ActiveStream {
	messageId: string;
	sequence: number;
	text: string; // Legacy - will be removed in favor of canonicalBlocks
	toolCalls: ClaudeToolCall[]; // Tool definitions (no position data)
	status: MessageStatus;
	phase: MessagePhase;
	knowledgeSources?: KnowledgeSource[];
	knowledgeProgress?: number;
	knowledgeSummary?: string;
	gatheredKnowledge?: string;
	knowledgeComplete?: boolean;
	lastDbUpdate: number;
	thinkingProgress?: number;
	thinkingContent?: string;
	thinkingStatus?: string;
	thinkingStartTime?: number;

	// Connection health tracking
	connectionStartTime?: number;
	lastActivityTime?: number;
	connectionHealth?: 'healthy' | 'stale' | 'error';
	eventCount?: number;
	thinkingCompletedAt?: number;
	thinkingSignature?: string;
	contentBlocks?: Map<string, any>; // Legacy content block tracking
	parallelToolsDetected?: boolean;
	parallelToolCount?: number;
	activeToolCalls?: Map<string, ClaudeToolCall>;
	iterationHistory: string[];
	currentIteration: number;
	accumulatedText: string; // Legacy - will be derived from canonicalBlocks
	firstChunkReceived: boolean;
	currentRequestId: string;

	// LEGACY FIELDS - TO BE REMOVED after full migration
	currentPosition?: number; // REMOVED - canonicalBlocks is single source
	lastToolPosition?: number; // REMOVED - canonicalBlocks is single source
	iterationToolPositions?: Map<string, number>; // REMOVED - no position tracking
	metadata: any;
	thinkingSummary?: string;
	encryptedThinking?: string;
	lastActionWasToolComplete?: boolean;
	homeDataResults: PropertyDetail[];
	webSearchResults: WebSearchBatchResult[];
	hasEncryptedThinking?: boolean;

	// NEW: Interleaved thinking support
	isInterleavedThinking?: boolean;
	interleavedThinkingActive?: boolean;
	thinkingDuringTools?: boolean;
	interleavedSegments?: {
		type: 'thinking' | 'tool_call' | 'tool_result' | 'text';
		content: string;
		timestamp: number;
		sequence: number;
	}[];

	// Cancellation flags
	cancelled?: boolean;
	cancelling?: boolean;

	// SINGLE SOURCE OF TRUTH: CanonicalBlocks
	// Ordered array of [{index, type, text?, tool?}] - API ordering preserved
	canonicalBlocks: CanonicalBlock[];
}

/**
 * SINGLE SOURCE OF TRUTH: CanonicalBlock
 * Represents ordered content from API - no position calculations
 */
interface CanonicalBlock {
	index: number; // API-provided ordering index
	type: 'text' | 'tool_use';
	text?: string; // For text blocks
	tool?: ClaudeToolCall; // For tool blocks (no position field)
}

/**
 * Enum for knowledge gathering phases
 */
enum KnowledgePhase {
	INITIAL = 'initial',
	DEEP = 'deep',
	SYNTHESIS = 'synthesis',
}

/**
 * Options for waiting for knowledge completion
 */
interface KnowledgeWaitOptions {
	timeout?: number;
	checkInterval?: number;
	onProgress?: (progress: number) => void;
}

/**
 * Enhanced StreamingService with robust support for:
 * - Claude 3.7 extended thinking
 * - Parallel tool calls
 * - Multi-phase knowledge gathering
 * - Precise tool call positioning
 * - Enterprise-grade error handling and recovery
 */
class StreamingService extends EventEmitter {
	/**
	 * Cache for active streaming sessions
	 */
	public activeStreams = new Map<string, ActiveStream>();

	/**
	 * Track streaming phases by message ID
	 */
	private streamingPhases = new Map<string, MessagePhase>();

	/**
	 * Track knowledge gathering completion state
	 */
	private knowledgeGatheringComplete = new Map<string, boolean>();

	/**
	 * Track promises for knowledge gathering completion
	 */
	private knowledgeCompletionPromises = new Map<string, Promise<boolean>>();
	private knowledgeCompletionResolvers = new Map<
		string,
		(value: boolean) => void
	>();
	private knowledgeCompletionRejecters = new Map<
		string,
		(reason: Error) => void
	>();

	/**
	 * Track tool call content blocks by ID with improved parallel support
	 */
	private toolCallContentBlocks = new Map<string, Map<string, any>>();

	/**
	 * Track active stop requests to prevent race conditions
	 */
	private activeStopRequests = new Set<string>();

	/**
	 * Begin an in-process stop request for a given message. Returns false if one is already in progress.
	 */
	public beginStopRequest(messageId: string): boolean {
		if (!messageId) return false;
		if (this.activeStopRequests.has(messageId)) return false;
		this.activeStopRequests.add(messageId);
		return true;
	}

	/**
	 * End an in-process stop request for a given message. Safe to call multiple times.
	 */
	public endStopRequest(messageId: string): void {
		if (!messageId) return;
		this.activeStopRequests.delete(messageId);
	}

	/**
	 * Constants for optimization
	 */
	private readonly DB_UPDATE_INTERVAL = 1000; // ms between DB updates
	private readonly DB_UPDATE_THRESHOLD = 100; // character change threshold for DB update
	private readonly KNOWLEDGE_WAIT_TIMEOUT = 60000; // Max time to wait for knowledge (60 seconds)
	private readonly THINKING_UPDATE_INTERVAL = this.DB_UPDATE_INTERVAL;

	constructor() {
		super();
		this.setupEventListeners();
		this.setupMemoryMonitoring();
		logger.info(
			'Enhanced StreamingService initialized with extended thinking and parallel tool call support',
		);
	}

	/**
	 * Enterprise helper: retry wrapper for transient DB updates
	 */
	private async updateWithRetry<T>(fn: () => Promise<T>, label: string, maxAttempts: number = 3): Promise<T> {
		let attempt = 0;
		let lastError: any;
		const baseDelay = 150; // ms
		while (attempt < maxAttempts) {
			try {
				return await fn();
			} catch (err: any) {
				lastError = err;
				const msg = (err && err.message) ? err.message : String(err);
				if (/deadlock|timeout|connection|ECONNRESET|ETIMEDOUT|SerializationFailure/i.test(msg)) {
					const delay = baseDelay * Math.pow(2, attempt) + Math.floor(Math.random() * 100);
					logger.warn(`[STREAM][RETRY] ${label} failed (attempt ${attempt + 1}/${maxAttempts}): ${msg}. Retrying in ${delay}ms`);
					await new Promise((r) => setTimeout(r, delay));
					attempt++;
					continue;
				}
				break;
			}
		}
		logger.error(`[STREAM][RETRY] ${label} failed after ${maxAttempts} attempts:`, lastError);
		throw lastError;
	}

	private async safeMessageUpdate(data: any, options: any, label: string): Promise<any> {
		return this.updateWithRetry(() => Message.update(StreamingService.sanitizeForDb(data), options), label);
	}

	private async safeChatUpdate(data: any, options: any, label: string): Promise<any> {
		return this.updateWithRetry(() => Chat.update(StreamingService.sanitizeForDb(data), options), label);
	}

	/**
	 * Append a web search results batch to the stream and persist.
	 */
	public async appendWebSearchResults(
		messageId: string,
		chatId: string,
		batch: WebSearchBatchResult,
	): Promise<void> {
		try {
			const stream = this.activeStreams.get(messageId);
			let merged: WebSearchBatchResult[] = [batch];
			if (stream) {
				const current = Array.isArray(stream.webSearchResults) ? stream.webSearchResults : [];
				merged = current.concat([batch]);
				stream.webSearchResults = merged;
				this.activeStreams.set(messageId, stream);
			}

			await this.safeMessageUpdate(
				{ webSearchResults: merged },
				{ where: { id: messageId } },
				'appendWebSearchResults',
			);

			try {
				websocketService.emitMessageUpdate(chatId, messageId, { webSearchResults: merged });
			} catch { /* noop */ }
		} catch { /* noop */ }
	}

	/**
	 * Sanitize any data (string, object, array) by removing disallowed characters for Postgres text/jsonb.
	 * - Strips NUL (\u0000) and normalizes problematic unicode escape sequences.
	 * - Recursively processes arrays/objects.
	 */
	public static sanitizeForDb<T = any>(value: T): T {
		try {
			if (value === null || value === undefined) return value;
			// Preserve Date objects as-is for Sequelize/PG
			if (value instanceof Date) return value;
			if (typeof value === 'string') {
				// Remove raw NUL bytes and control chars (except \n, \r, \t)
				// Also strip ESCAPED control sequences like "\u0000" (single or double escaped)
				// and normalize lone surrogates by replacing with the replacement character
				let s = value as string;
				// 1) Actual control characters (build patterns dynamically to satisfy lint rule)
				// Build patterns without embedding control chars directly (satisfy lint)
				// Remove NUL via character code to avoid lint false-positive
				s = s.split('\u0000').join('');
				// Create a character class string for U+0001..U+0008, U+000B, U+000C, U+000E..U+001F
				const lowCtrlClass = '[\\u0001-\\u0008\\u000B\\u000C\\u000E-\\u001F]';
				const lowCtrl = new RegExp(lowCtrlClass, 'g');
				s = s.replace(lowCtrl, '');
				// 2) Escaped null and other low control codes (handles one or more backslashes)
				s = s.replace(/\\+u0000/gi, '');
				// Remove any escaped U+0001..U+001F sequences as well (avoid removing valid like \u0020)
				s = s.replace(/\\+u00(0[1-9]|1[0-9]|2[0-9]|3[0-1])/gi, '');
				// 3) Normalize lone surrogates
				s = s.replace(/[\uD800-\uDFFF](?![\uDC00-\uDFFF]|$)/g, '�');
				return s as unknown as T;
			}
			if (Array.isArray(value)) {
				return (value as any[]).map((v) => StreamingService.sanitizeForDb(v)) as unknown as T;
			}
			if (typeof value === 'object') {
				const out: any = Array.isArray(value) ? [] : {};
				for (const [k, v] of Object.entries(value as any)) {
					const safeKey = typeof k === 'string' ? StreamingService.sanitizeForDb(k) : k;
					out[safeKey as any] = StreamingService.sanitizeForDb(v as any);
				}
				return out as T;
			}
			return value;
		} catch {
			return value; // Fail-safe: return original if sanitize fails
		}
	}


	/**
	 * Setup memory monitoring for streaming service
	 */
	private setupMemoryMonitoring(): void {
		// Monitor memory usage every 5 minutes
		setInterval(() => {
			const memoryStats = {
				activeStreams: this.activeStreams.size,
				streamingPhases: this.streamingPhases.size,
				knowledgePromises: this.knowledgeCompletionPromises.size,
				toolCallBlocks: this.toolCallContentBlocks.size,
				knowledgeComplete: this.knowledgeGatheringComplete.size,
			};

			// Log warning if memory usage is high
			if (memoryStats.activeStreams > 20) {
				logger.warn(
					`[STREAM MEMORY] High memory usage detected: ${JSON.stringify(memoryStats)}`,
				);

				// Clean up stale streams
				this.cleanupStaleStreams();
			} else {
				logger.debug(
					`[STREAM MEMORY] Current usage: ${JSON.stringify(memoryStats)}`,
				);
			}
		}, 300000); // 5 minutes
	}

	/**
	 * Clean up stale streams that may be causing memory leaks
	 */
	private cleanupStaleStreams(): void {
		const now = Date.now();
		const staleThreshold = 30 * 60 * 1000; // 30 minutes
		let cleanedCount = 0;

		for (const [messageId, stream] of this.activeStreams.entries()) {
			const timeSinceLastActivity = now - (stream.lastActivityTime || stream.connectionStartTime || now);

			if (timeSinceLastActivity > staleThreshold) {
				logger.warn(
					`[STREAM MEMORY] Cleaning up stale stream ${messageId} (inactive for ${Math.round(timeSinceLastActivity / 60000)} minutes)`,
				);
				this.cleanupStreamingResources(messageId);
				cleanedCount++;
			}
		}

		if (cleanedCount > 0) {
			logger.info(`[STREAM MEMORY] Cleaned up ${cleanedCount} stale streams`);
		}
	}

	/**
	 * Update connection activity for a stream to track connection health
	 */
	private updateConnectionActivity(messageId: string): void {
		const stream = this.activeStreams.get(messageId);
		if (stream) {
			stream.lastActivityTime = Date.now();
			stream.eventCount = (stream.eventCount || 0) + 1;

			// Persist heartbeat/lease in Redis for cross-instance awareness
			try {
				redisClient.set(`stream:lease:${messageId}`, String(stream.lastActivityTime), 30).catch(() => { /* noop */ });
			} catch {
				/* noop */
			}

			// Update connection health based on activity
			const timeSinceStart = Date.now() - (stream.connectionStartTime || Date.now());
			const timeSinceLastActivity = Date.now() - stream.lastActivityTime;

			if (timeSinceLastActivity > 30000) { // 30 seconds without activity
				stream.connectionHealth = 'stale';
			} else if (timeSinceStart > 600000) { // 10 minutes total
				stream.connectionHealth = 'stale';
			} else {
				stream.connectionHealth = 'healthy';
			}

			this.activeStreams.set(messageId, stream);
		}
	}

	/**
	 * Enhanced createStreamingCallbacks method to support extended thinking
	 * and improved knowledge integration with Claude 3.7 and parallel tool calls
	 *
	 * @param messageId - ID of the message being streamed
	 * @param chatId - ID of the chat containing the message
	 * @param phase - Current phase ('knowledge', 'knowledge_deep', 'synthesizing', 'thinking', or 'response')
	 * @returns StreamingOptions with callbacks for handling streaming events
	 */
	createStreamingCallbacks(
		messageId: string,
		chatId: string,
		phase: MessagePhase = MessagePhase.RESPONSE,
		initialContextPhase: MessagePhase = MessagePhase.RESPONSE,
		requestId: string = '',
		isInterleavedThinking: boolean = false, // NEW PARAMETER
	): StreamingOptions {
		logger.info(
			`[STREAM] Creating streaming callbacks for ${messageId} (Phase: ${phase}, Interleaved: ${isInterleavedThinking}). Request ID: ${requestId}`,
		);

		// Initialize or update stream with interleaved thinking support
		let stream = this.activeStreams.get(messageId);
		if (!stream) {
			stream = {
				messageId,
				sequence: 0,
				text: '',
				toolCalls: [],
				status:
					phase === MessagePhase.THINKING
						? MessageStatus.THINKING
						: MessageStatus.STREAMING,
				phase: phase,
				lastDbUpdate: Date.now(),
				iterationHistory: [],
				currentIteration: 1,
				accumulatedText: '',
				firstChunkReceived: false,
				currentRequestId: requestId,
				metadata: {},
				activeToolCalls: new Map(),
				contentBlocks: new Map(),
				// SINGLE SOURCE OF TRUTH: Initialize empty canonicalBlocks
				canonicalBlocks: [],
				homeDataResults: [],
				webSearchResults: [],

				// NEW: Initialize interleaved thinking state
				isInterleavedThinking: isInterleavedThinking,
				interleavedThinkingActive: isInterleavedThinking,
				thinkingDuringTools: false,
				interleavedSegments: [],

				// Initialize connection health tracking
				connectionStartTime: Date.now(),
				lastActivityTime: Date.now(),
				connectionHealth: 'healthy',
				eventCount: 0,
			};
			this.activeStreams.set(messageId, stream);
		} else {
			// Update existing stream with interleaved thinking state
			stream.isInterleavedThinking = isInterleavedThinking;
			stream.interleavedThinkingActive = isInterleavedThinking;
			this.activeStreams.set(messageId, stream);
		}

		// Phase detection logic
		const isKnowledgePhase = [
			MessagePhase.KNOWLEDGE,
			MessagePhase.KNOWLEDGE_DEEP,
			MessagePhase.SYNTHESIZING,
		].includes(phase);
		const isThinkingPhase = phase === MessagePhase.THINKING;
		const isSynthesisPhase = phase === MessagePhase.SYNTHESIZING;

		return {
			onStart: () => {
				const provider = (process.env.AI_PROVIDER || 'openai').toLowerCase();
				const model = provider === 'openai' ? (process.env.OPENAI_MODEL || 'gpt-5') : (process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514');
				logger.info(`[STREAM] Stream started for ${messageId} (provider=${provider}, model=${model}, phase=${phase})`);
				// Status is already set/updated when getting/initializing stream state above
				// Optionally emit WS update here if needed, but status is likely already correct
			},

			// --- Updated onChunk call ---
            onChunk: (
                chunk: string,
                fullText: string | null, // NOTE: This fullText is often unreliable across iterations
                isFollowUp?: boolean, // This flag is less reliable now
                position?: number,
                reqIdFromUpstream?: string,
            ) => {
				// Update connection activity
				this.updateConnectionActivity(messageId);

				// Handle text chunks
				if (isKnowledgePhase || isSynthesisPhase) {
					// Still log silently if needed, but don't process for UI
					logger.debug(
						`[STREAM] Silent knowledge/synthesis chunk (${chunk?.length} chars) for ${messageId}`,
					);
				}
				// else if (isThinkingPhase) {
				//     // Also silent during dedicated thinking phase
				//     logger.debug(`[STREAM] Silent thinking phase text chunk (${chunk?.length} chars) for ${messageId}`);
				//  }
                else {
					// Normal text handling - Pass the requestId from the scope
                    this.handleTextChunk(
						messageId,
						chatId,
						chunk,
                        position,
                        reqIdFromUpstream || requestId,
					);
				}
			},

			onThinkingProgress: (progress: ThinkingProgress) => {
				const currentStream = this.activeStreams.get(messageId);
				this.handleThinkingProgress(
					messageId,
					chatId,
					progress,
					currentStream?.thinkingSignature,
					currentStream?.isInterleavedThinking, // Pass interleaved state
				);
			},

			// CRITICAL FIX: Enhanced thinking chunk handler for interleaved thinking
			onThinkingChunk: (
				chunk: string,
				fullThinking: string,
				signature?: string,
			) => {
				if (signature && signature.includes('encrypted')) {
					this.handleEncryptedThinking(messageId, chatId, signature);
				} else {
					this.handleThinkingChunk(
						messageId,
						chatId,
						chunk,
						fullThinking,
						signature,
						isInterleavedThinking, // Pass interleaved mode
					);
				}
			},

			onThinkingSummary: (summary: string, hasEncrypted: boolean) => {
				this.handleThinkingSummary(
					messageId,
					chatId,
					summary,
					hasEncrypted,
				);
			},

			onSignatureUpdate: (blockId: string, signature: string) => {
				this.handleSignatureUpdate(messageId, blockId, signature);
			},

			onContentBlock: (contentBlock: any) => {
				// Single source of truth: trackContentBlock already updates canonicalBlocks correctly
				this.trackContentBlock(messageId, contentBlock);
			},

			onToolCall: (toolCall) => {
				this.handleToolCall(messageId, chatId, toolCall, 'starting');
			},

			onToolCallUpdate: (toolCall) => {
				this.handleToolCall(messageId, chatId, toolCall, 'update');
			},

			onToolCallComplete: (toolCall) => {
				const stream = this.activeStreams.get(messageId);
				if (stream) {
					stream.lastActionWasToolComplete = true;
					this.activeStreams.set(messageId, stream);
				}
				this.handleToolCall(messageId, chatId, toolCall, 'complete');
			},

			// --- MODIFIED onComplete Handler ---
			onComplete: async (fullMessage: any) => {
				logger.info(
					`[${requestId}] Stream onComplete received for message ${messageId} (Phase: ${phase})`,
				);
				const stream = this.activeStreams.get(messageId);

				// --- Knowledge Phase Completion ---
				if (isKnowledgePhase) {
					logger.debug(
						`[${requestId}] Knowledge/Synthesis stream iteration complete for ${messageId}.`,
					);
					// Logic for status update after tool completion remains the same
					if (stream?.lastActionWasToolComplete) {
						const nextStatus = isSynthesisPhase
							? MessageStatus.SYNTHESIZING
							: MessageStatus.GATHERING_DEEP;
						const nextPhase = isSynthesisPhase
							? MessagePhase.SYNTHESIZING
							: MessagePhase.KNOWLEDGE_DEEP; // Correct phase mapping
						await this._updateMessageStatus(
							messageId,
							chatId,
							nextStatus,
							nextPhase,
						);
						if (stream) {
							stream.status = nextStatus;
							stream.phase = nextPhase;
							stream.lastActionWasToolComplete = false; // Reset flag
							this.activeStreams.set(messageId, stream);
						}
						logger.info(
							`[${requestId}] Updated status post-tool execution in knowledge phase for ${messageId} to ${nextStatus}`,
						);
					} else {
						logger.info(
							`[${requestId}] Knowledge/Synthesis iteration complete (no tools or no recent tool action) for ${messageId}. Calling service will handle next step.`,
						);
					}
					// DO NOT call completeStream here.
				}
				// --- Thinking Phase Completion ---
				else if (isThinkingPhase) {
					logger.info(
						`[${requestId}] Thinking phase API call complete for ${messageId}.`,
					);
					let thinkingContent = '';
					let thinkingSignature: string | undefined = undefined;

					if (
						fullMessage?.content &&
						Array.isArray(fullMessage.content)
					) {
						thinkingContent = claudeService.extractThinkingContent(
							fullMessage.content,
						);

						// Attempt to get the signature from the final message structure
						const thinkingBlock = fullMessage.content.find(
							(b: any) =>
								b.type === 'thinking' ||
								b.type === 'redacted_thinking',
						);
						thinkingSignature =
							thinkingBlock?.signature ||
							stream?.thinkingSignature; // Fallback to stream cache
					} else {
						// Fallback if structure is unexpected
						thinkingContent = stream?.thinkingContent || '';
						thinkingSignature = stream?.thinkingSignature;
					}

					const thinkingTokens = Math.round(
						(thinkingContent?.length || 0) / 4,
					);

					// Update DB with final thinking state and signature
					await Message.update(
						{
							thinkingContent: thinkingContent,
							thinkingProgress: 100,
							thinkingCompletedAt: new Date(),
							thinkingTokens: thinkingTokens,
							thinkingSignature: thinkingSignature, // Save final signature
							thinkingStatus: 'thinking_complete',
							status: MessageStatus.THINKING_COMPLETE,
						},
						{ where: { id: messageId } },
					);

					// Update stream cache
					if (stream) {
						stream.status = MessageStatus.THINKING_COMPLETE;
						stream.thinkingStatus = 'thinking_complete';
						stream.thinkingProgress = 100;
						stream.thinkingContent = thinkingContent;
						stream.thinkingSignature = thinkingSignature;
						stream.thinkingCompletedAt = Date.now();
						this.activeStreams.set(messageId, stream);
					}

					// Emit final thinking state
					websocketService.emitMessageUpdate(chatId, messageId, {
						status: MessageStatus.THINKING_COMPLETE,
						thinkingProgress: 100,
						thinkingComplete: true,
						hasThinking: true,
						hasThinkingData: true, // Add this flag
						thinkingTokens: thinkingTokens,
						thinkingSignature: thinkingSignature, // Include signature in update
					});

					this.emit('thinking:complete', messageId, chatId);
					logger.info(
						`[${requestId}] Updated thinking state to complete for ${messageId}.`,
					);
					// Response generator service handles the next step.
				}
				// --- Response Phase Completion ---
				else {
					logger.info(
						`[${requestId}] Response phase API call complete for ${messageId}. Finalization handled by calling service.`,
					);
					// The ResponseGeneratorService loop calls completeStream after processing this.
				}
			},

			// --- onError handling (Use robust internal handler) ---
			onError: (error) => {
				logger.error(
					`[${requestId}] Stream onError received in ${phase} phase for message ${messageId}:`,
					error,
				);
				// Use the robust internal handler
				this._handleStreamError(messageId, chatId, error, phase); // Pass current phase
				// Signal knowledge completion failure if applicable
				if (isKnowledgePhase || isSynthesisPhase) {
					this.signalKnowledgeCompletion(messageId, false).catch(
						(err) => {
							logger.error(
								`[${requestId}] Error signaling knowledge completion after error: ${err}`,
							);
						},
					);
				}
				this.emit('error', messageId, chatId, error);
			},
			messageId,
		};
	}

	// Add new method to streamingService.ts
	handleThinkingSummary(
		messageId: string,
		chatId: string,
		summary: string,
		hasEncrypted: boolean,
	): void {
		try {
			const stream = this.activeStreams.get(messageId);
			if (!stream) return;

			stream.thinkingSummary = summary;
			stream.hasEncryptedThinking = hasEncrypted;
			this.activeStreams.set(messageId, stream);

			// Update database
			Message.update(
				{
					thinkingSummary: summary,
					hasEncryptedThinking: hasEncrypted,
					thinkingStatus: 'summary_received',
				},
				{ where: { id: messageId } },
			);

			// Emit to frontend
			websocketService.emitMessageUpdate(chatId, messageId, {
				thinkingSummary: summary,
				hasEncryptedThinking: hasEncrypted,
				thinkingComplete: true,
			});

			logger.info(
				`[STREAM] Received thinking summary for ${messageId}: ${summary.length} chars`,
			);
		} catch (error) {
			logger.error(`[STREAM] Error handling thinking summary: ${error}`);
		}
	}

	handleEncryptedThinking(
		messageId: string,
		chatId: string,
		signature: string,
	): void {
		try {
			const stream = this.activeStreams.get(messageId);
			if (!stream) return;

			stream.hasEncryptedThinking = true;
			stream.thinkingSignature = signature;
			this.activeStreams.set(messageId, stream);

			// Emit to frontend that thinking was encrypted
			websocketService.emitMessageUpdate(chatId, messageId, {
				hasEncryptedThinking: true,
				thinkingEncrypted: true,
				thinkingStatus: 'encrypted_content_detected',
			});

			logger.info(
				`[STREAM] Detected encrypted thinking for ${messageId}`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error handling encrypted thinking: ${error}`,
			);
		}
	}

	// NEW: Handle completion for interleaved thinking sessions
	private async handleInterleavedThinkingComplete(
		messageId: string,
		chatId: string,
		fullMessage: any,
		requestId: string,
	): Promise<void> {
		try {
			logger.info(
				`[${requestId}] Handling interleaved thinking completion for ${messageId}`,
			);

			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.warn(
					`[${requestId}] No stream found for interleaved thinking completion: ${messageId}`,
				);
				return;
			}

			// Extract both thinking content and text from the full message
			let thinkingContent = '';
			let thinkingSignature: string | undefined = undefined;
			let hasEncryptedThinking = false;

			if (fullMessage?.content && Array.isArray(fullMessage.content)) {
				// Extract thinking content
				thinkingContent = claudeService.extractThinkingContent(
					fullMessage.content,
				);

				// Look for thinking blocks with signatures
				const thinkingBlocks = fullMessage.content.filter(
					(b: any) =>
						b.type === 'thinking' || b.type === 'redacted_thinking',
				);

				if (thinkingBlocks.length > 0) {
					const lastThinkingBlock =
						thinkingBlocks[thinkingBlocks.length - 1];
					thinkingSignature = lastThinkingBlock.signature;
					hasEncryptedThinking =
						lastThinkingBlock.type === 'redacted_thinking';
				}
			}

			// Calculate thinking tokens
			const thinkingTokens = Math.round(
				(thinkingContent?.length || 0) / 4,
			);

			// Update the stream with final thinking data
			stream.thinkingContent = thinkingContent;
			stream.thinkingSignature = thinkingSignature;
			stream.hasEncryptedThinking = hasEncryptedThinking;
			stream.thinkingProgress = thinkingContent
				? 100
				: stream.thinkingProgress;
			stream.thinkingStatus = thinkingContent
				? 'thinking_complete'
				: stream.thinkingStatus;
			stream.thinkingCompletedAt = thinkingContent
				? Date.now()
				: stream.thinkingCompletedAt;

			// Mark interleaved thinking as complete but keep stream active for final response
			stream.interleavedThinkingActive = false;

			this.activeStreams.set(messageId, stream);

			// Update database with thinking completion
			await Message.update(
				{
					thinkingContent: thinkingContent,
					thinkingProgress: thinkingContent
						? 100
						: stream.thinkingProgress,
					thinkingCompletedAt: thinkingContent ? new Date() : null,
					thinkingTokens: thinkingTokens,
					thinkingSignature: thinkingSignature,
					thinkingStatus: thinkingContent
						? 'thinking_complete'
						: stream.thinkingStatus,
					hasEncryptedThinking: hasEncryptedThinking,
					// Don't change main status/phase - let the response continue
					status: MessageStatus.STREAMING,
					phase: MessagePhase.RESPONSE,
				},
				{ where: { id: messageId } },
			);

			// Emit thinking completion while keeping stream active
			websocketService.emitMessageUpdate(chatId, messageId, {
				thinkingProgress: thinkingContent
					? 100
					: stream.thinkingProgress,
				thinkingComplete: !!thinkingContent,
				hasThinking: !!thinkingContent,
				hasThinkingData: !!thinkingContent,
				thinkingTokens: thinkingTokens,
				thinkingSignature: thinkingSignature,
				hasEncryptedThinking: hasEncryptedThinking,
				// Keep the response stream active
				status: MessageStatus.STREAMING,
				phase: MessagePhase.RESPONSE,
				interleavedThinkingComplete: true,
			});

			logger.info(
				`[${requestId}] Interleaved thinking completion handled for ${messageId}: ${thinkingTokens} tokens`,
			);
		} catch (error) {
			logger.error(
				`[${requestId}] Error handling interleaved thinking completion: ${error}`,
			);
		}
	}

	/**
	 * Set up internal event listeners for cross-component coordination
	 */
	private setupEventListeners() {
		this.on(
			'knowledge:complete',
			async (messageId: string, chatId: string, summary?: string) => {
				try {
					await this.signalKnowledgeCompletion(messageId, true);
					logger.info(
						`Knowledge gathering completion signaled for message ${messageId}`,
					);
				} catch (error) {
					logger.error(
						`Error handling knowledge:complete event: ${error}`,
					);
				}
			},
		);

		this.on(
			'knowledge:phase_update',
			async (
				messageId: string,
				chatId: string,
				phase: 'knowledge' | 'knowledge_deep' | 'synthesizing',
				progress: number,
				label: string,
				status: MessageStatus,
			) => {
				logger.info(
					`[STREAM] Received knowledge:phase_update event for ${messageId}: Phase ${phase}, Progress ${progress}, Status ${status}`,
				);
				// Update internal tracking and emit WS update
				const stream = this.activeStreams.get(messageId);
				if (stream) {
					stream.phase =
						phase === 'knowledge_deep'
							? MessagePhase.KNOWLEDGE_DEEP
							: MessagePhase.KNOWLEDGE;
					stream.status = status;
					stream.knowledgeProgress = progress;
					stream.knowledgeSummary = label; // Use summary for label temporarily
					this.activeStreams.set(messageId, stream);
				}
				this.streamingPhases.set(
					messageId,
					phase === 'knowledge_deep'
						? MessagePhase.KNOWLEDGE_DEEP
						: MessagePhase.KNOWLEDGE,
				);
				websocketService.emitMessageUpdate(chatId, messageId, {
					phase:
						phase === 'knowledge_deep'
							? MessagePhase.KNOWLEDGE_DEEP
							: MessagePhase.KNOWLEDGE,
					status: status,
					knowledgeProgress: progress,
					knowledgeStatusLabel: label,
					knowledgePhase: true,
				});
			},
		);

		this.on(
			'thinking:complete',
			async (messageId: string, chatId: string) => {
				try {
					logger.info(
						`Extended thinking completed for message ${messageId}`,
					);
					const stream = this.activeStreams.get(messageId);
					if (stream) {
						stream.thinkingStatus = 'thinking_complete';
						stream.thinkingProgress = 100;
						this.activeStreams.set(messageId, stream);
					}
				} catch (error) {
					logger.error(
						`Error handling thinking:complete event: ${error}`,
					);
				}
			},
		);

		this.on(
			'parallel_tools:detected',
			async (messageId: string, chatId: string, toolCount: number) => {
				try {
					logger.info(
						`Parallel tool calls detected for message ${messageId}: ${toolCount} tools`,
					);
					const stream = this.activeStreams.get(messageId);
					if (stream) {
						stream.parallelToolsDetected = true;
						stream.parallelToolCount = toolCount;
						this.activeStreams.set(messageId, stream);
					}

					// Optionally emit this to the client if your frontend supports it
					websocketService.emitMessageUpdate(chatId, messageId, {
						parallelToolsDetected: true,
						parallelToolCount: toolCount,
					});
				} catch (error) {
					logger.error(
						`Error handling parallel tools detection event: ${error}`,
					);
				}
			},
		);

		this.on('error', (messageId: string, chatId: string, error: Error) => {
			logger.error(
				`StreamingService error event for message ${messageId}: ${error.message}`,
			);
			this._handleStreamError(messageId, chatId, error).catch((err) => {
				logger.error(`Failed to handle stream error: ${err.message}`);
			});
		});
	}

	/**
	 * REMOVED: getToolCallPosition - canonicalBlocks is now the single source of truth
	 * All position calculations have been eliminated in favor of API-provided ordering
	 */

	/**
	 * Map streaming error types to AI error types for proper error tracking
	 */
	private async mapErrorTypeToAIErrorType(errorType: string): Promise<string> {
		const { AIErrorType } = await import('../models/message.model');

		switch (errorType) {
			case 'rate_limit':
			case 'rate_limiting':
				return AIErrorType.RATE_LIMIT;
			case 'context_limit':
			case 'context_too_large':
				return AIErrorType.CONTEXT_LIMIT;
			case 'service_overload':
			case 'server_error':
			case 'resource_exhaustion':
				return AIErrorType.SERVICE_OVERLOAD;
			case 'tool_error':
			case 'tool_iterations':
				return AIErrorType.TOOL_ITERATIONS;
			case 'connection':
			case 'timeout':
			case 'network':
				return AIErrorType.NETWORK;
			case 'authentication':
			case 'auth':
				return AIErrorType.AUTHENTICATION;
			default:
				return AIErrorType.UNKNOWN;
		}
	}

	/**
	 * Generate appropriate error codes for different error types
	 */
	private async generateErrorCode(errorType: string, error: any): Promise<string> {
		const { AIErrorCode } = await import('../models/message.model');

		switch (errorType) {
			case 'rate_limit':
			case 'rate_limiting':
				return error?.status === 429 ? AIErrorCode.GLOBAL_RATE_LIMIT_EXCEEDED : AIErrorCode.USER_RATE_LIMIT_EXCEEDED;
			case 'context_limit':
			case 'context_too_large':
				return AIErrorCode.CONTEXT_TOO_LARGE;
			case 'service_overload':
				return AIErrorCode.SERVICE_OVERLOADED;
			case 'server_error':
			case 'resource_exhaustion':
				return AIErrorCode.SERVICE_UNAVAILABLE;
			case 'tool_error':
				return AIErrorCode.TOOL_EXECUTION_FAILED;
			case 'tool_iterations':
				return AIErrorCode.MAX_TOOL_ITERATIONS;
			case 'connection':
				return AIErrorCode.NETWORK_UNREACHABLE;
			case 'timeout':
				return AIErrorCode.CONNECTION_TIMEOUT;
			default:
				return 'UNKNOWN_ERROR';
		}
	}

	/**
	 * Get relevant keywords for a tool based on its name and input
	 */
	private getToolKeywords(toolName: string, toolInput: any): string[] {
		const keywords = [];

		// Base keywords based on tool name
		switch (toolName) {
			case 'lookup_property_data':
				keywords.push(
					'property',
					'listing',
					'house',
					'home',
					'search',
					'find',
				);

				// Add more specific keywords based on the action
				if (toolInput?.action === 'get_active_listings') {
					keywords.push(
						'active listings',
						'available homes',
						'properties for sale',
					);
				} else if (toolInput?.propertyId) {
					keywords.push('property details', 'listing details');
				}
				break;

			case 'manage_client_information':
				keywords.push(
					'client',
					'update',
					'information',
					'details',
					'profile',
				);

				if (toolInput?.action === 'update_client_details') {
					keywords.push('update client', 'change client information');
				} else if (toolInput?.action === 'get_client_details') {
					keywords.push('client details', 'client information');
				}
				break;

			case 'retrieve_real_estate_knowledge':
				keywords.push(
					'knowledge',
					'information',
					'market',
					'data',
					'insights',
					'search',
					'lookup',
				);
				break;

			case 'retrieve_document_content':
				keywords.push('document', 'file', 'content', 'read');
				break;

			case 'generate_ui_controls':
				keywords.push('interface', 'controls', 'buttons', 'form');
				break;
		}

		// Add additional keywords from the tool input
		if (toolInput) {
			// Extract action keywords
			if (toolInput.action) {
				keywords.push(toolInput.action.replace(/_/g, ' '));
			}

			// For search-related tools, include search parameters
			if (toolName === 'lookup_property_data') {
				if (toolInput.city) keywords.push(toolInput.city);
				if (toolInput.state) keywords.push(toolInput.state);
				if (toolInput.minPrice || toolInput.maxPrice)
					keywords.push('price range');
				if (toolInput.minBedrooms) keywords.push('bedrooms');
				if (toolInput.minBathrooms) keywords.push('bathrooms');
			}

			// For knowledge retrieval, include query
			if (
				toolName === 'retrieve_real_estate_knowledge' &&
				toolInput.query
			) {
				// Add the first few words of the query
				const queryWords = toolInput.query
					.split(' ')
					.slice(0, 5)
					.join(' ');
				keywords.push(queryWords);
			}
		}

		return [...new Set(keywords)]; // Remove duplicates
	}

	/**
	 * REMOVED: calculateToolCallPositions - canonicalBlocks is now the single source of truth
	 * All position calculations have been eliminated in favor of API-provided ordering
	 */

	/**
	 * Track a content block for tool positioning
	 * Enhanced for parallel tool calls
	 */
	private trackContentBlock(messageId: string, contentBlock: any): void {
		try {
			let contentBlocks = this.toolCallContentBlocks.get(messageId);
			if (!contentBlocks) {
				contentBlocks = new Map<string, any>();
				this.toolCallContentBlocks.set(messageId, contentBlocks);
			}
			contentBlocks.set(contentBlock.id, contentBlock);
		} catch (error) {
			logger.error(
				`[STREAM] Error tracking content block for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Initialize a new streaming session with enhanced knowledge tracking,
	 * extended thinking support, and parallel tool call support
	 */
	async initializeStream(
		chatId: string,
		initialPhase:
			| 'thinking'
			| 'knowledge'
			| 'knowledge_deep'
			| 'synthesizing'
			| 'response' = 'thinking',
	): Promise<Message> {
		logger.info(
			`[STREAM] Initializing new streaming session for chat ${chatId} in ${initialPhase} phase`,
		);

		try {
			// Map the initial phase to MessagePhase enum
			let messagePhase: MessagePhase;
			let initialStatus: MessageStatus;

			switch (initialPhase) {
				case 'knowledge':
					messagePhase = MessagePhase.KNOWLEDGE;
					initialStatus = MessageStatus.GATHERING;
					break;
				case 'knowledge_deep':
					messagePhase = MessagePhase.KNOWLEDGE_DEEP;
					initialStatus = MessageStatus.GATHERING_DEEP;
					break;
				case 'synthesizing':
					messagePhase = MessagePhase.KNOWLEDGE;
					initialStatus = MessageStatus.SYNTHESIZING;
					break;
				case 'response':
					messagePhase = MessagePhase.RESPONSE;
					initialStatus = MessageStatus.STREAMING;
					break;
				case 'thinking':
				default:
					messagePhase = MessagePhase.THINKING;
					initialStatus = MessageStatus.THINKING;
					break;
			}

			// Create the bot message with appropriate initial state
			const message = await Message.create({
				chatId,
				text: '',
				isBot: true,
				status: initialStatus,
				phase: messagePhase,
				streamSequence: 0,
				streamComplete: false,
				processingComplete: false,
				toolCalls: [],
				toolCallPositions: [],
				toolResults: [],
				knowledgeSources: [],
				knowledgeProgress: 0,
				knowledgeSummary:
					initialPhase === 'knowledge'
						? 'Starting knowledge gathering...'
						: undefined,
				// Add extended thinking fields
				hasThinking: initialPhase === 'thinking',
				thinkingProgress: initialPhase === 'thinking' ? 0 : undefined,
				thinkingStatus:
					initialPhase === 'thinking'
						? 'thinking_started'
						: undefined,
				thinkingStartedAt:
					initialPhase === 'thinking' ? new Date() : undefined,
			});

			// Update the chat's active streaming ID
			await Chat.update(
				{
					activeStreamingId: message.id,
					lastActivity: new Date(),
				},
				{ where: { id: chatId } },
			);

			// Initialize stream cache with enhanced tracking
			this.activeStreams.set(message.id, {
				messageId: message.id,
				sequence: 0,
				text: '',
				toolCalls: [],
				status: initialStatus,
				phase: messagePhase,
				knowledgeProgress: 0,
				knowledgeComplete: false,
				lastDbUpdate: Date.now(),
				// Add extended thinking tracking
				thinkingProgress: initialPhase === 'thinking' ? 0 : undefined,
				thinkingContent: '',
				thinkingStatus:
					initialPhase === 'thinking'
						? 'thinking_started'
						: undefined,
				thinkingStartTime:
					initialPhase === 'thinking' ? Date.now() : undefined,
				contentBlocks: new Map(),
				// Initialize parallel tool tracking
				parallelToolsDetected: false,
				parallelToolCount: 0,
				activeToolCalls: new Map(),
				// Add new properties for iteration tracking
				iterationHistory: [],
				currentIteration: 1,
				accumulatedText: '',
				firstChunkReceived: false,
				currentRequestId: '',
				homeDataResults: [],
				webSearchResults: [],
				canonicalBlocks: [],
				// Add metadata
				metadata: {},
			});

			// Set up promise for knowledge completion if needed
			if (
				initialPhase === 'knowledge' ||
				initialPhase === 'knowledge_deep' ||
				initialPhase === 'synthesizing'
			) {
				// Initialize knowledge completion tracking for this message
				this.knowledgeGatheringComplete.set(message.id, false);

				// Set up a promise to coordinate knowledge completion
				this.knowledgeCompletionPromises.set(
					message.id,
					new Promise<boolean>((resolve, reject) => {
						this.knowledgeCompletionResolvers.set(
							message.id,
							resolve,
						);
						this.knowledgeCompletionRejecters.set(
							message.id,
							reject,
						);
					}),
				);
			}

			// Track phase
			this.streamingPhases.set(
				message.id,
				initialPhase === 'knowledge'
					? MessagePhase.KNOWLEDGE
					: initialPhase === 'knowledge_deep'
						? MessagePhase.KNOWLEDGE_DEEP
						: initialPhase === 'synthesizing'
							? MessagePhase.SYNTHESIZING
							: initialPhase === 'thinking'
								? MessagePhase.THINKING
								: MessagePhase.RESPONSE,
			);

			// Emit initial state via WebSocket with enhanced phase information
			websocketService.emitMessageUpdate(chatId, message.id, {
				status: initialStatus,
				phase: messagePhase,
				text: '',
				sequence: 0,
				knowledgePhase:
					initialPhase === 'knowledge' ||
					initialPhase === 'knowledge_deep' ||
					initialPhase === 'synthesizing',
				knowledgeProgress: 0,
				knowledgeSummary:
					initialPhase === 'knowledge'
						? 'Starting knowledge gathering...'
						: undefined,
				// Add thinking information
				hasThinking: initialPhase === 'thinking',
				thinkingProgress: initialPhase === 'thinking' ? 0 : undefined,
				thinkingStatus:
					initialPhase === 'thinking'
						? 'thinking_started'
						: undefined,
			});

			logger.info(
				`[STREAM] Initialized message ${message.id} for chat ${chatId} in ${initialPhase} phase (${messagePhase})`,
			);
			return message;
		} catch (error) {
			logger.error(
				`[STREAM] Error initializing stream for chat ${chatId}:`,
				error,
			);
			throw error;
		}
	}

	/**
	 * Signal that knowledge gathering is complete
	 */
	async signalKnowledgeCompletion(
		messageId: string,
		success: boolean = true,
	): Promise<void> {
		logger.info(
			`[STREAM] Signaling knowledge completion for message ${messageId} (success: ${success})`,
		);
		try {
			this.knowledgeGatheringComplete.set(messageId, true); // Mark as complete regardless of success for cleanup
			const resolver = this.knowledgeCompletionResolvers.get(messageId);
			const rejecter = this.knowledgeCompletionRejecters.get(messageId);

			if (success && resolver) {
				resolver(true);
			} else if (!success && resolver) {
				// Resolve with false if specifically unsuccessful but no error
				resolver(false);
			} else if (!success && rejecter) {
				// Reject only if there was an actual error signaled, otherwise resolve(false)
				// This depends on how errors are propagated. Let's stick to resolve(false) for now.
				resolver?.(false); // Resolve false if resolver exists
			} else {
				logger.warn(
					`[STREAM] No knowledge completion resolver/rejecter found for ${messageId} or success=${success} mismatch.`,
				);
			}

			// Clean up maps only after resolving/rejecting
			this.knowledgeCompletionResolvers.delete(messageId);
			this.knowledgeCompletionRejecters.delete(messageId);
			this.knowledgeCompletionPromises.delete(messageId); // Also clear the promise map entry
		} catch (error) {
			logger.error(
				`[STREAM] Error signaling knowledge completion: ${error}`,
			);
			// Ensure cleanup even if signaling fails
			this.knowledgeCompletionResolvers.delete(messageId);
			this.knowledgeCompletionRejecters.delete(messageId);
			this.knowledgeCompletionPromises.delete(messageId);
		}
	}

	/**
	 * Wait for knowledge gathering to complete for a message
	 * This is critical to prevent race conditions between knowledge gathering and response generation
	 */
	/**
	 * Wait for knowledge gathering to complete for a message
	 */
	async waitForKnowledgeCompletion(
		messageId: string,
		options: KnowledgeWaitOptions = {},
	): Promise<boolean> {
		try {
			const timeout = options.timeout || this.KNOWLEDGE_WAIT_TIMEOUT;
			const checkInterval = options.checkInterval || 1000;
			const onProgress = options.onProgress;

			// If already marked complete, return immediately
			if (this.knowledgeGatheringComplete.get(messageId) === true) {
				logger.info(
					`[STREAM] Knowledge already marked complete for ${messageId}.`,
				);
				return true; // Or retrieve actual success status if stored
			}

			// Check if a promise exists; if not, gathering wasn't initiated or already finished/cleaned up
			const knowledgePromise =
				this.knowledgeCompletionPromises.get(messageId);
			if (!knowledgePromise) {
				// Double-check DB in case state was lost
				const msg = await Message.findByPk(messageId, {
					attributes: ['phase', 'knowledgeProgress'],
				});
				if (
					msg?.phase === MessagePhase.COMPLETE ||
					(msg?.knowledgeProgress && msg.knowledgeProgress >= 100)
				) {
					logger.info(
						`[STREAM] Knowledge completion confirmed via DB for ${messageId}.`,
					);
					this.knowledgeGatheringComplete.set(messageId, true); // Mark complete locally
					return true;
				} else {
					logger.info(
						`[STREAM] No knowledge gathering promise found for message ${messageId}, assuming not needed or already done.`,
					);
					return true;
				}
			}

			logger.info(
				`[STREAM] Waiting for knowledge gathering to complete for message ${messageId} (timeout: ${timeout}ms)`,
			);

			let progressInterval: NodeJS.Timeout | null = null;
			if (onProgress) {
				progressInterval = setInterval(async () => {
					// Make interval async for DB check
					try {
						const stream = this.activeStreams.get(messageId);
						let progress = stream?.knowledgeProgress;
						// Fallback to DB if stream cache unavailable
						if (progress === undefined) {
							const msg = await Message.findByPk(messageId, {
								attributes: ['knowledgeProgress'],
							});
							progress = msg?.knowledgeProgress;
						}
						if (progress !== undefined) {
							onProgress(progress);
						}
					} catch (error) {
						logger.error(
							`[STREAM] Error in progress checking: ${error}`,
						);
					}
				}, checkInterval);
			}

			try {
				const timeoutPromise = new Promise<boolean>((resolve) => {
					setTimeout(() => {
						logger.warn(
							`[STREAM] Knowledge gathering timed out for message ${messageId}`,
						);
						resolve(false); // Resolve false on timeout
					}, timeout);
				});

				// Race the knowledge promise against the timeout
				const result = await Promise.race([
					knowledgePromise,
					timeoutPromise,
				]);

				logger.info(
					`[STREAM] Knowledge wait completed for ${messageId}. Result: ${result}`,
				);
				// Update local completion status based on result
				if (result === true || result === false) {
					// Check it's boolean result not error
					this.knowledgeGatheringComplete.set(messageId, true);
				}
				return result; // Return true (success) or false (timeout/failure)
			} finally {
				if (progressInterval) {
					clearInterval(progressInterval);
				}
				// Do NOT clean up promise/resolvers here, signalKnowledgeCompletion does that.
			}
		} catch (error) {
			logger.error(
				`[STREAM] Error waiting for knowledge completion for ${messageId}: ${error}`,
			);
			// Ensure completion is marked as false on error and promise is rejected/cleaned up
			this.knowledgeGatheringComplete.set(messageId, true); // Mark as 'attempted' or 'finished'
			this.signalKnowledgeCompletion(messageId, false); // Signal failure
			return false;
		}
	}

	/**
	 * Transition between knowledge phases for more granular updates
	 */
	async transitionKnowledgePhase(
		messageId: string,
		chatId: string,
		toPhase: 'knowledge' | 'knowledge_deep' | 'synthesizing',
		progressPercentage: number,
		phaseLabel?: string,
	): Promise<void> {
		try {
			logger.info(
				`[STREAM] Transitioning message ${messageId} to knowledge phase: ${toPhase} (${progressPercentage}%)`,
			);

			// Update phase tracking
			const stream = this.activeStreams.get(messageId);
			if (stream) {
				// Map the phase string to MessageStatus and MessagePhase
				let newStatus: MessageStatus;
				let newPhase: MessagePhase;

				switch (toPhase) {
					case 'knowledge':
						newStatus = MessageStatus.GATHERING;
						newPhase = MessagePhase.KNOWLEDGE;
						break;
					case 'knowledge_deep':
						newStatus = MessageStatus.GATHERING_DEEP;
						newPhase = MessagePhase.KNOWLEDGE_DEEP;
						break;
					case 'synthesizing':
						newStatus = MessageStatus.SYNTHESIZING;
						newPhase = MessagePhase.KNOWLEDGE;
						break;
					default:
						newStatus = MessageStatus.GATHERING;
						newPhase = MessagePhase.KNOWLEDGE;
				}

				// Update the stream cache
				stream.status = newStatus;
				stream.phase = newPhase;
				stream.knowledgeProgress = progressPercentage;
				this.activeStreams.set(messageId, stream);
			}

			// Update stream phase
			this.streamingPhases.set(
				messageId,
				toPhase === 'knowledge'
					? MessagePhase.KNOWLEDGE
					: toPhase === 'knowledge_deep'
						? MessagePhase.KNOWLEDGE_DEEP
						: toPhase === 'synthesizing'
							? MessagePhase.SYNTHESIZING
							: MessagePhase.RESPONSE,
			);

			// Update the message in the database
			await Message.update(
				{
					status:
						toPhase === 'synthesizing'
							? MessageStatus.SYNTHESIZING
							: toPhase === 'knowledge_deep'
								? MessageStatus.GATHERING_DEEP
								: MessageStatus.GATHERING,
					phase:
						toPhase === 'knowledge_deep'
							? MessagePhase.KNOWLEDGE_DEEP
							: MessagePhase.KNOWLEDGE,
					knowledgeProgress: progressPercentage,
					knowledgeSummary: phaseLabel
						? `${phaseLabel}: ${progressPercentage}% complete`
						: undefined,
				},
				{ where: { id: messageId } },
			);

			// Emit phase transition to frontend
			websocketService.emitMessageUpdate(chatId, messageId, {
				status:
					toPhase === 'synthesizing'
						? MessageStatus.SYNTHESIZING
						: toPhase === 'knowledge_deep'
							? MessageStatus.GATHERING_DEEP
							: MessageStatus.GATHERING,
				phase:
					toPhase === 'knowledge_deep'
						? MessagePhase.KNOWLEDGE_DEEP
						: MessagePhase.KNOWLEDGE,
				knowledgePhase: true,
				knowledgeProgress: progressPercentage,
				knowledgeSummary: phaseLabel
					? `${phaseLabel}: ${progressPercentage}% complete`
					: undefined,
			});

			// Emit separate phase transition event
			websocketService.emitPhaseTransition(
				chatId,
				messageId,
				this.streamingPhases.get(messageId),
				toPhase,
			);

			logger.info(
				`[STREAM] Transition complete for message ${messageId}, now in ${toPhase} phase at ${progressPercentage}%`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error transitioning knowledge phase for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Update knowledge sources during gathering phase
	 */
	async updateKnowledgeSources(
		messageId: string,
		chatId: string,
		knowledgeSources: KnowledgeSource[],
		progressPercentage?: number,
	): Promise<void> {
		try {
			logger.info(
				`[STREAM] Updating knowledge sources for message ${messageId} (${knowledgeSources.length} sources)`,
			);

			// Get current message to merge knowledge sources
			const message = await Message.findByPk(messageId);
			if (!message) {
				logger.error(
					`[STREAM] Message ${messageId} not found for knowledge source update`,
				);
				return;
			}

			// Merge existing sources with new ones
			const currentSources = message.knowledgeSources || [];
			const updatedSources = [...currentSources];

			// Add only new sources that don't already exist by ID
			const existingIds = new Set(currentSources.map((s: any) => s.id));
			for (const source of knowledgeSources) {
				if (!existingIds.has(source.id)) {
					updatedSources.push(source);
					existingIds.add(source.id);
				}
			}

			// Update message with new sources
			const updateData: any = {
				knowledgeSources: updatedSources,
			};

			// Also update progress if provided
			if (progressPercentage !== undefined) {
				updateData.knowledgeProgress = progressPercentage;
			}

			await Message.update(updateData, { where: { id: messageId } });

			// Update stream cache if it exists
			const stream = this.activeStreams.get(messageId);
			if (stream) {
				stream.knowledgeSources = updatedSources;
				if (progressPercentage !== undefined) {
					stream.knowledgeProgress = progressPercentage;
				}
				this.activeStreams.set(messageId, stream);
			}

			// Emit update to frontend with source count
			websocketService.emitMessageUpdate(chatId, messageId, {
				knowledgeSourceCount: updatedSources.length,
				knowledgeProgress:
					progressPercentage !== undefined
						? progressPercentage
						: message.knowledgeProgress,
				knowledgePhase: true,
				// Send the new sources only, not all sources (to reduce payload size)
				newKnowledgeSources: knowledgeSources,
			});

			// Also emit specific knowledge source update event
			websocketService.emitKnowledgeSourceUpdate(
				chatId,
				messageId,
				knowledgeSources,
				progressPercentage !== undefined
					? progressPercentage
					: message.knowledgeProgress,
			);

			logger.info(
				`[STREAM] Updated knowledge sources for message ${messageId}, now has ${updatedSources.length} total sources`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error updating knowledge sources for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Get gathered knowledge for a message with robust error handling
	 * Used to provide knowledge to the response generation phase
	 */
	async getGatheredKnowledge(messageId: string): Promise<{
		gatheredKnowledge: string;
		knowledgeSummary: string;
		knowledgeSources: KnowledgeSource[];
		thinkingSignature?: string; // Add this
	}> {
		try {
			// Check active streams cache first
			const stream = this.activeStreams.get(messageId);
			if (stream?.gatheredKnowledge) {
				return {
					gatheredKnowledge: stream.gatheredKnowledge,
					knowledgeSummary: stream.knowledgeSummary || '',
					knowledgeSources: stream.knowledgeSources || [],
					thinkingSignature: stream.thinkingSignature, // Include the signature
				};
			}

			// Fallback to database
			const message = await Message.findByPk(messageId, {
				attributes: [
					'gatheredKnowledge',
					'knowledgeSummary',
					'knowledgeSources',
					'thinkingSignature',
				],
			});
			if (message?.gatheredKnowledge) {
				return {
					gatheredKnowledge: message.gatheredKnowledge,
					knowledgeSummary: message.knowledgeSummary || '',
					knowledgeSources: message.knowledgeSources || [],
					thinkingSignature: message.thinkingSignature, // Include the signature
				};
			}

			return {
				gatheredKnowledge: '',
				knowledgeSummary: '',
				knowledgeSources: [],
				thinkingSignature: undefined,
			};
		} catch (error) {
			logger.error(
				`[STREAM] Error getting gathered knowledge for ${messageId}: ${error}`,
			);
			return {
				gatheredKnowledge: '',
				knowledgeSummary: '',
				knowledgeSources: [],
				thinkingSignature: undefined,
			};
		}
	}

	/**
	 * Handle text chunks from Claude API with position information
	 */
	// Key fix for handleTextChunk in streamingService.ts:
	// In streamingService.ts
	/**
	 * Enhanced handleTextChunk method with proper iteration and accumulation tracking
	 * This is the core function that needs fixing to handle the text accumulation properly
	 */

	/**
	 * Handles incoming text chunks, maintaining canonicalBlocks integrity.
	 * SINGLE SOURCE OF TRUTH: Works with API-provided ordering through canonicalBlocks.
	 * @param messageId ID of the message.
	 * @param chatId ID of the chat.
	 * @param chunk The text chunk received.
	 * @param index API-provided index for ordering (from OpenAI/Claude).
	 * @param requestId The unique ID of the API request that generated this chunk.
	 */
	handleTextChunk(
		messageId: string,
		chatId: string,
		chunk: string,
		index?: number, // API-provided index instead of calculated position
		requestId?: string, // Request ID from the API call context
	): void {
		try {
			let stream = this.activeStreams.get(messageId);
			const now = Date.now();

			// --- CANCELLATION GUARD ---
			// If the message has been cancelled (stream flagged or status updated) drop incoming chunks.
			if (stream && ((stream as any).cancelling || (stream as any).cancelled || stream.status === MessageStatus.CANCELLED)) {
				logger.debug(
					`[STREAM] Dropping chunk for cancelled message ${messageId} (sequence ignored, size=${chunk?.length || 0})`,
				);
				return; // Do not process further
			}

			// Initialize stream state if it doesn't exist
			if (!stream) {
				// ... (Initialization logic - same as before) ...
				logger.warn(
					`[STREAM] Creating new stream instance during handleTextChunk for ${messageId} (Request: ${requestId || 'N/A'})`,
				);
				stream = {
					messageId,
					sequence: 0,
					text: '',
					toolCalls: [],
					status: MessageStatus.STREAMING,
					phase: MessagePhase.RESPONSE,
					lastDbUpdate: now,
					iterationHistory: [],
					currentIteration: 1,
					accumulatedText: '',
					firstChunkReceived: false,
					currentRequestId: requestId || '',
					metadata: {},
					activeToolCalls: new Map(),
					contentBlocks: new Map(),
					canonicalBlocks: [],
					homeDataResults: [],
					webSearchResults: [],
					cancelled: false,
				};
				this.activeStreams.set(messageId, stream);
			}

			// --- Iteration Detection ---
			let isNewIteration = false;
			if (!stream) {
				// Should not happen, but guard for TS and runtime safety
				logger.error(`[STREAM] Stream unexpectedly undefined after initialization for ${messageId}`);
				return;
			}

			if (requestId && requestId !== stream.currentRequestId) {
				if (stream.text && stream.text.trim().length > 0) {
					isNewIteration = true;
					logger.info(
						`[STREAM] New Iteration Detected (ReqID Change): ${messageId}. Iter: ${stream.currentIteration} -> ${stream.currentIteration + 1}.`,
					);
					stream.iterationHistory.push(stream.text); // Save previous iteration's text
					stream.currentIteration++;
					stream.text = ''; // Reset current iteration text
					stream.sequence = 0; // Reset sequence
					stream.currentRequestId = requestId; // Update ID
					// CRITICAL: Rebuild accumulated text after iteration boundary
					this._rebuildAccumulatedText(stream);
				} else {
					logger.debug(
						`[STREAM] RequestID changed for ${messageId}, but no previous iter text. Updating ReqID.`,
					);
					stream.currentRequestId = requestId;
					stream.sequence = 0; // Reset sequence anyway
				}
			}

			// --- Text Processing ---
			if (chunk && chunk.length > 0) {
				stream.sequence++; // Increment sequence for this chunk

				// ORDER-PRESERVING APPEND ONLY
				// Emitters upstream (OpenAIService) already ensure chronological block order.
				// To preserve exact [text][tools][text][tools] sequence, always append.
				stream.text += chunk;

				// Use the standardized rebuild method for consistency
				this._rebuildAccumulatedText(stream);

				// Do not mutate canonicalBlocks here. API services (OpenAI/Claude)
				// own canonicalBlocks using provider indices. We only rebuild
				// accumulatedText and emit snapshots based on normalized plan.

				// --- WebSocket Emit (Granular Chunk) ---
				// Log before emitting
				// logger.debug(`[STREAM WS Emit] Sending chunk Seq=${stream.sequence}, Size=${chunk.length} for ${messageId}`);
				// Append-only event (text_chunk) at a reduced frequency to avoid overhead
				try {
					const every = parseInt(process.env.EVENT_LOG_CHUNK_EVERY || '5');
					if (every > 0 && (stream.sequence % every === 0)) {
						MessageEvent.create({
							messageId,
							chatId,
							eventType: 'text_chunk',
							payload: StreamingService.sanitizeForDb({ chunk, sequence: stream.sequence }),
							sequence: stream.sequence,
						}).catch((e: any) => logger.warn(`[STREAM] Failed to append text_chunk event: ${e}`));
					}
				} catch { /* noop */ }
                // Update snapshot for late joiners
                try {
                    (websocketService as any).messageSnapshots?.set?.(messageId, {
                        chatId,
                        text: stream.accumulatedText,
                        sequence: stream.sequence,
                        status: 'streaming',
                        phase: 'response',
                        toolCalls: stream.toolCalls,
                        // REMOVED: toolCallPositions - canonicalBlocks is single source of truth
                        renderPlan: (() => {
                          const normalized = this._getNormalizedRenderPlan(stream);
                          return Array.isArray(normalized) ? normalized : [];
                        })(),
                        timestamp: Date.now(),
                    });
                } catch { /* noop */ }

                websocketService.emitStreamChunk(
					chatId,
					messageId,
					chunk, // The granular chunk
					stream.accumulatedText, // The full accumulated text for context
					stream.sequence,
					index || 0, // Use API-provided index instead of calculated position
					// stream.currentIteration // Optional
				);

				// Ensure UI hides thinking shimmer while actual text is flowing
				// Also send a lightweight message:update with the current accumulated text for UIs that rely on it
				try {
					websocketService.emitMessageUpdate(chatId, messageId, {
						status: MessageStatus.STREAMING,
						phase: MessagePhase.RESPONSE,
						text: stream.accumulatedText,
						// REMOVED: toolCallPositions - canonicalBlocks is single source of truth
						renderPlan: (() => {
							const normalized = this._getNormalizedRenderPlan(stream);
							return Array.isArray(normalized) ? normalized : [];
						})(),
					});
				} catch { /* noop */ }
			}

			// --- Database Update (Throttled) ---
			const timeSinceLastUpdate = now - stream.lastDbUpdate;
			// Update less frequently now, as WS sends chunks
			const shouldUpdateDb = timeSinceLastUpdate > 500 || isNewIteration; // Update every 500ms or on new iteration start

			if (
				shouldUpdateDb &&
				stream.accumulatedText &&
				stream.accumulatedText.length > 0
			) {
				// Update DB with the FULL accumulated text
				// logger.debug(`[STREAM DB Update] Saving ${stream.accumulatedText.length} chars (Iter ${stream.currentIteration}, Seq ${stream.sequence}) for ${messageId}`);
				// Append status_change event for periodic persistence
				MessageEvent.create({
					messageId,
					chatId,
					eventType: 'status_change',
					payload: StreamingService.sanitizeForDb({ sequence: stream.sequence, length: stream.accumulatedText.length }),
					sequence: stream.sequence,
				}).catch((e: any) => logger.warn(`[STREAM] Failed to append status_change event: ${e}`));
				this._updateMessageContent(
					messageId,
					chatId,
					stream.accumulatedText,
					stream.sequence,
				);
				stream.lastDbUpdate = now;
			}

			// --- Final State Update ---
			stream.firstChunkReceived = true; // Mark that we've received at least one chunk
			this.activeStreams.set(messageId, stream);
		} catch (error) {
			logger.error(
				`[STREAM] Error in handleTextChunk for message ${messageId}:`,
				error,
			);
			// Attempt to handle the error gracefully
			this._handleStreamError(
				messageId,
				chatId,
				error instanceof Error
					? error
					: new Error('Unknown error in handleTextChunk'),
			);
		}
	}

	/**
	 * Handle thinking progress from Claude's extended thinking feature
	 */
	handleThinkingProgress(
		messageId: string,
		chatId: string,
		progress: ThinkingProgress,
		signature?: string, // Add signature parameter
		isInterleavedThinking: boolean = false, // NEW PARAMETER
	): void {
		try {
			// Get stream data
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				// Suppress noisy warnings after completion/cancellation; degrade to debug
				logger.debug(
					`[STREAM] Skipping thinking progress; no active stream for ${messageId}`,
				);
				return;
			}

			// If cancellation in progress or done, suppress further progress updates
			if ((stream as any).cancelling || (stream as any).cancelled || stream.status === MessageStatus.CANCELLED) {
				logger.debug(`[STREAM] Suppressing thinking update for cancelled message ${messageId}`);
				return;
			}

			// *** START FIX 3a: Reactive Phase Correction ***
			if (stream.phase !== MessagePhase.THINKING) {
				logger.warn(
					`[STREAM] Correcting phase from ${stream.phase} to THINKING in handleThinkingProgress for ${messageId}`,
				);
				stream.phase = MessagePhase.THINKING;
				stream.status = MessageStatus.THINKING; // Ensure status matches
				// Initialize thinking status if it wasn't started correctly
				if (
					stream.thinkingStatus !== 'thinking_started' &&
					stream.thinkingStatus !== 'thinking_in_progress'
				) {
					stream.thinkingStatus = 'thinking_in_progress'; // Start progress
					stream.thinkingProgress =
						progress.progress > 0 ? progress.progress : 5; // Use current progress or 5%
					stream.thinkingStartTime =
						stream.thinkingStartTime || Date.now();
					logger.info(
						`[STREAM] Initialized thinking status reactively in handleThinkingProgress.`,
					);
				}
			}
			// *** END FIX 3a ***

			// Update thinking status in stream (clamp non-decreasing and round to int for DB)
			const prevProg = typeof stream.thinkingProgress === 'number' ? stream.thinkingProgress : 0;
			const incomingProg = typeof progress.progress === 'number' ? progress.progress : prevProg;
			const clamped = Math.max(prevProg, Math.min(100, incomingProg));
			const rounded = Math.round(clamped);
			stream.thinkingProgress = rounded;
			stream.thinkingStatus = progress.status;

			// Store signature if provided
			if (signature) {
				stream.thinkingSignature = signature;
			}

			if (progress.status === 'thinking_complete') {
				stream.status = MessageStatus.THINKING_COMPLETE;
				this.emit('thinking:complete', messageId, chatId);
			} else {
				stream.status = MessageStatus.THINKING;
			}

			this.activeStreams.set(messageId, stream);

			// Update message in database if enough time has passed
			const now = Date.now();
			const timeSinceLastUpdate = now - (stream.lastDbUpdate || 0);

			if (
				timeSinceLastUpdate > this.THINKING_UPDATE_INTERVAL ||
				progress.status === 'thinking_complete'
			) {
				this._updateThinkingStatus(
					messageId,
					progress,
					stream.thinkingSignature,
					isInterleavedThinking,
				).catch((error) => {
					logger.error(
						`[STREAM] Error updating thinking status in DB: ${error}`,
					);
				});
				stream.lastDbUpdate = now;
			}

			// Emit thinking progress to client
			websocketService.emitMessageUpdate(chatId, messageId, {
				phase: MessagePhase.THINKING,
				status: stream.status,
				thinkingProgress: stream.thinkingProgress,
				thinkingStatus: progress.status,
				hasThinking: true,
				thinking: {
					progress: stream.thinkingProgress,
					status: progress.status,
					totalChars: progress.totalChars || 0,
					completedBlocks: progress.completedBlocks || 0,
				},
				thinkingStartTime: stream.thinkingStartTime ? new Date(stream.thinkingStartTime) as any : undefined,
				thinkingStartedAt: stream.thinkingStartTime ? new Date(stream.thinkingStartTime) as any : undefined,
				thinkingCompletedAt: stream.thinkingCompletedAt ? new Date(stream.thinkingCompletedAt) as any : undefined,
				thinkingSignature: stream.thinkingSignature, // Include signature
				isInterleavedThinking,
			});

			logger.info(
				`[STREAM] Updated thinking progress for message ${messageId}: ${progress.progress}% (${progress.status})${progress.totalChars ? `, ${progress.totalChars} chars` : ''}`,
			);
		} catch (error) {
			logger.error(`[STREAM] Error handling thinking progress: ${error}`);
		}
	}

	/**
	 * Handle thinking content chunks from Claude's extended thinking
	 */
	// CRITICAL FIX: Updated handleThinkingChunk for interleaved thinking
	handleThinkingChunk(
		messageId: string,
		chatId: string,
		chunk: string,
		fullThinkingForBlock: string,
		signature?: string,
		isInterleavedMode: boolean = false, // NEW PARAMETER
	): void {
		logger.info(
			`>>> handleThinkingChunk RECEIVED for ${messageId} { chunkLength: ${chunk?.length}, interleaved: ${isInterleavedMode} }`,
		);

		try {
			let stream = this.activeStreams.get(messageId);
			if (!stream) {
				// Initialize stream if missing
				stream = {
					messageId,
					sequence: 0,
					text: '',
					toolCalls: [],
					status: MessageStatus.THINKING,
					phase: isInterleavedMode
						? MessagePhase.RESPONSE
						: MessagePhase.THINKING,
					lastDbUpdate: Date.now(),
					iterationHistory: [],
					currentIteration: 1,
					accumulatedText: '',
					firstChunkReceived: false,
					currentRequestId: '',
					metadata: {},
					thinkingContent: '',
					activeToolCalls: new Map(),
					contentBlocks: new Map(),
					canonicalBlocks: [],
					homeDataResults: [],
					webSearchResults: [],
					isInterleavedThinking: isInterleavedMode,
					interleavedThinkingActive: isInterleavedMode,
					interleavedSegments: [],
				};
				this.activeStreams.set(messageId, stream);
			}

			// CRITICAL FIX: Don't change phase during interleaved thinking
			if (isInterleavedMode) {
				// For interleaved thinking, preserve the current phase
				// Thinking can happen during RESPONSE phase with tools
				if (
					!stream.thinkingStatus ||
					stream.thinkingStatus === 'not_started'
				) {
					stream.thinkingStatus = 'thinking_in_progress';
					stream.thinkingProgress = 5;
					stream.thinkingStartTime =
						stream.thinkingStartTime || Date.now();
					logger.info(
						`[STREAM] Initialized interleaved thinking for ${messageId} in ${stream.phase} phase`,
					);
				}

				// Track that thinking is happening during tools
				if (stream.toolCalls && stream.toolCalls.length > 0) {
					stream.thinkingDuringTools = true;
				}
			} else {
				// Original logic for non-interleaved thinking
				if (stream.phase !== MessagePhase.THINKING) {
					logger.warn(
						`[STREAM] Correcting phase from ${stream.phase} to THINKING for non-interleaved thinking`,
					);
					stream.phase = MessagePhase.THINKING;
					stream.status = MessageStatus.THINKING;
				}
			}

			// Update thinking content
			stream.thinkingContent = (stream.thinkingContent || '') + chunk;

			// Maintain server-side thinking episodes for durability and tool-context attribution
			try {
				(stream as any).thinkingEpisodes = Array.isArray((stream as any).thinkingEpisodes) ? (stream as any).thinkingEpisodes : [];
				const episodes = (stream as any).thinkingEpisodes as any[];
				let activeIdx = (stream as any).activeThinkingEpisodeIndex as number | undefined;
				const now = new Date();
				let relatedToolCallId: string | undefined = undefined;
				try {
					const activeTool = (stream.toolCalls || []).find(tc => tc && (tc.status === 'in_progress' || tc.status === 'starting'));
					relatedToolCallId = activeTool?.id;
				} catch { /* noop */ }
				if (activeIdx === undefined || !episodes[activeIdx] || episodes[activeIdx].status === 'thinking_complete') {
					const newEpisode = {
						id: `${messageId}-ep-${episodes.length + 1}`,
						index: episodes.length,
						status: 'thinking_in_progress',
						progress: stream.thinkingProgress ?? 5,
						content: '',
						isInterleaved: !!isInterleavedMode,
						relatedToolCallId,
						startedAt: now,
					};
					episodes.push(newEpisode);
					(stream as any).activeThinkingEpisodeIndex = episodes.length - 1;
					activeIdx = episodes.length - 1;
				}
				if (typeof chunk === 'string' && activeIdx !== undefined && episodes[activeIdx]) {
					episodes[activeIdx].content = (episodes[activeIdx].content || '') + chunk;
					episodes[activeIdx].isInterleaved = episodes[activeIdx].isInterleaved || !!isInterleavedMode;
					if (relatedToolCallId) episodes[activeIdx].relatedToolCallId = relatedToolCallId;
				}
			} catch { /* noop */ }

			if (signature) {
				stream.thinkingSignature = signature;
			}

			stream.sequence++;

			// Track interleaved segment
			if (isInterleavedMode && stream.interleavedSegments) {
				stream.interleavedSegments.push({
					type: 'thinking',
					content: chunk,
					timestamp: Date.now(),
					sequence: stream.sequence,
				});
			}

			// Emit thinking chunk
			if (chunk && chunk.length > 0) {
				websocketService.emitThinkingTextChunk(
					chatId,
					messageId,
					chunk,
					stream.sequence,
					isInterleavedMode, // Pass interleaved flag to frontend
				);

				logger.info(
					`[STREAM WS Emit FOR ${isInterleavedMode ? 'INTERLEAVED' : 'REGULAR'} THINKING] Chunk Seq=${stream.sequence}, Size=${chunk.length} for ${messageId}`,
				);
			}

			// Update database periodically
			const now = Date.now();
			if (now - (stream.lastDbUpdate || 0) > 2000) {
				this.updateThinkingContentInDB(
					messageId,
					stream.thinkingContent,
				).catch((error) => {
					logger.error(
						`[STREAM] Failed DB update for thinking content: ${error}`,
					);
				});

				if (stream.thinkingSignature) {
					this.updateThinkingSignatureInDB(
						messageId,
						stream.thinkingSignature,
					).catch((error) => {
						logger.error(
							`[STREAM] Failed DB update for thinking signature: ${error}`,
						);
					});
				}

				// Persist episodes periodically as well
				try {
					Message.update({ thinkingEpisodes: (stream as any).thinkingEpisodes || [] }, { where: { id: messageId } }).catch(() => {
					// Intentionally empty - non-critical update
				});
				} catch { /* noop */ }
				stream.lastDbUpdate = now;
			}

			this.activeStreams.set(messageId, stream);
		} catch (error) {
			logger.error(
				`[STREAM] Error handling thinking chunk for ${messageId}: ${error}`,
			);
			this._handleStreamError(
				messageId,
				chatId,
				error instanceof Error
					? error
					: new Error('Unknown error in handleThinkingChunk'),
			);
		}
	}

	private async updateThinkingContentInDB(
		messageId: string,
		content: string,
	): Promise<void> {
		try {
			// Limit DB update frequency if needed, or just update
			await this.updateWithRetry(
				() => Message.update(
				{ thinkingContent: StreamingService.sanitizeForDb(content), thinkingUpdatedAt: new Date() },
				{ where: { id: messageId } },
				),
				'updateThinkingContent'
			);
			logger.debug(
				`[STREAM] Updated thinking content in DB for ${messageId} (${content.length} chars)`,
			);
		} catch (dbError) {
			logger.error(
				`[STREAM] Failed DB update for thinking content on ${messageId}: ${dbError}`,
			);
		}
	}

	handleSignatureUpdate(
		messageId: string,
		blockId: string,
		signature: string,
	): void {
		try {
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.warn(
					`[STREAM] No stream found for signature update for message ${messageId}`,
				);
				return;
			}
			// Store the latest signature
			stream.thinkingSignature = signature;
			logger.debug(
				`[STREAM] Stored thinking signature for message ${messageId} via update: ${signature.substring(0, 15)}...`,
			);
			this.activeStreams.set(messageId, stream);

			// Update signature in DB (async)
			this.updateThinkingSignatureInDB(messageId, signature).catch(
				(err) =>
					logger.error(
						`[STREAM] Background DB signature update failed: ${err}`,
					),
			);
		} catch (error) {
			logger.error(`[STREAM] Error handling signature update: ${error}`);
		}
	}

	getThinkingSignature(messageId: string | undefined): string | undefined {
		if (!messageId) return undefined;
		return this.activeStreams.get(messageId)?.thinkingSignature;
	}

	/**
	 * Enhanced tool call handling to maintain correct positions and iteration context
	 */
		async handleToolCall(
		messageId: string,
		chatId: string,
		toolCall: ClaudeToolCall & {
			position?: number;
			contentBlockId?: string;
		},
		eventType: 'starting' | 'update' | 'complete',
	): Promise<void> {
		try {
			// Get stream data
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.error(
					`[STREAM] No active stream found for message ${messageId}`,
				);
				return;
			}

			// Global cap: prevent runaway tool call lists from flooding DB/UI
			const MAX_TOTAL_TOOL_CALLS = Number(process.env.TOTAL_TOOL_CALLS_CAP || '30');
			if (Array.isArray(stream.toolCalls) && stream.toolCalls.length >= MAX_TOTAL_TOOL_CALLS) {
				if (eventType === 'starting') {
					logger.warn(`[STREAM] Ignoring tool call ${toolCall.id} (${toolCall.name}) due to global cap ${MAX_TOTAL_TOOL_CALLS}.`);
				}
				// Still emit a lightweight WS update with existing calls and preserved text (no DB write)
				this._emitToolCallWebSocketUpdate(
					chatId,
					messageId,
					stream.toolCalls,
					[], // REMOVED: toolCallPositions - canonicalBlocks is single source
					stream.status,
					!!stream.parallelToolsDetected,
					Number(stream.parallelToolCount || 0),
					stream.accumulatedText || stream.text,
				);
				return;
			}

			// ENHANCED: Intelligent update management for granular tool call updates
			if (eventType === 'update') {
				const shouldProcessUpdate = this._shouldProcessToolCallUpdate(
					stream, 
					toolCall, 
					messageId
				);
				if (!shouldProcessUpdate) {
					// Skip redundant or too-frequent updates
					logger.debug(`[STREAM] Skipping tool call update for ${toolCall.id} (rate limited)`);
					return;
				}
			}

			// Log the current state before processing
			logger.info(
				`[STREAM] Processing tool call ${toolCall.id} (${toolCall.name}) - Event: ${eventType} - Current tools in stream: ${stream.toolCalls.length}`,
			);

			// REMOVED: All position calculation and tracking
			// canonicalBlocks is now the single source of truth for ordering

			// Update tool call in collection
			const existingToolCallIndex = stream.toolCalls.findIndex(
				(tc) => tc.id === toolCall.id,
			);

			if (existingToolCallIndex >= 0) {
				// Update existing tool call (no position data)
				const prevTc = stream.toolCalls[existingToolCallIndex];
				const terminal = new Set(['ready','complete','error','failed']);
				const running = new Set(['in_progress','starting','running']);
				const prevStatus = String(prevTc.status || '').toLowerCase();
				const incomingStatus = String(toolCall.status || (eventType === 'complete' ? 'ready' : 'in_progress')).toLowerCase();
				let mergedStatus: 'ready' | 'complete' | 'error' | 'in_progress' | 'starting' | 'input_complete' | 'ready_for_execution' = (toolCall.status as any) || (eventType === 'complete' ? 'ready' : 'in_progress');
				if (terminal.has(prevStatus) && running.has(incomingStatus)) {
					mergedStatus = (prevTc.status as any) || mergedStatus;
				} else if (terminal.has(incomingStatus)) {
					mergedStatus = ((toolCall.status as any) || 'ready');
				}
				stream.toolCalls[existingToolCallIndex] = {
					...prevTc,
					...toolCall,
					status: mergedStatus,
					iteration: stream.currentIteration, // Store which iteration this belongs to
				};
			} else {
				// Add new tool call (no position data)
				const status = eventType === 'complete' ? 'ready' : (toolCall.status || 'in_progress');
				stream.toolCalls.push({
					...toolCall,
					status,
					iteration: stream.currentIteration,
				});
			}

			// REMOVED: All position array management - canonicalBlocks is single source of truth

			// REMOVED: Position-based canonicalBlocks manipulation
			// canonicalBlocks should be built directly from API ordering, not manipulated here
			// The API services (OpenAI/Claude) are responsible for creating canonicalBlocks

			// Ensure tool_use appears in render plan as a resilience fallback
			try {
				if (eventType === 'starting') {
					const cb: any[] = Array.isArray((stream as any).canonicalBlocks) ? (stream as any).canonicalBlocks : [];
					const exists = cb.some((b: any) => b && b.type === 'tool_use' && ((b.tool?.id || b.toolCall?.id) === toolCall.id));
					if (!exists) {
						// Append at the end with minimal fields; normalization will reindex
						const fallbackBlock = { index: cb.length, type: 'tool_use', tool: { id: toolCall.id, name: toolCall.name, input: toolCall.input, status: toolCall.status || 'in_progress' } };
						(stream as any).canonicalBlocks = [...cb, fallbackBlock];
					}
				} else if (eventType === 'complete') {
					const cb: any[] = Array.isArray((stream as any).canonicalBlocks) ? (stream as any).canonicalBlocks : [];
					(stream as any).canonicalBlocks = cb.map((b: any) => {
					if (b && b.type === 'tool_use') {
							const t = (b as any).tool || (b as any).toolCall;
							if (t?.id === toolCall.id) {
								const merged = { ...t, status: (toolCall.status as any) || 'ready' };
								return { ...b, tool: merged };
							}
						}
						return b;
					});
				}
			} catch { /* noop */ }

			// --- Aggregate summary stats for header ---
			try {
				stream.metadata = stream.metadata || {};
				const stats = stream.metadata.summaryStats || { totalTools: 0, webTools: 0, durations: {}, startedAt: stream.connectionStartTime || Date.now() };
				if (eventType === 'starting') {
					stats.totalTools = (stats.totalTools || 0) + 1;
					const n = String(toolCall.name || '').toLowerCase();
					if (n.includes('openai_web_search') || (n.includes('tavily') && n.includes('search')) || n.includes('web_search')) stats.webTools = (stats.webTools || 0) + 1;
				}
				if (eventType === 'complete') {
					const t: any = toolCall as any;
					const d = typeof t.durationMs === 'number' ? t.durationMs : (t.startedAt && t.endedAt ? (new Date(t.endedAt).getTime() - new Date(t.startedAt).getTime()) : undefined);
					if (typeof d === 'number' && d >= 0) {
						stats.durations[toolCall.id] = d;
					}
				}
				stream.metadata.summaryStats = stats;
				this.activeStreams.set(messageId, stream);
				// Persist lightweight stats now (non-blocking)
				Message.update({ metadata: StreamingService.sanitizeForDb({ ...(stream.metadata || {}) }) }, { where: { id: messageId } }).catch(() => { /* noop */ });
			} catch { /* noop */ }

			// Check for parallel tools
			if (stream.toolCalls.length > 1 && !stream.parallelToolsDetected) {
				stream.parallelToolsDetected = true;
				stream.parallelToolCount = stream.toolCalls.length;
				logger.info(
					`[STREAM] Detected ${stream.toolCalls.length} parallel tool calls in message ${messageId}`,
				);
			}

			// Log what we're sending to database
			logger.info(`[STREAM] Sending to DB - Tool calls: [${stream.toolCalls.map(tc => `${tc.id}(${tc.name})`).join(', ')}]`);

			// Append-only event log for tool updates (fire-and-forget)
			MessageEvent.create({
				messageId,
				chatId,
				eventType: 'tool_update',
				payload: StreamingService.sanitizeForDb({ toolCall, status: eventType }),
				sequence: stream.sequence || 0,
			}).catch((e: any) => logger.warn(`[STREAM] Failed to append tool_update event: ${e}`));
			
			// Update database with proper text preservation (rate-limited sanitization applied inside)
			this._updateMessageWithToolCall(
				messageId,
				chatId,
				stream.toolCalls,
				[], // REMOVED: toolCallPositions - canonicalBlocks is single source
				toolCall,
				stream.status,
				stream.parallelToolsDetected,
				stream.parallelToolCount,
				stream.accumulatedText || stream.text, // FIXED: Pass accumulated text to preserve content
			);

			// NEW: On web-search completion, append web results for immediate frontend use (resilient to rate-limit cuts)
			try {
				if (eventType === 'complete') {
					const toolName = String(toolCall?.name || '').toLowerCase();
					const isWebTool = toolName.includes('tavily') || toolName.includes('web_search');
					if (isWebTool) {
						let parsed: any = undefined;
						try { parsed = typeof (toolCall as any).output === 'string' ? JSON.parse((toolCall as any).output) : (toolCall as any).output; } catch { /* noop */ }
						const resultsArr: any[] = Array.isArray(parsed?.results) ? parsed.results : [];
						if (resultsArr.length > 0) {
							const batch = {
								queryUsed: parsed?.query || parsed?.queryUsed || '',
								results: resultsArr.map((r: any) => ({ title: r?.title, url: r?.url, content: r?.content, score: r?.score })),
								timestamp: new Date().toISOString(),
							};
							await this.appendWebSearchResults(messageId, chatId, batch);
						}
					}
				}
			} catch { /* noop */ }

			// Update stream in cache
			this.activeStreams.set(messageId, stream);

			// Manage thinking episode lifecycle around tool execution and persist episodes
			try {
				(stream as any).thinkingEpisodes = Array.isArray((stream as any).thinkingEpisodes) ? (stream as any).thinkingEpisodes : [];
				const episodes = (stream as any).thinkingEpisodes as any[];
				const activeIdx = (stream as any).activeThinkingEpisodeIndex as number | undefined;
				const now = new Date();
				if (eventType === 'starting') {
					if (activeIdx === undefined || !episodes[activeIdx] || episodes[activeIdx].status === 'thinking_complete') {
						const newEpisode = {
							id: `${messageId}-ep-${episodes.length + 1}`,
							index: episodes.length,
							status: 'thinking_in_progress',
							progress: stream.thinkingProgress ?? 5,
							content: '',
							isInterleaved: stream.phase === MessagePhase.RESPONSE,
							relatedToolCallId: toolCall.id,
							startedAt: now,
						};
						episodes.push(newEpisode);
						(stream as any).activeThinkingEpisodeIndex = episodes.length - 1;
					} else {
						episodes[activeIdx].relatedToolCallId = toolCall.id;
					}
				} else if (eventType === 'complete') {
					if (activeIdx !== undefined && episodes[activeIdx] && !episodes[activeIdx].endedAt) {
						episodes[activeIdx].status = 'thinking_complete';
						episodes[activeIdx].endedAt = now;
						(stream as any).activeThinkingEpisodeIndex = undefined;
					}
				}
				Message.update({ thinkingEpisodes: episodes }, { where: { id: messageId } }).catch(() => {
				// Intentionally empty - non-critical update
			});
			} catch { /* noop */ }

			// Log completion with tool call count
			logger.info(
				`[STREAM] Updated message ${messageId} with tool call ${toolCall.id} (${eventType}) - Total tool calls now: ${stream.toolCalls.length}`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error handling tool call: ${error instanceof Error ? error.message : String(error)}`,
			);
			this._handleStreamError(
				messageId,
				chatId,
				error instanceof Error
					? error
					: new Error('Unknown error in handleToolCall'),
			);
		}
	}

	/**
	 * Enhanced completeStream method to execute tools during streaming
	 * rather than after completion
	 */
	/**
	 * Enhanced completeStream method to properly handle final text with iterations
	 */
	/**
	 * Finalizes the stream, updates the database, and cleans up resources.
	 * Uses the most reliable source for final text content.
	 */
	async completeStream(
		messageId: string,
		chatId: string,
		finalTextFromLoop: string, // Text from the very last API response iteration
		toolResults: ToolResult[] = [],
		uiControls: any = null,
		gatheredKnowledge?: string,
		knowledgeSummary?: string,
		preserveStream: boolean = false,
		finalProperties: PropertyDetail[] = [],
		finalWebSearches: WebSearchBatchResult[] = [],
	): Promise<void> {
		const completionStartTime = Date.now();
		logger.info(
			`[STREAM] Starting completeStream for message ${messageId}. Preserve: ${preserveStream}`,
		);

		try {
			// SAFETY GATE: If message has been cancelled, skip finalization to avoid overriding CANCELLED state
			try {
				const msg = await Message.findByPk(messageId, { attributes: ['status', 'cancellationRequested'] });
				if (msg && msg.status === MessageStatus.CANCELLED) {
					logger.info(`[STREAM] Skipping completeStream for ${messageId} because status is CANCELLED.`);
					return;
				}
			} catch { /* noop */ }

			const stream = this.activeStreams.get(messageId);

			if (!stream && !preserveStream) {
				logger.warn(
					`[STREAM] completeStream: No active stream found for ${messageId}, attempting final DB update.`,
				);
				// Attempt basic DB update if no stream cache
				await Message.update(
					{
						status: MessageStatus.SENT,
						phase: MessagePhase.COMPLETE,
						streamComplete: true,
						processingComplete: true,
					},
					{ where: { id: messageId } },
				).catch((e) =>
					logger.error(
						`[STREAM] Final DB update failed (no stream cache): ${e}`,
					),
				);
				await Chat.update(
					{ activeStreamingId: null },
					{ where: { id: chatId } },
				).catch((e) =>
					logger.error(
						`[STREAM] Failed to clear activeStreamingId (no stream cache): ${e}`,
					),
				);
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: MessageStatus.SENT,
					phase: MessagePhase.COMPLETE,
					complete: true,
				});
				return;
			}
			if (!stream && preserveStream) {
				logger.error(
					`[STREAM] CRITICAL: completeStream requested preserveStream=true, but no active stream cache found for ${messageId}! State potentially lost.`,
				);
				// Cannot proceed without stream state if preserving
				return;
			}

			// --- Reliable Final Text Determination ---
			// CRITICAL: Ensure accumulated text is current before completion
			if (stream) {
				this._rebuildAccumulatedText(stream);
			}
			
			let finalMessageText = stream?.accumulatedText || ''; // Priority 1: Accumulated text from stream
			const sourcesChecked: string[] = [];

			if (finalMessageText) sourcesChecked.push('stream.accumulatedText');

			// Priority 2: Rebuild from history + last iteration (if needed)
			if (!finalMessageText && stream) {
				const historyText = stream.iterationHistory.join('\n\n');
				const lastIterText = stream.text || finalTextFromLoop; // Use stream.text first
				const rebuiltText = historyText
					? `${historyText}\n\n${lastIterText}`
					: lastIterText;
				if (rebuiltText) {
					finalMessageText = rebuiltText;
					sourcesChecked.push('rebuiltHistory+LastIter');
				}
			}

			// Priority 3: Text directly from the last loop iteration (passed arg)
			if (!finalMessageText && finalTextFromLoop) {
				finalMessageText = finalTextFromLoop;
				sourcesChecked.push('finalTextFromLoop');
			}

			// Priority 4: Database lookup (last resort)
			if (!finalMessageText) {
				try {
					const message = await Message.findByPk(messageId, {
						attributes: ['text'],
					});
					if (message?.text) {
						finalMessageText = message.text;
						sourcesChecked.push('database');
					}
				} catch (dbError) {
					logger.error(
						`[STREAM] Error fetching text from DB in completeStream: ${dbError}`,
					);
				}
			}

			logger.info(
				`[STREAM] Final text for ${messageId}: ${finalMessageText.length} chars. Source: ${sourcesChecked[0] || 'Unknown'}`,
			);
			finalMessageText = finalMessageText || ''; // Ensure it's a string

			// --- Prepare Final Update Data ---
			const finalToolCalls = stream?.toolCalls || [];
			
			// POSITIONING COMPLETELY REMOVED: canonicalBlocks is the single source of truth
			
			logger.info(`[STREAM FINAL] Stream cache contains ${stream?.toolCalls?.length || 0} tool calls: [${(stream?.toolCalls || []).map(tc => `${tc.id}(${tc.name}):${tc.status}`).join(', ')}]`);
			const finalIterationCount = stream?.currentIteration || 1;
			const finalStatus = preserveStream
				? stream!.status
				: MessageStatus.SENT;
			const finalPhase = preserveStream
				? stream!.phase
				: MessagePhase.COMPLETE;
			const finalStreamComplete = !preserveStream;
			const finalProcessingComplete = !preserveStream;

			// --- Database Update (Transactional) ---
			logger.info(
				`[STREAM] Starting final transaction for ${messageId}. Status: ${finalStatus}, Preserve: ${preserveStream}`,
			);
			logger.info(
				`[STREAM FINAL] Final tool calls being saved: ${finalToolCalls.length} calls [${finalToolCalls.map(tc => `${tc.id}(${tc.name}):${tc.status}`).join(', ')}]`,
			);
			const transaction = await Message.sequelize?.transaction();
			try {
				const updateObject: any = {
					text: StreamingService.sanitizeForDb(finalMessageText),
					status: finalStatus,
					phase: finalPhase,
					streamComplete: finalStreamComplete,
					processingComplete: finalProcessingComplete,
					toolResults: StreamingService.sanitizeForDb(toolResults),
					toolCalls: StreamingService.sanitizeForDb(finalToolCalls),
					// Persist normalized render plan for refresh rehydration
					renderPlan: (() => {
						const normalized = this._getNormalizedRenderPlan(stream);
						return Array.isArray(normalized) ? normalized : [];
					})(),
					uiControls: uiControls,
					gatheredKnowledge:
						StreamingService.sanitizeForDb(gatheredKnowledge || stream?.gatheredKnowledge || null),
					knowledgeSummary:
						StreamingService.sanitizeForDb(knowledgeSummary || stream?.knowledgeSummary || null),
					knowledgeSources: stream?.knowledgeSources || [],
					knowledgeProgress: 100,
					thinkingContent: StreamingService.sanitizeForDb(stream?.thinkingContent || null),
					thinkingTokens: Math.round(
						(stream?.thinkingContent?.length || 0) / 4,
					),
					thinkingSignature: stream?.thinkingSignature || null, // Include the signature
					thinkingStatus:
						stream?.thinkingStatus ||
						(stream?.thinkingContent ? 'thinking_complete' : null),
					thinkingProgress:
						stream?.thinkingProgress ||
						(stream?.thinkingContent ? 100 : null),
					thinkingCompletedAt: stream?.thinkingCompletedAt
						? new Date(stream.thinkingCompletedAt)
						: stream?.thinkingContent
							? new Date()
							: null,
					homeDataResults:
						finalProperties.length > 0
							? finalProperties
							: stream?.homeDataResults || [],
					webSearchResults:
						finalWebSearches.length > 0
							? finalWebSearches
							: stream?.webSearchResults || [],
					metadata: StreamingService.sanitizeForDb({
						...(stream?.metadata || {}),
						totalIterations: finalIterationCount,
						finalCompletionTime: new Date().toISOString(),
						completionSourceText: sourcesChecked[0],
					}),
				};

            await this.safeMessageUpdate(updateObject, { where: { id: messageId }, transaction }, 'finalMessageUpdate');

				if (!preserveStream) {
                    await this.safeChatUpdate({
                        activeStreamingId: null,
                        lastMessage: StreamingService.sanitizeForDb(finalMessageText).substring(0, 255),
                        lastActivity: new Date(),
                    }, { where: { id: chatId }, transaction }, 'finalChatUpdate');
				}

				await transaction?.commit();
				logger.info(
					`[STREAM] Final DB update successful for ${messageId}.`,
				);
			} catch (dbError) {
				await transaction?.rollback();
				logger.error(
					`[STREAM] Transaction failed during final update for ${messageId}:`,
					dbError,
				);
				// Rethrow to be caught by the outer try/catch, which will call _handleStreamError
				throw dbError;
			}

			// --- Cleanup and Final Emit ---
            if (!preserveStream) {
				logger.info(
					`[STREAM] Cleaning up resources for ${messageId} (final completion)`,
				);
				this.cleanupStreamingResources(messageId);

                // Clear snapshot on completion
                try { (websocketService as any).messageSnapshots?.delete?.(messageId); } catch { /* noop */ }

				websocketService.emitMessageUpdate(chatId, messageId, {
					status: MessageStatus.SENT,
					phase: MessagePhase.COMPLETE,
					text: finalMessageText,
					toolResults: toolResults,
					toolCalls: finalToolCalls,
					uiControls: uiControls,
					complete: true,
					totalIterations: finalIterationCount,
					thinkingComplete: !!stream?.thinkingContent, // Based on final state
					homeDataResults:
						finalProperties.length > 0
							? finalProperties
							: undefined,
					webSearchResults:
						finalWebSearches.length > 0
							? finalWebSearches
							: undefined,
					// Ensure knowledge/thinking flags are set if data exists
					hasKnowledge: !!(
						gatheredKnowledge ||
						stream?.gatheredKnowledge ||
						(stream?.knowledgeSources &&
							stream.knowledgeSources.length > 0)
					),
					hasThinking: !!stream?.thinkingContent,
				});

				websocketService.emitToChat(
					chatId,
					'message:processing_complete',
					{ messageId, chatId },
				);
				logger.info(
					`[STREAM] Stream completed and cleaned up for message ${messageId}. Duration: ${Date.now() - completionStartTime}ms`,
				);
			} else {
				logger.info(
					`[STREAM] Preserving stream resources for ${messageId} as requested.`,
				);
				// Emit update reflecting the current intermediate state
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: stream!.status,
					phase: stream!.phase,
					text: finalMessageText,
					toolResults: toolResults,
					toolCalls: finalToolCalls,
					homeDataResults: finalProperties,
					webSearchResults: finalWebSearches,
					complete: false,
					currentIteration: finalIterationCount,
					// Ensure knowledge/thinking flags are set
					hasKnowledge: !!(
						gatheredKnowledge ||
						stream?.gatheredKnowledge ||
						(stream?.knowledgeSources &&
							stream.knowledgeSources.length > 0)
					),
					hasThinking: !!stream?.thinkingContent,
				});
				logger.info(
					`[STREAM] Stream preserved for ${messageId}. Duration: ${Date.now() - completionStartTime}ms`,
				);
			}
		} catch (error) {
			logger.error(
				`[STREAM] Error in completeStream for message ${messageId}:`,
				error,
			);
			// Ensure error handling is called, even during completion
			await this._handleStreamError(
				messageId,
				chatId,
				error instanceof Error
					? error
					: new Error('Unknown error in completeStream'),
			);
		}
	}

	/**
	 * Clean up all streaming resources for a message
	 */
	private cleanupStreamingResources(messageId: string): void {
		try {
			// Get resource counts before cleanup for logging
			const resourceCounts = {
				activeStreams: this.activeStreams.size,
				streamingPhases: this.streamingPhases.size,
				knowledgePromises: this.knowledgeCompletionPromises.size,
				toolCallBlocks: this.toolCallContentBlocks.size,
			};

			// Remove from active streams
			this.activeStreams.delete(messageId);

			// Remove from streaming phases
			this.streamingPhases.delete(messageId);

			// Remove from knowledge gathering completion tracking
			this.knowledgeGatheringComplete.delete(messageId);
			this.knowledgeCompletionPromises.delete(messageId);
			this.knowledgeCompletionResolvers.delete(messageId);
			this.knowledgeCompletionRejecters.delete(messageId);

			// Remove from tool call tracking
			this.toolCallContentBlocks.delete(messageId);

			logger.debug(
				`[STREAM] Cleaned up all streaming resources for message ${messageId}. ` +
				`Resource counts before cleanup: ${JSON.stringify(resourceCounts)}`,
			);

			// Log warning if too many resources are still active
			if (this.activeStreams.size > 10) {
				logger.warn(
					`[STREAM] High number of active streams: ${this.activeStreams.size}. Potential memory leak?`,
				);
			}
		} catch (error) {
			logger.error(
				`[STREAM] Error cleaning up streaming resources: ${error}`,
			);
		}
	}

	// UPDATED: _updateThinkingStatus with interleaved support
	private async _updateThinkingStatus(
		messageId: string,
		progress: ThinkingProgress,
		signature?: string,
		isInterleavedMode: boolean = false,
	): Promise<void> {
		try {
			const updateData: any = {
				thinkingProgress: Math.round(typeof progress.progress === 'number' ? progress.progress : 0),
				thinkingStatus: progress.status,
				thinkingUpdatedAt: new Date(),
			};

			if (signature) {
				updateData.thinkingSignature = signature;
			}

			// Handle status updates differently for interleaved thinking
			if (progress.status === 'thinking_complete') {
				updateData.thinkingCompletedAt = new Date();

				if (isInterleavedMode) {
					// For interleaved thinking, don't change main status
					// Keep it as STREAMING to allow response to continue
					updateData.status = MessageStatus.STREAMING;
				} else {
					// For regular thinking, change to thinking complete
					updateData.status = MessageStatus.THINKING_COMPLETE;
				}
			} else if (!isInterleavedMode) {
				updateData.status = MessageStatus.THINKING;
			}

			await Message.update(updateData, { where: { id: messageId } });

			logger.debug(
				`[STREAM] Updated ${isInterleavedMode ? 'interleaved ' : ''}thinking status in DB for ${messageId}: ${progress.status} at ${progress.progress}%`,
			);
		} catch (error) {
			logger.error(`[STREAM] Error updating thinking status: ${error}`);
		}
	}

	/**
	 * Handle stream errors
	 */
	async handleStreamError(
		messageId: string,
		chatId: string,
		error: Error,
		phase?: MessagePhase,
	): Promise<void> {
		await this._handleStreamError(messageId, chatId, error, phase);
	}

	private async updateThinkingSignatureInDB(
		messageId: string,
		signature: string,
	): Promise<void> {
		try {
			await Message.update(
				{ thinkingSignature: signature },
				{ where: { id: messageId } },
			);
		} catch (error) {
			logger.error(
				`[STREAM] Failed DB update for thinking signature on ${messageId}: ${error}`,
			);
		}
	}

	/**
	 * CLAUDE 4 COMPATIBLE: Intelligent rate limiting optimized for fine-grained tool streaming
	 * Handles Claude 4's increased granularity while preventing actual infinite loops
	 */
	private _shouldProcessToolCallUpdate(
		stream: ActiveStream, 
		toolCall: ClaudeToolCall, 
		messageId: string
	): boolean {
		const now = Date.now();
		const toolCallId = toolCall.id;
		
		// Initialize tool call tracking if not exists
		if (!stream.metadata.toolCallUpdateTracking) {
			stream.metadata.toolCallUpdateTracking = new Map();
		}
		
		const tracking = stream.metadata.toolCallUpdateTracking;
		const lastUpdate = tracking.get(toolCallId);
		
		// Always allow first update
		if (!lastUpdate) {
			tracking.set(toolCallId, {
				lastUpdateTime: now,
				updateCount: 1,
				lastUpdateSequence: toolCall.updateSequence || 0,
				lastAccumulatedLength: toolCall.accumulatedInput?.length || 0
			});
			return true;
		}
		
		// Claude 4 Fine-Grained Streaming: More permissive rate limiting
		const timeSinceLastUpdate = now - lastUpdate.lastUpdateTime;
		
		// Only block extremely rapid updates (< 25ms) to prevent actual infinite loops
		if (timeSinceLastUpdate < 25) {
			// Allow if sequence number indicates genuine progress
			const sequenceJump = (toolCall.updateSequence || 0) - lastUpdate.lastUpdateSequence;
			if (sequenceJump <= 0) {
				return false; // Block only identical sequence updates within 25ms
			}
		}
		
		// Content-based deduplication: More granular for Claude 4
		const currentAccumulatedLength = toolCall.accumulatedInput?.length || 0;
		const lengthDelta = Math.abs(currentAccumulatedLength - lastUpdate.lastAccumulatedLength);
		
		// Claude 4: Allow smaller content changes (10+ characters vs 50)
		// Block only truly identical content within short time windows
		if (lengthDelta === 0 && timeSinceLastUpdate < 100) {
			return false; // Skip only identical content within 100ms
		}
		
		// Allow update and update tracking
		tracking.set(toolCallId, {
			lastUpdateTime: now,
			updateCount: lastUpdate.updateCount + 1,
			lastUpdateSequence: toolCall.updateSequence || 0,
			lastAccumulatedLength: currentAccumulatedLength
		});
		
		// Log rate limiting statistics for monitoring (Claude 4 will have higher counts)
		if (lastUpdate.updateCount > 50) { // Increased threshold for Claude 4
			logger.debug(
				`[STREAM] Tool call ${toolCallId} update #${lastUpdate.updateCount + 1} (Rate limited: content Δ${lengthDelta}, time Δ${timeSinceLastUpdate}ms)`,
			);
		}
		
		return true;
	}

	/**
	 * ENHANCED: Intelligent database update throttling for tool call updates
	 * Prevents excessive database writes while maintaining data consistency
	 */
	private _shouldUpdateDatabaseForToolCall(
		stream: ActiveStream, 
		toolCall: ClaudeToolCall, 
		messageId: string
	): boolean {
		const now = Date.now();
		
		// Initialize database update tracking if not exists
		if (!stream.metadata.dbUpdateTracking) {
			stream.metadata.dbUpdateTracking = new Map();
		}
		
		const tracking = stream.metadata.dbUpdateTracking;
		const lastDbUpdate = tracking.get(toolCall.id);
		
		// Always allow first database update
		if (!lastDbUpdate) {
			tracking.set(toolCall.id, {
				lastDbUpdateTime: now,
				dbUpdateCount: 1
			});
			logger.info(`[DB THROTTLING] ALLOWING first DB update for tool call ${toolCall.id}`);
			return true;
		}
		
		// CRITICAL FIX: Always allow 'complete' status updates to ensure final state is saved
		if (toolCall.status === 'ready' || toolCall.status === 'complete') {
			tracking.set(toolCall.id, {
				lastDbUpdateTime: now,
				dbUpdateCount: lastDbUpdate.dbUpdateCount + 1
			});
			logger.info(`[DB THROTTLING] ALLOWING completion DB update for tool call ${toolCall.id} (status: ${toolCall.status})`);
			return true;
		}
		
		// Throttle database updates: minimum 500ms between updates (for intermediate updates only)
		const timeSinceLastDbUpdate = now - lastDbUpdate.lastDbUpdateTime;
		if (timeSinceLastDbUpdate < 500) {
			logger.warn(`[DB THROTTLING] BLOCKING DB update for tool call ${toolCall.id} (too soon: ${timeSinceLastDbUpdate}ms)`);
			return false;
		}
		
		// Allow database update
		tracking.set(toolCall.id, {
			lastDbUpdateTime: now,
			dbUpdateCount: lastDbUpdate.dbUpdateCount + 1
		});
		
		logger.info(`[DB THROTTLING] ALLOWING DB update for tool call ${toolCall.id} (elapsed: ${timeSinceLastDbUpdate}ms)`);
		return true;
	}

	/**
	 * ENHANCED: Emit WebSocket updates without database writes
	 * Allows real-time updates while throttling expensive database operations
	 */
	private _emitToolCallWebSocketUpdate(
		chatId: string,
		messageId: string,
		toolCalls: ClaudeToolCall[],
		toolCallPositions: [], // REMOVED: ToolCallPosition[] - canonicalBlocks is single source
		status: MessageStatus,
		parallelToolsDetected: boolean,
		parallelToolCount: number,
		preservedText?: string
	): void {
		const stream = this.activeStreams.get(messageId);
		const textToEmit = preservedText || stream?.accumulatedText || '';
		// Defensive: never emit a shorter text than what the client may have already rendered
		// This avoids mid-line tool insertion caused by regressing text length between iterations
		try {
			const lastSeq = stream?.sequence || 0;
			if (typeof lastSeq === 'number') {
				// no-op placeholder; hook for future per-client tracking if needed
			}
		} catch {
			// Intentionally empty - defensive check
		}
		
		// Prepare normalized render plan to prevent duplication across iterations
		const normalizedPlan = this._getNormalizedRenderPlan(stream);
		
		const wsPayload: any = {
			status: status,
			toolCalls: toolCalls,
			// REMOVED: toolCallPositions - canonicalBlocks is single source of truth
			parallelToolsDetected: parallelToolsDetected,
			parallelToolCount: parallelToolCount,
			currentIteration: stream?.currentIteration,
			text: textToEmit
		};
		// Attach canonical render plan if available
		try {
			if (Array.isArray(normalizedPlan)) {
				(wsPayload as any).renderPlan = normalizedPlan;
			}
		} catch { /* noop */ }
		
		websocketService.emitMessageUpdate(chatId, messageId, wsPayload);
	}

	/**
	 * Normalize canonicalBlocks to avoid duplicate text/tool blocks across iterations.
	 * - Coalesces consecutive text blocks per original provider index (delta-only)
	 * - Keeps latest tool_use per tool.id
	 * - Preserves provider indices (no reindexing)
	 */
	private _getNormalizedRenderPlan(stream?: any): any[] | undefined {
		try {
			const blocks: any[] = Array.isArray(stream?.canonicalBlocks)
				? (stream.canonicalBlocks as any[]).slice().sort((a, b) => (Number(a?.index) || 0) - (Number(b?.index) || 0))
				: [];
			if (blocks.length === 0) return blocks;
			// Build by provider index order; compute deltas per index and preserve indices
			const result: any[] = [];
			const toolIdToResultPos = new Map<string, number>();
			const lastTextByIndex = new Map<number, string>();
			for (const blk of blocks) {
				if (!blk) continue;
				if (blk.type === 'text') {
					const idx = Number((blk as any).index) || 0;
					const incoming = String((blk as any).text || '');
					const prev = lastTextByIndex.get(idx) || '';
					const delta = incoming.startsWith(prev) ? incoming.substring(prev.length) : incoming;
					if (delta) {
						result.push({ index: idx, type: 'text', text: delta });
					}
					lastTextByIndex.set(idx, incoming);
				} else if (blk.type === 'tool_use') {
					const idx = Number((blk as any).index) || 0;
					const tool = (blk as any).tool || (blk as any).toolCall;
					const tid = tool?.id;
					if (!tid) continue;
					if (toolIdToResultPos.has(tid)) {
						const pos = toolIdToResultPos.get(tid)!;
						result[pos] = { index: result[pos]?.index ?? idx, type: 'tool_use', tool };
					} else {
						toolIdToResultPos.set(tid, result.length);
						result.push({ index: idx, type: 'tool_use', tool });
					}
				}
			}
			return result;
		} catch { return undefined; }
	}

	/**
	 * CRITICAL: Rebuild accumulated text to prevent text loss during iteration boundaries
	 * This ensures accumulatedText is always current, especially during tool execution phases
	 */
	private _rebuildAccumulatedText(stream: ActiveStream): void {
		try {
			const historyText = stream.iterationHistory.join('\n\n');
			const previousAccumulated = stream.accumulatedText;
			
			// Rebuild from iteration history + current text
			stream.accumulatedText = historyText
				? `${historyText}\n\n${stream.text}`
				: stream.text;
			
			// Log if there's a significant change (debugging aid)
			const prevLen = previousAccumulated?.length || 0;
			const newLen = stream.accumulatedText?.length || 0;
			const diff = Math.abs(newLen - prevLen);
			
			// CRITICAL: Detect potential text loss scenarios
			if (newLen < prevLen && prevLen > 100) {
				logger.error(
					`[STREAM] POTENTIAL TEXT LOSS DETECTED for ${stream.messageId}: ${prevLen} → ${newLen} chars (LOST ${prevLen - newLen} chars)`,
				);
				logger.error(
					`[STREAM] History segments: ${stream.iterationHistory.length}, Current text: ${stream.text?.length || 0} chars`,
				);
			} else if (diff > 50) { // Only log significant changes
				logger.debug(
					`[STREAM] Rebuilt accumulatedText for ${stream.messageId}: ${prevLen} → ${newLen} chars (Δ${diff})`,
				);
			}
		} catch (error) {
			logger.error(
				`[STREAM] Error rebuilding accumulated text for ${stream.messageId}: ${error}`,
			);
		}
	}

	/**
	 * Private helper to update message content
	 */
	/**
	 * Private helper to update message content with proper validation
	 */
	private async _updateMessageContent(
		messageId: string,
		chatId: string, // Keep chatId for potential logging/context
		text: string,
		sequence: number,
		// position?: number, // Position might be less relevant for chunk updates now
	): Promise<void> {
		try {
			// Basic validation
			if (typeof text !== 'string') {
				logger.error(
					`[STREAM] _updateMessageContent: Invalid text type for message ${messageId}`,
				);
				return; // Don't update with non-string
			}

			// Monotonic guard: never shrink persisted text
			const stream = this.activeStreams.get(messageId);
			let lastSavedLen = Number(stream?.metadata?.lastSavedTextLength || 0);
			if (!lastSavedLen || Number.isNaN(lastSavedLen)) {
				try {
					const existing = await Message.findByPk(messageId, { attributes: ['text'] });
					lastSavedLen = existing?.text?.length || 0;
				} catch (lenErr) {
					logger.warn(`[STREAM] Could not read current text length for ${messageId}: ${lenErr}`);
					lastSavedLen = 0;
				}
			}

			if (text.length < lastSavedLen) {
				logger.debug(
					`[STREAM] Skipping DB content update for ${messageId}: new text (${text.length}) < saved (${lastSavedLen}).`,
				);
				return; // Do not overwrite with shorter text
			}

			await Message.update(
				{
					text: text, // Update the text field
					streamSequence: sequence, // Update sequence number
					// Avoid overwriting other fields unless necessary
				},
				{ where: { id: messageId } },
			);

			// Update cache of last saved length
			if (stream) {
				stream.metadata = {
					...(stream.metadata || {}),
					lastSavedTextLength: text.length,
				};
				this.activeStreams.set(messageId, stream);
			}
		} catch (error) {
			logger.error(
				`[STREAM] Error in _updateMessageContent for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Private helper to update message status
	 */
	private async _updateMessageStatus(
		messageId: string,
		chatId: string,
		status: MessageStatus,
		phase?: MessagePhase,
	): Promise<void> {
		try {
			// Prepare update object
			const updateObj: any = { status };
			if (phase) {
				updateObj.phase = phase;
			}

			await Message.update(updateObj, { where: { id: messageId } });

			// Prepare emit object
			const emitObj: any = { status };
			if (phase) {
				emitObj.phase = phase;
			}

			websocketService.emitMessageUpdate(chatId, messageId, emitObj);

			logger.debug(
				`[STREAM] Updated status for message ${messageId} to ${status}${phase ? ` and phase to ${phase}` : ''}`,
			);
		} catch (error) {
			logger.error(`[STREAM] Error updating message status:`, error);
		}
	}

	/**
	 * Private helper to update message with tool call and positions
	 * Enhanced to include parallel tool metrics
	 */
	private async _updateMessageWithToolCall(
		messageId: string,
		chatId: string,
		toolCalls: ClaudeToolCall[],
		toolCallPositions: [], // REMOVED: ToolCallPosition[] - canonicalBlocks is single source
		toolCall: ClaudeToolCall,
		status: MessageStatus,
		parallelToolsDetected: boolean = false,
		parallelToolCount: number = 0,
		preservedText?: string, // FIXED: Accept text to preserve during tool calls
	): Promise<void> {
		try {
			const stream = this.activeStreams.get(messageId);
			
			// ENHANCED: Intelligent database update throttling for tool call updates
			if (stream && toolCall) {
				const shouldUpdateDb = this._shouldUpdateDatabaseForToolCall(
					stream,
					toolCall,
					messageId
				);
				if (!shouldUpdateDb) {
					// Skip database update but still emit WebSocket update
					this._emitToolCallWebSocketUpdate(
						chatId, 
						messageId, 
						toolCalls, 
						[], // REMOVED: toolCallPositions - canonicalBlocks is single source
						status, 
						parallelToolsDetected, 
						parallelToolCount,
						preservedText
					);
					return;
				}
			}
			
			// CRITICAL: Ensure accumulated text is current before using it
			if (stream) {
				this._rebuildAccumulatedText(stream);
			}
			
			// **PRIORITIZE passed preservedText, then stream.accumulatedText**
			let textToSave = preservedText || stream?.accumulatedText || '';

			// Fallback only if both preserved and accumulated are truly empty
			if (!textToSave) {
				logger.warn(
					`[STREAM] _updateMessageWithToolCall: No preserved text for ${messageId}. Trying DB lookup.`,
				);
				try {
					const message = await Message.findByPk(messageId, {
						attributes: ['text'],
					});
					textToSave = message?.text || '';
					if (textToSave)
						logger.warn(
							`[STREAM] _updateMessageWithToolCall: Using text from DB (${textToSave.length} chars)`,
						);
					else
						logger.error(
							`[STREAM] _updateMessageWithToolCall: FAILED to find any text to preserve for ${messageId}`,
						);
				} catch (dbError) {
					logger.error(
						`[STREAM] _updateMessageWithToolCall: DB lookup failed: ${dbError}`,
					);
				}
			}

			// Ensure we never drop previously saved tool calls due to race conditions
			let mergedToolCalls = toolCalls;
			// REMOVED: mergedToolCallPositions - canonicalBlocks is single source of truth
			try {
				const existing = await Message.findByPk(messageId, { attributes: ['toolCalls', 'text'] });
				if (existing) {
					const existingCalls: any[] = (existing as any).toolCalls || [];
					// REMOVED: existingPositions - canonicalBlocks is single source of truth

					// Merge tool calls by id
					const byId = new Map<string, any>();
					for (const c of existingCalls) byId.set(c.id, c);
					for (const c of toolCalls) {
						const prev = byId.get(c.id) || {};
						const terminal = new Set(['ready','complete','error','failed']);
						const running = new Set(['in_progress','starting','running']);
						const prevStatus = String(prev.status || '').toLowerCase();
						const incStatus = String(c.status || '').toLowerCase();
						let mergedStatus: 'ready' | 'complete' | 'error' | 'in_progress' | 'starting' | 'input_complete' | 'ready_for_execution' = (c.status as any) || 'ready';
						if (terminal.has(prevStatus) && running.has(incStatus)) {
							mergedStatus = (prev.status as any) || mergedStatus;
						} else if (terminal.has(incStatus)) {
							mergedStatus = (c.status as any) || mergedStatus;
						}
						byId.set(c.id, { ...prev, ...c, status: mergedStatus });
					}
					mergedToolCalls = Array.from(byId.values());
					
					logger.info(`[STREAM] Tool call merge: existing=${existingCalls.length}, incoming=${toolCalls.length}, merged=${mergedToolCalls.length}`);
					logger.info(`[STREAM] Merged tool call IDs: ${mergedToolCalls.map(tc => `${tc.id}(${tc.name})`).join(', ')}`);

					// REMOVED: Position merging - canonicalBlocks is single source of truth

					// Monotonic text guard against DB as well
					const dbLen = existing?.get('text') ? String(existing.get('text')).length : 0;
					const cacheLen = Number(stream?.metadata?.lastSavedTextLength || 0);
					const baselineLen = Math.max(dbLen, cacheLen);
					if (textToSave.length < baselineLen) {
						logger.debug(`[STREAM] ToolCall update would shrink text for ${messageId} (new ${textToSave.length} < baseline ${baselineLen}). Omitting text from update.`);
						textToSave = String(existing.get('text') || '');
					}
				}
			} catch (mergeErr) {
				logger.warn(`[STREAM] Failed merging toolCalls for ${messageId}: ${mergeErr}`);
			}

			logger.info(
				`[STREAM DB UPDATE] Saving ${mergedToolCalls.length} tool calls for ${messageId}: [${mergedToolCalls.map(tc => `${tc.id}(${tc.name}):${tc.status}`).join(', ')}]`,
			);
			
			const updateResult = await this.safeMessageUpdate(
				{
					toolCalls: StreamingService.sanitizeForDb(mergedToolCalls),
					// REMOVED: toolCallPositions - canonicalBlocks is single source of truth
					status: status,
					// Only include text if it's not shrinking; textToSave already guarded above
					text: StreamingService.sanitizeForDb(textToSave),
					parallelToolsUsed: parallelToolsDetected,
					parallelToolCount: parallelToolCount,
					// Persist normalized renderPlan for refresh rehydration
					renderPlan: (() => {
						const normalized = this._getNormalizedRenderPlan(stream);
						return Array.isArray(normalized) ? normalized : [];
					})(),
				},
				{ where: { id: messageId } },
				'toolCallUpdate'
			);
			
			logger.info(`[STREAM DB UPDATE] Database update completed for ${messageId}. Rows affected: ${updateResult[0]}`);
			
			// Verify what was actually saved to database
			try {
				const savedMessage = await Message.findByPk(messageId, { attributes: ['toolCalls'] });
				const savedToolCalls = (savedMessage as any)?.toolCalls || [];
				logger.info(`[STREAM DB VERIFY] Database now contains ${savedToolCalls.length} tool calls: [${savedToolCalls.map((tc: any) => `${tc.id}(${tc.name}):${tc.status}`).join(', ')}]`);
			} catch (verifyErr) {
				logger.error(`[STREAM DB VERIFY] Failed to verify saved tool calls: ${verifyErr}`);
			}

			// Update stream cache for last saved length
			if (stream) {
				const currentLen = textToSave?.length || 0;
				const prevLen = Number(stream.metadata?.lastSavedTextLength || 0);
				if (currentLen > prevLen) {
					stream.metadata = { ...(stream.metadata || {}), lastSavedTextLength: currentLen };
					this.activeStreams.set(messageId, stream);
				}
			}

			// Update WS client; only include text if it did not shrink compared to cache
			const wsPayload: any = {
				status: status,
				toolCalls: mergedToolCalls,
				// REMOVED: toolCallPositions - canonicalBlocks is single source of truth
				parallelToolsDetected: parallelToolsDetected,
				parallelToolCount: parallelToolCount,
				currentIteration: stream?.currentIteration,
				streamSequence: stream?.sequence ?? 0,
			};
			// Attach canonical render plan if available
			try {
				const normalized = this._getNormalizedRenderPlan(stream);
				if (Array.isArray(normalized)) {
					wsPayload.renderPlan = normalized;
				}
			} catch { /* noop */ }
			// Attach compact mutation info for chat working memory when available
			try {
				const t: any = toolCall;
				const isCompleteEvent = String(t?.status || '').toLowerCase() === 'ready' || String(t?.eventType || '') === 'complete';
				if (isCompleteEvent && t?.name === 'manage_client_information') {
					let parsed: any = undefined;
					try { parsed = typeof t.output === 'string' ? JSON.parse(t.output) : t.output; } catch { /* noop */ }
					if (parsed && parsed.updatedFields && parsed.updatedValues) {
						wsPayload.mutation = {
							type: 'client_field_change',
							clientId: parsed.updatedValues?.clientId || (stream as any)?.clientId || undefined,
							fields: parsed.updatedFields,
							values: parsed.updatedValues,
							previous: parsed.previousValues || {},
							ts: Date.now(),
						};
					}
				}
			} catch { /* noop */ }
			const lastLen = Number(stream?.metadata?.lastSavedTextLength || 0);
			if (!lastLen || textToSave.length >= lastLen) {
				wsPayload.text = textToSave;
			}
			websocketService.emitMessageUpdate(chatId, messageId, wsPayload);
		} catch (error) {
			logger.error(
				`[STREAM] Error in _updateMessageWithToolCall for message ${messageId}:`,
				error,
			);
			// No need to call _handleStreamError here as the main loop should catch it
		}
	}

	/**
	 * Handle stream errors with graceful recovery
	 */
	// --- _handleStreamError - Enhanced with Comprehensive Error Recovery ---
	private async _handleStreamError(
		messageId: string,
		chatId: string,
		error: Error | any,
		phase?: MessagePhase, // Phase when error occurred
	): Promise<{ cleanedUp: boolean; errorHandled: boolean; userMessage?: string; fallbackResponse?: string }> {
		const errorTimestamp = Date.now();
		const errorMessage = error instanceof Error ? error.message : String(error);

		// Import AI error handler
		const { aiErrorHandler } = await import('./ai/aiErrorHandler');

		// Get user context from the stream or message
		const stream = this.activeStreams.get(messageId);
		let userId: string | undefined;

		try {
			// Try to get user ID from the message
			const { Chat } = await import('../models/chat.model');
			const { User } = await import('../models/user.model');

			const message = await Message.findByPk(messageId, {
				include: [{
					model: Chat,
					as: 'chat',
					include: [{
						model: User,
						as: 'user',
						attributes: ['id']
					}]
				}]
			});
			userId = message?.chat?.user?.id;

			if (!userId) {
				logger.warn(`[STREAM ERROR] No user ID found for message ${messageId}. Message: ${!!message}, Chat: ${!!message?.chat}, User: ${!!message?.chat?.user}`);
			} else {
				logger.debug(`[STREAM ERROR] Retrieved user ID ${userId} for message ${messageId}`);
			}
		} catch (userLookupError) {
			logger.warn(`[STREAM ERROR] Could not retrieve user ID for message ${messageId}: ${userLookupError}`);
		}

		// Check if error already has a classified aiError (from claudeService)
		let aiError: any;
		if (error && typeof error === 'object' && error.aiError) {
			// Use the pre-classified aiError from claudeService
			aiError = error.aiError;
			logger.debug(`[STREAM ERROR] Using pre-classified aiError from claudeService: ${aiError.type}/${aiError.code}`);
		} else {
			// Classify error using AI error handler for proper classification
			aiError = aiErrorHandler.classifyError(error, {
				requestId: stream?.currentRequestId || `stream_${Date.now()}`,
				userId: userId,
				operation: `message_streaming_${phase?.toLowerCase() || 'unknown'}`,
				attemptCount: 1,
				originalError: error,
				additionalData: {
					messageId,
					chatId,
					phase: phase || 'Unknown',
					streamingContext: {
						hasPartialText: !!stream?.text,
						hasThinkingContent: !!stream?.thinkingContent,
						thinkingProgress: stream?.thinkingProgress
					}
				}
			});
			logger.debug(`[STREAM ERROR] Classified error as: ${aiError.type}/${aiError.code}`);
		}

		// Handle the error with proper logging and context tracking (only if not already handled)
		if (!error.aiError) {
			await aiErrorHandler.handleError(aiError, {
				userId: userId,
				operation: `message_streaming_${phase?.toLowerCase() || 'unknown'}`,
				attemptCount: 1,
				originalError: error,
				additionalData: { messageId, chatId, phase }
			});
		}

		// Use AI error handler's user message
		const userFriendlyMessage = aiError.userMessage;
		const fallbackResponse = this.getFallbackResponse(aiError.type, phase);

		logger.error(
			`[STREAM ERROR] Handling ${aiError.type}/${aiError.code} error for message ${messageId} (Chat: ${chatId}, Phase: ${phase || 'Unknown'}). Error: ${errorMessage}`,
			{
				errorType: aiError.type,
				errorCode: aiError.code,
				isRetryable: aiError.retryable,
				userId: userId,
				phase: phase || 'Unknown'
			}
		);

		// Default to ERROR phase if not provided or standard
		const finalPhaseOnError = phase && phase !== MessagePhase.STANDARD ? phase : MessagePhase.ERROR;

		// Determine if we should attempt graceful degradation
		const shouldAttemptRecovery = this.shouldAttemptStreamRecovery(aiError.type, messageId, phase);

		try {
			// Get stream data early for use throughout the method
			const stream = this.activeStreams.get(messageId);

			// Send structured AI error to WebSocket service for proper frontend handling
			// Mark as already handled to avoid double-classification
			const errorForWebSocket = { ...aiError, alreadyHandled: true };
			websocketService.handleAIError(chatId, messageId, errorForWebSocket, {
				userId: userId,
				operation: `message_streaming_${phase?.toLowerCase() || 'unknown'}`,
				attemptCount: 1
			});

			if (shouldAttemptRecovery) {
				logger.info(`[STREAM ERROR] Attempting graceful recovery for ${aiError.type}/${aiError.code} error on message ${messageId}`);

				// Try to preserve partial progress and provide helpful feedback
				if (stream) {
					// Update stream with error state but preserve progress
					stream.status = MessageStatus.ERROR;
					stream.phase = MessagePhase.ERROR;
					stream.metadata = {
						...stream.metadata,
						errorType: aiError.type,
						errorCode: aiError.code,
						errorMessage: userFriendlyMessage,
						partialProgress: true,
						recoveryAttempted: true
					};
					this.activeStreams.set(messageId, stream);
				}

				// Update database with graceful error state using proper error tracking fields
				const [updateCount] = await Message.update(
					{
						status: MessageStatus.ERROR,
						errorMessage: userFriendlyMessage, // Use user-friendly message
						phase: finalPhaseOnError,
						// Proper error tracking fields
						errorType: aiError.type,
						errorCode: aiError.code,
						aiErrorMessage: userFriendlyMessage,
						errorOccurredAt: new Date(),
						isRetryable: aiError.retryable,
						retryCount: 0, // Reset retry count for new error
						errorContext: {
							originalError: error?.message || 'Unknown error',
							errorType: aiError.type,
							errorCode: aiError.code,
							phase: finalPhaseOnError,
							timestamp: new Date(),
							streamingContext: {
								hasPartialText: !!stream?.text,
								hasThinkingContent: !!stream?.thinkingContent,
								thinkingProgress: stream?.thinkingProgress
							},
							occurredAt: new Date(),
							retryCount: 0,
							resolvedAt: null
						},
						// Don't mark as complete if retryable - allow for potential recovery
						streamComplete: !aiError.retryable,
						processingComplete: !aiError.retryable,
						// Preserve any partial content that was generated
						...(stream?.text && { text: stream.text }),
						...(stream?.thinkingContent && { thinkingContent: stream.thinkingContent }),
						...(stream?.thinkingProgress && { thinkingProgress: stream.thinkingProgress })
					},
					{ where: { id: messageId } },
				);

				// Emit enhanced WebSocket update with recovery information
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: MessageStatus.ERROR,
					phase: MessagePhase.ERROR,
					errorMessage: userFriendlyMessage,
					errorType: aiError.type,
					errorCode: aiError.code,
					isRetryable: aiError.retryable,
					complete: !aiError.retryable,
					timestamp: errorTimestamp,
					fallbackResponse: fallbackResponse,
					partialProgress: !!stream?.text
				});

				// Conditional cleanup based on error type
				let cleanedUp = false;
				if (!aiError.retryable) {
					logger.info(`[STREAM ERROR] Non-retryable ${aiError.type}/${aiError.code} error. Cleaning up resources for ${messageId}.`);
					this.cleanupStreamingResources(messageId);
					cleanedUp = true;
				} else {
					logger.info(`[STREAM ERROR] Retryable ${aiError.type}/${aiError.code} error. Preserving stream state for potential recovery.`);
				}

				return {
					cleanedUp,
					errorHandled: true,
					userMessage: userFriendlyMessage,
					fallbackResponse
				};
			} else {
				// Standard error handling for non-recoverable errors
				logger.warn(`[STREAM ERROR] No recovery possible for ${aiError.type}/${aiError.code} error on message ${messageId}`);

				// --- Database Updates ---
				const [updateCount] = await Message.update(
					{
						status: MessageStatus.ERROR,
						errorMessage: userFriendlyMessage,
						streamComplete: true,
						processingComplete: true,
						phase: finalPhaseOnError,
						// Proper error tracking fields
						errorType: aiError.type,
						errorCode: aiError.code,
						aiErrorMessage: userFriendlyMessage,
						errorOccurredAt: new Date(),
						isRetryable: false, // Non-recoverable errors are not retryable
						retryCount: 0,
						errorContext: {
							originalError: error?.message || 'Unknown error',
							errorType: aiError.type,
							errorCode: aiError.code,
							phase: finalPhaseOnError,
							timestamp: new Date(),
							streamingContext: {
								hasPartialText: !!stream?.text,
								hasThinkingContent: !!stream?.thinkingContent,
								thinkingProgress: stream?.thinkingProgress
							},
							occurredAt: new Date(),
							retryCount: 0,
							resolvedAt: null
						}
					},
					{ where: { id: messageId } },
				);

				// Clear active streaming ID from chat
				await Chat.update(
					{ activeStreamingId: null, lastActivity: new Date() },
					{ where: { id: chatId } },
				);

				// Full cleanup for non-recoverable errors
				this.cleanupStreamingResources(messageId);

				// --- Signal Knowledge Completion Failure (if applicable) ---
				if (this.knowledgeCompletionResolvers.has(messageId)) {
					await this.signalKnowledgeCompletion(messageId, false);
				}

				// --- Emit WebSocket Updates ---
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: MessageStatus.ERROR,
					phase: MessagePhase.ERROR,
					errorMessage: userFriendlyMessage,
					errorType: aiError.type,
					errorCode: aiError.code,
					complete: true,
					timestamp: errorTimestamp,
					fallbackResponse: fallbackResponse
				});

				// Don't emit generic message:error - the AI error was already sent via handleAIError

				return {
					cleanedUp: true,
					errorHandled: true,
					userMessage: userFriendlyMessage,
					fallbackResponse
				};
			}
		} catch (recoveryError) {
			logger.error(
				`[STREAM ERROR] CRITICAL FAILURE during error recovery for message ${messageId}:`,
				recoveryError,
			);

			// Emergency cleanup
			this.cleanupStreamingResources(messageId);

			// Emit critical error notification
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: MessageStatus.ERROR,
				phase: MessagePhase.ERROR,
				errorMessage: "A critical error occurred during processing. Please try again.",
				complete: true,
				timestamp: errorTimestamp
			});

			return {
				cleanedUp: true,
				errorHandled: false,
				userMessage: "A critical error occurred during processing. Please try again."
			};
		}
	}

	/**
	 * Classify stream error types for better handling
	 */
	private classifyStreamError(error: any): string {
		if (error?.status === 499 || error?.code === 'ECONNRESET') return 'connection';
		if (error?.status === 429) return 'rate_limit';
		if (error?.status >= 500) return 'server_error';
		if (error?.message?.includes('timeout')) return 'timeout';
		if (error?.message?.includes('resource') || error?.message?.includes('memory')) return 'resource_exhaustion';
		if (error?.message?.includes('thinking')) return 'thinking_error';
		if (error?.message?.includes('tool')) return 'tool_error';

		// Context limit error detection
		if (error?.message?.toLowerCase().includes('context') ||
			error?.message?.toLowerCase().includes('conversation has become too long') ||
			error?.message?.toLowerCase().includes('token limit') ||
			error?.message?.toLowerCase().includes('too long to process')) {
			return 'context_limit';
		}

		return 'generic';
	}

	/**
	 * Determine if a stream error is retryable
	 */
	private isRetryableStreamError(errorType: string, error: any): boolean {
		const retryableTypes = ['connection', 'timeout', 'server_error', 'resource_exhaustion'];
		return retryableTypes.includes(errorType) && (error?.status !== 400);
	}

	/**
	 * Determine if we should attempt stream recovery
	 */
	private shouldAttemptStreamRecovery(errorType: string, messageId: string, phase?: MessagePhase): boolean {
		// Always attempt recovery for connection and timeout issues
		if (['connection', 'timeout'].includes(errorType)) {
			return true;
		}

		// Never attempt recovery for context limit errors - they require user action
		if (errorType === 'context_limit') {
			return false;
		}

		// Attempt recovery for server errors and resource issues
		if (['server_error', 'resource_exhaustion'].includes(errorType)) {
			return true;
		}

		// Don't attempt recovery for client errors or authentication issues
		if (['rate_limit', 'auth_error', 'validation_error'].includes(errorType)) {
			return false;
		}

		// For thinking and tool errors, attempt recovery if we're not too far into the process
		if (['thinking_error', 'tool_error'].includes(errorType)) {
			const stream = this.activeStreams.get(messageId);
			return !stream || !stream.text || stream.text.length < 1000; // Only if minimal progress
		}

		return false;
	}

	/**
	 * Generate user-friendly error messages for different error types and phases
	 */
	private generateUserFriendlyErrorMessage(errorType: string, error: any, phase?: MessagePhase): string {
		const phaseContext = phase ? ` during ${phase.toLowerCase()} phase` : '';

		const messages: Record<string, string> = {
			connection: `I'm experiencing connection difficulties${phaseContext}. This might be due to network issues or high server load. Please try your request again.`,
			timeout: `Your request is taking longer than expected to process${phaseContext}. This might be due to high system load. Please try again, or consider simplifying your question.`,
			rate_limit: `I'm currently experiencing high demand and need to pace my responses. Please wait a moment before sending your next request.`,
			server_error: `I'm experiencing some internal technical issues${phaseContext}. The service should recover shortly. Please try again in a few moments.`,
			resource_exhaustion: `I'm currently handling a high volume of requests${phaseContext}. Please try again in a few moments, or consider simplifying your request.`,
			thinking_error: `I encountered an issue while processing your request${phaseContext}. Please try rephrasing your question or try again.`,
			tool_error: `I had trouble accessing some information sources${phaseContext}. Please try your request again.`,
			context_limit: `The conversation has become too long for me to process effectively. Please start a new conversation or try summarizing your previous messages.`,
			generic: `I encountered an unexpected issue while processing your request${phaseContext}. Please try again.`
		};

		return messages[errorType] || messages.generic;
	}

	/**
	 * Get fallback responses for different error types
	 */
	private getFallbackResponse(errorType: string, phase?: MessagePhase): string | undefined {
		if (errorType === 'timeout' && phase === MessagePhase.THINKING) {
			return "I was working on analyzing your request in detail, but ran into processing limits. I can still help with a more direct approach - please let me know what specific information you need.";
		}

		if (errorType === 'resource_exhaustion') {
			return "I'm currently managing high system load. For immediate assistance, please try asking a more specific question, and I'll do my best to help efficiently.";
		}

		if (errorType === 'tool_error') {
			return "I had trouble accessing some data sources, but I can still help based on my general knowledge. Please let me know what information you're looking for.";
		}

		if (errorType === 'context_limit') {
			return "To continue our conversation effectively, please start a new chat. This will give me a fresh context to work with and ensure I can provide you with the best possible assistance.";
		}

		return undefined;
	}

	/**
	 * Get the current status of a streaming message
	 */
	async getStreamStatus(messageId: string): Promise<{
		status: MessageStatus;
		phase: MessagePhase;
		isComplete: boolean;
		text: string;
		knowledgeProgress?: number;
		thinkingProgress?: number;
	}> {
		try {
			// First check cache for most recent data
			const stream = this.activeStreams.get(messageId);
			if (stream) {
				return {
					status: stream.status,
					phase: stream.phase,
					isComplete: false, // If in active streams, it's not complete
					text: stream.text || '',
					knowledgeProgress: stream.knowledgeProgress,
					thinkingProgress: stream.thinkingProgress,
				};
			}

			// If not in active streams, get from database
			const message = await Message.findByPk(messageId);
			if (!message) {
				throw new Error(`Message ${messageId} not found`);
			}

			return {
				status: message.status,
				phase: message.phase,
				isComplete: message.streamComplete || false,
				text: message.text || '',
				knowledgeProgress: message.knowledgeProgress,
				thinkingProgress: message.thinkingProgress,
			};
		} catch (error) {
			logger.error(`[STREAM] Error getting stream status: ${error}`);
			throw error;
		}
	}

	/**
	 * Check if a stop request is already in progress for a message
	 */
	public isDuplicateStopRequest(messageId: string): boolean {
		return this.activeStopRequests.has(messageId);
	}

	/**
	 * RACE CONDITION FIX: Lock stream state to prevent concurrent modifications during cancellation
	 */
	private lockStreamForCancellation(messageId: string): boolean {
		const stream = this.activeStreams.get(messageId);
		if (!stream) return false;

		// Check if already being cancelled
		if ((stream as any).cancelling) return false;

		// Atomically set cancelling flag
		(stream as any).cancelling = true;
		this.activeStreams.set(messageId, stream);
		return true;
	}

	/**
	 * Cancel an active stream with enhanced Claude 4 stop message support and comprehensive error handling
	 */
	async cancelStream(messageId: string, chatId: string, context?: {
		requestId?: string;
		userId?: string;
		requestStartTime?: number;
		source?: string;
	}): Promise<void> {
		const startTime = Date.now();
		const requestId = context?.requestId || `cancel-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
		const userId = context?.userId || 'unknown';
		const source = context?.source || 'direct';

		// In-process duplicate prevention on this node
		if (!this.beginStopRequest(messageId)) {
			logger.warn(`[@CANCEL] [${requestId}] Duplicate in-process stop request for ${messageId} ignored`);
			return;
		}

		// CRITICAL FIX: Signal cancellation to response generator FIRST
		// This prevents new requests from starting and signals existing ones to stop
		try {
			// Import response generator dynamically to avoid circular dependencies
			const responseGeneratorModule = await import('./ai/responseGenerator');
			const responseGenerator = responseGeneratorModule.default;

			// Signal cancellation to response generator
			if (responseGenerator && typeof responseGenerator.cancelRequest === 'function') {
				const cancelled = await responseGenerator.cancelRequest(messageId);
				if (cancelled) {
					logger.info(`[STREAM] [${requestId}] Successfully signaled cancellation to response generator for ${messageId}`);
				} else {
					logger.warn(`[STREAM] [${requestId}] Response generator had no active request for ${messageId}`);
				}
			}
		} catch (serviceSignalError) {
			logger.warn(`[STREAM] [${requestId}] Error signaling cancellation to response generator: ${serviceSignalError}`);
			// Continue with cancellation even if service signaling fails
		}

		// Attempt provider-specific cancellation (OpenAI Responses API) with robust error handling
		try {
			const provider = (process.env.AI_PROVIDER || 'openai').toLowerCase();
			if (provider === 'openai') {
				const openaiModule = await import('./ai/openai/OpenAIService');
				const { openaiService } = openaiModule as any;
				const active = this.activeStreams.get(messageId);
				// Prefer resolving requestId via messageId mapping inside OpenAI service
				const mappedReqId = openaiService.messageIdToRequestId.get(messageId) || (active as any)?.requestId || requestId;
				
				// Wrap in additional promise handling to catch any lingering rejections
				await Promise.race([
					openaiService.cancelStreamByRequestId(mappedReqId).catch((cancelError: any) => {
						// Handle cancellation errors gracefully - they're expected during shutdown
						if (cancelError?.name === 'AbortError' || cancelError?.message?.includes('abort')) {
							logger.info(`[STREAM] [${requestId}] OpenAI cancel operation aborted gracefully: ${cancelError?.message}`);
							return { success: true, method: 'abort_graceful' };
						}
						throw cancelError;
					}),
					// Timeout to prevent hanging on cancellation
					new Promise((_, reject) => setTimeout(() => reject(new Error('OpenAI cancellation timeout')), 5000))
				]).then((cancelRes: any) => {
					logger.info(`[STREAM] [${requestId}] OpenAI Responses cancel attempt: ${cancelRes.method}, success=${cancelRes.success}`);
				}).catch((cancelError: any) => {
					// Handle timeout or other errors
					logger.warn(`[STREAM] [${requestId}] OpenAI cancel attempt failed with timeout/error: ${cancelError?.message}`);
				});
			}
		} catch (openaiCancelErr: any) {
			// Handle cancellation errors gracefully
			if (openaiCancelErr?.name === 'AbortError' || openaiCancelErr?.message?.includes('abort')) {
				logger.info(`[STREAM] [${requestId}] OpenAI cancel operation aborted gracefully: ${openaiCancelErr?.message}`);
			} else {
				const errMsg = (openaiCancelErr && openaiCancelErr.message) ? openaiCancelErr.message : String(openaiCancelErr);
				logger.warn(`[STREAM] [${requestId}] OpenAI cancel attempt failed: ${errMsg}`);
			}
		}

		// RACE CONDITION FIX 1: Atomic duplicate prevention using database
		// Use database update with WHERE condition to atomically check and set cancellation flag
		const [affectedRows] = await Message.update(
			{
				cancellationRequested: true,
				cancellationRequestedAt: new Date(),
				cancellationRequestId: requestId
			},
			{
				where: {
					id: messageId,
					[Op.or]: [
						{ cancellationRequested: { [Op.not]: true } },
						{ cancellationRequested: null }
					],
					status: {
						[Op.notIn]: [
							MessageStatus.SENT,
							MessageStatus.COMPLETED,
							MessageStatus.ERROR,
							MessageStatus.CANCELLED
						]
					}
				}
			}
		);

		if (affectedRows === 0) {
			const duration = Date.now() - startTime;
			// Check what the actual state is for better error messaging
			const message = await Message.findByPk(messageId, {
				attributes: ['status', 'cancellationRequested', 'cancellationRequestId']
			});

			if (message?.cancellationRequested) {
				logger.warn(
					`[STREAM] [${requestId}] Duplicate stop request detected for message ${messageId} from ${source} (user: ${userId}) after ${duration}ms. Already requested by: ${message.cancellationRequestId}`,
				);
				// Treat as idempotent success
				return;
			} else {
				logger.info(
					`[STREAM] [${requestId}] No-op: Message ${messageId} already completed with status ${message?.status} after ${duration}ms`,
				);
				return; // Successful no-op for completed messages
			}
		}

		// RACE CONDITION FIX 2: Lock the stream state to prevent concurrent modifications
		const streamLocked = this.lockStreamForCancellation(messageId);
		if (!streamLocked) {
			logger.warn(
				`[STREAM] [${requestId}] Could not lock stream ${messageId} for cancellation - may already be completing`,
			);
		}

		// Mark the in-memory stream (if present) as cancelled early to gate further chunks
		const activeStream = this.activeStreams.get(messageId);
		if (activeStream) {
			(activeStream as any).cancelled = true;
			// Stop any local thinking heartbeat if present (OpenAI/GPT-5)
			try {
				const openaiModule = await import('./ai/openai/OpenAIService');
				const { openaiService } = openaiModule as any;
				const s = (openaiService as any)?.activeStreams?.get((activeStream as any).currentRequestId) || (openaiService as any)?.activeStreams?.get((activeStream as any).requestId);
				if (s?.thinkingHeartbeat) {
					clearInterval(s.thinkingHeartbeat);
					s.thinkingHeartbeat = undefined;
					(openaiService as any).activeStreams.set(s.requestId, s);
				}
			} catch {
				// Intentionally empty - gracefully handle module import errors
			}
			this.activeStreams.set(messageId, activeStream);
		}

		// RACE CONDITION FIX 3: Get current message state for Claude request ID
		let message: any = null;
		let claudeStopSuccess = false;

		try {
			logger.info(
				`[STREAM] [${requestId}] Canceling stream for message ${messageId} from ${source} (user: ${userId})`,
			);

			message = await Message.findByPk(messageId, {
				attributes: ['id', 'status', 'requestId', 'text']
			});
			if (!message) {
				const duration = Date.now() - startTime;
				logger.error(
					`[STREAM] [${requestId}] Message ${messageId} not found for cancellation after ${duration}ms`,
				);
				throw new Error(`Message ${messageId} not found`);
			}

			const claudeRequestId: string | undefined = message.requestId;
			let stopMethod = 'none';
			let stopMethodDetails = '';

			// RACE CONDITION FIX 4: Attempt Claude stream stop BEFORE database updates
			if (claudeRequestId) {
				logger.info(
					`[STREAM] [${requestId}] Found Claude requestId ${claudeRequestId} for message ${messageId}, attempting Claude stream stop`,
				);

				try {
					const stopStartTime = Date.now();
					claudeStopSuccess = await claudeService.stopStream(claudeRequestId);
					const stopDuration = Date.now() - stopStartTime;

					if (claudeStopSuccess) {
						stopMethod = 'claude_api';
						stopMethodDetails = `API stop successful in ${stopDuration}ms`;
						logger.info(
							`[STREAM] [${requestId}] Successfully stopped Claude stream via API for message ${messageId} (Claude requestId: ${claudeRequestId}) in ${stopDuration}ms`,
						);
					} else {
						stopMethod = 'claude_not_found';
						stopMethodDetails = `Stream not found in active streams after ${stopDuration}ms - may be in early phase`;
						logger.warn(
							`[STREAM] [${requestId}] Claude stream not found for requestId ${claudeRequestId}, may be in early loading phase`,
						);

						// For early phase cancellations, we still want to mark this as a successful cancellation
						// The stream either hasn't started yet or has already completed
						claudeStopSuccess = true; // Treat as successful for early phase
						stopMethod = 'early_phase_stop';
						stopMethodDetails = `Early phase cancellation - stream not active yet`;
					}
				} catch (claudeStopError: any) {
					stopMethod = 'claude_error';
					stopMethodDetails = `API stop failed: ${claudeStopError?.message || claudeStopError}`;
					logger.error(
						`[STREAM] [${requestId}] Error stopping Claude stream for message ${messageId} (Claude requestId: ${claudeRequestId}): ${claudeStopError?.message || claudeStopError}`,
						{
							messageId,
							chatId,
							claudeRequestId,
							userId,
							source,
							error: claudeStopError.stack || claudeStopError.message || claudeStopError,
							requestId,
						}
					);
					// Continue with cancellation even if Claude stop fails - this is the fallback mechanism
				}
			} else {
				stopMethod = 'no_request_id';
				stopMethodDetails = 'No requestId available in message - likely early phase';
				logger.info(
					`[STREAM] [${requestId}] No Claude requestId found for message ${messageId}, likely in early initialization phase`,
				);

				// For messages without requestId, treat as early phase cancellation
				claudeStopSuccess = true;
				stopMethod = 'early_phase_no_id';
				stopMethodDetails = 'Early phase cancellation - no requestId assigned yet';
			}

		// RACE CONDITION FIX 5: Atomic database status update with proper conditions
			// Capture current stream content before cleanup to prevent data loss
		const currentStream = this.activeStreams.get(messageId);
		const preservedContent = (currentStream?.text && currentStream.text.length > 0)
			? currentStream.text
			: (typeof message.text === 'string' ? message.text : '');

			// CRITICAL FIX: Clear thinking state when cancelling
			const updateData: any = {
				status: MessageStatus.CANCELLED,
				streamComplete: true,
				processingComplete: true,
				cancellationReason: `Stream cancelled via ${stopMethod}: ${stopMethodDetails} (Request: ${requestId}, User: ${userId}, Source: ${source})`,
				cancelledAt: new Date(),
				content: preservedContent, // Preserve any accumulated content
				text: preservedContent, // Ensure both fields are updated
				// Clear thinking state on cancellation
				thinkingStatus: 'thinking_complete',
				thinkingProgress: 100,
			};

			// RACE CONDITION FIX 6: Atomic status update with proper WHERE conditions
			const [statusUpdateRows] = await Message.update(updateData, {
				where: {
					id: messageId,
					// Only update if not already in a final state (prevents overwriting natural completion)
					status: {
						[Op.notIn]: [
							MessageStatus.SENT,
							MessageStatus.COMPLETED,
							MessageStatus.ERROR,
							MessageStatus.CANCELLED
						]
					}
				}
			});

			if (statusUpdateRows === 0) {
				// Message was already completed naturally - this is OK
				const finalMessage = await Message.findByPk(messageId, {
					attributes: ['status', 'streamComplete']
				});
				logger.info(
					`[STREAM] [${requestId}] Message ${messageId} was already completed with status ${finalMessage?.status}. Cancellation is no-op.`,
				);

				// Still emit cancellation event for UI consistency
				websocketService.emitCancellationComplete(
					chatId,
					messageId,
					'no_op_already_complete',
					claudeStopSuccess,
					{
						originalStatus: finalMessage?.status,
						reason: `Message completed naturally before cancellation`,
						requestId,
						userId,
						source,
					}
				);
				return; // Successful no-op
			}

			logger.info(
				`[STREAM] [${requestId}] Successfully updated message ${messageId} status to CANCELLED`,
			);

			// RACE CONDITION FIX 7: Atomic chat update with proper conditions
			try {
				const [chatUpdateRows] = await Chat.update(
					{
						activeStreamingId: null,
						lastActivity: new Date(),
					},
					{
						where: {
							id: chatId,
							activeStreamingId: messageId // Only clear if this message is still the active one
						}
					},
				);

				if (chatUpdateRows > 0) {
					logger.debug(
						`[STREAM] [${requestId}] Successfully cleared activeStreamingId for chat ${chatId}`,
					);
				} else {
					logger.debug(
						`[STREAM] [${requestId}] Chat ${chatId} activeStreamingId was already cleared or changed`,
					);
				}
			} catch (chatUpdateError: any) {
				logger.error(
					`[STREAM] [${requestId}] Error clearing activeStreamingId for chat ${chatId}: ${chatUpdateError?.message || chatUpdateError}`,
					{
						messageId,
						chatId,
						userId,
						source,
						error: chatUpdateError.stack || chatUpdateError.message || chatUpdateError,
						requestId,
					}
				);
				// Continue with other cleanup operations
			}

			// RACE CONDITION FIX 8: Ordered cleanup to prevent resource conflicts
			try {
				// CRITICAL FIX: Clear thinking state and emit completion event
				if (currentStream && (currentStream.thinkingProgress !== undefined || currentStream.thinkingStatus)) {
					// Clear thinking state in the stream
					currentStream.thinkingStatus = 'thinking_complete';
					currentStream.thinkingProgress = 100;
					this.activeStreams.set(messageId, currentStream);
					
					// Clear any OpenAI thinking heartbeat
					try {
						const { openaiService } = await import('./ai/openai/OpenAIService');
						if (openaiService && currentStream.currentRequestId) {
							const openAIStream = (openaiService as any).activeStreams?.get(currentStream.currentRequestId);
							if (openAIStream?.thinkingHeartbeat) {
								clearInterval(openAIStream.thinkingHeartbeat);
								openAIStream.thinkingHeartbeat = undefined;
								(openaiService as any).activeStreams?.set(currentStream.currentRequestId, openAIStream);
								logger.debug(`[STREAM] [${requestId}] Cleared OpenAI thinking heartbeat for request ${currentStream.currentRequestId}`);
							}
						}
					} catch (e) {
						// Ignore errors clearing heartbeat
					}
					
					// Emit thinking complete event to clear UI indicator
					websocketService.emitMessageUpdate(chatId, messageId, {
						thinkingStatus: 'thinking_complete',
						thinkingProgress: 100,
						thinkingComplete: true,
					});
					
					logger.debug(
						`[STREAM] [${requestId}] Cleared thinking state for message ${messageId} on cancellation`,
					);
				}
				
				// First, signal knowledge completion to prevent deadlocks
				if (this.knowledgeCompletionResolvers.has(messageId)) {
					await this.signalKnowledgeCompletion(messageId, false);
					logger.debug(
						`[STREAM] [${requestId}] Successfully signaled knowledge completion failure for message ${messageId}`,
					);
				}

				// Then clean up streaming resources
				this.cleanupStreamingResources(messageId);
				logger.debug(
					`[STREAM] [${requestId}] Successfully cleaned up streaming resources for message ${messageId}`,
				);
			} catch (cleanupError: any) {
				logger.error(
					`[STREAM] [${requestId}] Error during cleanup for message ${messageId}: ${cleanupError?.message || cleanupError}`,
					{
						messageId,
						chatId,
						userId,
						source,
						error: cleanupError.stack || cleanupError.message || cleanupError,
						requestId,
					}
				);
				// Continue with other operations
			}



			// RACE CONDITION FIX 9: Single atomic WebSocket event emission
			try {
				// Emit single comprehensive cancellation event to prevent race conditions
				websocketService.emitCancellationComplete(
					chatId,
					messageId,
					stopMethod,
					claudeStopSuccess,
					{
						status: MessageStatus.CANCELLED,
						complete: true,
						streamComplete: true,
						processingComplete: true,
						cancellationReason: updateData.cancellationReason,
						cancelledAt: updateData.cancelledAt,
						preservedContent: preservedContent,
						// Include thinking complete status in cancellation
						thinkingStatus: 'thinking_complete',
						thinkingProgress: 100,
						thinkingComplete: true,
						requestId,
						userId,
						source,
						timestamp: Date.now(),
					}
				);

				logger.debug(
					`[STREAM] [${requestId}] Successfully emitted atomic cancellation event for message ${messageId}`,
				);
			} catch (wsError: any) {
				logger.error(
					`[STREAM] [${requestId}] Error emitting cancellation events for message ${messageId}: ${wsError?.message || wsError}`,
					{
						messageId,
						chatId,
						userId,
						source,
						error: wsError.stack || wsError.message || wsError,
						requestId,
					}
				);
				// Continue - WebSocket errors shouldn't fail the cancellation
			}

			const totalDuration = Date.now() - startTime;
			logger.info(
				`[STREAM] [${requestId}] Stream cancelled for message ${messageId} using method: ${stopMethod}, Claude stop success: ${claudeStopSuccess}, total duration: ${totalDuration}ms`,
				{
					messageId,
					chatId,
					userId,
					source,
					stopMethod,
					claudeStopSuccess,
					duration: totalDuration,
					requestId,
				}
			);
		} catch (error: any) {
			const totalDuration = Date.now() - startTime;
			logger.error(
				`[STREAM] [${requestId}] Error cancelling stream for message ${messageId} after ${totalDuration}ms: ${error?.message || error}`,
				{
					messageId,
					chatId,
					userId,
					source,
					duration: totalDuration,
					error: error.stack || error.message || error,
					requestId,
				}
			);

			// RACE CONDITION FIX 10: Atomic error recovery with proper ordering
			try {
				// 1. First, attempt to stop Claude stream if we haven't already
				if (message?.requestId && !claudeStopSuccess) {
					try {
						await claudeService.stopStream(message.requestId);
						logger.info(`[STREAM] [${requestId}] Emergency Claude stream stop successful during error recovery`);
					} catch (emergencyStopError) {
						logger.warn(`[STREAM] [${requestId}] Emergency Claude stream stop failed: ${emergencyStopError}`);
					}
				}

				// 2. Atomic database update for error state
				const [errorUpdateRows] = await Message.update(
					{
						status: MessageStatus.ERROR,
						streamComplete: true,
						processingComplete: true,
						cancellationReason: `Stream cancellation failed: ${error?.message || error} (Request: ${requestId}, User: ${userId}, Source: ${source})`,
						cancelledAt: new Date(),
					},
					{
						where: {
							id: messageId,
							// Only update if not already in a final state
							status: {
								[Op.notIn]: [
									MessageStatus.SENT,
									MessageStatus.COMPLETED,
									MessageStatus.CANCELLED
								]
							}
						}
					},
				);

				if (errorUpdateRows > 0) {
					logger.debug(
						`[STREAM] [${requestId}] Updated message ${messageId} status to ERROR due to cancellation failure`,
					);
				}

				// 3. Signal knowledge completion failure to prevent deadlocks
				if (this.knowledgeCompletionResolvers.has(messageId)) {
					try {
						await this.signalKnowledgeCompletion(messageId, false);
						logger.debug(
							`[STREAM] [${requestId}] Successfully signaled knowledge completion failure during error recovery for message ${messageId}`,
						);
					} catch (knowledgeError: any) {
						logger.error(
							`[STREAM] [${requestId}] Error signaling knowledge completion during error recovery for message ${messageId}: ${knowledgeError?.message || knowledgeError}`,
							{
								messageId,
								chatId,
								userId,
								source,
								error: knowledgeError.stack || knowledgeError.message || knowledgeError,
								requestId,
							}
						);
					}
				}

				// Enhanced error handling: Try to update message status to cancelled even if other operations failed
				try {
					await Message.update(
						{
							status: MessageStatus.CANCELLED,
							streamComplete: true,
							processingComplete: true,
							cancellationReason: `Stream cancelled during early phase (Request: ${requestId}, User: ${userId}, Source: ${source})`,
							cancelledAt: new Date(),
						},
						{ where: { id: messageId } }
					);

					logger.info(
						`[STREAM] [${requestId}] Successfully updated message ${messageId} to CANCELLED status during error recovery`,
					);

					// Clean up streaming resources
					this.cleanupStreamingResources(messageId);

					// Try to emit cancellation event - treat as successful cancellation, not error
					try {
						websocketService.emitCancellationComplete(
							chatId,
							messageId,
							'early_phase_cancellation',
							false,
							{
								status: MessageStatus.CANCELLED,
								complete: true,
								streamComplete: true,
								processingComplete: true,
								cancellationReason: `Stream cancelled during early phase`,
								cancelledAt: new Date(),
								requestId,
								userId,
								source,
								duration: totalDuration,
							}
						);

						logger.debug(
							`[STREAM] [${requestId}] Successfully emitted early phase cancellation event for message ${messageId}`,
						);
					} catch (wsError: any) {
						logger.error(
							`[STREAM] [${requestId}] Error emitting early phase cancellation event for message ${messageId}: ${wsError?.message || wsError}`,
							{
								messageId,
								chatId,
								userId,
								source,
								error: wsError.stack || wsError.message || wsError,
								requestId,
							}
						);
					}

					// Return successfully - don't throw the original error
					logger.info(
						`[STREAM] [${requestId}] Early phase cancellation completed successfully for message ${messageId}`,
					);
					return;
				} catch (fallbackError: any) {
					logger.error(
						`[STREAM] [${requestId}] Fallback cancellation operations also failed for message ${messageId}: ${fallbackError?.message || fallbackError}`,
						{
							messageId,
							chatId,
							userId,
							source,
							error: fallbackError.stack || fallbackError.message || fallbackError,
							requestId,
						}
					);
				}
			} catch (cleanupError: any) {
				logger.error(
					`[STREAM] [${requestId}] Error during cleanup after cancellation failure for message ${messageId}: ${cleanupError?.message || cleanupError}`,
					{
						messageId,
						chatId,
						userId,
						source,
						error: cleanupError.stack || cleanupError.message || cleanupError,
						requestId,
					}
				);
			}

			throw error;
		} finally {
			// Always clear in-process duplicate guard
			this.endStopRequest(messageId);
			// RACE CONDITION FIX 11: Always clean up request tracking atomically
			// This ensures no matter what happens, we don't leave stale tracking
			try {
				// Reset cancellation flag in database
				await Message.update(
					{ cancellationRequested: false },
					{ where: { id: messageId } }
				);
			} catch (flagResetError) {
				logger.warn(`[STREAM] [${requestId}] Could not reset cancellation flag: ${flagResetError}`);
			}

			logger.debug(
				`[STREAM] [${requestId}] Cleaned up request tracking for message ${messageId}`,
			);
		}
	}

	/**
	 * Execute tool call and track result
	 * Enhanced for parallel tool execution
	 */
	async executeToolCall(
		messageId: string,
		chatId: string,
		toolCall: ClaudeToolCall,
	): Promise<ToolResult> {
		try {
			logger.info(
				`[STREAM] Executing tool call ${toolCall.id} (${toolCall.name}) for message ${messageId}`,
			);

			// Get stream data
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				throw new Error(
					`No active stream found for message ${messageId}`,
				);
			}

			// CRITICAL: Ensure accumulated text is current before tool execution
			this._rebuildAccumulatedText(stream);

			// Update status to indicate tool is running
			stream.status = MessageStatus.TOOL_RUNNING;
			this.activeStreams.set(messageId, stream);

			// Update message status
			await this._updateMessageStatus(
				messageId,
				chatId,
				MessageStatus.TOOL_RUNNING,
			);

			// Get message for context if needed
			const message = await Message.findByPk(messageId);
			if (!message) {
				throw new Error(`Message ${messageId} not found`);
			}

			// Get chat to retrieve userId for authentication
			const chat = await Chat.findByPk(chatId);
			if (!chat) {
				throw new Error(`Chat ${chatId} not found`);
			}

			// Use the central tool handler for execution
			// This leverages the same handler that supports parallel execution
			const executionResult = await handleToolCalls(
				[toolCall], // Single tool call in an array
				message.attachments || [], // Pass attachments for context
				message.text || '', // Pass message text for context
				{}, // Empty callbacks as we'll handle updates directly
				chat.userId, // Pass userId from chat for authentication
			);

			if (
				!executionResult.toolResults ||
				executionResult.toolResults.length === 0
			) {
				throw new Error(
					`No results returned from tool handler for ${toolCall.id}`,
				);
			}

			// Get the result for this specific tool call
			const toolResult = executionResult.toolResults[0];

			// Update UI controls if any were returned
			if (
				executionResult.uiControlCommands &&
				executionResult.uiControlCommands.length > 0
			) {
				// Update message with UI controls
				await Message.update(
					{
						uiControls: {
							commands: executionResult.uiControlCommands,
						},
					},
					{ where: { id: messageId } },
				);
			}

			// Update status to indicate tool has completed
			stream.status = MessageStatus.TOOL_COMPLETE;
			this.activeStreams.set(messageId, stream);

			// Update message status
			await this._updateMessageStatus(
				messageId,
				chatId,
				MessageStatus.TOOL_COMPLETE,
			);

			// Log result summary
			logger.info(
				`[STREAM] Tool call ${toolCall.id} execution completed with ${toolResult.output.length} chars of output`,
			);

			return toolResult;
		} catch (error) {
			logger.error(
				`[STREAM] Error executing tool call ${toolCall.id}: ${error}`,
			);

			// Update status to indicate error
			const stream = this.activeStreams.get(messageId);
			if (stream) {
				stream.status = MessageStatus.ERROR;
				this.activeStreams.set(messageId, stream);
			}

			// Update message status
			await this._updateMessageStatus(
				messageId,
				chatId,
				MessageStatus.ERROR,
			);

			// Create error result
			const errorResult: ToolResult = {
				tool_call_id: toolCall.id,
				output: JSON.stringify({
					success: false,
					error: `Tool execution failed: ${error instanceof Error ? error.message : String(error)}`,
				}),
			};

			return errorResult;
		}
	}

	/**
	 * Check if knowledge gathering is active for a message
	 */
	isKnowledgeGatheringActive(messageId: string): boolean {
		try {
			// Check active streams first
			const stream = this.activeStreams.get(messageId);
			if (stream) {
				return (
					stream.phase === MessagePhase.KNOWLEDGE ||
					stream.phase === MessagePhase.KNOWLEDGE_DEEP
				);
			}

			// If not in active streams, assume it's not active
			return false;
		} catch (error) {
			logger.error(
				`[STREAM] Error checking if knowledge gathering is active: ${error}`,
			);
			return false;
		}
	}

	/**
	 * Detect parallel tool calls in a response
	 * Useful for analytics and monitoring
	 */
	detectParallelToolCalls(toolCalls: ClaudeToolCall[]): {
		isParallel: boolean;
		count: number;
	} {
		if (!toolCalls || toolCalls.length <= 1) {
			return { isParallel: false, count: toolCalls?.length || 0 };
		}

		// Check if the tool calls are being executed in parallel
		// This is determined by having multiple tool calls with overlapping time frames
		const activeToolCalls = new Set<string>();
		let maxSimultaneous = 0;

		// Sort tool calls by their sequence if available
		const sortedCalls = [...toolCalls].sort((a, b) => {
			const seqA =
				a.sequence !== undefined ? a.sequence : Number.MAX_SAFE_INTEGER;
			const seqB =
				b.sequence !== undefined ? b.sequence : Number.MAX_SAFE_INTEGER;
			return seqA - seqB;
		});

		// Simulate execution timeline
		for (const tool of sortedCalls) {
			// Add this tool call
			activeToolCalls.add(tool.id);

			// Track maximum number of simultaneous tool calls
			maxSimultaneous = Math.max(maxSimultaneous, activeToolCalls.size);

			// If this tool has completed, remove it
			if (tool.status === 'ready' || tool.status === 'complete') {
				activeToolCalls.delete(tool.id);
			}
		}

		return {
			isParallel: maxSimultaneous > 1,
			count: maxSimultaneous,
		};
	}

	/**
	 * Get the current active streams for monitoring and diagnostics
	 */
	getActiveStreamsInfo(): Record<
		string,
		{
			messageId: string;
			status: string;
			phase: string;
			toolCallsCount: number;
			knowledgeProgress?: number;
			thinkingProgress?: number;
			parallelToolsDetected?: boolean;
			parallelToolCount?: number;
			lastUpdateTime: number;
		}
	> {
		try {
			const result: Record<string, any> = {};

			for (const [messageId, stream] of this.activeStreams.entries()) {
				result[messageId] = {
					messageId,
					status: stream.status,
					phase: stream.phase,
					toolCallsCount: stream.toolCalls?.length || 0,
					knowledgeProgress: stream.knowledgeProgress,
					thinkingProgress: stream.thinkingProgress,
					parallelToolsDetected: stream.parallelToolsDetected,
					parallelToolCount: stream.parallelToolCount,
					lastUpdateTime: stream.lastDbUpdate,
				};
			}

			return result;
		} catch (error) {
			logger.error(
				`[STREAM] Error getting active streams info: ${error}`,
			);
			return {};
		}
	}

	/**
	 * Generate a simple streaming progress summary for dashboard/monitoring
	 */
	getStreamingProgressSummary(): {
		activeStreams: number;
		thinkingStreams: number;
		knowledgeStreams: number;
		responseStreams: number;
		toolExecutionStreams: number;
		parallelToolStreams: number;
	} {
		try {
			let thinkingStreams = 0;
			let knowledgeStreams = 0;
			let responseStreams = 0;
			let toolExecutionStreams = 0;
			let parallelToolStreams = 0;

			// Count streams by phase
			for (const stream of this.activeStreams.values()) {
				if (stream.phase === MessagePhase.THINKING) {
					thinkingStreams++;
				} else if (
					stream.phase === MessagePhase.KNOWLEDGE ||
					stream.phase === MessagePhase.KNOWLEDGE_DEEP
				) {
					knowledgeStreams++;
				} else if (stream.phase === MessagePhase.RESPONSE) {
					responseStreams++;
				}

				// Count tool execution streams
				if (
					stream.status === MessageStatus.TOOL_STARTING ||
					stream.status === MessageStatus.TOOL_RUNNING ||
					stream.status === MessageStatus.TOOL_COMPLETE
				) {
					toolExecutionStreams++;
				}

				// Count parallel tool streams
				if (stream.parallelToolsDetected) {
					parallelToolStreams++;
				}
			}

			return {
				activeStreams: this.activeStreams.size,
				thinkingStreams,
				knowledgeStreams,
				responseStreams,
				toolExecutionStreams,
				parallelToolStreams,
			};
		} catch (error) {
			logger.error(
				`[STREAM] Error generating streaming progress summary: ${error}`,
			);
			return {
				activeStreams: 0,
				thinkingStreams: 0,
				knowledgeStreams: 0,
				responseStreams: 0,
				toolExecutionStreams: 0,
				parallelToolStreams: 0,
			};
		}
	}

	/**
	 * Private helper to extract tool action information for UI updates
	 */
	private _getToolAction(toolCall: ClaudeToolCall): string {
		try {
			// Extract action property from tool input if available
			if (
				toolCall.input &&
				typeof toolCall.input === 'object' &&
				toolCall.input.action
			) {
				return String(toolCall.input.action);
			}

			// Fallback: Extract from the tool name
			const toolNameParts = toolCall.name.split('_');
			if (toolNameParts.length > 1) {
				return toolNameParts[0]; // Return first part as action verb
			}

			return ''; // No action found
		} catch (error) {
			logger.error(`[STREAM] Error extracting tool action: ${error}`);
			return '';
		}
	}
}

// Create a singleton instance
const streamingService = new StreamingService();
export default streamingService;
/**
 * Append web search results to the in-memory stream and persist to DB and clients.
 * Safe to call multiple times; merges batches.
 */
export async function appendWebSearchResults(
    messageId: string,
    chatId: string,
    batch: WebSearchBatchResult,
): Promise<void> {
    try {
        const stream = streamingService.activeStreams.get(messageId);
        if (stream) {
            const current = Array.isArray(stream.webSearchResults) ? stream.webSearchResults : [];
            const merged = current.concat([batch]);
            stream.webSearchResults = merged;
            streamingService.activeStreams.set(messageId, stream);
        }

        // Persist to DB (non-blocking)
        Message.update(
            { webSearchResults: stream?.webSearchResults || [batch] },
            { where: { id: messageId } },
        ).catch(() => { /* noop */ });

        // Emit incremental update so UI can render chips immediately
        try {
            websocketService.emitMessageUpdate(chatId, messageId, {
                webSearchResults: stream?.webSearchResults || [batch],
            });
        } catch { /* noop */ }
    } catch { /* noop */ }
}
// Provide a named export for the sanitizer so other modules can import without needing the class
export const sanitizeForDb = StreamingService.sanitizeForDb;
