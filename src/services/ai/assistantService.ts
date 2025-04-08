/**
 * @file EnhancedAssistantService.ts
 * Fixed implementation ensuring knowledge gathering results are properly used in responses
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
import { ClientDetails } from '../client/types';
import { getKnowledgeTools, getActionTools } from './tools/definitions';

import {
  formatUserMessage,
  formatMessageWithContentBlocks,
  formatMessagesWithAttachments,
} from './formatters/messageFormatter';
import {
  extractTextContent,
} from './formatters/responseFormatter';
import { getAllTools } from './tools/definitions';
import handleToolCalls from './tools/handlers';
import { convertAttachmentsToClaudeFormat } from './utils/attachmentHandler';
import streamingService from '../streamingService';

// Import types
import {
  MessageAttachment,
  AIResponse,
  ThreadResponse,
  ChatCompletionMessageParam,
  StreamingOptions,
  ClaudeToolCall,
  ToolCallPosition,
} from './types';

import {
  Message,
  KnowledgeSource,
  MessageStatus,
  MessagePhase,
} from '../../models/message.model';
import websocketService from '../websocketService';

// Update ThreadResponse interface to include the additional properties
interface ExtendedThreadResponse extends ThreadResponse {
  knowledgeGathered?: boolean;
  knowledgeToolResults?: number;
}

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
export async function processToolResults(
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
 * Enhanced knowledge gathering function with multi-round iteration and deep exploration
 * Performs a thorough gathering of knowledge in multiple rounds to ensure comprehensive results
 */
