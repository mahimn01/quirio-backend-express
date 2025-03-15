/**
 * @file AssistantService.ts
 * Beautifully architected implementation for AI assistant capabilities
 *
 * This service orchestrates Claude's capabilities to deliver
 * a sophisticated AI assistant experience with tools, threading,
 * and context management.
 */

import logger from '../../lib/logger';
import threadManager from './threadManagerService';
import {
	classifyIntent,
	IntentClassification,
} from './intentClassificationService';
import { createExpertPrompt } from './expertPromptService';
import clientContextService from '../client/clientContextService';
import { claudeService } from './claudeService';

import {
	formatUserMessage,
	formatMessageWithContentBlocks,
} from './formatters/messageFormatter';
import {
	processAIResponse,
	extractTextContent,
} from './formatters/responseFormatter';
import { getAllTools } from './tools/definitions';
import handleToolCalls from './tools/handlers';
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler';

// Import types from types.ts
import {
	MessageAttachment,
	AIResponse,
	ThreadResponse,
	ChatCompletionMessageParam,
	StreamingOptions,
	ClaudeToolCall,
} from './types';

/**
 * Safely stringify objects for logging with size limits
 */
function safeJsonStringify(obj: any, maxLength = 2000): string {
	try {
		const stringified = JSON.stringify(obj, null, 2);
		if (stringified.length <= maxLength) {
			return stringified;
		}
		// Truncate and indicate truncation
		return (
			stringified.substring(0, maxLength) +
			`... [truncated, total length: ${stringified.length}]`
		);
	} catch (error) {
		return `[Error stringifying object: ${error}]`;
	}
}

/**
 * Log deep inspection of tool calls for debugging
 */
function logToolCallDetails(
	toolCalls: ClaudeToolCall[],
	prefix = 'TOOL CALL',
): void {
	if (!toolCalls || toolCalls.length === 0) {
		logger.info(`${prefix}: No tool calls found`);
		return;
	}

	logger.info(`${prefix}: Found ${toolCalls.length} tool calls`);

	toolCalls.forEach((toolCall, index) => {
		logger.info(
			`${prefix} #${index + 1}/${toolCalls.length}: ${toolCall.name} (ID: ${toolCall.id})`,
		);

		// Log tool call input with detailed inspection
		try {
			logger.info(
				`${prefix} #${index + 1} COMPLETE INPUT: ${safeJsonStringify(toolCall.input)}`,
			);

			// Log keys and value types for additional debugging
			const inputKeys = Object.keys(toolCall.input || {});
			if (inputKeys.length > 0) {
				const keyValueInfo = inputKeys.map((key) => {
					const value = (toolCall.input as any)[key];
					const valueType = typeof value;
					const valuePreview =
						value === null
							? 'null'
							: valueType === 'object'
								? Array.isArray(value)
									? `array[${value.length}]`
									: `object{${Object.keys(value).join(',')}}`
								: String(value).substring(0, 50);

					return `${key}: (${valueType}) ${valuePreview}${valueType === 'string' && String(value).length > 50 ? '...' : ''}`;
				});

				logger.info(
					`${prefix} #${index + 1} INPUT DETAILS:\n  - ${keyValueInfo.join('\n  - ')}`,
				);
			} else {
				logger.warn(`${prefix} #${index + 1} has empty input object`);
			}
		} catch (error) {
			logger.error(`Error inspecting tool call #${index + 1}:`, error);
		}

		// Log status info
		logger.info(
			`${prefix} #${index + 1} status: ${toolCall.status || 'unknown'}`,
		);
	});
}

/**
 * Process tool calls from Claude and execute them
 * Core integration point for tool-based manipulation
 *
 * @param toolCalls - Array of tool calls to process
 * @param attachments - Message attachments for context
 * @param text - Original user text for context
 * @param streamingCallbacks - Callbacks for streaming updates
 * @returns Object with processed tool results and UI control commands
 */
