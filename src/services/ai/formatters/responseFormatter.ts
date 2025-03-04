/**
 * @file Response Formatter
 * Functions for formatting AI responses and extracting UI controls
 * Optimized for Claude API
 */

import logger from '../../../lib/logger';
import { createUIControlJSON } from '../../../utils/aiMessageProcessor';
import { generateUIControls, inferUIControls } from '../../ui/uiControlService';
import type { MessageAttachment } from '../../../models/message.model';
import { IntentClassification } from '../intentClassificationService';
import { getResponsePrefix } from '../expertPromptService';

/**
 * Process and enhance the AI response
 * Handles UI control extraction and response prefixing
 * 
 * @param responseText - The raw response text from the AI
 * @param uiControlCommands - UI control commands from tool calls
 * @param attachments - User message attachments
 * @param text - User message text
 * @param intentClassification - Intent classification results
 * @returns Processed response with UI controls
 */
export function processAIResponse(
  responseText: string,
  uiControlCommands: any[] | null,
  attachments: MessageAttachment[] = [],
  text = '',
  intentClassification?: IntentClassification
): { responseText: string; uiControlJSON: string | null } {
  try {
    // Add response prefix based on intent if needed
    if (intentClassification) {
      const responsePrefix = getResponsePrefix(intentClassification);
      if (responsePrefix && !responseText.startsWith(responsePrefix)) {
        responseText = responsePrefix + responseText;
      }
    }

    // Process UI control commands
    let uiControlJSON = null;
    
    if (uiControlCommands && uiControlCommands.length > 0) {
      // Create UI control JSON using the commands from tool calls
      uiControlJSON = createUIControlJSON(uiControlCommands);
    } else {
      // Check for JSON blocks in the response that might contain UI control commands
      const jsonPattern = /```json\s*(\{[\s\S]*?\})\s*```/;
      const match = responseText.match(jsonPattern);

      if (match && match[1]) {
        try {
          const jsonData = JSON.parse(match[1]);
          if (jsonData.type === 'ui_control' && Array.isArray(jsonData.commands)) {
            // Generate enhanced UI controls based on attachments
            const enhancedControls = generateUIControls(jsonData.commands, attachments, text);
            uiControlJSON = createUIControlJSON(enhancedControls);

            // Remove the JSON block from the response text
            responseText = responseText.replace(match[0], '').trim();
          }
        } catch (error) {
          logger.error('Error parsing JSON in assistant response:', error);
        }
      }
    }

    // If no UI controls found, but we have attachments, infer UI controls
    if (!uiControlJSON && attachments.length > 0) {
      const uiCommands = inferUIControls(text, attachments);
      if (uiCommands.length > 0) {
        uiControlJSON = createUIControlJSON(uiCommands);
      }
    }

    return { responseText, uiControlJSON };
  } catch (error) {
    logger.error('Error processing AI response:', error);
    return { 
      responseText: responseText || "I'm sorry, an error occurred while processing the response.", 
      uiControlJSON: null 
    };
  }
}

/**
 * Extract text content from Claude's response
 * Optimized for Claude API response format
 * 
 * @param content - The content array from Claude response
 * @returns Concatenated text content
 */
export function extractTextContent(content: any[]): string {
  try {
    // Handle empty or invalid content
    if (!content || !Array.isArray(content) || content.length === 0) {
      return '';
    }
    
    // Extract text from all text blocks in Claude's response
    const textParts = content
      .filter(block => block.type === 'text')
      .map(block => block.text || '');
    
    return textParts.join('\n').trim();
  } catch (error) {
    logger.error('Error extracting text content from response:', error);
    return '';
  }
}