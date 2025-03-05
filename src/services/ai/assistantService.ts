/**
 * @file Core Assistant Service
 * Handles interaction with Anthropic Claude API with streaming support
 */

import Anthropic from '@anthropic-ai/sdk';
import { MessageStreamEvent } from '@anthropic-ai/sdk/resources';
import logger from '../../lib/logger';
import threadManager from './threadManagerService';
import { classifyIntent, IntentClassification } from './intentClassificationService';
import { createExpertPrompt } from './expertPromptService';
import clientContextService from '../client/clientContextService';

import { formatUserMessage, formatMessageWithContentBlocks } from './formatters/messageFormatter';
import { processAIResponse, extractTextContent } from './formatters/responseFormatter';
import { getAllTools } from './tools/definitions';
import handleToolCalls from './tools/handlers';
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler';

import type { 
  MessageAttachment, 
  AIResponse,
  ThreadResponse,
  ChatCompletionMessageParam,
  StreamingOptions
} from './types';

// Export type guards
export { isListingAttachment, isFileAttachment, isLinkAttachment } from './types';

// Initialize Anthropic client
const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

// Configuration
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219';
const MAX_TOKENS = parseInt(process.env.CLAUDE_MAX_TOKENS || '2048', 10);
const MAX_RETRIES = parseInt(process.env.MAX_RETRIES || '3', 10);
const INITIAL_RETRY_DELAY = parseInt(process.env.INITIAL_RETRY_DELAY || '1000', 10);
const USE_STREAMING = process.env.USE_STREAMING !== 'false'; // Enable streaming by default
const STREAMING_TIMEOUT = parseInt(process.env.STREAMING_TIMEOUT || '600000', 10); // 10 minutes in ms

/**
 * Extract text from Claude's response content
 * @param content - Claude response content array
 * @returns Extracted text content
 */
function extractClaudeTextContent(content: any[]): string {
  if (!content || content.length === 0) {
    return '';
  }
  
  // Find all text blocks and combine them
  const textParts = content
    .filter(block => block.type === 'text')
    .map(block => block.text || '');
  
  return textParts.join('\n');
}

/**
 * Check if Claude response has tool calls
 * @param content - Claude response content
 * @returns True if content contains tool calls
 */
function hasToolCalls(content: any[]): boolean {
  return content.some(block => block.type === 'tool_use');
}

/**
 * Extract tool calls from Claude response
 * @param content - Claude response content
 * @returns Array of tool calls
 */
function extractToolCalls(content: any[]): any[] {
  return content
    .filter(block => block.type === 'tool_use')
    .map(block => {
      if (block.type === 'tool_use' && block.id && block.name && block.input) {
        return {
          id: block.id,
          name: block.name,
          input: block.input
        };
      }
      return null;
    })
    .filter(tool => tool !== null);
}

/**
 * Convert OpenAI tool definitions to Claude format
 * @param tools - Array of OpenAI tool definitions
 * @returns Array of tools in Claude format
 */
function convertToolsToClaudeFormat(tools: any[]): any[] {
  return tools.map(tool => {
    // Extract the function definition
    const { name, description, parameters } = tool.function;
    
    // Make sure the parameters.type is explicitly "object" as required by Claude
    const input_schema = {
      ...parameters,
      type: "object" // Explicitly set this to "object" as required by Claude
    };
    
    // Return the properly formatted tool
    return {
      name,
      description,
      input_schema
    };
  });
}

/**
 * Format messages for Claude API, handling special content types
 * @param messages - Our internal message representations
 * @param attachmentBlocks - Processed attachment content blocks
 * @returns Array of Claude-compatible messages
 */
function formatMessagesForClaude(
  messages: ChatCompletionMessageParam[],
  attachmentBlocks: any[] = []
): any[] {
  if (!messages || messages.length === 0) {
    return [];
  }

  // Extract system messages which need special handling
  const systemMessages = messages.filter(msg => msg.role === 'system');
  const nonSystemMessages = messages.filter(msg => msg.role !== 'system' && msg.role !== 'tool');
  
  // Format messages as Claude expects
  const claudeMessages = nonSystemMessages.map((message, index) => {
    const isLastUserMessage = index === nonSystemMessages.length - 1 && message.role === 'user';
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    
    // For the last user message, include attachments
    if (isLastUserMessage && attachmentBlocks.length > 0) {
      return {
        role,
        content: formatMessageWithContentBlocks(message.content || '', attachmentBlocks)
      };
    }
    
    // Otherwise just use the text content
    return {
      role,
      content: message.content || ''
    };
  });
  
  return claudeMessages;
}

