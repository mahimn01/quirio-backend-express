/**
 * @file StreamingService.ts
 * Enhanced service for handling Claude API streaming with position tracking for tool calls
 */

import { Message, MessageStatus } from '../models/message.model';
import { Chat } from '../models/chat.model';
import logger from '../lib/logger';
import websocketService from '../services/websocketService';
import { ClaudeToolCall, ToolCallPosition, StreamingOptions } from './ai/types';

/**
 * Get relevant keywords for a tool based on its name and input
 */
function getToolKeywords(toolName: string, toolInput: any): string[] {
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
	}

	return [...new Set(keywords)]; // Remove duplicates
}

class StreamingService {
	// Cache for active streaming sessions to reduce DB load
	private activeStreams = new Map<
		string,
		{
			messageId: string;
			sequence: number;
			text: string;
			toolCalls: ClaudeToolCall[];
			toolCallPositions: ToolCallPosition[]; // Added for position tracking
			status: MessageStatus;
			lastDbUpdate: number;
		}
	>();

	/**
	 * Calculate appropriate positions for tool calls in text content
	 * @param messageId The message ID
	 * @param fullText The current full text of the message
	 * @param toolCalls The array of tool calls to position
	 * @returns An array of tool call positions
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

			// Get the current text content
			if (!fullText) {
				logger.warn(
					`[STREAM] No text content available for position calculation in message ${messageId}`,
				);
				return existingPositions;
			}

			logger.info(
				`[STREAM] Calculating positions for ${toolCalls.length} tool calls in message ${messageId}`,
			);

			// Analyze text to find logical break points (paragraphs, sections)
			const paragraphs = fullText
				.split('\n\n')
				.filter((p) => p.trim().length > 0);

			// Strategy 1: Look for explicit tool mentions or keywords in paragraphs
			toolCalls.forEach((tool) => {
				// Skip if we already have a position for this tool
				if (positionMap.has(tool.id)) return;

				// Tool-specific keywords to look for
				const toolKeywords = getToolKeywords(tool.name, tool.input);

				// Check each paragraph for keyword matches
				for (const paragraph of paragraphs) {
					// Calculate the absolute position of this paragraph in the full text
					const paragraphStart = fullText.indexOf(paragraph);
					if (paragraphStart === -1) continue;

					// Check if this paragraph mentions the tool or has relevant keywords
					const keywordMatch = toolKeywords.some((keyword) =>
						paragraph.toLowerCase().includes(keyword.toLowerCase()),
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
			});

			// Strategy 2: Use tool sequence for remaining unpositioned tools
			let remainingTools = toolCalls.filter(
				(tool) => !positionMap.has(tool.id),
			);

			if (remainingTools.length > 0) {
				logger.debug(
					`[STREAM] Positioning ${remainingTools.length} remaining tools based on sequence`,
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
							const position = paragraphStart + paragraph.length;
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

	// Constants for optimization
	private readonly DB_UPDATE_INTERVAL = 500; // ms between DB updates
	private readonly DB_UPDATE_THRESHOLD = 100; // character change threshold for DB update

	/**
	 * Initialize a new streaming session
	 */
	async initializeStream(chatId: string): Promise<Message> {
		logger.info(
			`[STREAM] Initializing new streaming session for chat ${chatId}`,
		);

		try {
			// Create the bot message in "thinking" state
			const message = await Message.create({
				chatId,
				text: '',
				isBot: true,
				status: MessageStatus.THINKING,
				streamSequence: 0,
				streamComplete: false,
				processingComplete: false,
				toolCalls: [],
				toolCallPositions: [], // Initialize empty positions array
				toolResults: [],
			});

			// Update the chat's active streaming ID
			await Chat.update(
				{
					activeStreamingId: message.id,
					lastActivity: new Date(),
				},
				{ where: { id: chatId } },
			);

			// Initialize stream cache
			this.activeStreams.set(message.id, {
				messageId: message.id,
				sequence: 0,
				text: '',
				toolCalls: [],
				toolCallPositions: [], // Initialize empty positions array
				status: MessageStatus.THINKING,
				lastDbUpdate: Date.now(),
			});

			// Emit initial state via WebSocket
			websocketService.emitMessageUpdate(chatId, message.id, {
				status: MessageStatus.THINKING,
				text: '',
				sequence: 0,
			});

			logger.info(
				`[STREAM] Initialized message ${message.id} for chat ${chatId}`,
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
	 * Handle text chunks from Claude API with position information
	 */
	handleTextChunk(
		messageId: string,
		chatId: string,
		chunk: string,
		fullText: string,
		position?: number,
	): void {
		try {
			// Get or initialize stream data
			const stream = this.activeStreams.get(messageId) || {
				messageId,
				sequence: 0,
				text: '',
				toolCalls: [],
				toolCallPositions: [],
				status: MessageStatus.STREAMING,
				lastDbUpdate: 0,
			};

			// Update sequence and text
			stream.sequence++;
			stream.text = fullText;

			// If we have tool calls and new text has arrived, recalculate positions
			if (stream.toolCalls.length > 0 && fullText.length > 0) {
				// This is the new method call
				stream.toolCallPositions = this.calculateToolCallPositions(
					messageId,
					fullText,
					stream.toolCalls,
				);

				// If positions were calculated, emit them to the client
				if (stream.toolCallPositions.length > 0) {
					websocketService.emitMessageUpdate(chatId, messageId, {
						status: stream.status,
						text: fullText,
						toolCallPositions: stream.toolCallPositions,
					});
				}
			}

			// If first chunk, transition from thinking to streaming
			if (
				stream.sequence === 1 &&
				stream.status === MessageStatus.THINKING
			) {
				stream.status = MessageStatus.STREAMING;
				this._updateMessageStatus(
					messageId,
					chatId,
					MessageStatus.STREAMING,
				);
			}

			// Always emit via WebSocket for real-time updates
			websocketService.emitStreamChunk(
				chatId,
				messageId,
				chunk,
				fullText,
				stream.sequence,
				position, // Include position information in WebSocket event
			);

			// Decide if DB update is needed based on time and content change
			const now = Date.now();
			const timeSinceLastUpdate = now - stream.lastDbUpdate;
			const contentChangeSize =
				fullText.length -
				(this.activeStreams.get(messageId)?.text.length || 0);

			const shouldUpdateDb =
				timeSinceLastUpdate > this.DB_UPDATE_INTERVAL ||
				contentChangeSize > this.DB_UPDATE_THRESHOLD ||
				stream.sequence <= 2; // Always update for first few chunks

			if (shouldUpdateDb) {
				this._updateMessageContent(
					messageId,
					chatId,
					fullText,
					stream.sequence,
					position,
				);
				stream.lastDbUpdate = now;
			}

			// Update cache
			this.activeStreams.set(messageId, stream);
		} catch (error) {
			logger.error(
				`[STREAM] Error handling text chunk for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Handle tool call events from Claude API with position tracking
	 */
	handleToolCall(
		messageId: string,
		chatId: string,
		toolCall: ClaudeToolCall & { position?: number }, // Add position to tool call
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

			// Update tool calls in cache
			const existingToolCallIndex = stream.toolCalls.findIndex(
				(tc) => tc.id === toolCall.id,
			);

			if (existingToolCallIndex >= 0) {
				// Update existing tool call and preserve position if available
				const existingToolCall =
					stream.toolCalls[existingToolCallIndex];
				stream.toolCalls[existingToolCallIndex] = {
					...existingToolCall,
					...toolCall,
					position:
						toolCall.position !== undefined
							? toolCall.position
							: existingToolCall.position,
					status: eventType === 'complete' ? 'ready' : 'in_progress',
				};
			} else {
				// Add new tool call
				stream.toolCalls.push({
					...toolCall,
					status: eventType === 'complete' ? 'ready' : 'in_progress',
				});
			}

			// Update tool call positions if position is provided
			if (toolCall.position !== undefined) {
				// Check if position already exists
				const positionIndex = stream.toolCallPositions.findIndex(
					(pos) => pos.id === toolCall.id,
				);

				if (positionIndex >= 0) {
					// Update existing position
					stream.toolCallPositions[positionIndex] = {
						...stream.toolCallPositions[positionIndex],
						position: toolCall.position,
					};
				} else {
					// Add new position
					stream.toolCallPositions.push({
						id: toolCall.id,
						name: toolCall.name,
						position: toolCall.position,
						placeholder: `[TOOL_CALL:${toolCall.id}]`,
					});
				}

				logger.debug(
					`[STREAM] Updated tool call position for ${toolCall.id}: position ${toolCall.position}`,
				);
			}

			// Update message status based on tool call event
			let newStatus: MessageStatus;
			switch (eventType) {
				case 'starting':
					newStatus = MessageStatus.TOOL_STARTING;
					break;
				case 'update':
					newStatus = MessageStatus.TOOL_RUNNING;
					break;
				case 'complete':
					newStatus = MessageStatus.TOOL_COMPLETE;
					break;
			}

			// Update stream status
			stream.status = newStatus;

			// Update database - tool calls need immediate persistence
			this._updateMessageWithToolCall(
				messageId,
				chatId,
				stream.toolCalls,
				stream.toolCallPositions,
				toolCall,
				newStatus,
			);

			// Update cache
			this.activeStreams.set(messageId, stream);

			// Emit tool event via WebSocket
			websocketService.emitToolCallUpdate(chatId, messageId, {
				toolCall: {
					...toolCall,
					position: toolCall.position, // Include position information
				},
				status: eventType,
				toolCalls: stream.toolCalls,
				toolCallPositions: stream.toolCallPositions, // Include position information
			});

			// Also emit message status update
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: newStatus,
				toolName: toolCall.name,
				toolAction: this._getToolAction(toolCall),
				toolCallPositions: stream.toolCallPositions, // Include position information
			});
		} catch (error) {
			logger.error(
				`[STREAM] Error handling tool call for message ${messageId}:`,
				error,
			);
		}
	}

	/**
	 * Complete a streaming session
	 */
	async completeStream(
		messageId: string,
		chatId: string,
		finalText: string,
		toolResults: any[] = [],
		uiControls: any = null,
	): Promise<void> {
		try {
			logger.info(`[STREAM] Completing stream for message ${messageId}`);

			// Get stream data
			const stream = this.activeStreams.get(messageId);
			if (!stream) {
				logger.error(
					`[STREAM] No active stream found for message ${messageId}`,
				);
				return;
			}

			// First signal finishing state
			stream.status = MessageStatus.FINISHING;
			await this._updateMessageStatus(
				messageId,
				chatId,
				MessageStatus.FINISHING,
			);

			// Add a small delay for UI transition
			await new Promise((resolve) => setTimeout(resolve, 300));

			// Prepare final data for persistence
			const existingToolCalls = stream.toolCalls || [];
			const existingToolCallPositions = stream.toolCallPositions || [];

			// Use a transaction to ensure atomicity
			const updatedMessage = await Message.sequelize!.transaction(
				async (transaction) => {
					// Update message with all necessary data - CRUCIAL FOR PERSISTENCE
					const [count, messages] = await Message.update(
						{
							text: finalText,
							status: MessageStatus.SENT,
							streamComplete: true,
							processingComplete: true,
							uiControls: uiControls,
							toolResults: toolResults || [],
							toolCalls: existingToolCalls, // This is the critical field that needs to persist
							toolCallPositions: existingToolCallPositions, // This is also critical for positioning
						},
						{
							where: { id: messageId },
							returning: true,
							transaction,
						},
					);

					// Clear active streaming ID from chat
					await Chat.update(
						{
							activeStreamingId: undefined,
							lastMessage: finalText.substring(0, 255),
							lastActivity: new Date(),
						},
						{
							where: { id: chatId },
							transaction,
						},
					);

					return messages[0];
				},
			);

			// Remove from cache
			this.activeStreams.delete(messageId);

			// Emit final update via WebSocket
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: MessageStatus.SENT,
				text: finalText,
				uiControls,
				toolResults,
				toolCalls: existingToolCalls,
				toolCallPositions: existingToolCallPositions, // Include position information
			});

			// Send final complete signal after a short delay
			setTimeout(() => {
				websocketService.emitMessageUpdate(chatId, messageId, {
					status: MessageStatus.SENT,
					complete: true,
					toolCallPositions: existingToolCallPositions, // Include position information
				});
			}, 500);

			logger.info(
				`[STREAM] Successfully completed stream for message ${messageId}`,
			);
		} catch (error) {
			logger.error(
				`[STREAM] Error completing stream for message ${messageId}:`,
				error,
			);

			// Handle error gracefully
			await this._handleStreamError(messageId, chatId, error);
		}
	}

	/**
	 * Handle errors in streaming
	 */
	async handleStreamError(
		messageId: string,
		chatId: string,
		error: Error,
	): Promise<void> {
		await this._handleStreamError(messageId, chatId, error);
	}

	/**
	 * Create StreamingOptions object for Claude API with position tracking
	 */
	createStreamingCallbacks(
		messageId: string,
		chatId: string,
	): StreamingOptions {
		return {
			onStart: () => {
				logger.info(`[STREAM] Stream started for message ${messageId}`);
			},

			onChunk: (chunk, fullText, isFollowUp, position) => {
				this.handleTextChunk(
					messageId,
					chatId,
					chunk,
					fullText,
					position,
				);
			},

			onToolCall: (toolCall) => {
				this.handleToolCall(messageId, chatId, toolCall, 'starting');
			},

			onToolCallUpdate: (toolCall) => {
				this.handleToolCall(messageId, chatId, toolCall, 'update');
			},

			onToolCallComplete: (toolCall) => {
				this.handleToolCall(messageId, chatId, toolCall, 'complete');
			},

			onComplete: async (fullMessage) => {
				// Don't complete here - we'll do it after toolResults are received
				logger.info(
					`[STREAM] Received onComplete for message ${messageId}, waiting for tool results`,
				);
			},

			onFollowUpComplete: async (fullMessage) => {
				// If no active stream, don't try to update
				if (!this.activeStreams.has(messageId)) {
					logger.info(
						`[STREAM] No active stream for message ${messageId} in onFollowUpComplete`,
					);
					return;
				}

				const stream = this.activeStreams.get(messageId)!;
				await this.completeStream(
					messageId,
					chatId,
					stream.text,
					[],
					null,
				);
			},

			onError: async (error) => {
				await this._handleStreamError(messageId, chatId, error);
			},
		};
	}

	/**
	 * Private helper to update message content
	 */
	private async _updateMessageContent(
		messageId: string,
		chatId: string,
		text: string,
		sequence: number,
		position?: number,
	): Promise<void> {
		try {
			await Message.update(
				{
					text,
					streamSequence: sequence,
					position, // Store position information if available
				},
				{ where: { id: messageId } },
			);

			logger.debug(
				`[STREAM] Updated content for message ${messageId}, sequence ${sequence}, position ${position || 'N/A'}`,
			);
		} catch (error) {
			logger.error(`[STREAM] Error updating message content:`, error);
		}
	}

	/**
	 * Private helper to update message status
	 */
	private async _updateMessageStatus(
		messageId: string,
		chatId: string,
		status: MessageStatus,
	): Promise<void> {
		try {
			await Message.update({ status }, { where: { id: messageId } });

			websocketService.emitMessageUpdate(chatId, messageId, { status });
			logger.debug(
				`[STREAM] Updated status for message ${messageId} to ${status}`,
			);
		} catch (error) {
			logger.error(`[STREAM] Error updating message status:`, error);
		}
	}

	/**
	 * Private helper to update message with tool call and positions
	 */
	private async _updateMessageWithToolCall(
		messageId: string,
		chatId: string,
		allToolCalls: ClaudeToolCall[],
		toolCallPositions: ToolCallPosition[],
		currentToolCall: ClaudeToolCall,
		status: MessageStatus,
	): Promise<void> {
		try {
			// Tool calls must be persisted immediately
			await Message.update(
				{
					status,
					toolCalls: allToolCalls,
					toolCallPositions, // Store position information
				},
				{ where: { id: messageId } },
			);

			logger.debug(
				`[STREAM] Updated tool calls for message ${messageId}, status ${status}, with ${toolCallPositions.length} positions`,
			);
		} catch (error) {
			logger.error(`[STREAM] Error updating message tool calls:`, error);
		}
	}

	/**
	 * Private helper to handle stream errors
	 */
	private async _handleStreamError(
		messageId: string,
		chatId: string,
		error: any,
	): Promise<void> {
		try {
			logger.error(
				`[STREAM] Error in stream for message ${messageId}:`,
				error,
			);

			// Get existing data if available
			const stream = this.activeStreams.get(messageId);
			const fallbackText =
				stream?.text ||
				'I apologize, an error occurred. Please try again.';

			// Update message with error status
			await Message.update(
				{
					status: MessageStatus.ERROR,
					errorMessage: (error.message || 'Unknown error').substring(0, 255),
					text: fallbackText,
					streamComplete: true,
					processingComplete: true,
				},
				{ where: { id: messageId } },
			);

			// Clear activeStreamingId from chat
			await Chat.update(
				{ activeStreamingId: undefined },
				{ where: { id: chatId } },
			);

			// Emit error via WebSocket
			websocketService.emitMessageUpdate(chatId, messageId, {
				status: MessageStatus.ERROR,
				errorMessage: error.message || 'Unknown error',
				text: fallbackText,
			});

			// Remove from cache
			this.activeStreams.delete(messageId);
		} catch (catchError) {
			logger.error(`[STREAM] Error handling stream error:`, catchError);
		}
	}

	/**
	 * Helper to extract tool action
	 */
	private _getToolAction(toolCall: ClaudeToolCall): string {
		if (!toolCall?.input) return '';
		return (
			(toolCall.input.action as string) ||
			Object.keys(toolCall.input)[0] ||
			''
		);
	}
}

export default new StreamingService();
