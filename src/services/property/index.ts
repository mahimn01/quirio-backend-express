/**
 * @file Property service exports
 * Centralizes access to all property-related services
 */

import propertyApiService from './propertyApiService';
import propertySearchService from './propertySearchService';
import propertyLookupService from './propertyLookupService';
import propertyComparisonService from './propertyComparisonService';
import marketAnalysisService from './marketAnalysisService';
import { extractLocationFromText } from './utils';

/**
 * Service for property data operations
 */
export const propertyDataService = {
  // Core API service
  api: propertyApiService,
  
  // Re-export property lookup operations
  lookupPropertyByAddress: propertyLookupService.lookupPropertyByAddress.bind(propertyLookupService),
  
  // Re-export property comparison operations
  getComparableProperties: propertyComparisonService.getComparableProperties.bind(propertyComparisonService),
  
  // Re-export market analysis operations
  getMarketStatistics: marketAnalysisService.getMarketStatistics.bind(marketAnalysisService),
  
  // Re-export property search operations
  searchProperties: propertySearchService.searchProperties.bind(propertySearchService),
  getQuicklistCounts: propertySearchService.getQuicklistCounts.bind(propertySearchService),
  getActiveListings: propertySearchService.getActiveListings.bind(propertySearchService),
  getRecentlySoldProperties: propertySearchService.getRecentlySoldProperties.bind(propertySearchService),
  
  // Enhanced property search methods
  searchByQuicklist: propertySearchService.searchByQuicklist?.bind(propertySearchService),
  searchByMultipleQuicklists: propertySearchService.searchByMultipleQuicklists?.bind(propertySearchService),
  searchByOrQuicklists: propertySearchService.searchByOrQuicklists?.bind(propertySearchService),
  searchByRadius: propertySearchService.searchByRadius?.bind(propertySearchService),
  searchByOwnerPropertyCount: propertySearchService.searchByOwnerPropertyCount?.bind(propertySearchService),
  searchByMLS: propertySearchService.searchByMLS?.bind(propertySearchService),
  getRecentListings: propertySearchService.getRecentListings?.bind(propertySearchService),
  getPreForeclosures: propertySearchService.getPreForeclosures?.bind(propertySearchService),
  getNoticeOfDefaultProperties: propertySearchService.getNoticeOfDefaultProperties?.bind(propertySearchService),
  getPropertiesWithAuctionDates: propertySearchService.getPropertiesWithAuctionDates?.bind(propertySearchService),
  getVacantProperties: propertySearchService.getVacantProperties?.bind(propertySearchService),
  getMailingAddressVacantProperties: propertySearchService.getMailingAddressVacantProperties?.bind(propertySearchService),
  getNotVacantNotOwnerOccupiedProperties: propertySearchService.getNotVacantNotOwnerOccupiedProperties?.bind(propertySearchService),
  getResidentialVacantLandProperties: propertySearchService.getResidentialVacantLandProperties?.bind(propertySearchService),
  getPropertiesWithSpecificLoanTypes: propertySearchService.getPropertiesWithSpecificLoanTypes?.bind(propertySearchService),
  getOffMarketPropertiesWithSpecificLoanTypes: propertySearchService.getOffMarketPropertiesWithSpecificLoanTypes?.bind(propertySearchService),
  getSingleFamilyProperties: propertySearchService.getSingleFamilyProperties?.bind(propertySearchService),
  getMultiFamilyProperties: propertySearchService.getMultiFamilyProperties?.bind(propertySearchService),
  getOffMarketSubjectToProperties: propertySearchService.getOffMarketSubjectToProperties?.bind(propertySearchService),
  getOnMarketLongListingProperties: propertySearchService.getOnMarketLongListingProperties?.bind(propertySearchService),
  getVacantPreForeclosures: propertySearchService.getVacantPreForeclosures?.bind(propertySearchService),
  getOlderPreForeclosures: propertySearchService.getOlderPreForeclosures?.bind(propertySearchService),
  getSmallVacantProperties: propertySearchService.getSmallVacantProperties?.bind(propertySearchService),
  getMidRangeVacantProperties: propertySearchService.getMidRangeVacantProperties?.bind(propertySearchService),
  getCashBuyerIndividualProperties: propertySearchService.getCashBuyerIndividualProperties?.bind(propertySearchService),
  getCashBuyerCorporateProperties: propertySearchService.getCashBuyerCorporateProperties?.bind(propertySearchService),
  buildComplexSearch: propertySearchService.buildComplexSearch?.bind(propertySearchService),
  
  // Utility functions
  extractLocationFromText
};

export default propertyDataService;

// Export types
export * from './types';