async function processToolResults(
	toolCalls: ClaudeToolCall[],
	attachments: MessageAttachment[] = [],
	text: string,
	streamingCallbacks: StreamingOptions = {},
): Promise<{ toolResults: any[]; uiControlCommands: any[] | null }> {
	const functionStartTime = Date.now();

	try {
		logger.info(
			`Processing ${toolCalls.length} tool calls - Start time: ${new Date().toISOString()}`,
		);

		// Super detailed logging of tool calls!
		logger.info(`========== DETAILED TOOL CALLS INSPECTION ==========`);
		logToolCallDetails(toolCalls, 'CLAUDE TOOL CALL');
		logger.info(`====================================================`);

		// Log all arguments that are passed to this function
		logger.info('Tool calls processing arguments:', {
			toolCallsCount: toolCalls.length,
			toolCalls: toolCalls.map((tc) => ({
				id: tc.id,
				name: tc.name,
				inputKeyCount: Object.keys(tc.input || {}).length,
				inputKeys: Object.keys(tc.input || {}),
				status: tc.status,
			})),
			hasAttachments: attachments.length > 0,
			attachmentsCount: attachments.length,
			attachmentTypes: attachments.map((a) => a.type),
			textLength: text ? text.length : 0,
			textPreview: text
				? `${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`
				: '',
			hasStreamingCallbacks: Object.keys(streamingCallbacks).length > 0,
			streamingCallbackTypes: Object.keys(streamingCallbacks),
		});

		// Log each tool call's input in full detail
		toolCalls.forEach((tc, idx) => {
			logger.info(`Tool call ${idx + 1} [${tc.name}] input details:`);
			logger.info(safeJsonStringify(tc.input));

			// For specific tools, log even more detailed info
			if (tc.name === 'manage_client_information') {
				logger.info(
					`CLIENT INFO UPDATE DETAILS: ${safeJsonStringify(tc.input)}`,
				);
			} else if (tc.name === 'lookup_property_data') {
				logger.info(
					`PROPERTY LOOKUP DETAILS: ${safeJsonStringify(tc.input)}`,
				);
			} else if (tc.name === 'generate_ui_controls') {
				logger.info(
					`UI CONTROLS GENERATION DETAILS: ${safeJsonStringify(tc.input)}`,
				);
			}
		});

		// Process each tool call and wait for results
		logger.info(
			`Calling handleToolCalls to process ${toolCalls.length} tool calls`,
		);
		const handlerStartTime = Date.now();
		const result = await handleToolCalls(
			toolCalls,
			attachments,
			text,
			streamingCallbacks,
		);
		logger.info(
			`handleToolCalls completed in ${Date.now() - handlerStartTime}ms`,
		);

		// Log detailed results
		logger.info(
			`Tool processing results: ${result.toolResults.length} results returned`,
		);
		logger.info(
			`UI control commands: ${result.uiControlCommands ? 'YES' : 'NO'}`,
		);

		// Log each tool result in great detail
		result.toolResults.forEach((tr, idx) => {
			logger.info(
				`Tool result ${idx + 1}/${result.toolResults.length} for call ID: ${tr.tool_call_id}`,
			);

			// Try to parse output if it's JSON
			try {
				const output = JSON.parse(tr.output);
				logger.info(
					`Tool result ${idx + 1} parsed output: ${safeJsonStringify(output)}`,
				);

				// Log success status
				if (output.success !== undefined) {
					logger.info(
						`Tool result ${idx + 1} success: ${output.success}`,
					);
				}

				// Log error message if present
				if (output.error) {
					logger.warn(
						`Tool result ${idx + 1} error: ${output.error}`,
					);
				}

				// Log message if present
				if (output.message) {
					logger.info(
						`Tool result ${idx + 1} message: ${output.message}`,
					);
				}
			} catch (e) {
				// If not JSON, log as string
				logger.info(
					`Tool result ${idx + 1} raw output: ${tr.output.substring(0, 500)}${tr.output.length > 500 ? '...' : ''}`,
				);
			}
		});

		// If UI controls were returned, log them
		if (result.uiControlCommands) {
			logger.info(
				`UI control commands: ${safeJsonStringify(result.uiControlCommands)}`,
			);
		}

		// Check if any tool call was for client information updates
		const hasClientUpdate = toolCalls.some(
			(tc) => tc.name === 'manage_client_information',
		);

		// If client information was updated, refresh context in all chats using that client
		if (hasClientUpdate && result.toolResults.length > 0) {
			try {
				logger.info(
					`Client information update detected, processing context refresh`,
				);

				// Try to extract client ID from successful client updates
				for (const toolResult of result.toolResults) {
					try {
						logger.debug(
							`Processing tool result for client update: ${toolResult.tool_call_id}`,
						);
						const output = JSON.parse(toolResult.output);

						logger.debug(
							`Parsed output: ${safeJsonStringify(output)}`,
						);

						if (output.success && output.updatedValues?.clientId) {
							logger.info(
								`Client update success detected for client ${output.updatedValues.clientId}`,
							);

							// Log what fields were updated
							if (output.updatedValues) {
								const updatedFields = Object.keys(
									output.updatedValues,
								).filter((k) => k !== 'clientId');
								logger.info(
									`Updated fields for client ${output.updatedValues.clientId}: ${updatedFields.join(', ')}`,
								);
							}

							// Force refresh for this client
							await threadManager.invalidateClientContextCache(
								output.updatedValues.clientId,
							);
							logger.info(
								`Invalidated context for client ${output.updatedValues.clientId} after update`,
							);
						} else {
							logger.debug(
								`No valid client update in tool result: ${safeJsonStringify(output)}`,
							);
						}
					} catch (e) {
						// Skip any parsing errors
						logger.warn(
							`Error processing client update result: ${e}`,
						);
					}
				}
			} catch (refreshError) {
				logger.warn(
					'Error refreshing client context after tool call:',
					refreshError,
				);
			}
		}

		const totalProcessingTime = Date.now() - functionStartTime;
		logger.info(
			`Total tool results processing time: ${totalProcessingTime}ms`,
		);

		return result;
	} catch (error) {
		// Log the overall error but don't fail completely
		logger.error('Error in processToolResults:', error);
		logger.error(
			'Error stack:',
			error instanceof Error ? error.stack : 'No stack trace available',
		);

		// Return minimal results to allow the conversation to continue
		return {
			toolResults: toolCalls.map((tc) => ({
				tool_call_id: tc.id,
				output: JSON.stringify({
					success: false,
					error: 'Failed to process tool calls due to a system error',
				}),
			})),
			uiControlCommands: null,
		};
	}
}

