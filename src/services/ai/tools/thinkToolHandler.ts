/**
 * @file thinkToolHandler.ts
 * Simple handler for the "think" tool that returns the thought as output.
 * This helps Claude externalize its thinking process during complex tasks.
 */

import logger from '../../../lib/logger';
import { ToolResult } from '../types';

/**
 * Handler for the think tool
 * @param toolCallId - The ID of the tool call
 * @param input - The input to the tool, containing the thought
 * @returns The thought structured as a tool result
 */
async function handleThinkToolCall(
  toolCallId: string,
  input: any
): Promise<ToolResult> {
  logger.info(`Executing think tool with ID: ${toolCallId}`);
  
  try {
    // Validate input
    if (!input || !input.thought || typeof input.thought !== 'string') {
      return {
        tool_call_id: toolCallId,
        output: JSON.stringify({
          success: false,
          error: "Invalid input: 'thought' parameter is required and must be a string."
        })
      };
    }

    // Simply return the thought with a success indicator
    // No need for any actual processing - the value is in externalizing Claude's reasoning
    const response = {
      success: true,
      thought: input.thought,
      message: "Thinking process registered successfully."
    };

    logger.info(`Think tool execution complete for ID: ${toolCallId}`);
    
    return {
      tool_call_id: toolCallId,
      output: JSON.stringify(response)
    };
  } catch (error) {
    logger.error(`Error in think tool execution: ${error instanceof Error ? error.message : String(error)}`);
    
    return {
      tool_call_id: toolCallId,
      output: JSON.stringify({
        success: false,
        error: "Failed to process thinking",
        error_details: error instanceof Error ? error.message : String(error)
      })
    };
  }
}

export default handleThinkToolCall;