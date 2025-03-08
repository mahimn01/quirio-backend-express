/**
 * @file Tool exports for the AI service
 * Centralizes access to tool definitions and handlers
 */

// Export tool definitions
export * from './definitions';

// Export tool handlers
export { default as handleToolCalls } from './handlers';
export { default as handlePropertyDataToolCall } from './propertyToolHandler';
export { default as handleDocumentToolCall } from './documentToolHandler';
export { default as handleUIControlToolCall } from './uiControlToolHandler';
export { default as handleClientInfoToolCall } from './clientToolHandler';