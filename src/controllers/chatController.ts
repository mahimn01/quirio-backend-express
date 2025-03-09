// controllers/chatController.ts
import { Request, Response } from 'express';
import { Chat } from '../models/chat.model';
import { Message, MessageStatus } from '../models/message.model';
import { Op } from 'sequelize';
import { generateAIResponseForChat } from '../services/ai/assistantService';
import {
	MessageAttachment,
	StreamingOptions,
	ClaudeToolCall,
} from '../services/ai/types';
import { processAIMessage } from '../utils/aiMessageProcessor';
import threadManager from '../services/ai/threadManagerService';
import logger from '../lib/logger';
import websocketService from '../services/websocketService';
import { AuthenticatedRequest } from '../middleware/auth';

/**
 * Create a new message in the database for real-time streaming
 */
async function createStreamingMessage(
	chatId: string,
	isBot: boolean,
): Promise<Message> {
	logger.info(
		`[FROM CHAT CONTROLLER] Creating new ${isBot ? 'bot' : 'user'} streaming message for chat ${chatId}`,
	);
	try {
		logger.info(
			`[FROM CHAT CONTROLLER] Setting initial message state: isBot=${isBot}, status=${isBot ? MessageStatus.STREAMING : MessageStatus.CREATING}`,
		);

		const initialMessage = await Message.create({
			chatId,
			text: '',
			isBot,
			status: isBot ? MessageStatus.STREAMING : MessageStatus.CREATING,
			streamSequence: 0,
			streamComplete: false,
			processingComplete: !isBot, // User messages are immediately processing-complete
		});

		logger.info(
			`[FROM CHAT CONTROLLER] Successfully created message ${initialMessage.id} in database`,
		);

		// If this is a bot message, update the chat's activeStreamingId
		if (isBot) {
			logger.info(
				`[FROM CHAT CONTROLLER] Updating chat ${chatId} with activeStreamingId=${initialMessage.id}`,
			);
			await Chat.update(
				{
					activeStreamingId: initialMessage.id,
					lastActivity: new Date(),
				},
				{ where: { id: chatId } },
			);
			logger.info(
				`[FROM CHAT CONTROLLER] Chat ${chatId} updated with new streaming message`,
			);
		} else {
			logger.info(
				`[FROM CHAT CONTROLLER] User message doesn't require chat.activeStreamingId update`,
			);
		}

		logger.info(
			`[FROM CHAT CONTROLLER] Successfully created streaming message ${initialMessage.id} for chat ${chatId}`,
		);
		return initialMessage;
	} catch (error) {
		logger.error(
			`[FROM CHAT CONTROLLER] Error creating streaming message for chat ${chatId}:`,
			error,
		);
		throw error;
	}
}

/**
 * Update a streaming message with a new chunk of text
 */
/**
 * Update a streaming message with a new chunk of text
 * Enhanced to support follow-up mode with precise chunk calculation
 */