/**
 * Calls the Claude API with streaming support and retry logic
 * @param params API call parameters
 * @param options Streaming options including callbacks
 * @returns Full Claude API response after stream completion
 */
async function callClaudeWithStreaming(
  params: any, 
  options: StreamingOptions = {}
): Promise<any> {
  let retries = 0;
  let lastError = null;
  
  const {
    onStart = () => {},
    onChunk = () => {},
    onToolCall = () => {},
    onComplete = () => {},
    onError = () => {}
  } = options;
  
  while (retries <= MAX_RETRIES) {
    try {
      // Ensure we're using streaming
      const streamParams = {
        ...params,
        stream: true
      };
      
      // Call onStart callback
      onStart();

      // Initialize the stream
      // First cast to unknown then to AsyncIterable to avoid TypeScript errors
      const stream = await anthropic.messages.create(streamParams) as unknown as AsyncIterable<MessageStreamEvent>;
            
      // Create response placeholders to build the full response
      let fullContent: any[] = [];
      let fullMessage: any = {
        id: '',
        content: [],
        model: CLAUDE_MODEL,
        role: 'assistant',
        type: 'message',
        usage: { input_tokens: 0, output_tokens: 0 }
      };
      
      // Track tool calls
      let currentToolCalls: any[] = [];
      
      // Process stream events
      for await (const event of stream) {
        if (event.type === 'message_start') {
          fullMessage.id = event.message.id;
        } 
        else if (event.type === 'content_block_start') {
          if (event.content_block.type === 'tool_use') {
            const newToolCall = {
              id: event.content_block.id,
              name: event.content_block.name,
              input: {},
              type: 'tool_use'
            };
            currentToolCalls.push(newToolCall);
          }
        }
        else if (event.type === 'content_block_delta') {
          if (event.delta.type === 'text_delta') {
            // Find or create the text block
            let textBlock = fullContent.find(block => 
              block.type === 'text' && block.id === event.index
            );
            
            if (!textBlock) {
              textBlock = { type: 'text', text: '', id: event.index };
              fullContent.push(textBlock);
            }
            
            // Append text
            textBlock.text += event.delta.text;
            
            // Call onChunk with the delta text
            onChunk(event.delta.text, textBlock.text);
          }
          // Handle tool use delta events with type guard
          else if ('input' in event.delta) {
            // Find the corresponding tool call
            const toolCall = currentToolCalls.find(tool => tool.id === event.index);
            
            if (toolCall && event.delta.input) {
              // Merge the input update
              toolCall.input = { ...toolCall.input, ...event.delta.input };
              
              // Call onToolCall with the updated tool
              onToolCall(toolCall);
            }
          }
        }
        else if (event.type === 'content_block_stop') {
          // If it's a tool_use block, add it to fullContent
          const toolCall = currentToolCalls.find(tool => tool.id === event.index);
          if (toolCall) {
            fullContent.push(toolCall);
          }
        }
        else if (event.type === 'message_delta') {
          // Check if usage exists on the delta before accessing it
          const delta = event.delta as any; // Type assertion for flexibility
          if (delta && delta.usage) {
            fullMessage.usage = delta.usage;
          }
        }
        else if (event.type === 'message_stop') {
          // Message is complete
          break;
        }
      }
      
      // Update the full message with the complete content
      fullMessage.content = fullContent;
      
      // Call onComplete callback
      onComplete(fullMessage);
      
      return fullMessage;
    } catch (error: any) {
      lastError = error;
      
      // Call error callback
      onError(error);
      
      // Check if it's an overloaded error or other retryable error
      const isOverloaded = error?.status === 529 || 
                          (error?.error?.error?.type === 'overloaded_error') ||
                          error?.headers?.['x-should-retry'] === 'true';
      
      // Check if we have retries left
      if (isOverloaded && retries < MAX_RETRIES) {
        // Calculate delay with exponential backoff and jitter
        const delay = INITIAL_RETRY_DELAY * Math.pow(2, retries) * (0.5 + Math.random());
        
        logger.warn(`Claude API overloaded. Retrying after ${Math.round(delay)}ms (attempt ${retries + 1}/${MAX_RETRIES})`);
        
        // Wait before retrying
        await new Promise(resolve => setTimeout(resolve, delay));
        retries++;
        continue;
      }
      
      // If we've exhausted retries or it's not a retryable error, rethrow
      throw error;
    }
  }
  
  // If we've exhausted all retries
  throw lastError;
}

