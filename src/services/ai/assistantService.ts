/**
 * @file Core Assistant Service
 * Handles interaction with Anthropic Claude API
 */

import Anthropic from '@anthropic-ai/sdk';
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
  ChatCompletionMessageParam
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
    
    // Call Claude API - using type assertion to bypass type checking
    const response = await anthropic.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: MAX_TOKENS,
      messages: claudeMessages,
      system: systemMessage,
      temperature: 0.7,
      tools: claudeTools.length > 0 ? claudeTools as any : undefined
    });
    
    const apiDuration = Date.now() - apiStartTime;
    logger.info(`Claude API responded in ${apiDuration}ms`);
    
    let responseText = extractClaudeTextContent(response.content);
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
        
        // Call Claude API again with tool results
        const finalResponse = await anthropic.messages.create({
          model: CLAUDE_MODEL,
          max_tokens: MAX_TOKENS,
          messages: followUpClaudeMessages,
          system: systemMessage,
          temperature: 0.7
        });
        
        logger.info(`Claude API tool response completed in ${Date.now() - toolResponseStartTime}ms`);
        responseText = extractClaudeTextContent(finalResponse.content);
      }
    }

    // Add the assistant's response to the conversation history
    await threadManager.addMessageToThread(threadId, responseText, 'assistant');

    return { responseText, uiControlCommands };
  } catch (error) {
    logger.error('Error generating Claude response:', error);
    throw new Error(`Claude API error: ${error instanceof Error ? error.message : 'Unknown error'}`);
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
    throw error;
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

    try {
      // Using type assertion to bypass type checking
      const response = await anthropic.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: MAX_TOKENS,
        messages: claudeMessages,
        system: expertPrompt,
        temperature: 0.7,
        tools: claudeTools.length > 0 ? claudeTools as any : undefined
      });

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

          // Call Claude API again with tool results
          const finalResponse = await anthropic.messages.create({
            model: CLAUDE_MODEL,
            max_tokens: MAX_TOKENS,
            messages: followUpClaudeMessages,
            system: expertPrompt,
            temperature: 0.7
          });

          responseText = extractClaudeTextContent(finalResponse.content);
        }
      }
    } catch (error) {
      logger.error('Error calling Claude API:', error);
      responseText = "I'm sorry, I encountered an error processing your request. Please try again.";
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
    logger.error('Error in legacy generateAIResponse:', error);
    return {
      responseText: "I'm sorry, I encountered an error processing your request. Please try again.",
      uiControlJSON: null,
    };
  }
}