async function updateStreamingMessage(
	message: Message,
	newText: string,
	sequence: number,
	isFollowUp: boolean = false,
	preservedTextLength: number = 0,
	currentFollowUpLength: number = 0,
): Promise<Message> {
	logger.info(
		`[FROM CHAT CONTROLLER] Updating streaming message ${message.id} (sequence ${sequence}) for chat ${message.chatId}`,
	);
	logger.info(
		`[FROM CHAT CONTROLLER] Current text length: ${message.text?.length || 0}, New text length: ${newText.length}`,
	);

	try {
		let chunk = '';

		if (isFollowUp) {
			// Enhanced follow-up mode handling with precise chunk calculation

			// Log detailed state information for debugging
			logger.info(
				`[FROM CHAT CONTROLLER] Follow-up mode details: DB text=${message.text?.length || 0} chars, ` +
					`New combined text=${newText.length} chars, ` +
					`Preserved text=${preservedTextLength} chars, ` +
					`Current follow-up portion=${currentFollowUpLength} chars`,
			);

			// In follow-up mode, we already know exactly what the new chunk is
			// It's the difference between the new combined text length and what's in the database
			const existingDBLength = message.text?.length || 0;
			chunk = newText.substring(existingDBLength);

			logger.info(
				`[FROM CHAT CONTROLLER] Follow-up chunk calculation: new text length ${newText.length} - ` +
					`DB text length ${existingDBLength} = chunk size ${chunk.length}`,
			);
		} else {
			// In normal mode, calculate the chunk as the difference from previous text
			const previousText = message.text || '';
			chunk = newText.substring(previousText.length);
		}

		logger.info(
			`[FROM CHAT CONTROLLER] Calculated chunk size: ${chunk.length} characters (prev:${message.text?.length || 0} → new:${newText.length})`,
		);
		logger.info(
			`[FROM CHAT CONTROLLER] Chunk preview: "${chunk.substring(0, 50)}${chunk.length > 50 ? '...' : ''}"`,
		);

		// Update the message with the full text content
		message.text = newText;
		message.streamSequence = sequence;

		logger.info(
			`[FROM CHAT CONTROLLER] Saving updated message with sequence ${sequence}`,
		);
		await message.save();
		logger.info(
			`[FROM CHAT CONTROLLER] Database update successful for message ${message.id}`,
		);

		// ALWAYS emit the update via WebSocket with the proper chunk
		// Note: In follow-up mode, the chunk was already emitted in onChunk,
		// but we re-emit here to ensure consistency
		logger.info(
			`[FROM CHAT CONTROLLER] Emitting stream chunk via WebSocket for message ${message.id}, sequence ${sequence}`,
		);
		if (chunk.length > 0) {
			websocketService.emitStreamChunk(
				message.chatId,
				message.id,
				chunk, // Just the new part
				newText, // The full text
				sequence,
			);
		} else {
			logger.info(
				`[FROM CHAT CONTROLLER] Empty chunk detected, skipping WebSocket emission`,
			);
		}
		logger.info(
			`[FROM CHAT CONTROLLER] WebSocket chunk emission completed for message ${message.id}`,
		);

		return message;
	} catch (error) {
		logger.error(
			`[FROM CHAT CONTROLLER] Error updating streaming message ${message.id}:`,
			error,
		);
		throw error;
	}
}

/**
 * Complete a streaming message, updating final state and content
 */
