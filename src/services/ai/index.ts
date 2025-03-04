/**
 * @file AI Service exports
 * Central access point for all AI-related functionality
 */

import * as assistantService from './assistantService';
import * as intentClassificationService from './intentClassificationService';
import * as expertPromptService from './expertPromptService';
import threadManagerService from './threadManagerService';
import { isListingAttachment, isFileAttachment, isLinkAttachment } from './types';

// Export types
export * from './types';

// Export formatters
export * from './formatters';

// Export tools
export * from './tools';

// Export services
export {
  assistantService,
  intentClassificationService,
  expertPromptService,
  threadManagerService
};

// Export type guards
export {
  isListingAttachment,
  isFileAttachment,
  isLinkAttachment
};

// Export main methods for backward compatibility
export const generateAIResponseForChat = assistantService.generateAIResponseForChat;
export const generateAIResponse = assistantService.generateAIResponse;
export const classifyIntent = intentClassificationService.classifyIntent;
export const createExpertPrompt = expertPromptService.createExpertPrompt;
export const getResponsePrefix = expertPromptService.getResponsePrefix;