/**
 * Calls the Claude API with retry logic for handling overloaded errors (non-streaming version)
 * @param params API call parameters
 * @returns Claude API response
 */
async function callClaudeWithRetry(params: any): Promise<any> {
  let retries = 0;
  let lastError = null;
  
  while (retries <= MAX_RETRIES) {
    try {
      // Ensure we're NOT using streaming for this version
      const nonStreamParams = {
        ...params,
        stream: false
      };
      
      return await anthropic.messages.create(nonStreamParams);
    } catch (error: any) {
      lastError = error;
      
      // Check if it's an overloaded error or other retryable error
      const isOverloaded = error?.status === 529 || 
                           (error?.error?.error?.type === 'overloaded_error') ||
                           error?.headers?.['x-should-retry'] === 'true';
      
      // If we get a timeout recommendation, switch to streaming
      if (error?.message?.includes('Streaming is strongly recommended')) {
        logger.warn('Received streaming recommendation, retrying with streaming API');
        // Forward to the streaming version
        return callClaudeWithStreaming(params, {});
      }
      
      // Check if we have retries left
      if (isOverloaded && retries < MAX_RETRIES) {
        // Calculate delay with exponential backoff and jitter
        const delay = INITIAL_RETRY_DELAY * Math.pow(2, retries) * (0.5 + Math.random());
        
        logger.warn(`Claude API overloaded. Retrying after ${Math.round(delay)}ms (attempt ${retries + 1}/${MAX_RETRIES})`);
        
        // Wait before retrying
        await new Promise(resolve => setTimeout(resolve, delay));
        retries++;
        continue;
      }
      
      // If we've exhausted retries or it's not a retryable error, rethrow
      throw error;
    }
  }
  
  // If we've exhausted all retries
  throw lastError;
}

/**
 * Generate response using Claude API with appropriate threading
 */