async function completeStreamingMessage(
	message: Message,
	finalText: string,
	uiControls: any = null,
	toolResults: any[] = [],
	status: MessageStatus = MessageStatus.SENT,
): Promise<Message> {
	logger.info(
		`[FROM CHAT CONTROLLER] Completing streaming message ${message.id} for chat ${message.chatId} with status ${status}`,
	);
	logger.info(
		`[FROM CHAT CONTROLLER] Final text length: ${finalText.length}, Has UI controls: ${!!uiControls}, Tool results count: ${toolResults.length}`,
	);

	try {
		// First, emit a 'finishing' status if coming from streaming
		if (
			message.status === MessageStatus.STREAMING ||
			message.status === MessageStatus.TOOL_COMPLETE
		) {
			logger.info(
				`[FROM CHAT CONTROLLER] Transitioning from ${message.status} to ${MessageStatus.FINISHING} state`,
			);

			// Emit intermediate finishing status
			logger.info(
				`[FROM CHAT CONTROLLER] Emitting intermediate FINISHING status for message ${message.id}`,
			);
			websocketService.emitMessageUpdate(message.chatId, message.id, {
				status: MessageStatus.FINISHING,
				text: finalText,
			});

			// Small delay to allow UI to show finishing state
			logger.info(
				`[FROM CHAT CONTROLLER] Adding 300ms delay for UI transition to FINISHING state`,
			);
			await new Promise((resolve) => setTimeout(resolve, 300));
			logger.info(
				`[FROM CHAT CONTROLLER] Delay completed, proceeding with final updates`,
			);
		} else {
			logger.info(
				`[FROM CHAT CONTROLLER] Skipping FINISHING state transition (current status: ${message.status})`,
			);
		}

		// Now update the message with final content and status
		logger.info(
			`[FROM CHAT CONTROLLER] Updating message with final state: status=${status}, streamComplete=true`,
		);
		message.text = finalText;
		message.status = status;
		message.streamComplete = true;
		message.processingComplete = true;

		// PRESERVE UI CONTROLS FROM TOOL CALLS if not explicitly provided
		if (!uiControls && message.toolCalls && message.toolCalls.length > 0) {
			logger.info(
				`[FROM CHAT CONTROLLER] No explicit UI controls provided, checking tool calls for UI controls`,
			);
			const uiControlToolCall = message.toolCalls.find(
				(tc) =>
					tc.name === 'generate_ui_controls' ||
					tc.name === 'ui_control',
			);

			if (
				uiControlToolCall &&
				uiControlToolCall.input &&
				uiControlToolCall.input.commands
			) {
				logger.info(
					`[FROM CHAT CONTROLLER] Found UI control tool call: ${uiControlToolCall.name}`,
				);
				uiControls = {
					commands: uiControlToolCall.input.commands,
				};
				logger.info(
					`[FROM CHAT CONTROLLER] Extracted ${uiControls.commands.length} UI commands from tool call`,
				);
			} else {
				logger.info(
					`[FROM CHAT CONTROLLER] No UI control tool calls found in message toolCalls`,
				);
			}
		}

		if (uiControls) {
			logger.info(
				`[FROM CHAT CONTROLLER] Setting UI controls with ${uiControls.commands?.length || 0} commands`,
			);
			message.uiControls = uiControls;
		}

		if (toolResults && toolResults.length > 0) {
			logger.info(
				`[FROM CHAT CONTROLLER] Attaching ${toolResults.length} tool results to message`,
			);
			message.toolResults = toolResults;
		}

		// ✅ CRITICAL FIX: Explicitly set toolCalls to force Sequelize to include it in the update
		// This ensures toolCalls are preserved in the database
		const existingToolCalls = message.toolCalls || [];
		logger.info(
			`[FROM CHAT CONTROLLER] Explicitly preserving ${existingToolCalls.length} tool calls in database update`,
		);

		// Instead of using message.save(), use update to ensure all fields are included
		await Message.update(
			{
				text: finalText,
				status: status,
				streamComplete: true,
				processingComplete: true,
				uiControls: message.uiControls,
				toolResults: message.toolResults || [],
				toolCalls: existingToolCalls, // Explicitly include toolCalls
			},
			{
				where: { id: message.id },
				returning: true,
			},
		);

		logger.info(
			`[FROM CHAT CONTROLLER] Message ${message.id} successfully saved with all fields including toolCalls`,
		);

		// Clear the activeStreamingId from the chat
		logger.info(
			`[FROM CHAT CONTROLLER] Updating chat ${message.chatId} - clearing activeStreamingId and setting lastMessage`,
		);
		await Chat.update(
			{
				activeStreamingId: null,
				lastMessage: finalText.substring(0, 255),
				lastActivity: new Date(),
			},
			{ where: { id: message.chatId } },
		);
		logger.info(`[FROM CHAT CONTROLLER] Chat record updated successfully`);

		// First emit the normal update
		logger.info(
			`[FROM CHAT CONTROLLER] Emitting primary message update via WebSocket`,
		);
		websocketService.emitMessageUpdate(message.chatId, message.id, {
			status,
			text: finalText,
			uiControls,
			toolResults,
			toolCalls: existingToolCalls, // Include tool calls in the update
		});
		logger.info(`[FROM CHAT CONTROLLER] Primary WebSocket update sent`);

		// Then after a small delay, emit the completion with explicit complete flag
		logger.info(
			`[FROM CHAT CONTROLLER] Scheduling follow-up completion message with 500ms delay`,
		);
		setTimeout(() => {
			logger.info(
				`[FROM CHAT CONTROLLER] Sending follow-up complete flag for message ${message.id}`,
			);
			websocketService.emitMessageUpdate(message.chatId, message.id, {
				status,
				complete: true, // <-- Very important flag
			});
			logger.info(
				`[FROM CHAT CONTROLLER] Follow-up completion message sent successfully`,
			);
		}, 500);

		// Log completion for debugging
		logger.info(
			`[FROM CHAT CONTROLLER] Message ${message.id} completed with status ${status}`,
		);

		// Refresh the message from the database to ensure all fields are updated
		const refreshedMessage = await Message.findByPk(message.id);
		return refreshedMessage || message;
	} catch (error) {
		logger.error(
			`[FROM CHAT CONTROLLER] Error completing streaming message ${message.id}:`,
			error,
		);
		throw error;
	}
}

/**
 * Handle error for a message, updating its state appropriately
 */