/**
 * Generate Claude response with comprehensive tool handling
 */
/**
 * Generate Claude response with comprehensive tool handling
 */
/**
 * Generate Claude response with comprehensive tool handling
 * Supports multiple tool call rounds while ensuring reliable persistence
 */
async function generateClaudeResponseWithTools(
    systemMessage: string,
    messages: any[],
    attachments: MessageAttachment[] = [],
    text: string,
    streamingCallbacks: StreamingOptions = {},
): Promise<ThreadResponse> {
    const startTime = Date.now();
    const maxIterations = 5; // Prevent infinite loops
    let iteration = 0;
    const conversationHistory = [...messages];
    let accumulatedText = '';
    let uiControlCommands: any[] | null = null;
    let toolCallsFound = false;

    logger.info(`Generating Claude response with tools - Start time: ${new Date().toISOString()}`);

    try {
        while (iteration < maxIterations) {
            iteration++;
            logger.info(`Processing iteration ${iteration} of ${maxIterations}`);

            // Prepare API parameters
            const allTools = getAllTools();
            const claudeTools = claudeService.convertToolsToClaudeFormat(allTools);
            const apiParams = {
                model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
                max_tokens: parseInt(process.env.CLAUDE_MAX_TOKENS || '50000', 10),
                messages: conversationHistory,
                system: systemMessage,
                temperature: 0.7,
                tools: claudeTools.length > 0 ? claudeTools : undefined,
            };

            // Stream the response
            let currentResponseText = '';
            let currentToolCalls: ClaudeToolCall[] = [];
            
            // Create a promise to handle the complete streaming response
            const streamCompletePromise = new Promise<{text: string, toolCalls: ClaudeToolCall[]}>((resolve, reject) => {
                // Enhanced callbacks with reliable state tracking
                const enhancedStreamingOptions: StreamingOptions = {
                    onStart: () => {
                        logger.info(`Starting Claude API call for iteration ${iteration}`);
                        
                        // Only trigger onStart callback for the first iteration
                        if (streamingCallbacks.onStart && iteration === 1) {
                            streamingCallbacks.onStart();
                        }
                    },
                    
                    onChunk: (chunk: string, fullText: string, isFollowUp?: boolean) => {
                        currentResponseText = fullText;
                        
                        // For follow-up responses (after tools), notify specially
                        if (iteration > 1 && streamingCallbacks.onChunk) {
                            // Use true for isFollowUp parameter on iterations > 1
                            streamingCallbacks.onChunk(chunk, accumulatedText + '\n\n' + fullText, true);
                        } else if (streamingCallbacks.onChunk) {
                            streamingCallbacks.onChunk(chunk, fullText);
                        }
                    },
                    
                    onToolCall: (toolCall) => {
                        toolCallsFound = true;
                        currentToolCalls.push({...toolCall});
                        
                        logger.info(`Tool call detected: ${toolCall.name} (ID: ${toolCall.id})`);
                        
                        if (streamingCallbacks.onToolCall) {
                            streamingCallbacks.onToolCall(toolCall);
                        }
                    },
                    
                    onToolCallUpdate: (toolCall) => {
                        // Update the tool call in our tracked list
                        const index = currentToolCalls.findIndex(tc => tc.id === toolCall.id);
                        if (index >= 0) {
                            currentToolCalls[index] = {...toolCall};
                        }
                        
                        if (streamingCallbacks.onToolCallUpdate) {
                            streamingCallbacks.onToolCallUpdate(toolCall);
                        }
                    },
                    
                    onToolCallComplete: (toolCall) => {
                        // Update the tool call status
                        const index = currentToolCalls.findIndex(tc => tc.id === toolCall.id);
                        if (index >= 0) {
                            currentToolCalls[index] = {...toolCall, status: 'ready'};
                        } else {
                            currentToolCalls.push({...toolCall, status: 'ready'});
                        }
                        
                        logger.info(`Tool call completed: ${toolCall.name} (ID: ${toolCall.id})`);
                        
                        if (streamingCallbacks.onToolCallComplete) {
                            streamingCallbacks.onToolCallComplete(toolCall);
                        }
                    },
                    
                    onComplete: async (fullMessage) => {
                        // Extract content from the message
                        const responseText = claudeService.extractTextContent(fullMessage.content);
                        const toolCalls = claudeService.extractToolCalls(fullMessage.content);
                        
                        if (streamingCallbacks.onComplete) {
                            streamingCallbacks.onComplete(fullMessage);
                        }
                        
                        // Resolve with the extracted content
                        resolve({
                            text: responseText,
                            toolCalls: toolCalls
                        });
                    },
                    
                    onError: (error) => {
                        logger.error(`Error in Claude API call (iteration ${iteration}):`, error);
                        
                        if (streamingCallbacks.onError) {
                            streamingCallbacks.onError(error);
                        }
                        
                        reject(error);
                    },
                };
            
                // Make the actual API call with streaming
                claudeService.streamMessage(apiParams, enhancedStreamingOptions)
                    .catch(error => {
                        logger.error('Error in streamMessage call:', error);
                        reject(error);
                    });
            });
            
            // Wait for this round to complete
            const result = await streamCompletePromise;
            const responseText = result.text;
            currentToolCalls = result.toolCalls;
            
            // Accumulate text from this iteration (with separator if not first)
            if (responseText) {
                accumulatedText += (iteration > 1 ? '\n\n' : '') + responseText;
            }
            
            // Check if we need to process tool calls
            if (currentToolCalls.length === 0) {
                logger.info(`No tool calls in iteration ${iteration}; exiting loop`);
                break;
            }
            
            toolCallsFound = true;
            logger.info(`Processing ${currentToolCalls.length} tool calls in iteration ${iteration}`);
            
            // Process tool calls with enhanced error handling
            let toolResults;
            try {
                const processResult = await processToolResults(
                    currentToolCalls,
                    attachments,
                    text,
                    iteration === 1 ? streamingCallbacks : {
                        // For subsequent iterations, we handle follow-up differently to avoid duplicate notifications
                        onStart: streamingCallbacks.onStart,
                        onChunk: streamingCallbacks.onChunk ? 
                            (chunk, fullText) => streamingCallbacks.onChunk!(chunk, fullText, true) : undefined,
                        onToolCall: streamingCallbacks.onToolCall,
                        onToolCallUpdate: streamingCallbacks.onToolCallUpdate,
                        onToolCallComplete: streamingCallbacks.onToolCallComplete,
                        onError: streamingCallbacks.onError
                    }
                );
                
                toolResults = processResult.toolResults;
                
                // Only capture UI controls from the first iteration
                if (iteration === 1) {
                    uiControlCommands = processResult.uiControlCommands;
                }
            } catch (error) {
                logger.error(`Error processing tool calls in iteration ${iteration}:`, error);
                // Continue with empty tool results rather than failing completely
                toolResults = currentToolCalls.map(tc => ({
                    tool_call_id: tc.id,
                    output: JSON.stringify({
                        success: false,
                        error: `Failed to process tool call: ${error instanceof Error ? error.message : String(error)}`
                    })
                }));
            }
            
            // Signal that we're starting a follow-up if this isn't the first iteration
            if (iteration > 1 && streamingCallbacks.onFollowUpStart) {
                streamingCallbacks.onFollowUpStart();
            }
            
            // Prepare for next iteration by updating conversation history
            const assistantContent: ({type: string} & Record<string, any>)[] = [
                { type: 'text', text: responseText }
            ];
            
            if (currentToolCalls.length > 0) {
                currentToolCalls.forEach(tc => {
                    assistantContent.push({
                        type: 'tool_use',
                        id: tc.id,
                        name: tc.name,
                        input: tc.input
                    });
                });
            }
            
            // Add assistant message with text and tool calls
            conversationHistory.push({
                role: 'assistant',
                content: assistantContent
            });
            
            // Add tool results as user message
            if (toolResults && toolResults.length > 0) {
                const toolResultsMessage = {
                    role: 'user',
                    content: toolResults.map((result: any) => ({
                        type: 'tool_result',
                        tool_use_id: result.tool_call_id,
                        content: result.output
                    }))
                };
                
                conversationHistory.push(toolResultsMessage);
            }
        }
        
        // If we reached max iterations, add a note to the response
        if (iteration >= maxIterations) {
            logger.warn(`Maximum iterations (${maxIterations}) reached`);
            accumulatedText += "\n\nI've reached the maximum number of tool call iterations. If you need more processing, please follow up with another question.";
        }
        
        // Handle final completion for multi-iteration sequences
        if (iteration > 1 && streamingCallbacks.onFollowUpComplete) {
            // Create a final message structure to pass to the callback
            const finalMessage = {
                id: 'final-message',
                content: [{ type: 'text', text: accumulatedText }],
                role: 'assistant'
            };
            
            streamingCallbacks.onFollowUpComplete(finalMessage as any);
        }
        
        logger.info(`Response generation complete in ${Date.now() - startTime}ms with ${iteration} iterations`);
        
        return {
            responseText: accumulatedText.trim(),
            uiControlCommands,
        };
    } catch (error) {
        logger.error('Error generating Claude response with tools:', error);
        throw error;
    }
}