async function generateClaudeResponse(
  threadId: string,
  expertPrompt: string,
  attachments: MessageAttachment[] = [],
  text = '',
  intentClassification: IntentClassification,
  formattedUserMessage: string
): Promise<ThreadResponse> {
  try {
    // Get conversation history
    const conversationHistory = await threadManager.getConversationHistory(threadId);
    
    // Get client context if available
    const clientContextMessage = await threadManager.getClientContextMessage(threadId);
    
    // Prepare all messages including system context
    const allMessages: ChatCompletionMessageParam[] = [];
    
    // Add client context if available
    if (clientContextMessage) {
      allMessages.push(clientContextMessage);
    }
    
    // Add conversation history
    allMessages.push(...conversationHistory);
    
    // Add current user message
    allMessages.push({
      role: 'user',
      content: formattedUserMessage
    });

    // Process attachments to Claude format
    let attachmentBlocks: any[] = [];
    if (attachments && attachments.length > 0) {
      try {
        logger.info(`Processing ${attachments.length} attachments for Claude API`);
        attachmentBlocks = await convertAttachmentsToClaudeFormat(attachments);
        logger.info(`Converted ${attachmentBlocks.length} attachment blocks for Claude API`);
      } catch (error) {
        logger.error('Error processing attachments for Claude:', error);
        // Continue without attachments if there's an error
      }
    }
    
    // Prepare system message - combine expert prompt with client context if available
    let systemMessage = expertPrompt;
    if (clientContextMessage && clientContextMessage.content) {
      systemMessage = `${clientContextMessage.content}\n\n${expertPrompt}`;
    }
    
    // Format messages for Claude API
    const claudeMessages = formatMessagesForClaude(allMessages, attachmentBlocks);
    
    // Convert tools to Claude format
    const claudeTools = convertToolsToClaudeFormat(getAllTools());
    
    logger.info(`Calling Claude API (${CLAUDE_MODEL}) with ${claudeMessages.length} messages and ${claudeTools.length} tools`);
    
    // Performance monitoring
    const apiStartTime = Date.now();
    
    // Try a more optimized prompt if we're hitting size limits
    let isUsingReducedPrompt = false;
    
    try {
      // Prepare API call parameters
      const apiParams = {
        model: CLAUDE_MODEL,
        max_tokens: MAX_TOKENS,
        messages: claudeMessages,
        system: systemMessage,
        temperature: 0.7,
        tools: claudeTools.length > 0 ? claudeTools as any : undefined
      };
      
      // Use streaming by default for long prompts
      const shouldUseStreaming = USE_STREAMING || 
                                 systemMessage.length > 10000 || 
                                 claudeMessages.some(msg => 
                                   typeof msg.content === 'string' && msg.content.length > 10000
                                 );
      
      // Track response generation status for logging
      let responseText = '';
      let streamComplete = false;
      let lastProgressLog = Date.now();
      const PROGRESS_LOG_INTERVAL = 5000; // Log progress every 5 seconds
      
      // Call Claude API, using streaming if appropriate
      const response = shouldUseStreaming 
        ? await callClaudeWithStreaming(apiParams, {
            onStart: () => {
              logger.info('Starting Claude API streaming response');
            },
            onChunk: (chunk, currentText) => {
              // Periodically log progress to show the stream is still active
              const now = Date.now();
              if (now - lastProgressLog > PROGRESS_LOG_INTERVAL) {
                logger.info(`Claude streaming in progress (${Math.round((now - apiStartTime) / 1000)}s elapsed)`);
                lastProgressLog = now;
              }
            },
            onToolCall: (toolCall) => {
              logger.info(`Detected streaming tool call: ${toolCall.name}`);
            },
            onComplete: (fullMessage) => {
              streamComplete = true;
              const apiDuration = Date.now() - apiStartTime;
              logger.info(`Claude API streaming completed in ${apiDuration}ms`);
            },
            onError: (error) => {
              logger.error('Error during Claude API streaming:', error);
            }
          })
        : await callClaudeWithRetry(apiParams);
      
      const apiDuration = Date.now() - apiStartTime;
      if (!streamComplete) {
        logger.info(`Claude API responded in ${apiDuration}ms`);
      }
      
      responseText = extractClaudeTextContent(response.content);
      let uiControlCommands = null;

      // Check if response has tool calls
      if (hasToolCalls(response.content)) {
        const toolCalls = extractToolCalls(response.content);
        
        if (toolCalls.length > 0) {
          logger.info(`Claude requested ${toolCalls.length} tool calls`);
          
          // Process the tool calls and get results
          const toolStartTime = Date.now();
          const { toolResults, uiControlCommands: commands } = await handleToolCalls(
            toolCalls,
            attachments,
            text
          );
          logger.info(`Tool processing completed in ${Date.now() - toolStartTime}ms`);

          uiControlCommands = commands;

          // Create follow-up messages for the second API call with tool results
          const followUpClaudeMessages = [...claudeMessages];

          // Add assistant message with the initial response
          followUpClaudeMessages.push({
            role: 'assistant',
            content: responseText
          });

          // Add tool result messages as user messages (Claude doesn't have a dedicated tool role)
          // Combine all tool results into a single message to preserve order
          if (toolResults.length > 0) {
            const toolResultsContent = toolResults.map(tool => 
              `Tool Result for ${tool.tool_call_id}:\n${tool.output}`
            ).join('\n\n');
            
            followUpClaudeMessages.push({
              role: 'user',
              content: toolResultsContent
            });
          }

          logger.info('Calling Claude API with tool results');
          const toolResponseStartTime = Date.now();
          
          // Parameters for the follow-up call
          const followUpParams = {
            model: CLAUDE_MODEL,
            max_tokens: MAX_TOKENS,
            messages: followUpClaudeMessages,
            system: systemMessage,
            temperature: 0.7
          };
          
          try {
            // Call Claude API again with tool results, using streaming if the original call used it
            const finalResponse = shouldUseStreaming
              ? await callClaudeWithStreaming(followUpParams, {
                  onStart: () => {
                    logger.info('Starting Claude API streaming tool response');
                  },
                  onComplete: () => {
                    logger.info(`Claude API tool response streaming completed in ${Date.now() - toolResponseStartTime}ms`);
                  },
                  onError: (error) => {
                    logger.error('Error during Claude API tool response streaming:', error);
                  }
                })
              : await callClaudeWithRetry(followUpParams);
            
            logger.info(`Claude API tool response completed in ${Date.now() - toolResponseStartTime}ms`);
            responseText = extractClaudeTextContent(finalResponse.content);
          } catch (toolError: any) {
            // If we fail on the tool response, still use our initial response
            logger.error('Error in tool response processing, using initial response:', toolError);
          }
        }
      }

      // Add the assistant's response to the conversation history
      await threadManager.addMessageToThread(threadId, responseText, 'assistant');

      return { responseText, uiControlCommands };
    } catch (originalError: any) {
      // If we get a timeout or streaming recommendation, retry with streaming
      if (originalError?.message?.includes('Streaming is strongly recommended') && !isUsingReducedPrompt) {
        logger.warn('Received streaming recommendation, retrying with streaming API');
        
        try {
          // Retry with streaming explicitly enabled
          return await generateClaudeResponse(
            threadId,
            expertPrompt,
            attachments,
            text,
            intentClassification,
            formattedUserMessage
          );
        } catch (streamingError) {
          // If streaming also fails, continue to the reduced prompt logic
          logger.error('Streaming retry also failed:', streamingError);
        }
      }
      
      // If we get an error that might be related to the prompt size, try a reduced prompt
      if ((originalError?.status === 400 || originalError?.status === 529) && !isUsingReducedPrompt) {
        isUsingReducedPrompt = true;
        logger.warn('Retrying with a reduced prompt due to possible size constraint');
        
        // Create a simplified expert prompt
        const simplifiedPrompt = `You are Liora, a knowledgeable real estate assistant specializing in ${intentClassification.primaryIntent.replace('_', ' ')}. 
Respond conversationally as a real estate expert would, maintaining a natural, helpful tone. 
Focus directly on the current query: ${text}`;
        
        // Try again with the simplified prompt and explicit streaming
        try {
          const apiParams = {
            model: CLAUDE_MODEL,
            max_tokens: MAX_TOKENS,
            messages: claudeMessages,
            system: simplifiedPrompt,
            temperature: 0.7,
            tools: claudeTools.length > 0 ? claudeTools as any : undefined,
            stream: true
          };
          
          const backupResponse = await callClaudeWithStreaming(apiParams, {
            onStart: () => {
              logger.info('Starting Claude API streaming with reduced prompt');
            },
            onComplete: (fullMessage) => {
              logger.info('Claude API streaming with reduced prompt completed');
            },
            onError: (error) => {
              logger.error('Error during Claude API streaming with reduced prompt:', error);
            }
          });
          
          const responseText = extractClaudeTextContent(backupResponse.content);
          
          // Add the assistant's response to the conversation history
          await threadManager.addMessageToThread(threadId, responseText, 'assistant');
          
          return { responseText, uiControlCommands: null };
        } catch (backupError) {
          // If both attempts fail, throw the original error
          throw originalError;
        }
      } else {
        // If it's not a size-related error or we've already tried the simplified approach, rethrow
        throw originalError;
      }
    }
  } catch (error: any) {
    // Provide a more specific error message depending on the error type
    if (error?.status === 529 || error?.error?.error?.type === 'overloaded_error') {
      logger.error('Claude API overloaded after multiple retry attempts:', error);
      
      // Fallback response for overloaded API
      const fallbackResponse = "I apologize, but I'm currently experiencing high demand and couldn't process your request. Please try again in a moment while I work to optimize my responses.";
      
      // Still add this fallback to the thread history
      await threadManager.addMessageToThread(threadId, fallbackResponse, 'assistant');
      
      return { responseText: fallbackResponse, uiControlCommands: null };
    } else {
      logger.error('Error generating Claude response:', error);
      throw new Error(`Claude API error: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
}

/**
 * Generate AI response using the enhanced expert system
 * @param chatId The ID of the chat
 * @param text The user's message text
 * @param attachments Any attachments from the user
 * @returns AI generated response with UI controls
 */
export async function generateAIResponseForChat(
  chatId: string,
  text: string,
  attachments: MessageAttachment[] = []
): Promise<AIResponse> {
  const startTime = Date.now();
  
  try {
    logger.info(`Generating AI response for chat ${chatId}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);
    logger.info(`Attachments count: ${attachments.length}`);

    // Step 1: Get client context if available
    const clientDetails = await clientContextService.getClientDetailsForChat(chatId);

    // Step 2: Get or create the thread for this chat and ensure it's synced with history
    const threadId = await threadManager.syncThreadWithChatHistory(chatId);
    logger.info(`Using thread ${threadId} for chat ${chatId}`);

    // Step 3: Get conversation history for intent classification
    const conversationHistory = await threadManager.getConversationHistory(threadId);

    // Step 4: Classify user intent and transaction stage
    const intentClassification = await classifyIntent(text, attachments,
      conversationHistory.map(msg => ({
        role: msg.role,
        content: typeof msg.content === 'string' ? msg.content : 'Content unavailable'
      }))
    );

    logger.info(`Intent classification: ${intentClassification.primaryIntent}, Stage: ${intentClassification.transactionStage}`);

    // Step 5: Create expert prompt based on intent and client context
    const expertPrompt = createExpertPrompt(text, intentClassification, clientDetails);

    // Step 6: Format the user message with attachment details
    const formattedUserMessage = formatUserMessage(text, attachments);

    // Step 7: Generate response using Claude
    const result = await generateClaudeResponse(
      threadId,
      expertPrompt,
      attachments,
      text,
      intentClassification,
      formattedUserMessage
    );
    
    const responseText = result.responseText;
    const uiControlCommands = result.uiControlCommands;

    // Process the AI response (adds prefix, extracts UI controls)
    const processedResponse = processAIResponse(
      responseText,
      uiControlCommands,
      attachments, 
      text, 
      intentClassification
    );
    
    const totalDuration = Date.now() - startTime;
    logger.info(`Total AI response generation completed in ${totalDuration}ms`);
    
    return processedResponse;
  } catch (error) {
    const errorDuration = Date.now() - startTime;
    logger.error(`Error generating AI response (after ${errorDuration}ms):`, error);
    
    // Provide a graceful fallback response
    return {
      responseText: "I apologize, but I encountered an issue processing your request. This might be due to temporary system constraints. Could you please try again in a moment?",
      uiControlJSON: null,
    };
  }
}

/**
 * Legacy method for backward compatibility
 * @param text User message text
 * @param attachments Message attachments
 * @param chatHistory Previous message history
 * @returns AI generated response
 */
export async function generateAIResponse(
  text: string,
  attachments: MessageAttachment[] = [],
  chatHistory: { role: string; content: string }[] = []
): Promise<AIResponse> {
  try {
    logger.info(`[LEGACY] Generating AI response without chat context: ${text.substring(0, 50)}...`);

    // Classify user intent
    const intentClassification = await classifyIntent(text, attachments, chatHistory);

    // Create expert prompt
    const expertPrompt = createExpertPrompt(text, intentClassification);

    // Format the user message with attachment details
    const formattedUserMessage = formatUserMessage(text, attachments);

    // Convert chatHistory to our internal format
    const internalMessages: ChatCompletionMessageParam[] = chatHistory.map(msg => ({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: msg.content
    }));

    // Add current user message
    internalMessages.push({
      role: 'user',
      content: formattedUserMessage
    });

    // Process attachments to Claude format
    let attachmentBlocks: any[] = [];
    if (attachments && attachments.length > 0) {
      try {
        attachmentBlocks = await convertAttachmentsToClaudeFormat(attachments);
      } catch (error) {
        logger.error('Error processing attachments for Claude:', error);
        // Continue without attachments if there's an error
      }
    }

    // Format messages for Claude API
    const claudeMessages = formatMessagesForClaude(internalMessages, attachmentBlocks);

    // Convert tools to Claude format
    const claudeTools = convertToolsToClaudeFormat(getAllTools());

    // Call Claude API
    let responseText = '';
    let uiControlCommands = null;

    // Determine if we should use streaming based on prompt size
    const shouldUseStreaming = USE_STREAMING || 
                              expertPrompt.length > 10000 || 
                              claudeMessages.some(msg => 
                                typeof msg.content === 'string' && msg.content.length > 10000
                              );

    try {
      // Prepare API call parameters
      const apiParams = {
        model: CLAUDE_MODEL,
        max_tokens: MAX_TOKENS,
        messages: claudeMessages,
        system: expertPrompt,
        temperature: 0.7,
        tools: claudeTools.length > 0 ? claudeTools as any : undefined
      };
      
      // Call Claude API with either streaming or regular call
      const response = shouldUseStreaming
        ? await callClaudeWithStreaming(apiParams, {
            onStart: () => {
              logger.info('[LEGACY] Starting Claude API streaming response');
            },
            onComplete: () => {
              logger.info('[LEGACY] Claude API streaming completed');
            }
          })
        : await callClaudeWithRetry(apiParams);

      responseText = extractClaudeTextContent(response.content);

      // Check if response has tool calls
      if (hasToolCalls(response.content)) {
        const toolCalls = extractToolCalls(response.content);
        
        if (toolCalls.length > 0) {
          // Process the tool calls
          const { toolResults, uiControlCommands: commands } = await handleToolCalls(
            toolCalls,
            attachments,
            text
          );

          uiControlCommands = commands;

          // Create follow-up messages
          const followUpClaudeMessages = [...claudeMessages];

          // Add assistant message with the initial response
          followUpClaudeMessages.push({
            role: 'assistant',
            content: responseText
          });

          // Add tool results as a single user message
          if (toolResults.length > 0) {
            const toolResultsContent = toolResults.map(tool => 
              `Tool Result for ${tool.tool_call_id}:\n${tool.output}`
            ).join('\n\n');
            
            followUpClaudeMessages.push({
              role: 'user',
              content: toolResultsContent
            });
          }

          logger.info('[LEGACY] Calling Claude API with tool results');
          
          // Parameters for the follow-up call
          const followUpParams = {
            model: CLAUDE_MODEL,
            max_tokens: MAX_TOKENS,
            messages: followUpClaudeMessages,
            system: expertPrompt,
            temperature: 0.7
          };
          
          try {
            // Call Claude API again with tool results
            const finalResponse = shouldUseStreaming
              ? await callClaudeWithStreaming(followUpParams, {
                  onStart: () => {
                    logger.info('[LEGACY] Starting Claude API streaming tool response');
                  },
                  onComplete: () => {
                    logger.info('[LEGACY] Claude API tool response streaming completed');
                  }
                })
              : await callClaudeWithRetry(followUpParams);

            responseText = extractClaudeTextContent(finalResponse.content);
          } catch (toolError) {
            // If the tool response fails, use the initial response
            logger.error('[LEGACY] Error in tool response processing, using initial response:', toolError);
          }
        }
      }
    } catch (error) {
      logger.error('[LEGACY] Error calling Claude API:', error);

      const apiError = error as { 
        status?: number; 
        error?: { 
          error?: { 
            type?: string 
          } 
        } 
      };
      
      // Provide a friendly fallback message
      if (apiError?.status === 529 || apiError?.error?.error?.type === 'overloaded_error') {
        responseText = "I apologize, but I'm currently experiencing high demand and couldn't process your request. Please try again in a moment.";
      } else {
        responseText = "I'm sorry, I encountered an error processing your request. Please try again.";
      }
    }

    // Process the AI response
    return processAIResponse(
      responseText,
      uiControlCommands,
      attachments, 
      text, 
      intentClassification
    );
  } catch (error) {
    logger.error('[LEGACY] Error in legacy generateAIResponse:', error);
    return {
      responseText: "I'm sorry, I encountered an error processing your request. Please try again.",
      uiControlJSON: null,
    };
  }
}