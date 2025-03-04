/**
 * @file Main tool handler for Claude API
 * Routes tool calls to appropriate specialized handlers
 */

import logger from '../../../lib/logger';
import type { MessageAttachment } from '../../../models/message.model';
import handlePropertyDataToolCall from './propertyToolHandler';
import handleDocumentToolCall from './documentToolHandler';
import handleUIControlToolCall from './uiControlToolHandler';

/**
 * Centralized error handler for tool call errors
 * @param toolCallId - The ID of the tool call
 * @param error - The error that occurred
 * @returns Formatted error response
 */
function handleToolError(toolCallId: string, error: unknown): any {
  const errorMessage = error instanceof Error ? error.message : 'Unknown error';
  const stack = error instanceof Error ? error.stack : undefined;
  
  // Log the error with stack trace for debugging
  logger.error(`Tool call error (${toolCallId}): ${errorMessage}`, { stack });
  
  // Return a formatted error response
  return {
    tool_call_id: toolCallId,
    output: JSON.stringify({
      success: false,
      error: errorMessage
    })
  };
}

/**
 * Process a tool call and parse its arguments
 * @param toolCall - The tool call object from Claude
 * @returns Parsed arguments or throws an error
 */
function parseToolCallArguments(toolCall: any): any {
  try {
    // Claude's tool_use.input is already parsed into an object
    return toolCall.input;
  } catch (error) {
    throw new Error(`Failed to parse tool arguments: ${error instanceof Error ? error.message : 'Invalid JSON'}`);
  }
}

/**
 * Handle all tool calls from Claude
 * Routes each tool call to its specialized handler
 * 
 * @param toolCalls - Array of tool calls from Claude
 * @param attachments - User message attachments
 * @param text - User message text
 * @returns Processed tool responses and UI control commands
 */
async function handleToolCalls(
  toolCalls: any[],
  attachments: MessageAttachment[] = [],
  text = ''
): Promise<{ toolResults: any[]; uiControlCommands: any[] | null }> {
  const toolResults = [];
  let uiControlCommands = null;

  // Process each tool call in parallel for efficiency
  const resultPromises = toolCalls.map(async (toolCall) => {
    const toolCallId = toolCall.id;
    const functionName = toolCall.name; // Claude uses 'name' instead of 'function.name'
    
    try {
      // Parse arguments once to avoid repeated parsing
      const args = parseToolCallArguments(toolCall);
      
      // Route to appropriate handler based on function name
      switch (functionName) {
        case 'generate_ui_controls': {
          const uiResult = await handleUIControlToolCall(toolCallId, args, attachments, text);
          // Store UI commands for potential later use
          uiControlCommands = uiResult.commands;
          return uiResult.response;
        }
          
        case 'retrieve_document_content': {
          return await handleDocumentToolCall(toolCallId, args);
        }
          
        case 'lookup_property_data': {
          return await handlePropertyDataToolCall(toolCallId, args, attachments, text);
        }
          
        default:
          throw new Error(`Unknown tool function: ${functionName}`);
      }
    } catch (error) {
      return handleToolError(toolCallId, error);
    }
  });

  // Wait for all tool calls to complete
  const results = await Promise.all(resultPromises);
  toolResults.push(...results);

  return { toolResults, uiControlCommands };
}

export default handleToolCalls;