export async function gatherKnowledgeForQuery(
  userQuery: string,
  intentData: IntentClassification,
  attachments: MessageAttachment[] = [],
  chatId: string,
  threadId: string,
  messageId: string, // Added to track message for updates
  clientDetails?: ClientDetails | null,
): Promise<{
  gatheredKnowledge: string;
  knowledgeSources: KnowledgeSource[];
  toolResults: any[];
  knowledgeSummary: string;
}> {
  const startTime = Date.now();
  logger.info(
    `Starting enhanced knowledge gathering phase for query: ${userQuery.substring(0, 50)}...`,
  );

  try {
    // Get knowledge tools
    const knowledgeTools = getKnowledgeTools();
    logger.info(
      `Using ${knowledgeTools.length} knowledge tools for background gathering`,
    );

    // Initialize knowledge tracking
    let gatheredKnowledge = '';
    let knowledgeSources: KnowledgeSource[] = [];
    const toolResults: any[] = [];
    let knowledgeSummary = '';

    // Get conversation history
    const conversationHistory =
      await threadManager.getConversationHistory(threadId);

    // Define iteration phases for sophisticated gathering
    const gatheringPhases = [
      {
        name: 'Initial Exploration',
        prompt: `You are an expert real estate AI assistant working in knowledge gathering mode.
Your task is to GATHER ESSENTIAL FACTS AND INFORMATION needed to provide a comprehensive response to the user's query.
USE ONLY THE AVAILABLE TOOLS TO GATHER INFORMATION - DO NOT GENERATE A RESPONSE YET.

The user's query is: "${userQuery}"

The user's intent has been classified as: ${intentData.primaryIntent}
Transaction stage: ${intentData.transactionStage || 'not_applicable'}

FOCUS ON GATHERING:
- Key market data and statistics relevant to the query
- Essential property information that addresses core needs
- Critical regulatory or legal details that impact the situation
- Foundational knowledge required to answer the query

USE PRECISION IN YOUR TOOL QUERIES. For example:
- When using retrieve_real_estate_knowledge, specify exact data points needed
- For lookup_property_data, include specific parameters like location, price range, etc.
- For retrieve_document_content, identify precisely what content is most relevant

STRUCTURE YOUR FINDINGS under clear headings like "MARKET DATA:", "PROPERTY INFORMATION:", etc.
DO NOT include opinions, advice, or conclusions - focus ONLY on factual information.`,
        maxTools: 3,
        maxTokens: 6000,
        temperature: 0.3,
      },
      {
        name: 'Deep Knowledge Exploration',
        prompt: `You are an expert real estate AI assistant working in DEEP knowledge gathering mode.
Your task is to build upon initial findings and EXPLORE MORE SPECIFIC, DETAILED INFORMATION needed for a comprehensive response.
USE ONLY THE AVAILABLE TOOLS TO GATHER INFORMATION - DO NOT GENERATE A RESPONSE YET.

The user's query is: "${userQuery}"

The user's intent has been classified as: ${intentData.primaryIntent}
Transaction stage: ${intentData.transactionStage || 'not_applicable'}

INITIAL KNOWLEDGE GATHERED:
${gatheredKnowledge}

NOW FOCUS ON FILLING KNOWLEDGE GAPS AND EXPLORING DEEPER:
- Identify what specific information is still missing from the initial exploration
- Look for nuanced market trends or comparative data points
- Gather more granular property details or specifications
- Find supporting evidence for potential recommendations
- Address any contradictions or inconsistencies in gathered information

USE HIGHLY SPECIFIC TOOL QUERIES FOR DEEPER EXPLORATION. For example:
- "Year-over-year appreciation rates for 3-bedroom homes in [specific neighborhood]"
- "Detailed zoning restrictions for mixed-use development in [specific area]"
- "Historical sales data for properties with similar characteristics"

CLEARLY LABEL NEW INFORMATION as "ADDITIONAL FINDINGS:" and organize by category.
FOCUS EXCLUSIVELY on gathering facts and data - avoid drawing conclusions or providing guidance.`,
        maxTools: 5,
        maxTokens: 10000,
        temperature: 0.3,
      },
      // In the gatheringPhases array, update the Knowledge Synthesis phase
      {
        name: 'Knowledge Synthesis',
        prompt: `You are an expert real estate AI assistant working in knowledge synthesis mode.
Your task is to SYNTHESIZE and ORGANIZE all gathered information into a structured knowledge base SPECIFICALLY TAILORED to answer this exact query.
DO NOT formulate a general response - focus ONLY on creating a structured knowledge repository that directly addresses the specific question.

The user's query is: "${userQuery}"

The user's intent has been classified as: ${intentData.primaryIntent}
Transaction stage: ${intentData.transactionStage || 'not_applicable'}

ALL GATHERED KNOWLEDGE:
${gatheredKnowledge}

SYNTHESIS INSTRUCTIONS:
1. ORGANIZE the information SPECIFICALLY relevant to the user's query
2. IDENTIFY the most relevant and important data points that directly answer or inform the query
3. FILL any remaining critical knowledge gaps with focused tool use
4. ELIMINATE information that isn't directly related to the specific query
5. FLAG the confidence level of each information point (High/Medium/Low)
6. CREATE a concise executive summary focused ONLY on answering the query (150-300 words)

STRUCTURE THE KNOWLEDGE focusing only on what's needed to answer the specific question asked.
Do not include general information that doesn't directly help answer the query.

FORMAT YOUR OUTPUT WITH THESE SECTIONS:
- SPECIFIC ANSWER: Direct response to the user's query based on gathered knowledge
- SUPPORTING DETAILS: Specific information from gathered knowledge that directly supports the answer
- CONFIDENCE ASSESSMENT: Evaluation of information reliability specific to this query

This synthesis will be used to craft the final response, so ensure it is LASER-FOCUSED on the specific question asked.`,
        maxTools: 2,
        maxTokens: 50000,
        temperature: 0.7,
      },
    ];

    // Process each gathering phase
    for (
      let phaseIndex = 0;
      phaseIndex < gatheringPhases.length;
      phaseIndex++
    ) {
      const phase = gatheringPhases[phaseIndex];

      // Update message in database with current phase and progress
      const phaseProgress = Math.floor(
        (phaseIndex / gatheringPhases.length) * 100,
      );
      await updateKnowledgeProgress(messageId, phaseProgress, phase.name);

      logger.info(
        `Starting knowledge gathering phase: ${phase.name} (${phaseIndex + 1}/${gatheringPhases.length})`,
      );

      // Get updated phase prompt (for phases after the first, include previously gathered knowledge)
      let phasePrompt = phase.prompt;
      if (phaseIndex > 0 && gatheredKnowledge) {
        // Replace placeholder with actual gathered knowledge if it exists in the prompt
        phasePrompt = phasePrompt.replace(
          '${gatheredKnowledge}',
          gatheredKnowledge,
        );
      }

      // Add client context if available
      if (clientDetails) {
        phasePrompt += `\n\nCLIENT CONTEXT:
Client ID: ${clientDetails.id}
Name: ${clientDetails.fullName || 'Unknown'}
Type: ${clientDetails.clientType || 'Unknown'}
Budget Range: ${clientDetails.budgetMin || 'Unknown'} - ${clientDetails.budgetMax || 'Unknown'}
Preferred Locations: ${clientDetails.preferredLocations?.join(', ') || 'Unknown'}
Property Type Interest: ${clientDetails.desiredPropertyType || 'Unknown'}
Bedrooms: ${clientDetails.desiredBedrooms || 'Unknown'}
Bathrooms: ${clientDetails.desiredBathrooms || 'Unknown'}`;
      }

      // Prepare messages for this phase
      const phaseMessages = [
        ...conversationHistory,
        {
          role: 'system', // Change from "user" to "system"
          content: `You are in the ${phase.name.toLowerCase()} gathering phase. 
      Your task is to use knowledge tools to gather information about: "${userQuery}"
      DO NOT formulate a final response in this phase.`,
        },
        {
          role: 'user',
          content: `Please gather detailed information about: ${userQuery}`,
        },
      ];

      // Process attachments for additional context
      let attachmentBlocks: any[] = [];
      if (attachments && attachments.length > 0) {
        try {
          attachmentBlocks =
            await convertAttachmentsToClaudeFormat(attachments);
        } catch (error) {
          logger.error(
            `Error processing attachments for knowledge gathering phase ${phase.name}:`,
            error,
          );
        }
      }

      // Format messages with attachments
      const claudeMessages = formatMessagesWithAttachments(
        phaseMessages as ChatCompletionMessageParam[],
        attachmentBlocks,
      );

      // Convert knowledge tools to Claude format
      const claudeTools =
        claudeService.convertToolsToClaudeFormat(knowledgeTools);

      // API parameters for this knowledge gathering phase
      const apiParams = {
        model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
        max_tokens: phase.maxTokens,
        messages: claudeMessages,
        system: phasePrompt,
        temperature: phase.temperature,
        tools: claudeTools.length > 0 ? claudeTools : undefined,
      };

      // Set up tracking for gathered knowledge in this phase
      let phaseKnowledge = '';
      const phaseToolResults: any[] = [];
      const phaseStartTime = Date.now();

      // Silent streaming options that don't emit to the frontend
      const silentStreamingOptions: StreamingOptions = {
        onStart: () => {
          logger.info(
            `Starting knowledge gathering phase: ${phase.name}`,
          );

          // Update message status in database
          const phaseStatus =
            phaseIndex === 2
              ? MessageStatus.SYNTHESIZING
              : phaseIndex === 1
                ? MessageStatus.GATHERING_DEEP
                : MessageStatus.GATHERING;

          updateMessageStatus(messageId, chatId, phaseStatus);
        },
        onChunk: (chunk: string, fullText: string) => {
          // Just accumulate text without notifying frontend
          phaseKnowledge = fullText;

          // Periodically update the database with partial knowledge
          if (phaseIndex === gatheringPhases.length - 1) {
            // Only store intermediate results during synthesis phase
            updateGatheredKnowledge(messageId, phaseKnowledge);
          }
        },
        onToolCall: (toolCall) => {
          logger.info(
            `Knowledge gathering tool call initiated in phase ${phase.name}: ${toolCall.name} (${toolCall.id})`,
          );

          // Update message with tool usage
          updateMessageWithKnowledgeTool(messageId, chatId, toolCall);
        },
        onToolCallUpdate: (toolCall) => {
          // No frontend notification but track progress
          const phaseDuration = Date.now() - phaseStartTime;
          logger.debug(
            `Knowledge tool running for ${phaseDuration}ms: ${toolCall.name}`,
          );
        },
        onToolCallComplete: (toolCall) => {
          logger.info(
            `Knowledge gathering tool call completed in phase ${phase.name}: ${toolCall.name} (${toolCall.id})`,
          );

          // Update message with tool completion
          updateMessageWithKnowledgeTool(
            messageId,
            chatId,
            toolCall,
            true,
          );
        },
        onComplete: async (fullMessage) => {
          // Extract content from the message
          phaseKnowledge = claudeService.extractTextContent(
            fullMessage.content,
          );
          const toolCalls = claudeService.extractToolCalls(
            fullMessage.content,
          );

          logger.info(
            `Phase ${phase.name} completed with ${toolCalls.length} tool calls and ${phaseKnowledge.length} characters of information`,
          );

          // Process tool calls to get results
          if (toolCalls.length > 0) {
            try {
              const processResult = await processToolResults(
                toolCalls,
                attachments,
                userQuery,
                silentStreamingOptions,
              );
              phaseToolResults.push(...processResult.toolResults);

              // Update knowledgeToolResults in database
              updateKnowledgeToolResults(
                messageId,
                phaseToolResults,
              );
            } catch (error) {
              logger.error(
                `Error processing knowledge gathering tool calls in phase ${phase.name}:`,
                error,
              );
            }
          }

          // Extract knowledge sources and add phase information
          const newSources = extractKnowledgeSources(
            phaseKnowledge,
            phaseToolResults,
            phase.name,
          );
          knowledgeSources = [...knowledgeSources, ...newSources];

          // Update message with gathered knowledge
          await updateGatheredKnowledge(
            messageId,
            phaseKnowledge,
            newSources,
          );

          // For the synthesis phase, extract the summary
          if (phaseIndex === gatheringPhases.length - 1) {
            knowledgeSummary =
              extractKnowledgeSummary(phaseKnowledge);
            await updateKnowledgeSummary(
              messageId,
              knowledgeSummary,
            );
          }
        },
        onError: (error) => {
          logger.error(
            `Error in knowledge gathering phase ${phase.name}:`,
            error,
          );
        },
      };

      // Make the API call with silent streaming
      await claudeService.streamMessage(
        apiParams,
        silentStreamingOptions,
      );

      // Accumulate knowledge and tool results
      gatheredKnowledge +=
        (gatheredKnowledge ? '\n\n' : '') +
        `=== ${phase.name.toUpperCase()} ===\n${phaseKnowledge}`;

      toolResults.push(...phaseToolResults);

      const phaseDuration = Date.now() - phaseStartTime;
      logger.info(
        `Knowledge gathering phase ${phase.name} completed in ${phaseDuration}ms with ${phaseToolResults.length} tool results`,
      );
    }

    // Final update with 100% progress
    await updateKnowledgeProgress(messageId, 100, 'Complete');

    const duration = Date.now() - startTime;
    logger.info(
      `Total knowledge gathering completed in ${duration}ms with ${toolResults.length} tool results and ${knowledgeSources.length} knowledge sources`,
    );

    return {
      gatheredKnowledge: processGatheredKnowledge(
        gatheredKnowledge,
        toolResults,
        userQuery
      ),
      knowledgeSources,
      toolResults,
      knowledgeSummary,
    };
  } catch (error) {
    logger.error('Error in enhanced knowledge gathering:', error);
    // Return empty results on error, allowing the flow to continue
    return {
      gatheredKnowledge: '',
      knowledgeSources: [],
      toolResults: [],
      knowledgeSummary: '',
    };
  }
}