/**
 * Format messages for Claude API, handling special content types
 */
function formatMessagesWithAttachments(
	messages: ChatCompletionMessageParam[],
	attachmentBlocks: any[] = [],
): any[] {
	if (!messages || messages.length === 0) {
		logger.debug('No messages to format');
		return [];
	}

	logger.info(
		`Formatting ${messages.length} messages with ${attachmentBlocks.length} attachment blocks`,
	);

	// Log message roles for context
	const messageRoles = messages.map((m) => m.role);
	logger.debug(`Message roles: ${JSON.stringify(messageRoles)}`);

	// Filter out system messages which need special handling
	const nonSystemMessages = messages.filter(
		(msg) => msg.role !== 'system' && msg.role !== 'tool',
	);

	logger.debug(`Filtered to ${nonSystemMessages.length} non-system messages`);

	// Format messages as Claude expects
	const claudeMessages = nonSystemMessages.map((message, index) => {
		const isLastUserMessage =
			index === nonSystemMessages.length - 1 && message.role === 'user';
		const role = message.role === 'assistant' ? 'assistant' : 'user';

		// For the last user message, include attachments
		if (isLastUserMessage && attachmentBlocks.length > 0) {
			logger.info(
				`Adding ${attachmentBlocks.length} attachment blocks to last user message`,
			);

			// Log attachment types
			const blockTypes = attachmentBlocks.map(
				(block) => block.type || 'unknown',
			);
			logger.debug(
				`Attachment block types: ${JSON.stringify(blockTypes)}`,
			);

			const formattedMessage = {
				role,
				content: formatMessageWithContentBlocks(
					message.content || '',
					attachmentBlocks,
				),
			};

			// Log structure of formatted message
			if (Array.isArray(formattedMessage.content)) {
				logger.debug(
					`Formatted message with ${formattedMessage.content.length} content blocks`,
				);

				// Log each content block type
				const contentTypes = formattedMessage.content.map(
					(block) => block.type || 'unknown',
				);
				logger.debug(
					`Content block types: ${JSON.stringify(contentTypes)}`,
				);
			} else {
				logger.debug('Formatted message with simple string content');
			}

			return formattedMessage;
		}

		// Otherwise just use the text content
		logger.debug(
			`Standard message format for ${role} message at index ${index}`,
		);
		return {
			role,
			content: message.content || '',
		};
	});

	logger.info(`Formatted ${claudeMessages.length} messages for Claude API`);

	return claudeMessages;
}

