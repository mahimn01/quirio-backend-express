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
import logger from '../lib/logger';
import websocketService from './websocketService';
import {
	ClaudeToolCall,
	ToolCallPosition,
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
interface ActiveStream {
	messageId: string;
	sequence: number;
	text: string;
	toolCalls: ClaudeToolCall[];
	toolCallPositions: ToolCallPosition[];
	status: MessageStatus;
	phase: MessagePhase;
	knowledgeSources?: KnowledgeSource[];
	knowledgeProgress?: number;
	knowledgeSummary?: string;
	gatheredKnowledge?: string;
	knowledgeComplete?: boolean;
	lastDbUpdate: number;
	// Extended thinking data
	thinkingProgress?: number;
	thinkingContent?: string;
	thinkingStatus?: string;
	thinkingStartTime?: number;
	thinkingSignature?: string; // Add this field to store the signature
	contentBlocks?: Map<string, any>; // Track content blocks by ID
	// New: parallel tool tracking
	parallelToolsDetected?: boolean;
	parallelToolCount?: number;
	activeToolCalls?: Map<string, ClaudeToolCall>;
	// Position tracking for message reconstruction
	currentPosition?: number;

	// Add these new properties
	iterationHistory: string[];
	currentIteration: number;
	accumulatedText: string;
	lastToolPosition?: number; // Track the position of the last tool call
	iterationToolPositions: Map<string, number>; // Map tool IDs to positions within iterations
	firstChunkReceived: boolean; // Track if we've received the first chunk
	currentRequestId: string; // Track the current request ID
	// Add thinking completion timestamp
	thinkingCompletedAt?: number;
	// Add metadata
	metadata: any;
	// Add lastActionWasToolComplete
	lastActionWasToolComplete?: boolean;

	// Add structured data
	homeDataResults: PropertyDetail[];
	webSearchResults: WebSearchBatchResult[];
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
	 * Constants for optimization
	 */
	private readonly DB_UPDATE_INTERVAL = 500; // ms between DB updates
	private readonly DB_UPDATE_THRESHOLD = 100; // character change threshold for DB update
	private readonly KNOWLEDGE_WAIT_TIMEOUT = 60000; // Max time to wait for knowledge (60 seconds)
	private readonly THINKING_UPDATE_INTERVAL = this.DB_UPDATE_INTERVAL;

	constructor() {
		super();
		this.setupEventListeners();
		logger.info(
			'Enhanced StreamingService initialized with extended thinking and parallel tool call support',
		);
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
	): StreamingOptions {
		this.streamingPhases.set(messageId, phase);

		const isKnowledgePhase =
			phase === MessagePhase.KNOWLEDGE ||
			phase === MessagePhase.KNOWLEDGE_DEEP ||
			phase === MessagePhase.SYNTHESIZING;
		const isThinkingPhase = phase === MessagePhase.THINKING;
		const isSynthesisPhase = phase === MessagePhase.SYNTHESIZING;

		logger.info(
			`[STREAM] Creating streaming callbacks for ${messageId} in ${phase} phase.`,
		);

		// Get or initialize stream state immediately
		let stream = this.activeStreams.get(messageId);
		if (!stream) {
			logger.warn(
				`[STREAM] Initializing stream state within createStreamingCallbacks for ${messageId} (Phase: ${phase}). This might indicate recovery or unexpected order.`,
			);
			// Find corresponding MessagePhase
			let messagePhase: MessagePhase;
			let initialStatus: MessageStatus;
			switch (phase) {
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
					break; // Synthesis still part of KNOWLEDGE phase logically
				case 'thinking':
					messagePhase = MessagePhase.THINKING;
					initialStatus = MessageStatus.THINKING;
					break;
				case 'response':
				default:
					messagePhase = MessagePhase.RESPONSE;
					initialStatus = MessageStatus.STREAMING;
					break;
			}

			stream = {
				messageId,
				sequence: 0,
				text: '',
				toolCalls: [],
				toolCallPositions: [],
				status: initialStatus,
				phase: messagePhase,
				lastDbUpdate: Date.now(),
				iterationHistory: [],
				currentIteration: 1,
				accumulatedText: '',
				iterationToolPositions: new Map(),
				firstChunkReceived: false,
				currentRequestId: '',
				metadata: {},
				activeToolCalls: new Map(),
				contentBlocks: new Map(),
				homeDataResults: [],
				webSearchResults: [],
			};
			this.activeStreams.set(messageId, stream);
		} else {
			// Ensure phase is updated if callbacks are recreated mid-process
			stream.phase =
				phase === 'knowledge_deep'
					? MessagePhase.KNOWLEDGE_DEEP
					: phase === 'thinking'
						? MessagePhase.THINKING
						: phase === 'response'
							? MessagePhase.RESPONSE
							: MessagePhase.KNOWLEDGE; // Default knowledge phases to KNOWLEDGE enum
			stream.status =
				phase === 'knowledge'
					? MessageStatus.GATHERING
					: phase === 'knowledge_deep'
						? MessageStatus.GATHERING_DEEP
						: phase === 'synthesizing'
							? MessageStatus.SYNTHESIZING
							: phase === 'thinking'
								? MessageStatus.THINKING
								: MessageStatus.STREAMING; // Default response phase
			this.activeStreams.set(messageId, stream);
		}

		return {
			onStart: () => {
				logger.info(
					`[STREAM] Stream API call started for ${messageId} (Phase: ${phase})`,
				);
				// Status is already set/updated when getting/initializing stream state above
				// Optionally emit WS update here if needed, but status is likely already correct
			},

			onChunk: (
				chunk: string,
				fullText: string | null,
				isFollowUp?: boolean,
				position?: number,
				requestId?: string,
			) => {
				// Handle text chunks - silent during knowledge gathering/synthesis
				if (isKnowledgePhase) {
					const stream = this.activeStreams.get(messageId);
					if (stream) {
						stream.text = (stream.text || '') + chunk; // Track text internally for context/debugging
						// stream.sequence++; // Sequence managed by handleTextChunk now
						this.activeStreams.set(messageId, stream);
					}
					logger.debug(
						`[STREAM] Silent knowledge/synthesis chunk (${chunk.length} chars) for ${messageId}`,
					);
				} else if (isThinkingPhase) {
					// Also silent during dedicated thinking phase (progress handled separately)
					const stream = this.activeStreams.get(messageId);
					if (stream) {
						stream.text = (stream.text || '') + chunk; // Track text internally
						this.activeStreams.set(messageId, stream);
					}
					logger.debug(
						`[STREAM] Silent thinking phase chunk (${chunk.length} chars) for ${messageId}`,
					);
				} else {
					// Normal text handling for response phase
					this.handleTextChunk(
						messageId,
						chatId,
						chunk,
						fullText,
						position,
						isFollowUp,
						requestId,
					);
				}
			},

			onThinkingProgress: (progress: ThinkingProgress) => {
				if (isThinkingPhase || isSynthesisPhase) {
					// Handle progress during thinking or synthesis
					this.handleThinkingProgress(messageId, chatId, progress);
				} else {
					logger.warn(
						`[STREAM] Received thinking progress for ${messageId} during non-thinking phase (${phase})`,
					);
				}
			},

			onThinkingChunk: (
				chunk: string,
				fullThinking: string,
				signature?: string,
			) => {
				// Always process thinking chunks, regardless of phase
				this.handleThinkingChunk(
					messageId,
					chatId,
					chunk,
					fullThinking,
					signature,
				);

				// Only log a warning if it's not an expected phase
				if (!isThinkingPhase && !isSynthesisPhase) {
					logger.warn(
						`[STREAM] Received thinking chunk for ${messageId} during non-thinking phase (${phase})`,
					);
					console.log('THINKING CHUNK:', chunk);
				}
			},

			onSignatureUpdate: (blockId: string, signature: string) => {
				// Always handle signatures regardless of phase
				this.handleSignatureUpdate(messageId, blockId, signature);

				// Only log a warning if it's not an expected phase
				if (!isThinkingPhase && !isSynthesisPhase) {
					logger.warn(
						`[STREAM] Received signature update for ${messageId} during non-thinking phase (${phase})`,
					);
				}
			},

			onContentBlock: (contentBlock: any) => {
				this.trackContentBlock(messageId, contentBlock);
			},

			onToolCall: (toolCall) => {
				// Always handle tool calls regardless of phase for status updates/UI
				this.handleToolCall(messageId, chatId, toolCall, 'starting');
			},

			onToolCallUpdate: (toolCall) => {
				// Always handle tool calls regardless of phase
				this.handleToolCall(messageId, chatId, toolCall, 'update');
			},

			onToolCallComplete: (toolCall) => {
				// Always handle tool calls regardless of phase
				// Mark that the last action was tool completion for potential status updates in onComplete
				const stream = this.activeStreams.get(messageId);
				if (stream) {
					// update this later, too much work!!
					stream.lastActionWasToolComplete = true;
					this.activeStreams.set(messageId, stream);
				}
				this.handleToolCall(messageId, chatId, toolCall, 'complete');
			},

			// --- MODIFIED onComplete Handler ---
			onComplete: async (fullMessage: any) => {
				logger.info(
					`[STREAM] API call completed for message ${messageId} (Phase: ${phase})`,
				);
				const stream = this.activeStreams.get(messageId);

				if (isKnowledgePhase) {
					// --- Knowledge Phase Completion (of one iteration or synthesis) ---
					logger.debug(
						`[STREAM] Knowledge/Synthesis stream iteration complete for ${messageId}. No action needed here.`,
					);
					// The KnowledgeGatheringService loop handles extracting calls, executing tools,
					// appending results, and deciding the next step or starting synthesis.
					// StreamingService just needs to reflect the *status* after the tools ran (if any).

					if (stream?.lastActionWasToolComplete) {
						// If tools just ran, update status back to GATHERING_DEEP (or SYNTHESIZING if that was the phase)
						// to indicate readiness for the *next* decision by KnowledgeGatheringService.
						const nextStatus = isSynthesisPhase
							? MessageStatus.SYNTHESIZING
							: MessageStatus.GATHERING_DEEP;
						const nextPhase = isSynthesisPhase
							? MessagePhase.KNOWLEDGE
							: MessagePhase.KNOWLEDGE_DEEP;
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
							`[STREAM] Updated status post-tool execution in knowledge phase for ${messageId} to ${nextStatus}`,
						);
					} else if (isSynthesisPhase) {
						// If synthesis phase stream finished without tool calls, it means synthesis text is complete.
						// KnowledgeGatheringService will handle saving the text and signaling completion.
						logger.info(
							`[STREAM] Synthesis stream complete for ${messageId}. KGS will handle finalization.`,
						);
						// No status change needed here, KGS handles transition to FORMING/COMPLETE.
					} else {
						// If a knowledge iteration finished *without* tool calls, KGS will detect this
						// and proceed to the Synthesis phase. No status change needed here.
						logger.info(
							`[STREAM] Knowledge iteration complete (no tools) for ${messageId}. KGS will handle next step.`,
						);
					}

					// DO NOT call completeStream here.
					// DO NOT signal knowledge completion here.
				} else if (isThinkingPhase) {
					// --- Dedicated Thinking Phase Completion ---
					logger.info(
						`[STREAM] Thinking phase API call complete for ${messageId}.`,
					);
					// Extract final thinking content and update DB/status
					let thinkingContent = '';
					if (
						fullMessage?.content &&
						Array.isArray(fullMessage.content)
					) {
						thinkingContent = claudeService.extractThinkingContent(
							fullMessage.content,
						);
					}

					const thinkingTokens = Math.round(
						(thinkingContent?.length || 0) / 4,
					);
					await Message.update(
						{
							thinkingContent:
								thinkingContent ||
								stream?.thinkingContent ||
								'', // Use accumulated if final is empty
							thinkingProgress: 100,
							thinkingCompletedAt: new Date(),
							thinkingTokens: thinkingTokens,
							thinkingStatus: 'thinking_complete',
							status: MessageStatus.THINKING_COMPLETE, // Mark thinking as done
						},
						{ where: { id: messageId } },
					);

					if (stream) {
						stream.status = MessageStatus.THINKING_COMPLETE;
						stream.thinkingStatus = 'thinking_complete';
						stream.thinkingProgress = 100;
						stream.thinkingContent =
							thinkingContent || stream.thinkingContent || '';
						stream.thinkingCompletedAt = Date.now();
						this.activeStreams.set(messageId, stream);
					}

					websocketService.emitMessageUpdate(chatId, messageId, {
						status: MessageStatus.THINKING_COMPLETE,
						thinkingProgress: 100,
						thinkingComplete: true,
						hasThinking: true,
						hasThinkingData: true,
						thinkingTokens: thinkingTokens,
					});

					this.emit('thinking:complete', messageId, chatId);
					logger.info(
						`[STREAM] Updated thinking state to complete for ${messageId}.`,
					);
					// Note: The response generator service should handle the transition to the actual response phase after this.
				} else {
					// --- Response Phase Completion ---
					logger.info(
						`[STREAM] Response phase API call complete for ${messageId}. Finalizing.`,
					);
					// This case is handled correctly by the existing completeStream logic.
					// ResponseGeneratorService loop will call completeStream appropriately.
					// No direct action needed here in the callback itself, as the calling
					// function (in ResponseGeneratorService) will process the fullMessage
					// and then call streamingService.completeStream.
				}
			},

			onError: (error) => {
				logger.error(
					`[STREAM] Error received in ${phase} phase for message ${messageId}:`,
					error,
				);
				this._handleStreamError(messageId, chatId, error);
				// Signal knowledge completion (as failure) if applicable
				if (isKnowledgePhase || isSynthesisPhase) {
					// Use the specific signal function which handles cleanup
					this.signalKnowledgeCompletion(messageId, false).catch(
						(err) => {
							logger.error(
								`[STREAM] Error signaling knowledge completion after error: ${err}`,
							);
						},
					);
				}
				this.emit('error', messageId, chatId, error); // Emit generic error
			},
			messageId, // Pass messageId context
		};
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
	 * Get a more accurate tool call position based on content blocks
	 * Using Claude's content blocks for precise positioning
	 * Enhanced for parallel tool calls
	 */
	private getToolCallPosition(
		messageId: string,
		toolCallId: string,
		fullText: string,
	): number | undefined {
		try {
			// Get the content blocks for this message
			const contentBlocks = this.toolCallContentBlocks.get(messageId);
			if (!contentBlocks) return undefined;

			// Get the content block for this tool call
			const contentBlock = contentBlocks.get(toolCallId);
			if (!contentBlock) return undefined;

			// If position is explicitly stored in the content block, use it
			if (contentBlock.position !== undefined) {
				return contentBlock.position;
			}

			// If we have index, we can use it to position relative to other blocks
			if (contentBlock.index !== undefined) {
				// Find all text blocks with lower indices
				let textBeforeToolCall = '';

				for (const [blockId, block] of contentBlocks.entries()) {
					if (
						block.type === 'text' &&
						block.index < contentBlock.index
					) {
						textBeforeToolCall += block.text || '';
					}
				}

				// Position after all text blocks that come before this tool call
				return textBeforeToolCall.length;
			}

			// Fallback: Look for keywords related to the tool in the most recent portion of text
			if (contentBlock.name && fullText) {
				// Get keywords for this tool type
				const toolKeywords = this.getToolKeywords(
					contentBlock.name,
					contentBlock.input,
				);

				// Search the last 1000 characters of text for these keywords
				const searchText = fullText.slice(
					Math.max(0, fullText.length - 1000),
				);

				for (const keyword of toolKeywords) {
					const keywordIndex = searchText
						.toLowerCase()
						.lastIndexOf(keyword.toLowerCase());
					if (keywordIndex !== -1) {
						// Position after the paragraph containing this keyword
						const paragraphEnd = searchText.indexOf(
							'\n\n',
							keywordIndex,
						);
						if (paragraphEnd !== -1) {
							return fullText.length - (1000 - paragraphEnd);
						}

						// If no paragraph break, position at the end of the keyword
						return (
							fullText.length -
							(1000 - (keywordIndex + keyword.length))
						);
					}
				}
			}

			// Ultimate fallback: position at the end of the text
			return fullText.length;
		} catch (error) {
			logger.error(
				`Error getting tool call position for ${toolCallId} in message ${messageId}: ${error}`,
			);
			return undefined;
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
	 * Calculate tool call positions in text content with improved strategy
	 * for parallel tool calls
	 */
	private calculateToolCallPositions(
		messageId: string,
		fullText: string,
		toolCalls: ClaudeToolCall[],
	): ToolCallPosition[] {
		try {
			// Check if we already have position information
			const stream = this.activeStreams.get(messageId);
			if (!stream) return [];

			const existingPositions = stream.toolCallPositions || [];

			// If we already have positions for all tool calls, preserve them
			if (
				existingPositions.length === toolCalls.length &&
				toolCalls.every((tc) =>
					existingPositions.some(
						(pos) =>
							pos.id === tc.id &&
							typeof pos.position === 'number',
					),
				)
			) {
				logger.debug(
					`[STREAM] Using existing positions for ${toolCalls.length} tool calls in message ${messageId}`,
				);
				return existingPositions;
			}

			// Map to track assigned positions by tool call ID
			const positionMap = new Map<string, number>();
			existingPositions.forEach((pos) => {
				if (pos.id && typeof pos.position === 'number') {
					positionMap.set(pos.id, pos.position);
				}
			});

			// Check for content block based positions first
			for (const tool of toolCalls) {
				if (positionMap.has(tool.id)) continue;

				// Try to get position from content blocks
				const position = this.getToolCallPosition(
					messageId,
					tool.id,
					fullText,
				);
				if (position !== undefined) {
					positionMap.set(tool.id, position);
					logger.debug(
						`[STREAM] Positioned tool ${tool.name} (${tool.id}) at position ${position} based on content blocks`,
					);
				}
			}

			// For any remaining unpositioned tools, use fallback logic
			let remainingTools = toolCalls.filter(
				(tool) => !positionMap.has(tool.id),
			);

			if (remainingTools.length > 0) {
				logger.debug(
					`[STREAM] Positioning ${remainingTools.length} remaining tools using fallback strategy`,
				);

				// Analyze text to find logical break points (paragraphs, sections)
				const paragraphs = fullText
					.split('\n\n')
					.filter((p) => p.trim().length > 0);

				// Strategy 1: Look for explicit tool mentions or keywords in paragraphs
				for (const tool of remainingTools) {
					// Skip if we already have a position for this tool
					if (positionMap.has(tool.id)) continue;

					// Tool-specific keywords to look for
					const toolKeywords = this.getToolKeywords(
						tool.name,
						tool.input,
					);

					// Check each paragraph for keyword matches
					for (const paragraph of paragraphs) {
						// Calculate the absolute position of this paragraph in the full text
						const paragraphStart = fullText.indexOf(paragraph);
						if (paragraphStart === -1) continue;

						// Check if this paragraph mentions the tool or has relevant keywords
						const keywordMatch = toolKeywords.some((keyword) =>
							paragraph
								.toLowerCase()
								.includes(keyword.toLowerCase()),
						);

						if (keywordMatch) {
							// Position the tool at the end of this paragraph
							const position = paragraphStart + paragraph.length;
							positionMap.set(tool.id, position);
							logger.debug(
								`[STREAM] Positioned tool ${tool.name} (${tool.id}) at position ${position} based on keyword match`,
							);
							break;
						}
					}
				}

				// Update remaining tools
				remainingTools = toolCalls.filter(
					(tool) => !positionMap.has(tool.id),
				);

				// Strategy 2: Use tool sequence for remaining unpositioned tools
				if (remainingTools.length > 0) {
					logger.debug(
						`[STREAM] Positioning ${remainingTools.length} final remaining tools based on sequence`,
					);

					// Sort tools by their sequence if available
					remainingTools = remainingTools.sort((a, b) => {
						const seqA =
							a.sequence !== undefined
								? a.sequence
								: Number.MAX_SAFE_INTEGER;
						const seqB =
							b.sequence !== undefined
								? b.sequence
								: Number.MAX_SAFE_INTEGER;
						return seqA - seqB;
					});

					// Distribute remaining tools evenly throughout the content
					if (paragraphs.length >= remainingTools.length) {
						// If we have enough paragraphs, place tools after appropriate paragraphs
						remainingTools.forEach((tool, index) => {
							// Calculate which paragraph should get this tool
							const paragraphIndex = Math.floor(
								((paragraphs.length - 1) * (index + 1)) /
									(remainingTools.length + 1),
							);
							const paragraph = paragraphs[paragraphIndex];

							// Find the position after this paragraph
							const paragraphStart = fullText.indexOf(paragraph);
							if (paragraphStart !== -1) {
								const position =
									paragraphStart + paragraph.length;
								positionMap.set(tool.id, position);
								logger.debug(
									`[STREAM] Positioned tool ${tool.name} (${tool.id}) at position ${position} after paragraph ${paragraphIndex + 1}`,
								);
							}
						});
					} else {
						// For messages with few paragraphs, distribute tools throughout the text
						remainingTools.forEach((tool, index) => {
							const position = Math.floor(
								(fullText.length * (index + 1)) /
									(remainingTools.length + 1),
							);
							positionMap.set(tool.id, position);
							logger.debug(
								`[STREAM] Positioned tool ${tool.name} (${tool.id}) at position ${position} based on text distribution`,
							);
						});
					}
				}
			}

			// Convert the position map back to an array of ToolCallPosition objects
			const updatedPositions: ToolCallPosition[] = toolCalls.map(
				(tool) => {
					// Use existing position if available, otherwise use calculated position
					const existingPos = existingPositions.find(
						(pos) => pos.id === tool.id,
					);
					const position = positionMap.get(tool.id);

					return {
						id: tool.id,
						name: tool.name,
						position:
							position !== undefined
								? position
								: existingPos?.position || 0,
						placeholder: `[TOOL_CALL:${tool.id}]`,
					};
				},
			);

			// Track parallel tool usage
			if (toolCalls.length > 1 && !stream.parallelToolsDetected) {
				stream.parallelToolsDetected = true;
				stream.parallelToolCount = toolCalls.length;
				this.activeStreams.set(messageId, stream);

				// Emit event for parallel tool detection
				this.emit(
					'parallel_tools:detected',
					messageId,
					stream.messageId,
					toolCalls.length,
				);

				logger.info(
					`[STREAM] Detected ${toolCalls.length} parallel tool calls in message ${messageId}`,
				);
			}

			logger.info(
				`[STREAM] Calculated positions for ${updatedPositions.length} tool calls in message ${messageId}`,
			);
			return updatedPositions;
		} catch (error) {
			logger.error(
				`[STREAM] Error calculating tool call positions: ${error instanceof Error ? error.message : 'unknown error'}`,
			);
			return [];
		}
	}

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
				toolCallPositions: [],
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
				lastToolPosition: 0,
				iterationToolPositions: new Map(),
				firstChunkReceived: false,
				currentRequestId: '',
				homeDataResults: [],
				webSearchResults: [],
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
			let knowledgePromise =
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
	 * Transition from knowledge to response phase with enhanced data handling
	 * Ensures all knowledge is properly preserved during the transition
	 * And signals knowledge completion for waiting processes
	 *
	 * @param messageId - ID of the message being transitioned
	 * @param chatId - ID of the chat containing the message
	 * @param knowledgeSummary - Optional summary of the gathered knowledge
	 */
	async transitionToResponsePhase(
		messageId: string,
		chatId: string,
		knowledgeSummary?: string,
		preserveIterationContext: boolean = true,
	): Promise<void> {
		try {
			logger.info(
				`[STREAM] Transitioning message ${messageId} to response phase with enhanced integration and iteration preservation`,
			);

			// Get existing message to preserve ALL knowledge, thinking data, and iteration history
			const existingMessage = await Message.findByPk(messageId);
			if (!existingMessage) {
				logger.warn(
					`[STREAM] Message ${messageId} not found for transition`,
				);
				return;
			}

			// Get the active stream to access iteration data
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.warn(
					`[STREAM] No active stream found for message ${messageId} during transition`,
				);
			}

			// Preserve existing knowledge and thinking data
			const existingKnowledge = existingMessage.gatheredKnowledge || '';
			const existingSources = existingMessage.knowledgeSources || [];
			const existingSummary = existingMessage.knowledgeSummary || '';
			const existingToolResults =
				existingMessage.knowledgeToolResults || [];
			const existingThinkingContent =
				existingMessage.thinkingContent || '';
			const thinkingTokens = existingMessage.thinkingTokens || 0;

			// Preserve iteration data (most important for text continuity)
			const currentIterationNum = stream?.currentIteration || 1;
			const currentText = stream?.text || '';
			const accumulatedText =
				stream?.accumulatedText || existingMessage.text || '';
			const toolPositions =
				stream?.toolCallPositions ||
				existingMessage.toolCallPositions ||
				[];
			const toolCalls =
				stream?.toolCalls || existingMessage.toolCalls || [];

			// Use provided summary or existing one
			const finalSummary =
				knowledgeSummary ||
				existingSummary ||
				'Knowledge gathering complete';

			// Ensure we log the current knowledge, thinking, and iteration state
			logger.info(
				`[STREAM] Message ${messageId} transition state:` +
					`\n- Knowledge: ${existingKnowledge.length} chars` +
					`\n- Sources: ${existingSources.length}` +
					`\n- Tool results: ${existingToolResults.length}` +
					`\n- Thinking content: ${existingThinkingContent.length} chars` +
					`\n- Current iteration: ${currentIterationNum}` +
					`\n- Current text: ${currentText.length} chars` +
					`\n- Accumulated text: ${accumulatedText.length} chars` +
					`\n- Tool positions: ${toolPositions}`,
			);

			// Update stream status if it exists
			if (stream) {
				stream.status = MessageStatus.FORMING;
				stream.phase = MessagePhase.RESPONSE;
				stream.knowledgeSummary = finalSummary;
				stream.knowledgeSources = existingSources;
				stream.gatheredKnowledge = existingKnowledge;
				stream.knowledgeComplete = true;

				// Most importantly - preserve the accumulated text
				if (!stream.accumulatedText && accumulatedText) {
					stream.accumulatedText = accumulatedText;
					logger.info(
						`[STREAM] Restored accumulated text during transition: ${accumulatedText.length} chars`,
					);
				}

				this.activeStreams.set(messageId, stream);
			}

			// Update phase
			this.streamingPhases.set(messageId, MessagePhase.RESPONSE);

			// Mark knowledge gathering as complete and signal to any waiting processes
			this.signalKnowledgeCompletion(messageId, true).catch((error) => {
				logger.error(
					`[STREAM] Error signaling knowledge completion: ${error}`,
				);
			});

			// Update message in database with comprehensive knowledge, thinking, and iteration data
			await Message.update(
				{
					// Knowledge data
					knowledgeSummary: finalSummary,
					gatheredKnowledge: existingKnowledge,
					knowledgeSources: existingSources,
					knowledgeToolResults: existingToolResults,
					knowledgeProgress: 100, // Knowledge gathering complete

					// Status transition
					status: MessageStatus.FORMING,
					phase: MessagePhase.RESPONSE,

					// Preserve thinking data
					thinkingContent: existingThinkingContent,
					thinkingTokens: thinkingTokens,
					thinkingStatus: existingThinkingContent
						? 'thinking_complete'
						: existingMessage.thinkingStatus,
					thinkingProgress: existingThinkingContent
						? 100
						: existingMessage.thinkingProgress,

					// CRITICAL: Preserve text and tool positions across iterations
					text: accumulatedText,
					toolCalls: toolCalls,
					toolCallPositions: toolPositions,

					// Store iteration metadata
					metadata: {
						currentIteration: currentIterationNum,
						toolCallCount: toolCalls.length,
						transitionPhase: 'tool_to_response',
						accumulatedTextLength: accumulatedText.length,
						currentTextLength: currentText.length,
						preservedIterations: true,
					},
				},
				{ where: { id: messageId } },
			);

			// Emit comprehensive update with all knowledge, thinking, and iteration data
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: MessageStatus.FORMING,
				phase: MessagePhase.RESPONSE,
				knowledgeProgress: 100,
				knowledgeSummary: finalSummary,
				gatheredKnowledge: existingKnowledge,
				knowledgeSources: existingSources,
				knowledgeToolResults: existingToolResults,
				knowledgePhase: true, // Flag that this contains knowledge data
				isComplete: true, // Flag that knowledge gathering is complete
				visibleInDropdown: true, // Flag to ensure it's displayed in dropdown
				hasKnowledge: existingKnowledge.length > 0, // Explicit flag for frontend

				// Include thinking data
				thinkingComplete: existingThinkingContent ? true : false,
				hasThinkingData: existingThinkingContent ? true : false,
				thinkingTokens: thinkingTokens,

				// Include iteration data
				text: accumulatedText,
				currentIteration: currentIterationNum,
				hasMultipleIterations: currentIterationNum > 1,
				preservedText: accumulatedText.length > 0,
				toolCalls: toolCalls,
				toolCallPositions: toolPositions,
			});

			// Small delay for UI transition
			await new Promise((resolve) => setTimeout(resolve, 500));

			// Update to streaming status
			await Message.update(
				{
					status: MessageStatus.STREAMING,
					phase: MessagePhase.RESPONSE,
					// Critical: preserve the accumulated text again
					text: accumulatedText,
				},
				{ where: { id: messageId } },
			);

			// Update the message status for response phase
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: MessageStatus.STREAMING,
				phase: MessagePhase.RESPONSE,

				// Knowledge and thinking data still included
				knowledgeProgress: 100,
				knowledgeSummary: finalSummary,
				gatheredKnowledge: existingKnowledge,
				knowledgeSources: existingSources,
				knowledgeToolResults: existingToolResults,
				knowledgePhase: false, // Changed to false since we're no longer in knowledge phase
				hasKnowledgeData: true, // Separate flag for presence of knowledge data
				visibleInDropdown: true,
				hasKnowledge: true,

				// Thinking data
				thinkingComplete: existingThinkingContent ? true : false,
				thinkingTokens: thinkingTokens,

				// Most importantly - include iteration data
				text: accumulatedText,
				currentIteration: currentIterationNum,
				hasMultipleIterations: currentIterationNum > 1,
				preservedText: accumulatedText.length > 0,
				toolCalls: toolCalls,
				toolCallPositions: toolPositions,
			});

			logger.info(
				`[STREAM] Transition complete for message ${messageId}:` +
					`\n- Status: response phase` +
					`\n- Knowledge sources: ${existingSources.length}` +
					`\n- Knowledge length: ${existingKnowledge.length} chars` +
					`\n- Thinking content: ${existingThinkingContent.length} chars` +
					`\n- Iteration: ${currentIterationNum}` +
					`\n- Text preserved: ${accumulatedText.length} chars` +
					`\n- Tool positions: ${toolPositions}`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error transitioning phases for message ${messageId}:`,
				error instanceof Error ? error.message : 'Unknown error',
			);

			// Handle error gracefully
			try {
				// Still try to update the message status even if an error occurred
				await Message.update(
					{
						status: MessageStatus.STREAMING, // Move to streaming anyway
						phase: MessagePhase.RESPONSE, // Move to response phase
						knowledgeProgress: 100, // Mark as complete
					},
					{ where: { id: messageId } },
				);

				// Signal knowledge completion even on error to avoid deadlocks
				this.signalKnowledgeCompletion(messageId, false).catch(
					(signalError) => {
						logger.error(
							`[STREAM] Error signaling knowledge completion after error: ${signalError}`,
						);
					},
				);
			} catch (fallbackError) {
				logger.error(
					`[STREAM] Error in fallback transition handling: ${fallbackError}`,
				);
			}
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

	handleTextChunk(
		messageId: string,
		chatId: string,
		chunk: string,
		fullText: string | null, // This 'fullText' from the callback is often just the current chunk's full message, not the accumulated one.
		position?: number,
		isFollowUp: boolean = false, // This will be controlled by responseGeneratorService loop state
		requestId?: string, // Added parameter
	): void {
		try {
			let stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.info(
					`[STREAM] Creating new stream instance for message ${messageId} (likely first chunk or recovery)`,
				);
				// Initialize with defaults, assuming iteration 1 if created fresh
				stream = {
					messageId,
					sequence: 0,
					text: '', // Current iteration's text
					toolCalls: [],
					toolCallPositions: [],
					status: MessageStatus.STREAMING,
					phase: MessagePhase.RESPONSE, // Default to response phase
					lastDbUpdate: Date.now(),
					iterationHistory: [], // Stores text from previous iterations
					currentIteration: 1,
					accumulatedText: '', // Text across all iterations
					lastToolPosition: 0,
					iterationToolPositions: new Map(),
					firstChunkReceived: false, // Is this the first chunk for THIS stream object?
					currentRequestId: requestId || '', // Store the initial request ID
					homeDataResults: [],
					webSearchResults: [],
					// Add metadata
					metadata: {},
				};
				this.activeStreams.set(messageId, stream);
			}

			// Log incoming chunk details with context
			logger.info(
				`[STREAM] handleTextChunk received - messageId: ${messageId}, chunk: ${chunk.length} chars, isFollowUp: ${isFollowUp}, currentIter: ${stream.currentIteration}, received reqId: ${requestId || 'N/A'}, stored reqId: ${stream.currentRequestId}`,
			);

			// --- Iteration Detection Logic ---
			// Check if the requestId has changed, indicating a new API call / iteration
			const isNewApiRequest =
				requestId && requestId !== stream.currentRequestId;
			// Also treat explicit isFollowUp=true as potential start of new iteration if requestId logic isn't enough
			const isStartOfNewIteration =
				isNewApiRequest ||
				(isFollowUp &&
					stream.sequence === 0 &&
					stream.currentIteration > 1); // Refined check

			if (
				isStartOfNewIteration &&
				stream.text &&
				stream.text.length > 0
			) {
				// --- Start of a New Iteration ---
				logger.info(
					`[STREAM] New Iteration Detected. Current Iter: ${stream.currentIteration}, New ReqId: ${requestId}, Prev Text Len: ${stream.text.length}`,
				);

				// 1. Save the completed text of the PREVIOUS iteration to history
				stream.iterationHistory.push(stream.text);
				logger.info(
					`[STREAM] Saved iteration ${stream.currentIteration} text (${stream.text.length} chars) to history. History size: ${stream.iterationHistory.length}`,
				);

				// 2. Increment iteration counter
				stream.currentIteration++;

				// 3. Reset current iteration's text and sequence
				stream.text = '';
				stream.sequence = 0; // Reset sequence for the new iteration

				// 4. Update the request ID tracker
				if (requestId) stream.currentRequestId = requestId;

				logger.info(
					`[STREAM] Advanced to iteration ${stream.currentIteration}. Reset current text & sequence.`,
				);
			} else if (!stream.firstChunkReceived) {
				// --- First Chunk Ever for this Stream Instance ---
				// This handles the very first time the stream object processes a chunk
				logger.info(
					`[STREAM] First chunk ever for this stream instance.`,
				);
				isFollowUp = false; // Force isFollowUp false for the absolute first chunk
				stream.firstChunkReceived = true;
				if (requestId && !stream.currentRequestId)
					stream.currentRequestId = requestId; // Store initial ID
			}

			// --- Text Accumulation ---
			// Increment sequence for the current iteration
			stream.sequence++;

			// Append chunk to the CURRENT iteration's text
			if (chunk && chunk.length > 0) {
				stream.text = (stream.text || '') + chunk;
				// logger.debug(`[STREAM] Appended chunk. Current iteration text now ${stream.text.length} chars`);
			}

			// Rebuild the FULL accumulated text across ALL iterations
			// Join history with newline separation (or other desired separator)
			const historyText = stream.iterationHistory.join('\n\n'); // Or adjust separator
			stream.accumulatedText = historyText;
			// Append the text being built in the current iteration
			if (stream.text && stream.text.length > 0) {
				if (stream.accumulatedText.length > 0) {
					stream.accumulatedText += '\n\n' + stream.text; // Add separator if history exists
				} else {
					stream.accumulatedText = stream.text; // If no history, accumulated is just current
				}
			}

			// Log current state clearly
			// logger.info(
			// 	`[STREAM] State: Iter ${stream.currentIteration}, Seq ${stream.sequence}, ` +
			// 	`IterText ${stream.text.length} chars, AccumText ${stream.accumulatedText.length} chars`
			// );

			// --- Database Update ---
			const now = Date.now();
			const timeSinceLastUpdate = now - stream.lastDbUpdate;
			const shouldUpdateDb =
				timeSinceLastUpdate > this.DB_UPDATE_INTERVAL ||
				stream.sequence <= 3 || // Update frequently at the start
				stream.sequence % 10 === 0; // Update periodically

			if (
				shouldUpdateDb &&
				stream.accumulatedText &&
				stream.accumulatedText.length > 0
			) {
				// **CRITICAL**: Always update DB with the full accumulated text
				this._updateMessageContent(
					messageId,
					chatId,
					stream.accumulatedText,
					stream.sequence, // Pass sequence for logging/debugging if needed
				);
				stream.lastDbUpdate = now;
			}

			// --- WebSocket Update ---
			// Emit the chunk for live display, but also the full accumulated text for context if needed by UI
			websocketService.emitStreamChunk(
				chatId,
				messageId,
				chunk,
				stream.accumulatedText, // Send full accumulated text
				stream.sequence, // Sequence within the current iteration
				position,
				// stream.currentIteration // Send current iteration number
			);

			// Update the stored stream state in memory
			this.activeStreams.set(messageId, stream);
		} catch (error) {
			logger.error(
				`[STREAM] Error in handleTextChunk for message ${messageId}:`,
				error,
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
	): void {
		try {
			// Get stream data
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.warn(
					`[STREAM] No stream found for thinking progress update for message ${messageId}`,
				);
				return;
			}

			// Update thinking status in stream
			stream.thinkingProgress = progress.progress;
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
				).catch((error) => {
					logger.error(
						`[STREAM] Error updating thinking status in DB: ${error}`,
					);
				});
				stream.lastDbUpdate = now;
			}

			// Emit thinking progress to client
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: stream.status,
				thinkingProgress: progress.progress,
				thinkingStatus: progress.status,
				hasThinking: true,
				thinking: {
					progress: progress.progress,
					status: progress.status,
					totalChars: progress.totalChars || 0,
					completedBlocks: progress.completedBlocks || 0,
				},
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
	handleThinkingChunk(
		messageId: string,
		chatId: string,
		chunk: string, // The granular delta
		fullThinking: string, // The accumulated content for this block
		signature?: string,
	): void {
		try {
			let stream = this.activeStreams.get(messageId);
			if (!stream) {
				// Create a new stream if it doesn't exist (add necessary defaults)
				logger.warn(
					`[STREAM] Creating new stream for thinking chunk for message ${messageId}`,
				);
				stream = {
					messageId,
					sequence: 0,
					text: '',
					toolCalls: [],
					toolCallPositions: [],
					status: MessageStatus.THINKING, // Assume thinking if we get a chunk
					phase: MessagePhase.THINKING, // Assume thinking phase
					lastDbUpdate: Date.now(),
					iterationHistory: [],
					currentIteration: 1,
					accumulatedText: '',
					iterationToolPositions: new Map(),
					firstChunkReceived: false,
					currentRequestId: '',
					metadata: {},
					thinkingContent: '', // Initialize thinkingContent
					activeToolCalls: new Map(),
					contentBlocks: new Map(), // Add missing fields if needed
					homeDataResults: [],
					webSearchResults: [],
				};
				this.activeStreams.set(messageId, stream);
			}

			// 1. Update full thinking content and signature in stream cache (existing logic)
			stream.thinkingContent = fullThinking;
			if (signature) {
				stream.thinkingSignature = signature;
				// Update DB signature asynchronously (existing logic)
				this.updateThinkingSignatureInDB(messageId, signature).catch(
					(err) =>
						logger.error(
							`[STREAM] Error updating thinking signature in DB: ${err}`,
						),
				);
			}
			this.activeStreams.set(messageId, stream);

			//  Loging
			if (chunk && chunk.length > 0) {
				logger.info(
					`[STREAM DEBUG] Preparing to emit thinking chunk for ${messageId}. Size: ${chunk.length}, Seq: ${stream.sequence}`,
				);
				try {
					websocketService.emitThinkingTextChunk(
						chatId,
						messageId,
						chunk,
						stream.sequence, // Pass sequence
					);
					logger.info(
						`[STREAM DEBUG] Successfully emitted thinking chunk for ${messageId}. Seq: ${stream.sequence}`,
					);
					// Increment sequence *after* successful emit
					stream.sequence++;
					this.activeStreams.set(messageId, stream); // Save updated sequence
				} catch (emitError) {
					logger.error(
						`[STREAM DEBUG] Failed to emit thinking chunk for ${messageId}:`,
						emitError,
					);
				}
			} else {
				logger.debug(
					`[STREAM DEBUG] Skipping empty thinking chunk emit for ${messageId}.`,
				);
			}

			// 2. *** NEW: Emit the granular chunk for real-time display ***
			if (chunk && chunk.length > 0) {
				// Use a dedicated event for displayable thinking text chunks
				websocketService.emitThinkingTextChunk(
					chatId,
					messageId,
					chunk,
					stream.sequence, // Pass sequence for potential ordering/debugging
				);
				// Increment sequence after emitting chunk associated with it
				stream.sequence++;
				this.activeStreams.set(messageId, stream); // Save updated sequence
			}

			// 3. Optionally update DB with fullThinking periodically (if needed, maybe less frequently)
			const now = Date.now();
			if (now - (stream.lastDbUpdate || 0) > 2000) {
				// e.g., update DB every 2 seconds
				this.updateThinkingContentInDB(messageId, fullThinking).catch(
					(err) =>
						logger.error(
							`[STREAM] Background thinking content DB update failed: ${err}`,
						),
				);
				stream.lastDbUpdate = now;
				this.activeStreams.set(messageId, stream); // Save updated lastDbUpdate
			}
		} catch (error) {
			logger.error(`[STREAM] Error handling thinking chunk: ${error}`);
		}
	}

	private async updateThinkingContentInDB(
		messageId: string,
		content: string,
	): Promise<void> {
		try {
			await Message.update(
				{ thinkingContent: content },
				{ where: { id: messageId } },
			);
		} catch (dbError) {
			logger.error(
				`[STREAM] Failed to update thinking content in DB for ${messageId}: ${dbError}`,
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

			// Store the signature directly
			stream.thinkingSignature = signature;
			logger.debug(
				`[STREAM] Updated thinking signature for message ${messageId}: ${signature.substring(0, 20)}...`,
			);

			this.activeStreams.set(messageId, stream);
		} catch (error) {
			logger.error(`[STREAM] Error handling signature update: ${error}`);
		}
	}

	getThinkingSignature(messageId: string | undefined): string | undefined {
		try {
			const stream = this.activeStreams.get(messageId!);
			return stream?.thinkingSignature;
		} catch (error) {
			logger.error(`[STREAM] Error getting thinking signature: ${error}`);
			return undefined;
		}
	}

	/**
	 * Enhanced tool call handling to maintain correct positions and iteration context
	 */
	handleToolCall(
		messageId: string,
		chatId: string,
		toolCall: ClaudeToolCall & {
			position?: number;
			contentBlockId?: string;
		},
		eventType: 'starting' | 'update' | 'complete',
	): void {
		try {
			// Get stream data
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.error(
					`[STREAM] No active stream found for message ${messageId}`,
				);
				return;
			}

			// Log the current state before processing
			logger.info(
				`[STREAM] Text before tool call processing: ${stream.text?.length || 0} chars`,
			);

			// Get tool position, defaulting to end of current text if not provided
			const toolPosition =
				toolCall.position !== undefined
					? toolCall.position
					: stream.text?.length || 0;

			// Track tool position in the current iteration
			stream.iterationToolPositions.set(toolCall.id, toolPosition);

			// Update tool call in collection
			const existingToolCallIndex = stream.toolCalls.findIndex(
				(tc) => tc.id === toolCall.id,
			);

			if (existingToolCallIndex >= 0) {
				// Update existing tool call
				stream.toolCalls[existingToolCallIndex] = {
					...stream.toolCalls[existingToolCallIndex],
					...toolCall,
					position: toolPosition,
					status: eventType === 'complete' ? 'ready' : 'in_progress',
					iteration: stream.currentIteration, // Store which iteration this belongs to
				};
			} else {
				// Add new tool call
				stream.toolCalls.push({
					...toolCall,
					position: toolPosition,
					status: eventType === 'complete' ? 'ready' : 'in_progress',
					iteration: stream.currentIteration,
				});
			}

			// Update the tool call position in the positions array
			const positionIndex = stream.toolCallPositions.findIndex(
				(pos) => pos.id === toolCall.id,
			);

			if (positionIndex >= 0) {
				// Update existing position
				stream.toolCallPositions[positionIndex] = {
					...stream.toolCallPositions[positionIndex],
					position: toolPosition,
					iteration: stream.currentIteration,
				};
			} else {
				// Add new position
				stream.toolCallPositions.push({
					id: toolCall.id,
					name: toolCall.name,
					position: toolPosition,
					placeholder: `[TOOL_CALL:${toolCall.id}]`,
					iteration: stream.currentIteration,
				});
			}

			// Check for parallel tools
			if (stream.toolCalls.length > 1 && !stream.parallelToolsDetected) {
				stream.parallelToolsDetected = true;
				stream.parallelToolCount = stream.toolCalls.length;
				logger.info(
					`[STREAM] Detected ${stream.toolCalls.length} parallel tool calls in message ${messageId}`,
				);
			}

			// Update database with proper text preservation
			this._updateMessageWithToolCall(
				messageId,
				chatId,
				stream.toolCalls,
				stream.toolCallPositions,
				toolCall,
				stream.status,
				stream.parallelToolsDetected,
				stream.parallelToolCount,
				stream.accumulatedText, // Critical: Use accumulated text to preserve content
			);

			// Update stream in cache
			this.activeStreams.set(messageId, stream);

			// Log completion
			logger.info(
				`[STREAM] Updated message ${messageId} with tool call ${toolCall.id} (${eventType})`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error handling tool call: ${error instanceof Error ? error.message : String(error)}`,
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
	async completeStream(
		messageId: string,
		chatId: string,
		finalTextFromLoop: string, // Text from the very last iteration's output
		toolResults: any[] = [],
		uiControls: any = null,
		gatheredKnowledge?: string,
		knowledgeSummary?: string,
		preserveStream: boolean = false, // Controlled by responseGeneratorService
		// *** ADD New Parameters for structured data ***
		finalProperties: PropertyDetail[] = [],
		finalWebSearches: WebSearchBatchResult[] = [],
	): Promise<void> {
		logger.info(
			`[STREAM] completeStream called for message ${messageId}. preserveStream: ${preserveStream}`,
		);
		try {
			const stream = this.activeStreams.get(messageId);
			if (!stream && !preserveStream) {
				logger.warn(
					`[STREAM] No active stream found for final completion of message ${messageId}, potentially already cleaned up or state lost.`,
				);
				// Attempt to update DB status anyway, but text/tools might be missing
				await Message.update(
					{
						status: MessageStatus.SENT,
						phase: MessagePhase.COMPLETE,
						streamComplete: true,
						processingComplete: true,
					},
					{ where: { id: messageId } },
				);
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: MessageStatus.SENT,
					phase: MessagePhase.COMPLETE,
					complete: true,
				});
				return;
			}
			if (!stream && preserveStream) {
				// This case shouldn't happen if preserveStream is used correctly
				logger.error(
					`[STREAM] CRITICAL: preserveStream=true but no active stream found for message ${messageId}! State lost.`,
				);
				// Avoid cleanup, but log the error. The process might hang.
				return;
			}

			// --- Reliable Final Text Determination ---
			let finalMessageText = '';
			const sourcesChecked: string[] = [];

			const checkSource = (
				sourceName: string,
				textValue: string | undefined | null,
			) => {
				sourcesChecked.push(sourceName);
				if (textValue && textValue.trim().length > 0) {
					return textValue;
				}
				return null;
			};

			// Priority 1: Stream's fully accumulated text (should be most accurate)
			finalMessageText =
				checkSource(
					'stream.accumulatedText',
					stream?.accumulatedText,
				) ?? finalMessageText;

			// Priority 2: Rebuild from history + final iteration text (if stream state available)
			if (!finalMessageText && stream) {
				const historyText = stream.iterationHistory.join('\n\n');
				let rebuiltText = historyText;
				// Use stream.text (last iteration's partial/full text) if available, else use finalTextFromLoop
				const lastIterText =
					stream.text && stream.text.length > 0
						? stream.text
						: finalTextFromLoop;
				if (lastIterText && lastIterText.length > 0) {
					if (rebuiltText.length > 0)
						rebuiltText += '\n\n' + lastIterText;
					else rebuiltText = lastIterText;
				}
				finalMessageText =
					checkSource('rebuiltHistory+LastIter', rebuiltText) ??
					finalMessageText;
			}

			// Priority 3: Text directly from the last iteration's completion (passed as arg)
			if (!finalMessageText) {
				finalMessageText =
					checkSource('finalTextFromLoop', finalTextFromLoop) ??
					finalMessageText;
			}

			// Priority 4: Database lookup (as a last resort before giving up)
			if (!finalMessageText) {
				try {
					const message = await Message.findByPk(messageId);
					finalMessageText =
						checkSource('database', message?.text) ??
						finalMessageText;
				} catch (dbError) {
					logger.error(
						`[STREAM] Error retrieving message text from DB during completion: ${dbError}`,
					);
				}
			}

			logger.info(
				`[STREAM] Final text determination for ${messageId}: Selected ${finalMessageText.length} chars. Sources checked: ${sourcesChecked.join(', ')}`,
			);
			if (!finalMessageText) {
				logger.warn(
					`[STREAM] Could not determine final text for message ${messageId}. Saving empty text.`,
				);
				finalMessageText = ''; // Ensure it's a string
			}

			// --- Prepare Final Update Data ---
			// Use data from the stream state if available, otherwise use defaults/passed args
			const finalToolCalls = stream?.toolCalls || []; // Should include tools from all iterations if state preserved
			const finalToolPositions = stream?.toolCallPositions || [];
			const finalIterationCount = stream?.currentIteration || 1;
			const finalStatus = preserveStream
				? stream?.status || MessageStatus.STREAMING
				: MessageStatus.SENT; // Don't mark as SENT if preserving
			const finalPhase = preserveStream
				? stream?.phase || MessagePhase.RESPONSE
				: MessagePhase.COMPLETE;
			const finalStreamComplete = !preserveStream;
			const finalProcessingComplete = !preserveStream;

			// --- Database Update (Transactional) ---
			logger.info(
				`[STREAM] Performing final DB update for ${messageId}. Status: ${finalStatus}, Phase: ${finalPhase}, Preserve: ${preserveStream}`,
			);
			const transaction = await Message.sequelize?.transaction();
			try {
				const updateObject: any = {
					text: finalMessageText,
					status: finalStatus,
					phase: finalPhase,
					streamComplete: finalStreamComplete,
					processingComplete: finalProcessingComplete,
					toolResults: toolResults, // Accumulated results from loop
					toolCalls: finalToolCalls, // Final list from stream state
					toolCallPositions: finalToolPositions,
					uiControls: uiControls,
					gatheredKnowledge:
						gatheredKnowledge || stream?.gatheredKnowledge || '',
					knowledgeSummary:
						knowledgeSummary || stream?.knowledgeSummary || '',
					knowledgeSources: stream?.knowledgeSources || [],
					knowledgeProgress: 100, // Assume knowledge is done by this point
					// Preserve thinking data if stream exists
					thinkingContent: stream?.thinkingContent || '',
					thinkingTokens: Math.round(
						(stream?.thinkingContent?.length || 0) / 4,
					),
					thinkingSignature: stream?.thinkingSignature || '', // Include the signature
					thinkingStatus:
						stream?.thinkingStatus || 'thinking_complete',
					thinkingProgress: stream?.thinkingProgress || 100,
					// Correctly use thinkingCompletedAt from stream if exists, otherwise set if content exists
					thinkingCompletedAt: stream?.thinkingCompletedAt
						? new Date(stream.thinkingCompletedAt)
						: stream?.thinkingContent
							? new Date()
							: null,

					// *** CORRECTED KEYS FOR STRUCTURED DATA SAVING ***
					homeDataResults:
						finalProperties.length > 0
							? finalProperties
							: stream?.homeDataResults || [], // Use MODEL field name
					webSearchResults:
						finalWebSearches.length > 0
							? finalWebSearches
							: stream?.webSearchResults !== undefined
								? stream.webSearchResults
								: null, // Use MODEL field name

					// Add final metadata
					metadata: {
						...(stream?.metadata || {}),
						totalIterations: finalIterationCount,
						finalCompletionTime: new Date().toISOString(),
						completionSourceText: sourcesChecked[0], // Log which text source was primarily used
					},
				};

				await Message.update(updateObject, {
					where: { id: messageId },
					transaction,
				});

				// Only clear active streaming ID if NOT preserving the stream
				if (!preserveStream) {
					await Chat.update(
						{
							activeStreamingId: null,
							lastMessage: finalMessageText.substring(0, 255),
							lastActivity: new Date(),
						},
						{ where: { id: chatId }, transaction },
					);
				}

				await transaction?.commit();
				logger.info(
					`[STREAM] Final DB update successful for ${messageId}.`,
				);
			} catch (dbError) {
				await transaction?.rollback();
				logger.error(
					`[STREAM] Error during final transactional update for ${messageId}:`,
					dbError,
				);
				// Don't proceed with cleanup if DB update failed
				throw dbError; // Rethrow to be handled by outer catch
			}

			// LOG ENTIRE MESSAGE OBJECT AFTER UPDATE {Debugging Only}
			// const updatedMessage = await Message.findByPk(messageId);
			// logger.info(
			// 	`[STREAM] Final message object for ${messageId}:`,
			// 	updatedMessage,
			// );

			// --- Cleanup and Final Emit ---
			if (!preserveStream) {
				logger.info(
					`[STREAM] Cleaning up streaming resources for message ${messageId} (final completion)`,
				);
				this.cleanupStreamingResources(messageId);

				// Emit final state update
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: MessageStatus.SENT,
					phase: MessagePhase.COMPLETE,
					text: finalMessageText,
					toolResults: toolResults,
					toolCalls: finalToolCalls,
					toolCallPositions: finalToolPositions,
					uiControls: uiControls,
					complete: true,
					// Include other final data (knowledge, thinking, iterations)
					totalIterations: finalIterationCount,
					thinkingComplete:
						(stream?.thinkingContent?.length || 0) > 0,
					homeDataResults:
						finalProperties.length > 0
							? finalProperties
							: undefined,
					webSearchResults:
						finalWebSearches.length > 0
							? finalWebSearches
							: undefined,
				});

				// Emit overall processing complete event
				websocketService.emitToChat(
					chatId,
					'message:processing_complete',
					{ messageId, chatId },
				);
				logger.info(
					`[STREAM] Successfully completed stream and cleanup for message ${messageId}.`,
				);
			} else {
				// Stream is preserved for potential further interaction (e.g., waiting for user input after tools)
				logger.info(
					`[STREAM] Preserved streaming resources for message ${messageId} as requested.`,
				);
				// Emit an update reflecting the current (intermediate) state
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: stream?.status, // Reflect current status
					phase: stream?.phase,
					text: finalMessageText, // Show accumulated text
					toolResults: toolResults,
					toolCalls: finalToolCalls,
					toolCallPositions: finalToolPositions,
					homeDataResults: finalProperties, // Send current data if needed
					webSearchResults: finalWebSearches,
					complete: false, // Not fully complete yet
					currentIteration: finalIterationCount,
					// ... other relevant fields
				});
			}
		} catch (error) {
			logger.error(
				`[STREAM] Error in completeStream for message ${messageId}:`,
				error,
			);
			// Ensure error handling is called even during completion phase
			await this._handleStreamError(messageId, chatId, error);
		}
	}

	/**
	 * Clean up all streaming resources for a message
	 */
	private cleanupStreamingResources(messageId: string): void {
		try {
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
				`[STREAM] Cleaned up all streaming resources for message ${messageId}`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error cleaning up streaming resources: ${error}`,
			);
		}
	}

	/**
	 * Update message with thinking status
	 */
	private async _updateThinkingStatus(
		messageId: string,
		progress: ThinkingProgress,
		signature?: string, // Add signature parameter
	): Promise<void> {
		try {
			const updateData: any = {
				thinkingProgress: progress.progress,
				thinkingStatus: progress.status,
				thinkingUpdatedAt: new Date(),
			};

			// Add signature if provided
			if (signature) {
				updateData.thinkingSignature = signature;
			}

			// Add completion date if complete
			if (progress.status === 'thinking_complete') {
				updateData.thinkingCompletedAt = new Date();
				updateData.status = MessageStatus.THINKING_COMPLETE;
			} else {
				updateData.status = MessageStatus.THINKING;
			}

			await Message.update(updateData, { where: { id: messageId } });

			logger.debug(
				`[STREAM] Updated thinking status in DB for ${messageId}: ${progress.status} at ${progress.progress}%${signature ? ' with signature' : ''}`,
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
			logger.debug(
				`[STREAM] Saved thinking signature to DB for message ${messageId}`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error saving thinking signature to DB: ${error}`,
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

			// Log length being saved
			// logger.debug(`[STREAM] Updating DB content for ${messageId}: ${text.length} chars (Sequence ${sequence})`);

			await Message.update(
				{
					text: text, // Update the text field
					streamSequence: sequence, // Update sequence number
					// Avoid overwriting other fields unless necessary
				},
				{ where: { id: messageId } },
			);

			// logger.debug(`[STREAM] Successfully updated DB content for message ${messageId}`);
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
	/**
	 * Private helper to update message with tool call and preserve text
	 */
	// Fix for _updateMessageWithToolCall function
	private async _updateMessageWithToolCall(
		messageId: string,
		chatId: string,
		toolCalls: ClaudeToolCall[],
		toolCallPositions: ToolCallPosition[],
		toolCall: ClaudeToolCall,
		status: MessageStatus,
		parallelToolsDetected: boolean = false,
		parallelToolCount: number = 0,
		currentText: string = '',
	): Promise<void> {
		try {
			const stream = this.activeStreams.get(messageId);
			let textToPreserve = '';

			// --- Reliable Text Retrieval Logic ---
			if (stream?.accumulatedText && stream.accumulatedText.length > 0) {
				textToPreserve = stream.accumulatedText;
				logger.info(
					`[STREAM] _updateMessageWithToolCall: Using stream's accumulated text (${textToPreserve.length} chars)`,
				);
			}
			// Fallback: Try current iteration text if accumulated is missing (shouldn't happen often with fixed handleTextChunk)
			else if (stream?.text && stream.text.length > 0) {
				textToPreserve = stream.text; // Might be incomplete if called mid-iteration stream
				logger.warn(
					`[STREAM] _updateMessageWithToolCall: Accumulated text missing, falling back to current iteration text (${textToPreserve.length} chars)`,
				);
			}
			// Fallback: Try rebuilding from history (less ideal, missing current chunk)
			else if (
				stream?.iterationHistory &&
				stream.iterationHistory.length > 0
			) {
				textToPreserve = stream.iterationHistory.join('\n\n');
				logger.warn(
					`[STREAM] _updateMessageWithToolCall: Accumulated & current text missing, falling back to history (${textToPreserve.length} chars)`,
				);
			}
			// Last Resort: Database lookup (expensive, potentially stale)
			else {
				try {
					const message = await Message.findByPk(messageId);
					if (message?.text && message.text.length > 0) {
						textToPreserve = message.text;
						logger.warn(
							`[STREAM] _updateMessageWithToolCall: All stream text missing, falling back to DB text (${textToPreserve.length} chars)`,
						);
					} else {
						logger.error(
							`[STREAM] _updateMessageWithToolCall: Cannot find any text to preserve for message ${messageId}`,
						);
					}
				} catch (dbError) {
					logger.error(
						`[STREAM] _updateMessageWithToolCall: Error retrieving text from DB: ${dbError}`,
					);
				}
			}

			// Ensure textToPreserve is a string
			textToPreserve = String(textToPreserve || '');

			// --- Database Update ---
			logger.info(
				`[STREAM] Updating DB for tool call: Text length ${textToPreserve.length}, Tool Calls: ${toolCalls.length}, Positions: ${toolCallPositions.length}`,
			);
			await Message.update(
				{
					toolCalls: toolCalls, // Save the potentially updated list
					toolCallPositions: toolCallPositions,
					status: status,
					text: textToPreserve, // **CRITICAL**: Save the full accumulated text
					parallelToolsUsed: parallelToolsDetected,
					parallelToolCount: parallelToolCount,
					// Optionally update metadata like last tool call time, iteration number etc.
					// metadata: {
					// 	...(stream?.metadata || {}), // Preserve existing metadata
					// 	lastToolUpdateIteration: stream?.currentIteration,
					// 	lastToolUpdateTime: new Date().toISOString(),
					// }
				},
				{ where: { id: messageId } },
			);

			// --- Stream Cache Update ---
			// Ensure the stream cache reflects the text we decided to save
			if (stream && stream.accumulatedText !== textToPreserve) {
				// This might happen if we recovered text from DB or history
				// logger.warn(`[STREAM] Updating stream cache accumulatedText to match saved value.`);
				// stream.accumulatedText = textToPreserve; // Be cautious about overwriting potentially newer stream state
			}

			// --- WebSocket Update ---
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: status,
				toolCalls: toolCalls, // Send the latest tool call list
				toolCallPositions: toolCallPositions,
				text: textToPreserve, // Send the full text context
				parallelToolsDetected: parallelToolsDetected,
				parallelToolCount: parallelToolCount,
				currentIteration: stream?.currentIteration, // Add iteration info
			});
		} catch (error) {
			logger.error(
				`[STREAM] Error in _updateMessageWithToolCall for message ${messageId}:`,
				error,
			);
		}
	}
	/**
	 * Handle stream errors with graceful recovery
	 */
	private async _handleStreamError(
		messageId: string,
		chatId: string,
		error: Error | any,
		phase?: MessagePhase,
	): Promise<void> {
		try {
			logger.error(
				`[STREAM] Error in stream for message ${messageId}:`,
				error instanceof Error ? error.message : 'Unknown error',
			);

			// Update message with error status
			await Message.update(
				{
					status: MessageStatus.ERROR,
					error:
						error instanceof Error ? error.message : String(error),
					streamComplete: true,
					processingComplete: true,
					phase: phase || MessagePhase.ERROR,
				},
				{ where: { id: messageId } },
			);

			// Clear active streaming ID from chat
			await Chat.update(
				{
					activeStreamingId: null,
					lastActivity: new Date(),
				},
				{ where: { id: chatId } },
			);

			// Clean up resources
			this.cleanupStreamingResources(messageId);

			// Signal knowledge completion to avoid deadlocks
			if (this.knowledgeCompletionResolvers.has(messageId)) {
				this.signalKnowledgeCompletion(messageId, false).catch(
					(error) => {
						logger.error(
							`[STREAM] Error signaling knowledge completion during cancellation: ${error}`,
						);
					},
				);
			}

			// Emit error message via WebSocket
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: MessageStatus.ERROR,
				errorMessage:
					error instanceof Error ? error.message : String(error),
				timestamp: Date.now(),
			});

			// Also emit specific error event
			websocketService.emitToChat(chatId, 'message:error', {
				messageId,
				error: error instanceof Error ? error.message : String(error),
				timestamp: Date.now(),
			});

			logger.info(
				`[STREAM] Error recovery completed for message ${messageId}`,
			);
		} catch (recoveryError) {
			logger.error(
				`[STREAM] Error during stream error recovery: ${recoveryError}`,
			);
		}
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
	 * Cancel an active stream
	 */
	async cancelStream(messageId: string, chatId: string): Promise<void> {
		try {
			logger.info(`[STREAM] Canceling stream for message ${messageId}`);

			// Update message in database
			await Message.update(
				{
					status: MessageStatus.CANCELLED,
					streamComplete: true,
					processingComplete: true,
				},
				{ where: { id: messageId } },
			);

			// Clear active streaming ID from chat
			await Chat.update(
				{
					activeStreamingId: null,
					lastActivity: new Date(),
				},
				{ where: { id: chatId } },
			);

			// Clean up resources
			this.cleanupStreamingResources(messageId);

			// Signal knowledge completion to avoid deadlocks
			if (this.knowledgeCompletionResolvers.has(messageId)) {
				this.signalKnowledgeCompletion(messageId, false).catch(
					(error) => {
						logger.error(
							`[STREAM] Error signaling knowledge completion during cancellation: ${error}`,
						);
					},
				);
			}

			// Emit cancellation via WebSocket
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: MessageStatus.CANCELLED,
				complete: true,
				timestamp: Date.now(),
			});

			// Also emit specific cancellation event
			websocketService.emitToChat(chatId, 'message:cancelled', {
				messageId,
				chatId,
				timestamp: Date.now(),
			});

			logger.info(`[STREAM] Stream cancelled for message ${messageId}`);
		} catch (error) {
			logger.error(`[STREAM] Error cancelling stream: ${error}`);
			throw error;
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

			// Use the central tool handler for execution
			// This leverages the same handler that supports parallel execution
			const executionResult = await handleToolCalls(
				[toolCall], // Single tool call in an array
				message.attachments || [], // Pass attachments for context
				message.text || '', // Pass message text for context
				{}, // Empty callbacks as we'll handle updates directly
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