/**
 * Update gathered knowledge in the database
 */
async function updateGatheredKnowledge(
  messageId: string,
  knowledge: string,
  knowledgeSources?: KnowledgeSource[],
): Promise<void> {
  try {
    const updateData: any = { gatheredKnowledge: knowledge };

    if (knowledgeSources && knowledgeSources.length > 0) {
      // Get current message to merge knowledge sources
      const message = await Message.findByPk(messageId);
      if (message) {
        const currentSources = message.knowledgeSources || [];
        updateData.knowledgeSources = [
          ...currentSources,
          ...knowledgeSources,
        ];
      } else {
        updateData.knowledgeSources = knowledgeSources;
      }
    }

    await Message.update(updateData, { where: { id: messageId } });

    logger.debug(
      `Updated gathered knowledge for message ${messageId}: ${knowledge.length} characters`,
    );
  } catch (error) {
    logger.error(
      `Error updating gathered knowledge for message ${messageId}:`,
      error,
    );
  }
}

/**
 * Update knowledge summary in the database
 */
async function updateKnowledgeSummary(
  messageId: string,
  summary: string,
): Promise<void> {
  try {
    await Message.update(
      { knowledgeSummary: summary },
      { where: { id: messageId } },
    );

    logger.debug(
      `Updated knowledge summary for message ${messageId}: ${summary.length} characters`,
    );
  } catch (error) {
    logger.error(
      `Error updating knowledge summary for message ${messageId}:`,
      error,
    );
  }
}

/**
 * Update the knowledge tool results in the database
 */
async function updateKnowledgeToolResults(
  messageId: string,
  toolResults: any[],
): Promise<void> {
  try {
    await Message.update(
      { knowledgeToolResults: toolResults },
      { where: { id: messageId } },
    );

    logger.debug(
      `Updated knowledge tool results for message ${messageId}: ${toolResults.length} results`,
    );
  } catch (error) {
    logger.error(
      `Error updating knowledge tool results for message ${messageId}:`,
      error,
    );
  }
}

/**
 * Update the knowledge progress in the database
 */
async function updateKnowledgeProgress(
  messageId: string,
  progress: number,
  progressLabel?: string,
): Promise<void> {
  try {
    await Message.update(
      {
        knowledgeProgress: progress,
        knowledgeSummary: progressLabel
          ? `${progressLabel}: ${progress}% complete`
          : undefined,
      },
      { where: { id: messageId } },
    );

    logger.debug(
      `Updated knowledge progress for message ${messageId}: ${progress}%`,
    );
  } catch (error) {
    logger.error(
      `Error updating knowledge progress for message ${messageId}:`,
      error,
    );
  }
}

/**
 * Update message with knowledge tool usage
 */
async function updateMessageWithKnowledgeTool(
  messageId: string,
  chatId: string,
  toolCall: ClaudeToolCall,
  isComplete = false,
): Promise<void> {
  try {
    const message = await Message.findByPk(messageId);
    if (!message) return;

    // Initialize knowledgeToolResults if it doesn't exist
    if (!message.knowledgeToolResults) {
      message.knowledgeToolResults = [];
    }

    // Create or update the tool call
    const toolCallIndex = message.knowledgeToolResults.findIndex(
      (t: any) => t.id === toolCall.id,
    );

    const enhancedToolCall = {
      id: toolCall.id,
      name: toolCall.name,
      input: toolCall.input,
      status: isComplete ? 'complete' : 'in_progress',
      timestamp: new Date().toISOString(),
    };

    if (toolCallIndex >= 0) {
      message.knowledgeToolResults[toolCallIndex] = enhancedToolCall;
    } else {
      message.knowledgeToolResults.push(enhancedToolCall);
    }

    await message.save();

    // Optionally emit socket update for knowledge tool progress
    websocketService.emitMessageUpdate(chatId, messageId, {
      knowledgeToolCount: message.knowledgeToolResults.length,
      status: isComplete
        ? MessageStatus.TOOL_COMPLETE
        : MessageStatus.TOOL_RUNNING,
      knowledgePhase: true,
    });

    logger.debug(
      `Updated message ${messageId} with knowledge tool ${toolCall.name} (${isComplete ? 'complete' : 'in progress'})`,
    );
  } catch (error) {
    logger.error(
      `Error updating message with knowledge tool for ${messageId}:`,
      error,
    );
  }
}

/**
 * Update the message status for knowledge gathering phases
 */
async function updateMessageStatus(
  messageId: string,
  chatId: string,
  status: MessageStatus,
): Promise<void> {
  try {
    await Message.update({ status }, { where: { id: messageId } });

    // Emit status update via WebSocket
    websocketService.emitMessageUpdate(chatId, messageId, {
      status,
      knowledgePhase: true,
    });

    logger.debug(`Updated message ${messageId} status to ${status}`);
  } catch (error) {
    logger.error(`Error updating message status for ${messageId}:`, error);
  }
}

/**
 * Extract structured knowledge sources from gathered knowledge and tool results
 * Handles both array-format results and legacy format with improved robustness
 */