/**
 * Generate response using Claude API with threading and context
 */
async function generateClaudeResponse(
	threadId: string,
	expertPrompt: string,
	attachments: MessageAttachment[] = [],
	text = '',
	intentClassification: IntentClassification,
	formattedUserMessage: string,
	streamingCallbacks: StreamingOptions = {},
): Promise<ThreadResponse> {
	const startTime = Date.now();

	try {
		logger.info(
			`Generating Claude response for thread ${threadId} - Start time: ${new Date().toISOString()}`,
		);
		logger.debug(
			`User message: ${text.substring(0, 100)}${text.length > 100 ? '...' : ''}`,
		);
		logger.debug(`Attachments: ${attachments.length}`);
		logger.debug(
			`Intent: ${intentClassification.primaryIntent}, Stage: ${intentClassification.transactionStage}`,
		);

		// Log expert prompt for context
		logger.debug(`Expert prompt length: ${expertPrompt.length} characters`);
		logger.debug(
			`Expert prompt preview: ${expertPrompt.substring(0, 100)}...`,
		);

		// Get conversation history
		logger.info(`Retrieving conversation history for thread ${threadId}`);
		const conversationHistory =
			await threadManager.getConversationHistory(threadId);
		logger.info(
			`Retrieved ${conversationHistory.length} conversation history messages`,
		);

		// Get client context if available
		logger.info(`Retrieving client context for thread ${threadId}`);
		const clientContextMessage =
			await threadManager.getClientContextMessage(threadId);

		if (clientContextMessage) {
			logger.info(`Client context available for thread ${threadId}`);
			logger.debug(
				`Client context: ${
					typeof clientContextMessage.content === 'string'
						? clientContextMessage.content.substring(0, 100) + '...'
						: 'Complex content structure'
				}`,
			);
		} else {
			logger.info(`No client context available for thread ${threadId}`);
		}

		// Prepare all messages
		const allMessages: ChatCompletionMessageParam[] = [];

		// Add client context if available
		if (clientContextMessage) {
			allMessages.push(clientContextMessage);
			logger.debug(`Added client context message`);
		}

		// Add conversation history
		allMessages.push(...conversationHistory);
		logger.debug(
			`Added ${conversationHistory.length} conversation history messages`,
		);

		// Add current user message
		allMessages.push({
			role: 'user',
			content: formattedUserMessage,
		});
		logger.debug(
			`Added current user message: ${formattedUserMessage.length} characters`,
		);

		// Process attachments to Claude format
		let attachmentBlocks: any[] = [];
		if (attachments && attachments.length > 0) {
			try {
				logger.info(
					`Processing ${attachments.length} attachments for Claude API`,
				);

				// Log attachment types
				const attachmentTypes = attachments.map((a) => a.type);
				logger.debug(
					`Attachment types: ${JSON.stringify(attachmentTypes)}`,
				);

				attachmentBlocks =
					await convertAttachmentsToClaudeFormat(attachments);
				logger.info(
					`Converted ${attachmentBlocks.length} attachment blocks for Claude API`,
				);

				// Log attachment block types
				const blockTypes = attachmentBlocks.map(
					(block) => block.type || 'unknown',
				);
				logger.debug(
					`Attachment block types: ${JSON.stringify(blockTypes)}`,
				);
			} catch (error) {
				logger.error('Error processing attachments for Claude:', error);
				logger.error(
					'Error stack:',
					error instanceof Error
						? error.stack
						: 'No stack trace available',
				);
				// Continue without attachments if there's an error
			}
		}

		// Enhance the system prompt to encourage proper tool usage
		let systemMessage = expertPrompt;

		// Add specific instructions for tool usage
		systemMessage += `\n\nWhen responding to questions about properties or clients, use the available tools:
- For property searches, use the lookup_property_data tool
- For client information management, use the manage_client_information tool
- For document retrieval, use the retrieve_document_content tool
- For UI controls, use the generate_ui_controls tool

If updating client information, please confirm the specific changes made in your response.
Always provide complete responses that fully address the user's query.`;

		logger.debug(`Enhanced system message with tool usage instructions`);
		logger.debug(
			`Final system message length: ${systemMessage.length} characters`,
		);

		// Format messages for Claude API
		logger.info(`Formatting ${allMessages.length} messages for Claude API`);
		const claudeMessages = formatMessagesWithAttachments(
			allMessages,
			attachmentBlocks,
		);
		logger.info(
			`Formatted ${claudeMessages.length} messages for Claude API`,
		);

		// Add message saving callback
		const enhancedCallbacks: StreamingOptions = {
			...streamingCallbacks,
			onComplete: async (fullMessage) => {
				logger.info(`Initial response complete callback received`);

				if (streamingCallbacks.onComplete) {
					streamingCallbacks.onComplete(fullMessage);
				}
			},
			onFollowUpComplete: async (fullMessage) => {
				logger.info(`Follow-up response complete callback received`);

				// Save the final message to thread history
				const responseText = claudeService.extractTextContent(
					fullMessage.content,
				);
				logger.info(
					`Saving follow-up response to thread history (${responseText.length} characters)`,
				);

				await threadManager.addMessageToThread(
					threadId,
					responseText,
					'assistant',
				);
				logger.info(`Saved assistant message to thread ${threadId}`);

				if (streamingCallbacks.onFollowUpComplete) {
					streamingCallbacks.onFollowUpComplete(fullMessage);
				}
			},
		};

		// Generate response with tool processing
		logger.info(`Calling generateClaudeResponseWithTools`);
		const result = await generateClaudeResponseWithTools(
			systemMessage,
			claudeMessages,
			attachments,
			text,
			enhancedCallbacks,
		);

		const totalDuration = Date.now() - startTime;
		logger.info(
			`Total AI response generation completed in ${totalDuration}ms`,
		);

		// Log response statistics
		logger.info(
			`Response text length: ${result.responseText.length} characters`,
		);
		logger.debug(
			`Response preview: ${result.responseText.substring(0, 100)}...`,
		);

		// Add the assistant's response to the conversation history if not already done
		if (!enhancedCallbacks.onFollowUpComplete) {
			logger.info(
				`Saving initial response to thread history (${result.responseText.length} characters)`,
			);
			await threadManager.addMessageToThread(
				threadId,
				result.responseText,
				'assistant',
			);
			logger.info(`Saved assistant message to thread ${threadId}`);
		}

		return result;
	} catch (error: any) {
		const errorDuration = Date.now() - startTime;
		logger.error(
			`Error generating Claude response after ${errorDuration}ms:`,
			error,
		);
		logger.error(
			'Error stack:',
			error instanceof Error ? error.stack : 'No stack trace available',
		);

		// Handle API overload errors
		if (
			error?.status === 529 ||
			error?.error?.error?.type === 'overloaded_error'
		) {
			logger.error(
				'Claude API overloaded after multiple retry attempts:',
				error,
			);

			// Fallback response for overloaded API
			const fallbackResponse =
				"I apologize, but I'm currently experiencing high demand and couldn't process your request. Please try again in a moment.";

			// Add fallback to thread history
			logger.info(
				`Saving fallback overload response to thread ${threadId}`,
			);
			await threadManager.addMessageToThread(
				threadId,
				fallbackResponse,
				'assistant',
			);

			return { responseText: fallbackResponse, uiControlCommands: null };
		}

		// Handle general errors
		logger.error('Error generating Claude response:', error);

		// Create a context-aware fallback response
		let fallbackResponse =
			'I apologize, but I encountered an error processing your request.';

		// Add more context based on the user's query
		if (
			text.toLowerCase().includes('client') ||
			text.toLowerCase().includes('update')
		) {
			fallbackResponse +=
				' It seems you wanted to update client information. Please try again with a specific request.';
		} else if (
			text.toLowerCase().includes('property') ||
			text.toLowerCase().includes('home')
		) {
			fallbackResponse +=
				' It seems you were asking about properties. Please try again with your question.';
		} else {
			fallbackResponse += ' Please try again in a moment.';
		}

		// Add fallback to thread history
		logger.info(`Saving fallback error response to thread ${threadId}`);
		await threadManager.addMessageToThread(
			threadId,
			fallbackResponse,
			'assistant',
		);

		return { responseText: fallbackResponse, uiControlCommands: null };
	}
}

