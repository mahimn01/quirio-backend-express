// services/index.ts

// Import from reorganized modules
import * as aiServices from './ai';
import { threadManagerService, intentClassificationService, expertPromptService } from './ai';
import * as propertyServices from './property';
import { propertyLookupService, propertySearchService, propertyComparisonService, marketAnalysisService } from './property';
import clientContextService from './client';
import pdfService from './document';
import * as uiControlService from './ui';

// Re-export internal types for convenience
export type {
  House,
  ListingAttachment,
  FileAttachment,
  LinkAttachment,
  MessageAttachment,
  IntentClassification,
  RealEstateIntent,
  TransactionStage
} from './ai/types';

export type {
  PropertyDetail,
  SearchCriteria,
  SearchOptions,
  Location,
  PriceRange,
  MarketStatistics
} from './property/types';

export type {
  ClientDetails,
  ClientNote
} from './client/types';
export {
  // AI Services
  aiServices as ai,
  threadManagerService,
  intentClassificationService,
  expertPromptService,
  
  // Property Services
  propertyServices as property,
  propertyLookupService,
  propertySearchService,
  propertyComparisonService,
  marketAnalysisService,
  
  // Client Services
  clientContextService,
  
  // Document Services
  pdfService,
  
  // UI Services
  uiControlService
};

// Legacy exports for backward compatibility
export const propertyDataService = propertyServices.default;
export const enhancedAiService = aiServices.assistantService;
export const generateAIResponseForChat = aiServices.generateAIResponseForChat;
export const generateAIResponse = aiServices.generateAIResponse;
export const isListingAttachment = aiServices.isListingAttachment;
export const isFileAttachment = aiServices.isFileAttachment;
export const isLinkAttachment = aiServices.isLinkAttachment;