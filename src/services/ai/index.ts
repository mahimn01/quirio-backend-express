/**
 * @file AI Service exports
 * Central access point for all AI-related functionality
 */

import * as intentClassificationService from './intentClassificationService';
import * as expertPromptService from './expertPromptService';
import threadManagerService from './memory/threadManagerService';
import { isListingAttachment, isFileAttachment, isLinkAttachment } from './types';
import { AIErrorHandler, aiErrorHandler } from './aiErrorHandler';

// Export types
export * from './types';

// Export formatters
export * from './formatters';

// Export tools
export * from './tools';

// Export services
export {
  intentClassificationService,
  expertPromptService,
  threadManagerService,
  AIErrorHandler,
  aiErrorHandler
};

// Export type guards
export {
  isListingAttachment,
  isFileAttachment,
  isLinkAttachment
};

// Export main methods for backward compatibility
export const classifyIntent = intentClassificationService.classifyIntent;
export const createExpertPrompt = expertPromptService.createExpertPrompt;