async function handleMessageError(
	message: Message,
	error: Error,
): Promise<Message> {
	try {
		message.status = MessageStatus.ERROR;
		message.errorMessage = error.message;
		await message.save();

		// Clear the activeStreamingId from the chat
		await Chat.update(
			{ activeStreamingId: null },
			{ where: { id: message.chatId } },
		);

		// Emit the error via WebSocket
		websocketService.emitMessageUpdate(message.chatId, message.id, {
			status: MessageStatus.ERROR,
			errorMessage: error.message,
		});

		logger.error(`Message error for ${message.id}:`, error);
		return message;
	} catch (catchError) {
		logger.error('Error handling message error:', catchError);
		throw catchError;
	}
}

/**
 * Handle tool calls during streaming
 */
async function updateMessageWithToolCall(
	message: Message,
	toolCall: ClaudeToolCall,
	status: 'starting' | 'update' | 'complete',
): Promise<Message> {
	try {
		// Initialize toolCalls array if it doesn't exist
		if (!message.toolCalls) {
			message.toolCalls = [];
		}

		// Find existing tool call or add new one
		const existingToolCallIndex = message.toolCalls.findIndex(
			(tc: any) => tc.id === toolCall.id,
		);

		if (existingToolCallIndex >= 0) {
			// Update existing tool call
			message.toolCalls[existingToolCallIndex] = {
				...message.toolCalls[existingToolCallIndex],
				...toolCall,
				status: status === 'complete' ? 'complete' : 'processing',
			};
		} else {
			// Add new tool call
			message.toolCalls.push({
				...toolCall,
				status: status === 'complete' ? 'complete' : 'processing',
			});
		}

		// If entering tool processing, update message status
		if (status === 'starting') {
			message.status = MessageStatus.PROCESSING;
		}

		await message.save();

		// Emit tool call update via WebSocket
		websocketService.emitToolCallUpdate(message.chatId, message.id, {
			toolCall,
			status,
			toolCalls: message.toolCalls,
		});

		return message;
	} catch (error) {
		logger.error('Error updating message with tool call:', error);
		throw error;
	}
}

/**
 * Handle the real-time streaming response from Claude
 */