/**
 * Generate AI response using the enhanced expert system
 * Primary entry point for the assistant service
 */
export async function generateAIResponseForChat(
	chatId: string,
	text: string,
	attachments: MessageAttachment[] = [],
	streamingCallbacks: StreamingOptions = {},
): Promise<AIResponse> {
	const startTime = Date.now();

	try {
		logger.info(
			`Generating AI response for chat ${chatId}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`,
		);
		logger.info(`Attachments count: ${attachments.length}`);

		// Log attachment details if present
		if (attachments.length > 0) {
			const attachmentTypes = attachments.map((a) => a.type);
			logger.debug(
				`Attachment types: ${JSON.stringify(attachmentTypes)}`,
			);
		}

		// Step 1: Get client context if available
		logger.info(`Getting client context for chat ${chatId}`);
		const clientDetails =
			await clientContextService.getClientDetailsForChat(chatId);

		if (clientDetails) {
			logger.info(`Client details available for chat ${chatId}`);
			logger.debug(
				`Client details: ${safeJsonStringify({
					clientId: clientDetails.clientId,
					hasName: !!clientDetails.name,
					hasDetails: !!clientDetails.details,
					// Include other non-sensitive fields
				})}`,
			);
		} else {
			logger.info(`No client details available for chat ${chatId}`);
		}

		// Step 2: Get or create the thread for this chat
		logger.info(`Syncing thread with chat ${chatId}`);
		const threadId = await threadManager.syncThreadWithChatHistory(chatId);
		logger.info(`Using thread ${threadId} for chat ${chatId}`);

		// Step 3: Get conversation history for intent classification
		logger.info(`Getting conversation history for thread ${threadId}`);
		const conversationHistory =
			await threadManager.getConversationHistory(threadId);
		logger.info(
			`Retrieved ${conversationHistory.length} conversation history messages`,
		);

		// Step 4: Classify user intent and transaction stage
		logger.info(
			`Classifying intent for user message: ${text.substring(0, 50)}...`,
		);
		const intentClassification = await classifyIntent(
			text,
			attachments,
			conversationHistory.map((msg) => ({
				role: msg.role,
				content:
					typeof msg.content === 'string'
						? msg.content
						: 'Content unavailable',
			})),
		);

		logger.info(
			`Intent classification: ${intentClassification.primaryIntent}, Stage: ${intentClassification.transactionStage}`,
		);
		logger.debug(
			`Intent details: ${safeJsonStringify(intentClassification)}`,
		);

		// Step 5: Create expert prompt based on intent and client context
		logger.info(
			`Creating expert prompt based on intent and client context`,
		);
		const expertPrompt = createExpertPrompt(
			text,
			intentClassification,
			clientDetails,
		);
		logger.info(`Expert prompt created: ${expertPrompt.length} characters`);
		logger.debug(
			`Expert prompt preview: ${expertPrompt.substring(0, 100)}...`,
		);

		// Step 6: Format the user message with attachment details
		logger.info(`Formatting user message with attachment details`);
		const formattedUserMessage = formatUserMessage(text, attachments);
		logger.info(
			`Formatted user message: ${formattedUserMessage.length} characters`,
		);
		logger.debug(
			`Formatted message preview: ${formattedUserMessage.substring(0, 100)}...`,
		);

		// Step 7: Add message to thread history before generating response
		// This ensures the message is recorded even if the response generation fails
		logger.info(`Adding user message to thread ${threadId}`);
		await threadManager.addMessageToThread(
			threadId,
			formattedUserMessage,
			'user',
		);
		logger.info(`Added user message to thread ${threadId}`);

		// Step 8: Generate response using Claude
		logger.info(`Generating Claude response for thread ${threadId}`);
		const result = await generateClaudeResponse(
			threadId,
			expertPrompt,
			attachments,
			text,
			intentClassification,
			formattedUserMessage,
			streamingCallbacks,
		);
		logger.info(
			`Claude response generated: ${result.responseText.length} characters`,
		);

		// Process the AI response (adds prefix, extracts UI controls)
		logger.info(`Processing AI response`);
		const processedResponse = processAIResponse(
			result.responseText,
			result.uiControlCommands,
			attachments,
			text,
			intentClassification,
		);
		logger.info(
			`Response processed: ${processedResponse.responseText.length} characters`,
		);
		logger.info(
			`Processed UI controls: ${processedResponse.uiControlJSON ? 'YES' : 'NO'}`,
		);

		const totalDuration = Date.now() - startTime;
		logger.info(`Total request handling completed in ${totalDuration}ms`);

		return processedResponse;
	} catch (error) {
		const errorDuration = Date.now() - startTime;
		logger.error(
			`Error generating AI response (after ${errorDuration}ms):`,
			error,
		);
		logger.error(
			'Error stack:',
			error instanceof Error ? error.stack : 'No stack trace available',
		);

		// Provide a graceful fallback response
		const fallbackResponse = {
			responseText:
				'I apologize, but I encountered an issue processing your request. This might be due to temporary system constraints. Could you please try again in a moment?',
			uiControlJSON: null,
		};

		logger.info(
			`Returning fallback response: ${fallbackResponse.responseText}`,
		);

		return fallbackResponse;
	}
}