export function extractKnowledgeSources(
  knowledge: string,
  toolResults: any[],
  phaseName: string,
): KnowledgeSource[] {
  const sources: KnowledgeSource[] = [];
  const now = new Date();

  try {
    // Extract knowledge chunks by headings (common patterns in gathered knowledge)
    const headingPatterns = [
      /#{1,3}\s+([A-Z][A-Z\s,\-:]+):/g, // Markdown headings with all caps
      /\*\*([A-Z][A-Z\s,\-:]+):\*\*/g, // Bold text headings with all caps
      /([A-Z][A-Z\s,\-:]{3,}):/g, // All caps followed by colon
      /\n([A-Z][A-Z\s\-,]{3,}):\n/g, // All caps surrounded by newlines
    ];

    // Function to extract chunks based on heading patterns
    const extractChunks = (
      text: string,
      pattern: RegExp,
    ): KnowledgeSource[] => {
      const chunks: KnowledgeSource[] = [];
      const matches = [...text.matchAll(pattern)];

      if (matches.length > 0) {
        matches.forEach((match, index) => {
          const title = match[1].trim();
          const startPos = match.index! + match[0].length;
          const endPos =
            index < matches.length - 1
              ? matches[index + 1].index!
              : text.length;

          if (startPos < endPos) {
            const content = text.substring(startPos, endPos).trim();
            if (content.length > 10) {
              // Minimum content length
              chunks.push({
                id: `${phaseName.toLowerCase().replace(/\s+/g, '-')}-${title.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}`,
                type: 'structured_knowledge',
                title: title,
                content: content,
                confidence: 0.85, // Reasonable default
                timestamp: now,
                metadata: {
                  phase: phaseName,
                  extractionMethod: 'heading_pattern',
                  patternType: pattern.toString(),
                },
              });
            }
          }
        });
      }

      return chunks;
    };

    // Try each heading pattern
    for (const pattern of headingPatterns) {
      const chunks = extractChunks(knowledge, pattern);
      if (chunks.length > 0) {
        sources.push(...chunks);
        break; // Use the first pattern that works
      }
    }

    // If no chunks found via headings, try to split by double newlines
    if (sources.length === 0 && knowledge.length > 0) {
      const paragraphs = knowledge
        .split('\n\n')
        .filter((p) => p.trim().length > 100);
      paragraphs.forEach((paragraph, index) => {
        // Try to extract a title from the first line
        const lines = paragraph.split('\n');
        const title =
          lines[0].length < 100
            ? lines[0].trim()
            : `Knowledge Section ${index + 1}`;
        const content =
          lines[0].length < 100
            ? lines.slice(1).join('\n').trim()
            : paragraph;

        if (content.length > 50) {
          sources.push({
            id: `${phaseName.toLowerCase().replace(/\s+/g, '-')}-para-${index}-${Date.now()}`,
            type: 'paragraph_knowledge',
            title: title,
            content: content,
            confidence: 0.7, // Lower confidence for paragraph extraction
            timestamp: now,
            metadata: {
              phase: phaseName,
              extractionMethod: 'paragraph_split',
              index: index,
            },
          });
        }
      });
    }

    // Extract knowledge from tool results with improved format handling
    if (toolResults && toolResults.length > 0) {
      logger.info(
        `Processing ${toolResults.length} tool results for knowledge extraction`,
      );

      toolResults.forEach((result, index) => {
        try {
          // Skip empty results
          if (!result.output || result.output.trim() === '') {
            logger.debug(
              `Empty tool result at index ${index}, skipping`,
            );
            return;
          }

          const parsedOutput = JSON.parse(result.output);
          logger.debug(`Successfully parsed tool result ${index}`);

          // Handle the array format (actual format being returned by API)
          if (Array.isArray(parsedOutput)) {
            logger.info(
              `Processing array-format tool result with ${parsedOutput.length} items`,
            );

            parsedOutput.forEach((item, itemIndex) => {
              if (
                item &&
                item.content &&
                item.content.length > 0
              ) {
                // Extract title from metadata if available
                const title =
                  item.metadata?.title ||
                  item.title ||
                  `Tool Result ${index + 1}-${itemIndex}`;

                // Extract source info if available
                const source =
                  item.metadata?.source ||
                  item.metadata?.documentId ||
                  'tool_call';

                // Create knowledge source
                sources.push({
                  id: `tool-${result.tool_call_id || `call-${index}`}-${itemIndex}-${Date.now()}`,
                  type: 'tool_result',
                  title: title,
                  content: item.content,
                  confidence: 0.9, // Default high confidence for direct API results
                  timestamp: now,
                  metadata: {
                    phase: phaseName,
                    toolName:
                      result.name ||
                      result.tool_call_id ||
                      'unknown_tool',
                    toolCallId:
                      result.tool_call_id ||
                      `call-${index}`,
                    source: source,
                    extractionMethod:
                      'array_format_parsing',
                    documentType:
                      item.metadata?.documentType ||
                      'unknown',
                  },
                });

                logger.debug(
                  `Added knowledge source from array item ${itemIndex}: "${title}" (${item.content.length} chars)`,
                );
              }
            });
          }
          // Handle the legacy format with success/results pattern
          else if (parsedOutput.success && parsedOutput.results) {
            logger.info(
              `Processing legacy success/results format with ${parsedOutput.results.length} results`,
            );

            parsedOutput.results.forEach(
              (resultItem: any, resultIndex: number) => {
                if (
                  resultItem &&
                  resultItem.content &&
                  resultItem.content.length > 0
                ) {
                  sources.push({
                    id: `legacy-${result.tool_call_id || `call-${index}`}-${resultIndex}-${Date.now()}`,
                    type: 'legacy_tool_result',
                    title:
                      resultItem.title ||
                      `Result ${index + 1}-${resultIndex}`,
                    content: resultItem.content,
                    confidence: 0.85, // Slightly lower confidence for legacy format
                    timestamp: now,
                    metadata: {
                      phase: phaseName,
                      toolName:
                        result.name ||
                        result.tool_call_id ||
                        'unknown_tool',
                      toolCallId:
                        result.tool_call_id ||
                        `call-${index}`,
                      source:
                        resultItem.source ||
                        'legacy_tool_call',
                      extractionMethod:
                        'legacy_format_parsing',
                    },
                  });

                  logger.debug(
                    `Added knowledge source from legacy result ${resultIndex}: "${resultItem.title}" (${resultItem.content.length} chars)`,
                  );
                }
              },
            );
          }
          // Handle object format with direct content
          else if (
            parsedOutput.content &&
            typeof parsedOutput.content === 'string' &&
            parsedOutput.content.length > 0
          ) {
            logger.info(
              `Processing object with direct content (${parsedOutput.content.length} chars)`,
            );

            sources.push({
              id: `direct-${result.tool_call_id || `call-${index}`}-${Date.now()}`,
              type: 'direct_content',
              title:
                parsedOutput.title ||
                `Tool Result ${index + 1}`,
              content: parsedOutput.content,
              confidence: 0.8,
              timestamp: now,
              metadata: {
                phase: phaseName,
                toolName:
                  result.name ||
                  result.tool_call_id ||
                  'unknown_tool',
                toolCallId:
                  result.tool_call_id || `call-${index}`,
                source: parsedOutput.source || 'direct_content',
                extractionMethod: 'direct_content_parsing',
              },
            });

            logger.debug(
              `Added knowledge source from direct content: "${parsedOutput.title || 'Untitled'}" (${parsedOutput.content.length} chars)`,
            );
          }
          // Final fallback - try to extract useful text from any other format
          else if (typeof parsedOutput === 'object') {
            // Look for potential content fields using common naming patterns
            const contentFields = [
              'content',
              'text',
              'information',
              'data',
              'body',
              'description',
            ];
            const titleFields = [
              'title',
              'name',
              'heading',
              'subject',
              'topic',
            ];

            // Try to find content in any of the common field names
            for (const field of contentFields) {
              if (
                parsedOutput[field] &&
                typeof parsedOutput[field] === 'string' &&
                parsedOutput[field].length > 50
              ) {
                // Look for a title in common title fields
                let title = `Tool Result ${index + 1}`;
                for (const titleField of titleFields) {
                  if (
                    parsedOutput[titleField] &&
                    typeof parsedOutput[titleField] ===
                      'string'
                  ) {
                    title = parsedOutput[titleField];
                    break;
                  }
                }

                // Create knowledge source from found content
                sources.push({
                  id: `fallback-${result.tool_call_id || `call-${index}`}-${Date.now()}`,
                  type: 'fallback_content',
                  title: title,
                  content: parsedOutput[field],
                  confidence: 0.75,
                  timestamp: now,
                  metadata: {
                    phase: phaseName,
                    toolName:
                      result.name ||
                      result.tool_call_id ||
                      'unknown_tool',
                    toolCallId:
                      result.tool_call_id ||
                      `call-${index}`,
                    source: 'fallback_parsing',
                    extractionMethod:
                      'fallback_field_search',
                    field: field,
                  },
                });

                logger.debug(
                  `Added knowledge source from fallback field "${field}": "${title}" (${parsedOutput[field].length} chars)`,
                );
                break; // Use the first valid content field found
              }
            }
          }
        } catch (e) {
          // If parsing fails, try to extract useful text from the raw output
          logger.warn(
            `Error parsing tool result ${index}: ${e instanceof Error ? e.message : 'Unknown error'}`,
          );

          if (
            typeof result.output === 'string' &&
            result.output.length > 50
          ) {
            // Clean the output by removing obvious JSON syntax if it fails to parse
            let cleanedOutput = result.output;
            try {
              // Try to extract content from malformed JSON
              if (result.output.includes('"content":')) {
                const contentMatch =
                  /"content"\s*:\s*"([^"]*)"/g.exec(
                    result.output,
                  );
                if (contentMatch && contentMatch[1]) {
                  cleanedOutput = contentMatch[1];
                  logger.debug(
                    `Extracted content from malformed JSON: ${cleanedOutput.substring(0, 50)}...`,
                  );
                }
              } else if (
                result.output.startsWith('[') &&
                result.output.endsWith(']')
              ) {
                // Try to clean the array syntax and extract text
                cleanedOutput = result.output
                  .replace(/[\[\]{}]/g, '')
                  .replace(/"[^"]*":/g, '')
                  .replace(/,/g, ' ')
                  .replace(/"/g, '')
                  .trim();
                logger.debug(
                  `Cleaned array syntax: ${cleanedOutput.substring(0, 50)}...`,
                );
              }
            } catch (cleaningError) {
              logger.debug(
                `Error cleaning output: ${cleaningError}`,
              );
              // Continue with original output if cleaning fails
            }

            // Create knowledge source from raw output
            sources.push({
              id: `raw-${result.tool_call_id || `call-${index}`}-${Date.now()}`,
              type: 'raw_tool_result',
              title: `Tool Result ${index + 1}`,
              content: cleanedOutput.substring(0, 10000), // Limit length to prevent excessive content
              confidence: 0.6, // Lower confidence for raw parsing
              timestamp: now,
              metadata: {
                phase: phaseName,
                toolName:
                  result.name ||
                  result.tool_call_id ||
                  'unknown_tool',
                toolCallId:
                  result.tool_call_id || `call-${index}`,
                extractionMethod: 'raw_output_extraction',
                parsingError:
                  e instanceof Error
                    ? e.message
                    : 'Unknown error',
              },
            });

            logger.debug(
              `Added knowledge source from raw output: "Tool Result ${index + 1}" (${cleanedOutput.length} chars)`,
            );
          }
        }
      });
    }

    // If we still have no sources but have knowledge, create a single source
    if (sources.length === 0 && knowledge.length > 0) {
      logger.info(
        `No structured sources extracted, creating fallback source from full knowledge text (${knowledge.length} chars)`,
      );

      sources.push({
        id: `${phaseName.toLowerCase().replace(/\s+/g, '-')}-full-${Date.now()}`,
        type: 'full_knowledge',
        title: phaseName,
        content: knowledge,
        confidence: 0.8,
        timestamp: now,
        metadata: {
          phase: phaseName,
          extractionMethod: 'full_content',
        },
      });
    }

    logger.info(
      `Extracted ${sources.length} knowledge sources with total content length: ${sources.reduce((sum, source) => sum + source.content.length, 0)} chars`,
    );
    return sources;
  } catch (error) {
    logger.error(
      `Error extracting knowledge sources: ${error instanceof Error ? error.message : 'Unknown error'}`,
    );
    logger.error(
      error instanceof Error && error.stack
        ? error.stack
        : 'No stack trace available',
    );

    // Return a fallback source with the full knowledge
    if (knowledge.length > 0) {
      return [
        {
          id: `fallback-${Date.now()}`,
          type: 'fallback',
          title: `${phaseName} Knowledge`,
          content: knowledge,
          confidence: 0.5, // Lower confidence for fallback
          timestamp: now,
          metadata: {
            phase: phaseName,
            extractionMethod: 'fallback',
            error:
              error instanceof Error
                ? error.message
                : 'Unknown error',
          },
        },
      ];
    }

    return [];
  }
}

