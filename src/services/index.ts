// services/index.ts

// Import from reorganized modules
import * as aiServices from './ai';
import { threadManagerService, intentClassificationService, expertPromptService } from './ai';
import { aiRateLimiter } from './ai/aiRateLimiter';
import * as propertyServices from './property';
import propertyLookupService from './property';
import propertySearchService from './property';
import propertyComparisonService from './property';
import marketAnalysisService from './property';
import clientContextService from './client';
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
  aiRateLimiter,
  
  // Property Services
  propertyServices as property,
  propertyLookupService,
  propertySearchService,
  propertyComparisonService,
  marketAnalysisService,
  
  // Client Services
  clientContextService,
  
  // UI Services
  uiControlService
};

// Legacy exports for backward compatibility
// export const propertyDataService = propertyServices.default;
export const enhancedAiService = aiServices;
export const generateAIResponseForChat = aiServices;
export const isListingAttachment = aiServices;
export const isFileAttachment = aiServices;
export const isLinkAttachment = aiServices;