async function handleStreamingResponse(
	req: AuthenticatedRequest,
	res: Response,
	chatId: string,
	text: string,
	attachments: MessageAttachment[],
	userMessage: Message,
): Promise<void> {
	// Step 1: Create the bot message record for streaming
	let botMessage: Message;
	try {
		botMessage = await createStreamingMessage(chatId, true);
		logger.info(
			`Created streaming bot message ${botMessage.id} for chat ${chatId}`,
		);
	} catch (error) {
		logger.error('Failed to create bot message:', error);
		res.status(500).json({
			error: 'Failed to create message for streaming',
		});
		return;
	}

	// Prepare variables to track streaming state
	let sequence = 0;
	let currentText = '';
	let hasToolCalls = false;
	let toolResults: any[] = [];
	let uiControls: any = null;
	let isInFollowUpMode = false;
	let preservedInitialText = '';
	let currentFollowUpText = ''; // New: Tracks only the follow-up portion of text

	// Create streaming callbacks
	// Prepare streaming callbacks with enhanced states
	const streamingCallbacks: StreamingOptions = {
		onStart: () => {
			logger.info(`Streaming started for message ${botMessage.id}`);

			// Start in "thinking" state before any content arrives
			botMessage.status = MessageStatus.THINKING;
			botMessage
				.save()
				.catch((err) =>
					logger.error('Error saving thinking state:', err),
				);

			websocketService.emitMessageUpdate(chatId, botMessage.id, {
				status: MessageStatus.THINKING,
				text: '',
				sequence: 0,
			});
		},

		onChunk: async (chunk, fullText) => {
			try {
				sequence++;

				if (isInFollowUpMode) {
					// For follow-up mode, we need to be very careful about what we append

					// Calculate just the new content from this chunk
					// Since the fullText parameter contains ONLY the follow-up content (not including initial text),
					// we need to calculate what's new since our last update to currentFollowUpText
					const newContent = fullText.substring(
						currentFollowUpText.length,
					);

					// Update our tracking of follow-up content
					currentFollowUpText = fullText;

					// Now combine with the preserved initial text
					const combinedText =
						preservedInitialText + currentFollowUpText;
					currentText = combinedText;

					logger.info(
						`Processing follow-up chunk #${sequence}: Preserved ${preservedInitialText.length} chars + follow-up text ${currentFollowUpText.length} chars + new content ${newContent.length} chars`,
					);

					// The chunk for WebSocket is just the new content
					if (newContent.length > 0) {
						// Emit the chunk immediately for responsiveness - only send what's new
						websocketService.emitStreamChunk(
							chatId,
							botMessage.id,
							newContent, // Just the truly new content
							combinedText, // The full combined text
							sequence,
						);

						// Update database periodically to reduce load
						if (sequence % 5 === 0 || sequence <= 2) {
							await updateStreamingMessage(
								botMessage,
								combinedText,
								sequence,
								isInFollowUpMode,
								preservedInitialText.length,
								currentFollowUpText.length,
							);
						}
					}
				} else {
					// Original behavior for initial response
					currentText = fullText;

					// Transition from thinking to streaming on first chunk
					if (
						sequence === 1 &&
						botMessage.status === MessageStatus.THINKING
					) {
						botMessage.status = MessageStatus.STREAMING;
						await botMessage.save();

						websocketService.emitMessageUpdate(
							chatId,
							botMessage.id,
							{
								status: MessageStatus.STREAMING,
								text: fullText,
								sequence,
							},
						);
					}

					// Always emit via WebSocket first for real-time updates
					const previousText = botMessage.text || '';
					const newChunk = fullText.substring(previousText.length);

					// Emit immediately for responsiveness
					websocketService.emitStreamChunk(
						chatId,
						botMessage.id,
						newChunk,
						fullText,
						sequence,
					);

					// Then update database periodically to reduce load
					if (sequence % 5 === 0 || sequence <= 2) {
						await updateStreamingMessage(
							botMessage,
							fullText,
							sequence,
						);
					}
				}
			} catch (error) {
				logger.error(
					`Error handling chunk for message ${botMessage.id}:`,
					error,
				);
			}
		},
		onToolCall: async (toolCall) => {
			try {
				hasToolCalls = true;

				// First transition to tool_starting state
				botMessage.status = MessageStatus.TOOL_STARTING;
				await botMessage.save();

				// Emit the status update with tool context
				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.TOOL_STARTING,
					toolName: toolCall.name,
					toolDescription: websocketService.getToolDescription(
						toolCall.name,
						toolCall.input,
					),
				});

				// Then update with the actual tool call info
				await updateMessageWithToolCall(
					botMessage,
					toolCall,
					'starting',
				);
			} catch (error) {
				logger.error(
					`Error handling tool call start for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onToolCallUpdate: async (toolCall) => {
			try {
				// Transition to tool_running state if not already
				if (botMessage.status !== MessageStatus.TOOL_RUNNING) {
					botMessage.status = MessageStatus.TOOL_RUNNING;
					await botMessage.save();

					// Emit the status update with context
					websocketService.emitMessageUpdate(chatId, botMessage.id, {
						status: MessageStatus.TOOL_RUNNING,
						toolName: toolCall.name,
						toolAction: getToolAction(toolCall),
					});
				}

				await updateMessageWithToolCall(botMessage, toolCall, 'update');
			} catch (error) {
				logger.error(
					`Error handling tool call update for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onToolCallComplete: async (toolCall) => {
			try {
				// Update to tool_complete state
				botMessage.status = MessageStatus.TOOL_COMPLETE;
				await botMessage.save();

				// Emit the complete status with context
				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.TOOL_COMPLETE,
					toolName: toolCall.name,
				});

				await updateMessageWithToolCall(
					botMessage,
					toolCall,
					'complete',
				);
			} catch (error) {
				logger.error(
					`Error handling tool call complete for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onComplete: async (fullMessage) => {
			try {
				// Signal finishing state before final completion
				botMessage.status = MessageStatus.FINISHING;
				await botMessage.save();

				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.FINISHING,
				});

				// Add a short delay to show the finishing state
				await new Promise((resolve) => setTimeout(resolve, 500));

				if (!hasToolCalls) {
					// If no tool calls, complete the message
					const processedMessage = processAIMessage(currentText);
					await completeStreamingMessage(
						botMessage,
						processedMessage.text,
						processedMessage.uiControls,
					);

					// Update the chat with the new message count
					await Chat.increment('messageCount', {
						by: 2,
						where: { id: chatId },
					});
				}
				// If has tool calls, we'll continue processing
			} catch (error) {
				logger.error(
					`Error handling completion for message ${botMessage.id}:`,
					error,
				);
				await handleMessageError(
					botMessage,
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		},

		// Modified onFollowUpStart callback in handleStreamingResponse function

		// Replace the existing onFollowUpStart implementation with this enhanced version
		onFollowUpStart: async () => {
			try {
				// Store the existing text that we want to preserve
				preservedInitialText = currentText;
				isInFollowUpMode = true;
				currentFollowUpText = ''; // Initialize follow-up text as empty

				logger.info(
					`Follow-up response starting for message ${botMessage.id}, preserving ${preservedInitialText.length} characters of existing content`,
				);

				// Update status without changing the text content
				botMessage.status = MessageStatus.STREAMING;
				await botMessage.save();

				// Emit status update with existing text preserved
				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.STREAMING,
					// Keep current text - don't clear it
					text: preservedInitialText,
					sequence: sequence,
				});
			} catch (error) {
				logger.error(
					`Error handling follow-up start for message ${botMessage.id}:`,
					error,
				);
			}
		},

		onFollowUpComplete: async (fullMessage) => {
			try {
				// Signal finishing before final completion
				botMessage.status = MessageStatus.FINISHING;
				await botMessage.save();

				websocketService.emitMessageUpdate(chatId, botMessage.id, {
					status: MessageStatus.FINISHING,
				});

				// Short delay to show finishing state
				await new Promise((resolve) => setTimeout(resolve, 500));

				// Process the final message after tool calls
				const processedMessage = processAIMessage(currentText);

				await completeStreamingMessage(
					botMessage,
					processedMessage.text,
					processedMessage.uiControls,
					toolResults,
				);

				// Update the chat with the new message count
				await Chat.increment('messageCount', {
					by: 2,
					where: { id: chatId },
				});
			} catch (error) {
				logger.error(
					`Error handling follow-up completion for message ${botMessage.id}:`,
					error,
				);
				await handleMessageError(
					botMessage,
					error instanceof Error ? error : new Error(String(error)),
				);
			}
		},

		onError: async (error) => {
			// Error handling remains similar
			try {
				logger.error(
					`Streaming error for message ${botMessage.id}:`,
					error,
				);

				// For connection errors, we may have partial content
				const fallbackText =
					currentText ||
					'I apologize, an error occurred. Please try again.';

				await completeStreamingMessage(
					botMessage,
					fallbackText,
					null,
					[],
					MessageStatus.ERROR,
				);

				// Update the chat with the new message count despite the error
				await Chat.increment('messageCount', {
					by: 2,
					where: { id: chatId },
				});
			} catch (catchError) {
				logger.error(
					`Error handling streaming error for message ${botMessage.id}:`,
					catchError,
				);
			}
		},
	};

	// Helper function to extract the tool action
	function getToolAction(toolCall: any): string {
		if (!toolCall || !toolCall.input) return '';

		return toolCall.input.action || Object.keys(toolCall.input)[0] || '';
	}

	try {
		// Start the AI response generation with streaming
		res.json({
			chatId: chatId,
			userMessage: userMessage.toJSON(),
			botMessage: botMessage.toJSON(),
			streaming: true,
		});

		// Send the response immediately, then continue processing
		await generateAIResponseForChat(
			chatId,
			text,
			attachments,
			streamingCallbacks,
		);
	} catch (error) {
		logger.error('Error in handleStreamingResponse:', error);

		// Try to handle errors gracefully
		try {
			await handleMessageError(
				botMessage,
				error instanceof Error
					? error
					: new Error('Unknown streaming error'),
			);
		} catch (catchError) {
			logger.error('Failed to handle message error:', catchError);
		}
	}
}

const chatController = {
	// Create a new chat
	createChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const {
				title,
				initialMessage,
				initialAttachments,
				clientId,
				settings,
			} = req.body;
			const userId = req.user.userId;

			if (!title) {
				res.status(400).json({ error: 'Title is required' });
				return;
			}

			// Create the chat
			const chat = await Chat.create({
				title,
				userId,
				lastMessage: initialMessage?.substring(0, 255) || '',
				messageCount: 0,
				settings: settings || {
					tools: { enabled: true, selectedTools: [] },
					clientContext: {
						enabled: !!clientId,
						clientId,
						contextType: 'general',
					},
				},
				clientId: clientId || null,
				status: 'active',
				lastActivity: new Date(),
			});

			// Create thread in the assistant service
			await threadManager.createThread(chat.id);

			// If initial message provided, process it
			if (initialMessage) {
				// Create user message
				const userMessage = await createStreamingMessage(
					chat.id,
					false,
				);
				userMessage.text = initialMessage;
				userMessage.status = MessageStatus.SENT;
				userMessage.attachments = initialAttachments || [];
				await userMessage.save();

				// Handle streaming response
				await handleStreamingResponse(
					req,
					res,
					chat.id,
					initialMessage,
					initialAttachments || [],
					userMessage,
				);
			} else {
				res.status(201).json({ chatId: chat.id });
			}
		} catch (error) {
			logger.error('Error creating chat:', error);
			res.status(500).json({ error: 'Failed to create chat' });
		}
	},

	// Get all chats for a user
	getChats: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const userId = req.user.userId;
			const chats = await Chat.findAll({
				where: { userId },
				order: [['lastActivity', 'DESC']],
			});
			res.json(chats);
		} catch (error) {
			logger.error('Error fetching chats:', error);
			res.status(500).json({ error: 'Failed to fetch chats' });
		}
	},

	// Get a single chat by ID
	getChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({
				where: { id: chatId, userId },
				include: [
					{
						model: Message,
						as: 'messages',
						limit: 1,
						order: [['createdAt', 'DESC']],
					},
				],
			});

			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			res.json(chat);
		} catch (error) {
			logger.error('Error fetching chat:', error);
			res.status(500).json({ error: 'Failed to fetch chat' });
		}
	},

	// Update a chat
	updateChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { title, settings } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			if (title) chat.title = title;
			if (settings) chat.settings = { ...chat.settings, ...settings };
			chat.lastActivity = new Date();

			await chat.save();

			res.json(chat);
		} catch (error) {
			logger.error('Error updating chat:', error);
			res.status(500).json({ error: 'Failed to update chat' });
		}
	},

	// Update chat client association
	updateChatClient: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { clientId } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			const isClientChanging = chat.clientId !== clientId;
			chat.clientId = clientId || null;
			chat.settings = {
				...chat.settings,
				clientContext: clientId
					? { enabled: true, clientId, contextType: 'general' }
					: { enabled: false, contextType: 'general' },
			};
			chat.lastActivity = new Date();

			await chat.save();

			if (isClientChanging) {
				await threadManager.updateClientContextInThread(chatId);
			}

			res.json(chat);

			// Emit update via WebSocket
			websocketService.emitToChat(chatId, 'chat:updated', {
				chat: chat.toJSON(),
				changes: { clientId },
			});
		} catch (error) {
			logger.error('Error updating chat client:', error);
			res.status(500).json({ error: 'Failed to update chat client' });
		}
	},

	// Delete a chat
	deleteChat: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Delete associated thread in assistant service
			if (chat.claudeThreadId) {
				try {
					await threadManager.deleteThread(chat.claudeThreadId);
				} catch (threadError) {
					logger.error('Error deleting thread:', threadError);
				}
			}

			await chat.destroy();

			res.json({ message: 'Chat deleted successfully' });

			// Notify clients about deletion
			websocketService.emitToUser(userId, 'chat:deleted', { chatId });
		} catch (error) {
			logger.error('Error deleting chat:', error);
			res.status(500).json({ error: 'Failed to delete chat' });
		}
	},

	// Add a message to a chat
	addMessage: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { text, attachments = [] } = req.body;
			const userId = req.user.userId;

			if (!text || typeof text !== 'string') {
				res.status(400).json({ error: 'Message text is required' });
				return;
			}

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Check if there's already an active streaming
			if (chat.activeStreamingId) {
				const activeMessage = await Message.findByPk(
					chat.activeStreamingId,
				);
				if (
					activeMessage &&
					activeMessage.status === MessageStatus.STREAMING
				) {
					res.status(409).json({
						error: 'Another message is currently streaming',
						activeMessageId: chat.activeStreamingId,
					});
					return;
				}
			}

			// Create user message
			const userMessage = await createStreamingMessage(chat.id, false);
			userMessage.text = text;
			userMessage.status = MessageStatus.SENT;
			userMessage.attachments = attachments;
			await userMessage.save();

			// Handle streaming response
			await handleStreamingResponse(
				req,
				res,
				chatId,
				text,
				attachments,
				userMessage,
			);
		} catch (error) {
			logger.error('Error adding message:', error);
			res.status(500).json({ error: 'Failed to add message' });
		}
	},

	// Get messages for a chat
	getMessages: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;
			const { limit = 50, before } = req.query;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Build query conditions
			const queryOptions: any = {
				where: { chatId },
				order: [['createdAt', 'DESC']],
				limit: Number(limit),
			};

			// Add pagination if 'before' parameter is provided
			if (before) {
				queryOptions.where.createdAt = {
					[Op.lt]: new Date(String(before)),
				};
			}

			const messages = await Message.findAll(queryOptions);

			// Process messages to extract UI controls
			const processedMessages = messages.map((message) => {
				const messageJson = message.toJSON();

				// Extract UI controls if present in the JSON structure
				if (message.isBot && message.uiControls) {
					return {
						...messageJson,
						uiControls: message.uiControls,
					};
				}
				return messageJson;
			});

			res.json(processedMessages.reverse()); // Return in chronological order
		} catch (error) {
			logger.error('Error fetching messages:', error);
			res.status(500).json({ error: 'Failed to fetch messages' });
		}
	},

	// Search chats
	searchChats: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { query } = req.query;
			const userId = req.user.userId;

			if (!query || typeof query !== 'string') {
				res.status(400).json({ error: 'Search query is required' });
				return;
			}

			const chats = await Chat.findAll({
				where: {
					userId,
					[Op.or]: [
						{ title: { [Op.iLike]: `%${query}%` } },
						{ lastMessage: { [Op.iLike]: `%${query}%` } },
					],
				},
				order: [['lastActivity', 'DESC']],
			});

			res.json(chats);
		} catch (error) {
			logger.error('Error searching chats:', error);
			res.status(500).json({ error: 'Failed to search chats' });
		}
	},

	// Sync chat thread with assistant service
	syncChatThread: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			const threadId =
				await threadManager.syncThreadWithChatHistory(chatId);
			res.json({ message: 'Chat thread synchronized', threadId });
		} catch (error) {
			logger.error('Error syncing chat thread:', error);
			res.status(500).json({ error: 'Failed to sync chat thread' });
		}
	},

	// Update chat settings
	updateChatSettings: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { settings } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			chat.settings = { ...chat.settings, ...settings };
			chat.lastActivity = new Date();
			await chat.save();

			res.json(chat);

			// Emit update via WebSocket
			websocketService.emitToChat(chatId, 'chat:settings_updated', {
				chat: chat.toJSON(),
				changes: { settings },
			});
		} catch (error) {
			logger.error('Error updating chat settings:', error);
			res.status(500).json({ error: 'Failed to update chat settings' });
		}
	},

	// Update chat tools
	updateChatTools: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const { tools } = req.body;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			// Update tools in settings
			chat.settings = {
				...chat.settings,
				tools: {
					...chat.settings.tools,
					...tools,
					enabled: true,
				},
			};

			chat.lastActivity = new Date();
			await chat.save();

			res.json(chat);

			// Emit update via WebSocket
			websocketService.emitToChat(chatId, 'chat:tools_updated', {
				chat: chat.toJSON(),
				changes: { tools },
			});
		} catch (error) {
			logger.error('Error updating chat tools:', error);
			res.status(500).json({ error: 'Failed to update chat tools' });
		}
	},

	// Refresh client context in thread
	refreshClientContext: async (
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> => {
		try {
			const { chatId } = req.params;
			const userId = req.user.userId;

			const chat = await Chat.findOne({ where: { id: chatId, userId } });
			if (!chat) {
				res.status(404).json({ error: 'Chat not found' });
				return;
			}

			if (!chat.clientId) {
				res.status(400).json({
					error: 'No client associated with chat',
				});
				return;
			}

			await threadManager.updateClientContextInThread(chatId);

			res.json({
				message: 'Client context refreshed',
				chatId,
				clientId: chat.clientId,
			});
		} catch (error) {
			logger.error('Error refreshing client context:', error);
			res.status(500).json({ error: 'Failed to refresh client context' });
		}
	},
};

export default chatController;
