/**
 * @file Core Assistant Service
 * Handles interaction with OpenAI Assistant API
 */

import OpenAI from 'openai';
import { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import logger from '../../lib/logger';
import threadManager from './threadManagerService';
import { classifyIntent, IntentClassification } from './intentClassificationService';
import { createExpertPrompt } from './expertPromptService';
import clientContextService from '../client/clientContextService';

import { formatUserMessage } from './formatters/messageFormatter';
import { processAIResponse, extractTextContent } from './formatters/responseFormatter';
import { getAllTools, getPropertyTools } from './tools/definitions';
import handleToolCalls from './tools/handlers';

import type { 
  MessageAttachment, 
  AIResponse,
  ThreadResponse
} from './types';

// Export type guards
export { isListingAttachment, isFileAttachment, isLinkAttachment } from './types';

// Initialize OpenAI client
const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// Configuration
const ASSISTANT_ID = process.env.OPENAI_ASSISTANT_ID || 'your-assistant-id';
const RESPONSE_MODEL = process.env.OPENAI_MODEL || 'gpt-4-turbo-preview';

/**
 * Get the conversation history from a thread
 * 
 * @param threadId - ID of the thread to retrieve history from
 * @returns Array of conversation messages
 */
async function getConversationHistory(threadId: string): Promise<any[]> {
  try {
    const messages = await openai.beta.threads.messages.list(threadId, {
      order: 'asc',
      limit: 20
    });

    // Format the messages
    return messages.data.map(msg => ({
      role: msg.role,
      content: msg.content.map(c => {
        if (c.type === 'text') {
          return c.text.value;
        }
        return '';
      }).join('\n').trim() || 'No content available' // Ensure we never have null/empty content
    }));
  } catch (error) {
    logger.error(`Error retrieving conversation history from thread ${threadId}:`, error);
    return [];
  }
}

/**
 * Generate response using the Assistants API with threads
 */
async function generateThreadBasedResponse(
  threadId: string,
  expertPrompt: string,
  attachments: MessageAttachment[] = [],
  text = '',
  intentClassification: IntentClassification
): Promise<ThreadResponse> {
  // Add the expert system prompt as a user message (since assistants API doesn't support system messages directly)
  await openai.beta.threads.messages.create(threadId, {
    role: 'user',
    content: `[SYSTEM PROMPT - NOT VISIBLE TO USER]\n${expertPrompt}\n[END SYSTEM PROMPT]`
  });

  // Determine which tools to enable based on intent and attachments
  const tools = [...getAllTools()];

  // Run the assistant on the thread with tools
  const run = await openai.beta.threads.runs.create(threadId, {
    assistant_id: ASSISTANT_ID,
    tools,
  });

  // Wait for the assistant to complete processing
  let runStatus = await openai.beta.threads.runs.retrieve(threadId, run.id);

  // Poll for completion or tool calls
  while (
    !['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status) &&
    runStatus.status !== 'requires_action'
    ) {
    // Wait before checking again
    await new Promise(resolve => setTimeout(resolve, 1000));

    try {
      runStatus = await openai.beta.threads.runs.retrieve(threadId, run.id);
    } catch (error) {
      logger.error('Error retrieving run status:', error);
      throw new Error('Failed to retrieve assistant run status');
    }
  }

  // Handle tool calls if needed
  let uiControlCommands = null;

  if (runStatus.status === 'requires_action') {
    if (
      runStatus.required_action &&
      runStatus.required_action.type === 'submit_tool_outputs' &&
      runStatus.required_action.submit_tool_outputs.tool_calls
    ) {
      const toolCalls = runStatus.required_action.submit_tool_outputs.tool_calls;

      // Process the tool calls and get results
      const { toolResults, uiControlCommands: commands } = await handleToolCalls(
        toolCalls,
        attachments,
        text
      );

      uiControlCommands = commands;

      // Submit the tool outputs back to OpenAI
      await openai.beta.threads.runs.submitToolOutputs(
        threadId,
        run.id,
        { tool_outputs: toolResults }
      );

      // Continue polling for completion
      while (
        !['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status)
        ) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        runStatus = await openai.beta.threads.runs.retrieve(threadId, run.id);
      }
    }
  }

  // Handle errors or cancellations
  if (runStatus.status === 'failed') {
    throw new Error(`Assistant run failed: ${runStatus.last_error?.message || 'Unknown error'}`);
  } else if (['cancelled', 'expired'].includes(runStatus.status)) {
    throw new Error(`Assistant run ${runStatus.status}`);
  }

  // Retrieve the assistant's response messages
  const messages = await openai.beta.threads.messages.list(threadId, {
    order: 'desc',
    limit: 1
  });

  // Get the latest message from the assistant
  const latestMessage = messages.data.find(msg => msg.role === 'assistant');

  if (!latestMessage || !latestMessage.content || latestMessage.content.length === 0) {
    throw new Error('No response received from assistant');
  }

  // Extract the text content from the message
  const responseText = extractTextContent(latestMessage.content);

  return { responseText, uiControlCommands };
}

/**
 * Generate response using direct completion API (faster)
 */
async function generateDirectCompletionResponse(
  threadId: string,
  expertPrompt: string,
  formattedUserMessage: string,
  conversationHistory: any[],
  attachments: MessageAttachment[] = [],
  text = '',
  intentClassification: IntentClassification
): Promise<ThreadResponse> {
  // Convert messages to OpenAI's expected format
  const messages: ChatCompletionMessageParam[] = conversationHistory.slice(-10).map(msg => ({
    role: (msg.role === 'user' || msg.role === 'assistant' || msg.role === 'system' || msg.role === 'tool') 
      ? msg.role 
      : 'user',
    content: typeof msg.content === 'string' && msg.content.trim() ? msg.content : 'No content available'
  } as ChatCompletionMessageParam));

  // Add system message at the beginning
  messages.unshift({
    role: 'system',
    content: expertPrompt
  });

  // Add user message at the end
  messages.push({
    role: 'user',
    content: formattedUserMessage
  });

  const tools = [...getAllTools()];

  const completion = await openai.chat.completions.create({
    model: RESPONSE_MODEL,
    messages: messages,
    temperature: 0.7,
    max_tokens: 2048,
    tools,
  });

  let responseText = completion.choices[0].message.content || '';
  let uiControlCommands = null;

  if (completion.choices[0].message.tool_calls && completion.choices[0].message.tool_calls.length > 0) {
    const { toolResults, uiControlCommands: commands } = await handleToolCalls(
      completion.choices[0].message.tool_calls,
      attachments,
      text
    );

    uiControlCommands = commands;

    // Create follow-up messages for the second API call
    const followUpMessages: ChatCompletionMessageParam[] = [...messages];

    // Add assistant message with tool_calls
    followUpMessages.push({
      role: 'assistant',
      content: responseText || null,
      tool_calls: completion.choices[0].message.tool_calls
    } as ChatCompletionMessageParam);

    // Add tool response messages
    for (const tool of toolResults) {
      followUpMessages.push({
        role: 'tool',
        tool_call_id: tool.tool_call_id,
        content: tool.output
      } as ChatCompletionMessageParam);
    }

    // Log for debugging (optional)
    logger.debug('followUpMessages:', JSON.stringify(followUpMessages, null, 2));

    const finalCompletion = await openai.chat.completions.create({
      model: RESPONSE_MODEL,
      messages: followUpMessages,
      temperature: 0.7,
      max_tokens: 2048,
    });

    responseText = finalCompletion.choices[0].message.content || '';
  }

  await threadManager.addMessageToThread(threadId, responseText, 'assistant');
  return { responseText, uiControlCommands };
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
  try {
    logger.info(`Generating AI response for chat ${chatId}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);
    logger.info(`Attachments count: ${attachments.length}`);

    // Step 1: Get client context if available
    const clientDetails = await clientContextService.getClientDetailsForChat(chatId);

    // Step 2: Get or create the thread for this chat and ensure it's synced with history
    const threadId = await threadManager.syncThreadWithChatHistory(chatId);
    logger.info(`Using thread ${threadId} for chat ${chatId}`);

    // Step 3: Get conversation history for intent classification
    const conversationHistory = await getConversationHistory(threadId);

    // Step 4: Classify user intent and transaction stage (runs in parallel with thread sync)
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

    // Step 7: Add the current user message to the thread
    await threadManager.addMessageToThread(threadId, formattedUserMessage, 'user');

    // Decide whether to use the thread-based approach or direct completion
    const useThreadApproach = process.env.USE_THREAD_APPROACH === 'true';

    let responseText: string;
    let uiControlCommands: any[] | null = null;

    if (useThreadApproach) {
      // Thread-based approach (using Assistants API)
      const result = await generateThreadBasedResponse(
        threadId,
        expertPrompt,
        attachments,
        text,
        intentClassification
      );
      responseText = result.responseText;
      uiControlCommands = result.uiControlCommands;
    } else {
      // Direct completion approach (faster)
      const result = await generateDirectCompletionResponse(
        threadId,
        expertPrompt,
        formattedUserMessage,
        conversationHistory,
        attachments,
        text,
        intentClassification
      );
      responseText = result.responseText;
      uiControlCommands = result.uiControlCommands;
    }

    // Process the AI response (adds prefix, extracts UI controls)
    return processAIResponse(
      responseText,
      uiControlCommands,
      attachments, 
      text, 
      intentClassification
    );
  } catch (error) {
    logger.error('Error generating AI response:', error);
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

    // Create a temporary thread
    const thread = await openai.beta.threads.create();

    // Add previous messages to the thread
    if (chatHistory && chatHistory.length > 0) {
      for (const msg of chatHistory) {
        await openai.beta.threads.messages.create(thread.id, {
          role: msg.role === 'assistant' ? 'assistant' : 'user',
          content: msg.content
        });
      }
    }

    // Add the expert system prompt
    await openai.beta.threads.messages.create(thread.id, {
      role: 'user',
      content: `[SYSTEM PROMPT - NOT VISIBLE TO USER]\n${expertPrompt}\n[END SYSTEM PROMPT]`
    });

    // Add the current user message to the thread
    await openai.beta.threads.messages.create(thread.id, {
      role: 'user',
      content: formattedUserMessage
    });

    // Determine which tools to enable
    const tools = [...getAllTools()];

    // Run the assistant
    const run = await openai.beta.threads.runs.create(thread.id, {
      assistant_id: ASSISTANT_ID,
      tools,
    });

    // Process the run and tool calls
    let runStatus = await openai.beta.threads.runs.retrieve(thread.id, run.id);
    let uiControlCommands = null;

    // Wait for completion or tool calls
    while (
      !['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status) &&
      runStatus.status !== 'requires_action'
      ) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      runStatus = await openai.beta.threads.runs.retrieve(thread.id, run.id);
    }

    // Handle tool calls
    if (runStatus.status === 'requires_action') {
      if (
        runStatus.required_action &&
        runStatus.required_action.type === 'submit_tool_outputs' &&
        runStatus.required_action.submit_tool_outputs.tool_calls
      ) {
        const toolCalls = runStatus.required_action.submit_tool_outputs.tool_calls;

        // Process the tool calls
        const { toolResults, uiControlCommands: commands } = await handleToolCalls(
          toolCalls,
          attachments,
          text
        );

        uiControlCommands = commands;

        // Submit tool outputs
        await openai.beta.threads.runs.submitToolOutputs(
          thread.id,
          run.id,
          { tool_outputs: toolResults }
        );

        // Continue polling
        while (
          !['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status)
          ) {
          await new Promise(resolve => setTimeout(resolve, 1000));
          runStatus = await openai.beta.threads.runs.retrieve(thread.id, run.id);
        }
      }
    }

    // Handle errors
    if (runStatus.status !== 'completed') {
      throw new Error(`Assistant run ${runStatus.status}: ${runStatus.last_error?.message || 'Unknown error'}`);
    }

    // Get the response
    const messages = await openai.beta.threads.messages.list(thread.id, {
      order: 'desc',
      limit: 1
    });

    const latestMessage = messages.data.find(msg => msg.role === 'assistant');

    if (!latestMessage || !latestMessage.content || !latestMessage.content.length) {
      throw new Error('No response received from assistant');
    }

    // Extract text content
    const responseText = extractTextContent(latestMessage.content);

    // Process the AI response
    const result = processAIResponse(
      responseText,
      uiControlCommands,
      attachments, 
      text, 
      intentClassification
    );

    // Clean up the temporary thread
    try {
      await openai.beta.threads.del(thread.id);
    } catch (cleanupError) {
      logger.warn(`Error cleaning up temporary thread ${thread.id}:`, cleanupError);
    }

    return result;
  } catch (error) {
    logger.error('Error in legacy generateAIResponse:', error);
    return {
      responseText: "I'm sorry, I encountered an error processing your request. Please try again.",
      uiControlJSON: null,
    };
  }
}