/**
 * Legacy method for backward compatibility
 */
export async function generateAIResponse(
	text: string,
	attachments: MessageAttachment[] = [],
	chatHistory: { role: string; content: string }[] = [],
): Promise<AIResponse> {
	const legacyStartTime = Date.now();

	try {
		logger.info(
			`Generating legacy AI response: ${text.substring(0, 50)}...`,
		);
		logger.info(
			`Legacy call with ${attachments.length} attachments and ${chatHistory.length} chat history items`,
		);

		// Classify user intent
		logger.info(`Classifying intent for legacy call`);
		const intentClassification = await classifyIntent(
			text,
			attachments,
			chatHistory,
		);
		logger.info(
			`Legacy intent classification: ${intentClassification.primaryIntent}`,
		);

		// Create expert prompt
		logger.info(`Creating expert prompt for legacy call`);
		const expertPrompt = createExpertPrompt(text, intentClassification);
		logger.debug(
			`Legacy expert prompt: ${expertPrompt.substring(0, 100)}...`,
		);

		// Format the user message with attachment details
		logger.info(`Formatting user message for legacy call`);
		const formattedUserMessage = formatUserMessage(text, attachments);
		logger.debug(
			`Legacy formatted message: ${formattedUserMessage.substring(0, 100)}...`,
		);

		// Convert chatHistory to our internal format
		logger.info(
			`Converting ${chatHistory.length} chat history items to internal format`,
		);
		const internalMessages: ChatCompletionMessageParam[] = chatHistory.map(
			(msg) => ({
				role: msg.role === 'assistant' ? 'assistant' : 'user',
				content: msg.content,
			}),
		);

		// Add current user message
		internalMessages.push({
			role: 'user',
			content: formattedUserMessage,
		});
		logger.info(
			`Added user message to internal messages, total: ${internalMessages.length}`,
		);

		// Process attachments to Claude format
		let attachmentBlocks: any[] = [];
		if (attachments && attachments.length > 0) {
			try {
				logger.info(
					`Processing ${attachments.length} attachments for legacy call`,
				);
				attachmentBlocks =
					await convertAttachmentsToClaudeFormat(attachments);
				logger.info(
					`Converted ${attachmentBlocks.length} attachment blocks for legacy call`,
				);
			} catch (error) {
				logger.error(
					'Error processing attachments for Claude in legacy call:',
					error,
				);
				// Continue without attachments if there's an error
			}
		}

		// Format messages for Claude API
		logger.info(`Formatting messages for legacy Claude API call`);
		const claudeMessages = formatMessagesWithAttachments(
			internalMessages,
			attachmentBlocks,
		);
		logger.info(
			`Formatted ${claudeMessages.length} messages for legacy Claude API call`,
		);

		// Enhance system prompt with tool usage instructions
		const systemMessage = `${expertPrompt}
\nWhen responding to questions about properties or clients, use the available tools:
- For property searches, use the lookup_property_data tool
- For client information management, use the manage_client_information tool
- For document retrieval, use the retrieve_document_content tool
- For UI controls, use the generate_ui_controls tool

Always provide complete responses that fully address the user's query.`;

		// Generate response with tool processing
		logger.info(`Generating Claude response with tools for legacy call`);
		const result = await generateClaudeResponseWithTools(
			systemMessage,
			claudeMessages,
			attachments,
			text,
			{}, // No streaming callbacks for legacy method
		);
		logger.info(
			`Legacy Claude response generated: ${result.responseText.length} characters`,
		);

		// Process the AI response
		logger.info(`Processing legacy AI response`);
		const processedResponse = processAIResponse(
			result.responseText,
			result.uiControlCommands,
			attachments,
			text,
			intentClassification,
		);

		const legacyDuration = Date.now() - legacyStartTime;
		logger.info(
			`Legacy response generated in ${legacyDuration}ms: ${processedResponse.responseText.length} characters`,
		);

		return processedResponse;
	} catch (error) {
		logger.error('Error in legacy generateAIResponse:', error);
		logger.error(
			'Error stack:',
			error instanceof Error ? error.stack : 'No stack trace available',
		);

		return {
			responseText:
				"I'm sorry, I encountered an error processing your request. Please try again.",
			uiControlJSON: null,
		};
	}
}