/**
 * Extract a concise summary from the synthesized knowledge
 */
export function extractKnowledgeSummary(knowledge: string): string {
  try {
    // Look for sections with summary-like titles
    const summaryPatterns = [
      /EXECUTIVE\s+SUMMARY:([^#]+)/i,
      /SUMMARY:([^#]+)/i,
      /KEY\s+FINDINGS:([^#]+)/i,
      /CORE\s+KNOWLEDGE:([^#]+)/i,
      /SPECIFIC\s+ANSWER:([^#]+)/i,  // Added for synthesis pattern
    ];

    for (const pattern of summaryPatterns) {
      const match = knowledge.match(pattern);
      if (match && match[1] && match[1].trim().length > 50) {
        return match[1].trim();
      }
    }

    // If no summary found, try to take the first substantial paragraph
    const paragraphs = knowledge.split('\n\n');
    for (const paragraph of paragraphs) {
      if (
        paragraph.trim().length > 100 &&
        paragraph.trim().length < 1000
      ) {
        return paragraph.trim();
      }
    }

    // If still no suitable summary, take the first 500 characters as a last resort
    if (knowledge.length > 0) {
      return (
        knowledge.trim().substring(0, 500) +
        (knowledge.length > 500 ? '...' : '')
      );
    }

    return '';
  } catch (error) {
    logger.error('Error extracting knowledge summary:', error);
    return knowledge.length > 0 ? knowledge.substring(0, 300) + '...' : '';
  }
}

/**
 * Process the gathered knowledge into a structured format that directly addresses the user query
 * Handles multiple result formats with improved robustness
 *
 * @param knowledge - The gathered text-based knowledge
 * @param toolResults - Array of tool results from API calls
 * @param userQuery - The original user query to contextualize the knowledge
 * @returns Formatted knowledge string
 */
export function processGatheredKnowledge(
  knowledge: string,
  toolResults: any[],
  userQuery = '',
): string {
  logger.info(
    `Processing gathered knowledge: ${knowledge ? knowledge.length : 0} chars of text, ${toolResults ? toolResults.length : 0} tool results`,
  );

  // If knowledge is empty, extract from tool results
  if (!knowledge || knowledge.trim().length === 0) {
    logger.info(
      `No text knowledge provided, attempting to extract from ${toolResults?.length || 0} tool results`,
    );

    // Track what we extract for detailed logging
    const extractionResults: {
      source: string;
      format: string;
      contentLength: number;
    }[] = [];

    const extractedKnowledge = toolResults
      .map((result, index) => {
        try {
          // Check if output is valid
          if (
            !result.output ||
            typeof result.output !== 'string' ||
            result.output.trim() === ''
          ) {
            logger.debug(
              `Tool result ${index} has empty output, skipping`,
            );
            return '';
          }

          // Try to parse as JSON
          const parsedOutput = JSON.parse(result.output);

          // CASE 1: Handle array format (the actual format being returned by API)
          if (Array.isArray(parsedOutput)) {
            const extractedContent = parsedOutput
              .map((item) => {
                // Ensure we have valid content
                if (
                  !item ||
                  !item.content ||
                  typeof item.content !== 'string'
                ) {
                  return '';
                }

                // Format with title if available
                const title =
                  item.metadata?.title || item.title;
                if (title) {
                  return `## ${title}\n\n${item.content}`;
                }
                return item.content;
              })
              .filter(Boolean) // Remove empty content
              .join('\n\n');

            // Track what we extracted
            if (extractedContent) {
              extractionResults.push({
                source: `tool_${index}`,
                format: 'array_format',
                contentLength: extractedContent.length,
              });
            }

            logger.debug(
              `Extracted ${extractedContent.length} chars from array result with ${parsedOutput.length} items`,
            );
            return extractedContent;
          }

          // CASE 2: Handle success/results format (legacy format)
          else if (parsedOutput.success && parsedOutput.results) {
            const extractedContent = parsedOutput.results
              .map((r: any) => {
                // Ensure we have valid content
                if (
                  !r ||
                  !r.content ||
                  typeof r.content !== 'string'
                ) {
                  return '';
                }

                // Format with title if available
                if (r.title) {
                  return `## ${r.title}\n\n${r.content}`;
                }
                return r.content;
              })
              .filter(Boolean) // Remove empty content
              .join('\n\n');

            // Track what we extracted
            if (extractedContent) {
              extractionResults.push({
                source: `tool_${index}`,
                format: 'success_results_format',
                contentLength: extractedContent.length,
              });
            }

            logger.debug(
              `Extracted ${extractedContent.length} chars from success/results format with ${parsedOutput.results.length} results`,
            );
            return extractedContent;
          }

          // CASE 3: Handle direct content object
          else if (
            parsedOutput.content &&
            typeof parsedOutput.content === 'string'
          ) {
            const title = parsedOutput.title;
            const extractedContent = title
              ? `## ${title}\n\n${parsedOutput.content}`
              : parsedOutput.content;

            // Track what we extracted
            if (extractedContent) {
              extractionResults.push({
                source: `tool_${index}`,
                format: 'direct_content_object',
                contentLength: extractedContent.length,
              });
            }

            logger.debug(
              `Extracted ${extractedContent.length} chars from direct content object`,
            );
            return extractedContent;
          }

          // CASE 4: Try to find content in any property with a string value
          else if (
            typeof parsedOutput === 'object' &&
            parsedOutput !== null
          ) {
            // Look for potential content properties by common names
            const contentFields = [
              'content',
              'text',
              'information',
              'data',
              'body',
              'description',
            ];
            const titleFields = [
              'title',
              'name',
              'heading',
              'subject',
              'topic',
            ];

            // Try each content field name
            for (const field of contentFields) {
              if (
                parsedOutput[field] &&
                typeof parsedOutput[field] === 'string' &&
                parsedOutput[field].length > 0
              ) {
                // Look for a title
                let title = null;
                for (const titleField of titleFields) {
                  if (
                    parsedOutput[titleField] &&
                    typeof parsedOutput[titleField] ===
                      'string'
                  ) {
                    title = parsedOutput[titleField];
                    break;
                  }
                }

                const extractedContent = title
                  ? `## ${title}\n\n${parsedOutput[field]}`
                  : parsedOutput[field];

                // Track what we extracted
                if (extractedContent) {
                  extractionResults.push({
                    source: `tool_${index}`,
                    format: `object_field_${field}`,
                    contentLength: extractedContent.length,
                  });
                }

                logger.debug(
                  `Extracted ${extractedContent.length} chars from object field "${field}"`,
                );
                return extractedContent;
              }
            }
          }

          // No recognized format
          logger.debug(
            `Unrecognized format in tool result ${index}, unable to extract content`,
          );
          return '';
        } catch (error) {
          // Parse error - try to extract text directly if possible
          logger.warn(
            `Error parsing tool result ${index}: ${error instanceof Error ? error.message : 'Unknown error'}`,
          );

          // Try to extract readable content even from invalid JSON
          if (
            typeof result.output === 'string' &&
            result.output.length > 0
          ) {
            try {
              // Try to extract content from potentially malformed JSON
              let extractedText = '';

              // Look for content pattern in string
              if (result.output.includes('"content":')) {
                const contentRegex =
                  /"content"\s*:\s*"([^"]*)"/;
                const match = contentRegex.exec(result.output);
                if (match && match[1]) {
                  extractedText = match[1];
                  logger.debug(
                    `Extracted content using regex from malformed JSON: ${extractedText.substring(0, 50)}...`,
                  );
                }
              }

              // If that fails, clean obvious JSON syntax
              if (!extractedText) {
                extractedText = result.output
                  .replace(/[\[\]{}]/g, ' ') // Remove brackets
                  .replace(/"[^"]*":/g, '') // Remove property names
                  .replace(/,/g, ' ') // Replace commas with spaces
                  .replace(/"/g, '') // Remove quotes
                  .replace(/\s+/g, ' ') // Normalize whitespace
                  .trim();
                logger.debug(
                  `Cleaned JSON syntax: ${extractedText.substring(0, 50)}...`,
                );
              }

              // Track what we extracted
              if (extractedText && extractedText.length > 20) {
                // Minimum meaningful length
                extractionResults.push({
                  source: `tool_${index}`,
                  format: 'raw_text_extraction',
                  contentLength: extractedText.length,
                });

                // Only return if we have something substantial
                return extractedText;
              }
            } catch (cleaningError) {
              logger.debug(
                `Error cleaning malformed output: ${cleaningError}`,
              );
            }
          }

          // Failed to extract or clean
          return '';
        }
      })
      .filter(Boolean) // Remove empty results
      .join('\n\n'); // Join with double line breaks

    // Log extraction results for debugging
    if (extractionResults.length > 0) {
      logger.info(
        `Successfully extracted knowledge from ${extractionResults.length} sources:`,
      );
      extractionResults.forEach((result) => {
        logger.info(
          `- Source: ${result.source}, Format: ${result.format}, Length: ${result.contentLength} chars`,
        );
      });
    } else {
      logger.warn('Failed to extract any knowledge from tool results');
    }

    // If we have extracted knowledge, format it with the query
    if (extractedKnowledge && extractedKnowledge.trim().length > 0) {
      logger.info(
        `Formatting ${extractedKnowledge.length} chars of extracted knowledge with user query`,
      );

      // Format with the specific query for context
      return `# GATHERED KNOWLEDGE\n\nInformation specific to query: "${userQuery}"\n\n${extractedKnowledge}`;
    }

    // No knowledge could be extracted
    logger.warn('No knowledge could be extracted from tool results');
    return '';
  }

  // If knowledge already has the appropriate heading with the query, return as is
  if (
    knowledge.includes('GATHERED KNOWLEDGE') &&
    knowledge.includes(userQuery) &&
    userQuery.length > 0
  ) {
    logger.info(
      `Knowledge already properly formatted with query reference, returning as is (${knowledge.length} chars)`,
    );
    return knowledge;
  }

  // Format the knowledge with the user query for better context
  logger.info(
    `Formatting ${knowledge.length} chars of existing knowledge with user query`,
  );

  // Organize with clear headers
  const formattedKnowledge = `# GATHERED KNOWLEDGE\n\nInformation specific to query: "${userQuery}"\n\n${knowledge}`;

  return formattedKnowledge;
}

/**
 * Enhanced generateClaudeResponseWithTools function that properly handles 
 * the two-phase approach and ensures knowledge is incorporated in response
 */
export async function generateClaudeResponseWithTools(
  systemMessage: string,
  messages: any[],
  attachments: MessageAttachment[] = [],
  text: string,
  streamingCallbacks: StreamingOptions = {},
  // New parameters for two-phase approach
  threadId = '',
  intentData?: IntentClassification,
  clientDetails?: ClientDetails | null,
  messageId?: string
): Promise<ExtendedThreadResponse> {
  const startTime = Date.now();
  logger.info(
    `Generating Claude response with enhanced two-phase approach - Start time: ${new Date().toISOString()}`,
  );

  try {
    let gatheredKnowledge = '';
    let knowledgeSources: KnowledgeSource[] = [];
    let knowledgeToolResults: any[] = [];
    let knowledgeSummary = '';

    // Extract chatId from threadId (they're the same in this implementation)
    const chatId = threadId;

    // PHASE 1: Check if we need to wait for knowledge gathering to complete
    // Only relevant if messageId is provided and stream service is being used
    if (messageId) {
      logger.info(`Checking if we need to wait for knowledge gathering for message ${messageId}`);
      
      // Wait for knowledge gathering to complete if it's in progress
      const knowledgeComplete = await streamingService.waitForKnowledgeCompletion(messageId);
      
      if (knowledgeComplete) {
        logger.info(`Knowledge gathering is complete for message ${messageId}, retrieving knowledge`);
        
        // Retrieve gathered knowledge
        const knowledgeData = await streamingService.getGatheredKnowledge(messageId);
        gatheredKnowledge = knowledgeData.gatheredKnowledge;
        knowledgeSummary = knowledgeData.knowledgeSummary;
        knowledgeSources = knowledgeData.knowledgeSources;
        
        logger.info(`Retrieved ${gatheredKnowledge.length} chars of knowledge for response generation`);
      } else {
        logger.warn(`Knowledge gathering did not complete in time for message ${messageId}`);
      }
    }
    
    // PHASE 2: Enhance system message with gathered knowledge
    let enhancedSystemMessage = systemMessage;
    
    // Only add knowledge if it's substantial (more than just headings)
    if (gatheredKnowledge && gatheredKnowledge.length > 100) {
      logger.info(`Enhancing system message with ${gatheredKnowledge.length} chars of gathered knowledge`);
      
      // Format knowledge for optimal Claude usage with clear separators and structured format
      enhancedSystemMessage += `\n\n=== GATHERED KNOWLEDGE FOR THIS QUERY ===\n${gatheredKnowledge}\n=== END GATHERED KNOWLEDGE ===\n\n`;
      
      // If we have a knowledge summary, add it separately
      if (knowledgeSummary && knowledgeSummary.length > 0) {
        enhancedSystemMessage += `\n=== KNOWLEDGE SUMMARY ===\n${knowledgeSummary}\n=== END KNOWLEDGE SUMMARY ===\n\n`;
      }
      
      // Add specific instructions for using the knowledge
      enhancedSystemMessage += `\nIMPORTANT: Base your response on the gathered knowledge above. Start your response by directly addressing the query using this knowledge. Do not mention that you're using "gathered knowledge" - simply incorporate the information naturally in your response.`;
    } else {
      logger.info(`No substantial knowledge to add to system message`);
    }

    // PHASE 3: Response Generation
    // Prepare API parameters for response phase

	// ONLY GET ACTION TOOLS (FOR NOW.... We can later provide knowledge tools for more knowledge aswell.)
    const actionTools = getActionTools();
    const claudeTools = claudeService.convertToolsToClaudeFormat(actionTools);

    const apiParams = {
      model: process.env.CLAUDE_MODEL || 'claude-3-7-sonnet-20250219',
      max_tokens: parseInt(process.env.CLAUDE_MAX_TOKENS || '50000', 10),
      messages: messages,
      system: enhancedSystemMessage,
      temperature: 0.7,
      tools: claudeTools.length > 0 ? claudeTools : undefined,
    };

    logger.info(
      `Starting response generation phase with ${claudeTools.length} action tools and ${gatheredKnowledge ? 'with' : 'without'} knowledge enhancement`,
    );

	logger.info(
	  `API Parameters for response generation: ${JSON.stringify(apiParams, null, 2)}`,
	);
	// Log the Entire System Prompt and Messages.
	logger.info(
		`
		Complete System Message: ${enhancedSystemMessage}
		Messages: ${JSON.stringify(messages, null, 2)}
		`
	);

    // Create local variables to track response
    let currentResponseText = '';
    const currentToolCalls: ClaudeToolCall[] = [];
    let toolCallPositions: ToolCallPosition[] = [];
    let uiControlCommands: any[] | null = null;
    let toolResults: any[] = [];

    // Enhanced callbacks that support two-phase approach
    const enhancedStreamingOptions: StreamingOptions = {
      onStart: () => {
        logger.info(`Starting response phase`);

        // Only trigger onStart callback if provided
        if (streamingCallbacks.onStart) {
          streamingCallbacks.onStart();
        }
      },

      onChunk: (chunk: string, fullText: string) => {
        currentResponseText = fullText;

        // Forward to original callback if provided
        if (streamingCallbacks.onChunk) {
          streamingCallbacks.onChunk(chunk, fullText);
        }
      },

      onToolCall: (toolCall) => {
        // Track tool calls
        currentToolCalls.push({ ...toolCall });

        // Forward to original callback for visible action tools
        if (streamingCallbacks.onToolCall) {
          streamingCallbacks.onToolCall(toolCall);
        }
      },

      onToolCallUpdate: (toolCall) => {
        // Update tracked tool call
        const index = currentToolCalls.findIndex(
          (tc) => tc.id === toolCall.id,
        );
        if (index >= 0) {
          currentToolCalls[index] = { ...toolCall };
        }

        // Forward to original callback for visible action tools
        if (streamingCallbacks.onToolCallUpdate) {
          streamingCallbacks.onToolCallUpdate(toolCall);
        }
      },

      onToolCallComplete: (toolCall) => {
        // Update tracked tool call status
        const index = currentToolCalls.findIndex(
          (tc) => tc.id === toolCall.id,
        );
        if (index >= 0) {
          currentToolCalls[index] = {
            ...toolCall,
            status: 'ready',
          };
        } else {
          currentToolCalls.push({
            ...toolCall,
            status: 'ready',
          });
        }

        // Forward to original callback for visible action tools
        if (streamingCallbacks.onToolCallComplete) {
          streamingCallbacks.onToolCallComplete(toolCall);
        }
      },

      onComplete: async (fullMessage) => {
        // Extract text content for the final response
        if (fullMessage && fullMessage.content) {
          currentResponseText = claudeService.extractTextContent(
            fullMessage.content,
          );

          // Extract tool calls if content is an array
          const toolCalls =
            Array.isArray(fullMessage.content)
              ? claudeService.extractToolCalls(fullMessage.content)
              : [];

          // Process any tool calls that were found
          if (toolCalls && toolCalls.length > 0) {
            try {
              logger.info(
                `Processing ${toolCalls.length} tool calls from response`,
              );
              const processResult = await processToolResults(
                toolCalls,
                attachments,
                text,
                {}, // No streaming callbacks needed
              );

              toolResults = processResult.toolResults || [];
              uiControlCommands = processResult.uiControlCommands;
              
              logger.info(
                `Successfully processed tool calls, got ${toolResults.length} results`,
              );
            } catch (toolError) {
              logger.error(
                `Error processing tool results during completion: ${toolError}`,
                toolError,
              );
            }
          }
        }

        // Call original onComplete if provided
        if (streamingCallbacks.onComplete) {
          await streamingCallbacks.onComplete(fullMessage);
        }
      },

      onError: (error) => {
        logger.error(`Error in Claude API response phase:`, error);

        if (streamingCallbacks.onError) {
          streamingCallbacks.onError(error);
        }
      },
    };

    // Make the API call with streaming
    await claudeService.streamMessage(apiParams, enhancedStreamingOptions);

    const totalDuration = Date.now() - startTime;
    logger.info(
      `Total response generation completed in ${totalDuration}ms`,
    );

    return {
      responseText: currentResponseText.trim(),
      uiControlCommands,
      toolResults,
      toolCallPositions,
      knowledgeGathered: gatheredKnowledge.length > 0,
      knowledgeToolResults: knowledgeToolResults.length,
    } as ExtendedThreadResponse;
  } catch (error) {
    logger.error(
      'Error generating Claude response with two-phase approach:',
      error,
    );
    throw error;
  }
}

/**
 * Generate AI response using the enhanced expert system with advanced knowledge gathering
 * Primary entry point for the assistant service
 */
export async function generateAIResponseForChat(
  chatId: string,
  text: string,
  attachments: MessageAttachment[] = [],
  streamingCallbacks: StreamingOptions = {},
  userId?: string,
): Promise<AIResponse> {
  const startTime = Date.now();

  try {
    logger.info(
      `Generating AI response for chat ${chatId}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`,
    );

    // Step 1: Get client context if available
    const clientDetails =
      await clientContextService.getClientDetailsForChat(chatId);

    // Step 2: Get or create the thread for this chat
    const threadId = await threadManager.syncThreadWithChatHistory(chatId);

    // Step 3: Get conversation history for intent classification
    const conversationHistory =
      await threadManager.getConversationHistory(threadId);

    // Step 4: Classify user intent and transaction stage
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

    // Step 5: Create expert prompt based on intent and client context
    const expertPrompt = await createExpertPrompt(
      text,
      intentClassification,
      clientDetails,
      threadId,
      userId,
    );

    // Step 6: Format the user message with attachment details
    const formattedUserMessage = formatUserMessage(text, attachments);

    // Step 7: Add message to thread history before generating response
    await threadManager.addMessageToThread(
      threadId,
      formattedUserMessage,
      'user',
    );

    // Step 8: Check if we have a messageId from streaming callbacks for knowledge tracking
    const messageId =
      'messageId' in streamingCallbacks
        ? (streamingCallbacks as any).messageId
        : undefined;

    // Step 9: Prepare all messages with context
    const allMessages: ChatCompletionMessageParam[] = [];
    const clientContextMessage =
      await threadManager.getClientContextMessage(threadId);

    if (clientContextMessage) {
      allMessages.push(clientContextMessage);
    }

    allMessages.push(...conversationHistory);
    allMessages.push({
      role: 'user',
      content: formattedUserMessage,
    });

    // Process attachments for Claude format
    let attachmentBlocks = [];
    if (attachments && attachments.length > 0) {
      try {
        attachmentBlocks =
          await convertAttachmentsToClaudeFormat(attachments);
      } catch (error) {
        logger.error('Error processing attachments for Claude:', error);
      }
    }

    // Format the messages with attachment blocks
    const claudeMessages = formatMessagesWithAttachments(
      allMessages,
      attachmentBlocks,
    );

    // Generate response with knowledge integration
    const result = await generateClaudeResponseWithTools(
      expertPrompt,
      claudeMessages,
      attachments,
      text,
      streamingCallbacks,
      threadId,
      intentClassification,
      clientDetails,
      messageId // Pass messageId for knowledge integration
    );

    // Process the AI response
    const processedResponse = {
      responseText: result.responseText,
      uiControlJSON: result.uiControlCommands 
        ? JSON.stringify({
            commands: result.uiControlCommands,
            metadata: {
              generatedAt: new Date().toISOString(),
              intent: intentClassification?.primaryIntent || 'unknown',
              knowledgeGathered: result.knowledgeGathered || false,
              userQueryLength: text?.length || 0,
            },
          })
        : null,
    };

    // Add the assistant's response to conversation history
    await threadManager.addMessageToThread(
      threadId,
      processedResponse.responseText,
      'assistant',
    );

    const totalDuration = Date.now() - startTime;
    logger.info(
      `Total request handling completed in ${totalDuration}ms with knowledge integration: ${result.knowledgeGathered ? 'YES' : 'NO'}`,
    );

    return processedResponse;
  } catch (error) {
    // Error handling
    const errorDuration = Date.now() - startTime;
    logger.error(
      `Error generating AI response (after ${errorDuration}ms):`,
      error,
    );

    return {
      responseText:
        'I apologize, but I encountered an issue processing your request. Please try again in a moment.',
      uiControlJSON: null,
    };
  }
}