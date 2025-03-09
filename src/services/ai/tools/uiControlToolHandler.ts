/**
 * @file UI Control Tool Handler
 * Handles UI control-related tool calls from the OpenAI Assistant
 */

import logger from '../../../lib/logger';
import { generateUIControls } from '../../ui/uiControlService';
import type { MessageAttachment } from '../../../models/message.model';

/**
 * Process UI control tool calls
 * Generates enhanced UI controls based on attachments and context
 * 
 * @param toolCallId - The ID of the tool call
 * @param args - The parsed arguments from the tool call
 * @param attachments - User message attachments
 * @param text - User message text
 * @returns Tool response with enhanced UI commands
 */
async function handleUIControlToolCall(
  toolCallId: string,
  args: any,
  attachments: MessageAttachment[] = [],
  text = ''
): Promise<{ response: any; commands: any[] | null }> {
  try {
    // Validate input arguments
    if (!args.commands || !Array.isArray(args.commands)) {
      throw new Error('Invalid UI control commands: Expected an array');
    }
    
    logger.debug('Processing UI control tool call', { commandCount: args.commands.length });
    logger.info("ID IS:", args.commands[0].id);
    
    // Enhance the commands with attachment information
    const enhancedCommands = generateUIControls(args.commands, attachments, text);
    
    logger.debug('Generated enhanced UI commands', { 
      originalCount: args.commands.length,
      enhancedCount: enhancedCommands.length 
    });
    
    // Return both the tool response and the commands for use in the main handler
    return {
      response: {
        tool_call_id: toolCallId,
        output: JSON.stringify({ success: true, commands: enhancedCommands })
      },
      commands: enhancedCommands
    };
  } catch (error) {
    // Log the error
    logger.error('Error processing UI control tool call:', error);
    
    // Return error response
    return {
      response: {
        tool_call_id: toolCallId,
        output: JSON.stringify({ 
          success: false, 
          error: error instanceof Error ? error.message : 'Failed to process UI controls' 
        })
      },
      commands: null
    };
  }
}

export default handleUIControlToolCall;