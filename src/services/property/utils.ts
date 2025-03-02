/**
 * @file Property Service Utilities
 * Common utility functions for property data operations
 */

import { AxiosError } from 'axios';
import * as crypto from 'crypto';
import logger from '../../lib/logger';
import { House } from '../ai/types';
import { 
  PropertyDetail, 
  SearchCriteria, 
  Address, 
  Location, 
  GeoPoint,
  BuildingCriteria,
  MLSCriteria,
  ValuationCriteria,
  NumericRange,
  DateRange
} from './types';

/**
 * Get a session ID for search criteria or create a new one
 * Uses a cache to maintain session IDs based on criteria hash
 * 
 * @param sessionCache - Map storing session IDs by criteria hash
 * @param searchCriteria - The search criteria to hash
 * @returns A session ID for consistent pagination
 */
export function getSessionId(
  sessionCache: Map<string, string>,
  searchCriteria: SearchCriteria
): string {
  // Create a stable hash of the search criteria
  const criteriaString = JSON.stringify(searchCriteria);
  const criteriaHash = crypto
    .createHash('md5')
    .update(criteriaString)
    .digest('hex');
  
  // Return existing session ID if available
  if (sessionCache.has(criteriaHash)) {
    return sessionCache.get(criteriaHash) as string;
  }
  
  // Create a new session ID
  const sessionId = crypto.randomUUID();
  sessionCache.set(criteriaHash, sessionId);
  
  // Clean up old sessions if cache is too large (prevent memory leaks)
  if (sessionCache.size > 1000) {
    const oldestKeys = Array.from(sessionCache.keys()).slice(0, 100);
    for (const key of oldestKeys) {
      sessionCache.delete(key);
    }
  }
  
  return sessionId;
}

/**
 * Handle API errors consistently with detailed logging
 * 
 * @param error - The error to handle
 * @param message - A message describing the context of the error
 */
export function handleApiError(error: unknown, message: string): void {
  // Handle Axios errors with response data
  if (error instanceof AxiosError && error.response) {
    logger.error(`${message}: Status ${error.response.status}`, {
      data: error.response.data,
      headers: error.response.headers,
      url: error.config?.url,
      method: error.config?.method
    });
  } 
  // Handle Axios errors without response
  else if (error instanceof AxiosError) {
    logger.error(`${message}: Network Error`, {
      message: error.message,
      code: error.code,
      url: error.config?.url,
      method: error.config?.method
    });
  }
  // Handle general errors
  else if (error instanceof Error) {
    logger.error(`${message}: ${error.message}`, {
      stack: error.stack,
      name: error.name
    });
  }
  // Handle unknown error types
  else {
    logger.error(`${message}: Unknown error type`, {
      error: String(error)
    });
  }
}

/**
 * Parse an address string into components
 * Supports multiple address formats
 * 
 * @param addressString - The address string to parse
 * @returns Parsed address components or null if parsing failed
 */
export function parseAddressString(
  addressString: string
): { street: string; city: string; state: string; zip: string } | null {
  // Support multiple address patterns
  const patterns = [
    // Standard format: 123 Main St, City, ST 12345
    /^(.+?),\s*(.+?),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/i,
    
    // Without ZIP: 123 Main St, City, ST
    /^(.+?),\s*(.+?),\s*([A-Z]{2})$/i,
    
    // Alternative spacing: 123 Main St, City ST 12345
    /^(.+?),\s*(.+?)\s+([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/i,
    
    // With suite/apt: 123 Main St #100, City, ST 12345
    /^(.+?(?:#.+?)?),\s*(.+?),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/i,
    
    // With neighborhood: 123 Main St, Neighborhood, City, ST 12345
    /^(.+?),\s*.+?,\s*(.+?),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/i
  ];

  // Try each pattern in order
  for (const pattern of patterns) {
    const match = addressString.match(pattern);
    if (match) {
      return {
        street: match[1].trim(),
        city: match[2].trim(),
        state: match[3].trim().toUpperCase(),
        zip: match[4]?.trim() || '',
      };
    }
  }

  logger.warn(`Could not parse address string: ${addressString}`);
  return null;
}

/**
 * Convert House model to SearchCriteria for property searches
 * 
 * @param house - The house to convert
 * @returns Search criteria based on house properties
 */
export function convertHouseToSearchCriteria(house: House): SearchCriteria {
  const searchCriteria: SearchCriteria = {
    query: `${house.city}, ${house.state}`,
    address: {
      city: { inList: [house.city] },
      state: { equals: house.state },
    },
  };

  // Add ZIP code if available
  if (house.zipCode && searchCriteria.address) {
    searchCriteria.address.zip = { inList: [house.zipCode] };
  }
  
  // Add bedroom criteria if available
  if (house.bedrooms !== undefined) {
    if (!searchCriteria.building) searchCriteria.building = {};
    searchCriteria.building.bedroomCount = { 
      min: house.bedrooms, 
      max: house.bedrooms + 1 
    };
  }
  
  // Add bathroom criteria if available
  if (house.bathrooms !== undefined) {
    if (!searchCriteria.building) searchCriteria.building = {};
    searchCriteria.building.bathroomCount = {
      min: Math.floor(house.bathrooms),
      max: Math.ceil(house.bathrooms),
    };
  }
  
  // Add square footage criteria if available
  if (house.squareFootage) {
    if (!searchCriteria.building) searchCriteria.building = {};
    searchCriteria.building.livingAreaSquareFeet = {
      min: Math.floor(house.squareFootage * 0.9),
      max: Math.ceil(house.squareFootage * 1.1),
    };
  }
  
  // Add year built criteria if available
  if (house.yearBuilt) {
    if (!searchCriteria.building) searchCriteria.building = {};
    searchCriteria.building.yearBuilt = {
      min: house.yearBuilt - 5,
      max: house.yearBuilt + 5
    };
  }
  
  // Add price criteria if available
  if (house.price) {
    searchCriteria.mls = {
      listingPrice: {
        min: Math.floor(house.price * 0.9),
        max: Math.ceil(house.price * 1.1),
      },
    };
  }
  
  // Add property type if available
  if (house.propertyType) {
    searchCriteria.general = {
      propertyTypeDetail: { equals: house.propertyType }
    };
  }

  return searchCriteria;
}

/**
 * Convert PropertyDetail from API to House model
 * 
 * @param property - The property detail to convert
 * @returns Normalized House model
 */
export function convertPropertyToHouse(property: PropertyDetail): House {
  return {
    id: property._id,
    street: property.address.street,
    city: property.address.city,
    state: property.address.state,
    zipCode: property.address.zip,
    
    // Use the first available price source
    price: property.mls?.listingPrice || 
           property.sale?.lastSale?.salePrice || 
           property.valuation?.estimatedValue || 
           0,
    
    // Physical characteristics
    squareFootage: property.building?.livingAreaSquareFeet || 0,
    bedrooms: property.building?.bedroomCount ?? property.building?.bedrooms ?? 0,
    bathrooms: property.building?.bathroomCount ?? 0,
    propertyType: property.general?.propertyTypeDetail || '',
    yearBuilt: property.building?.yearBuilt || 0,
    lotSize: property.lot?.lotSizeSquareFeet || 0,
    stories: property.building?.storyCount || 0,
    architecturalStyle: property.building?.architecturalStyle || '',
    
    // Status and dates
    status: (property.mls?.status?.toLowerCase() as 'active' | 'pending' | 'sold') || 'sold',
    listingDate: property.mls?.listingDate || new Date().toISOString(),
    
    // Location data
    latitude: property.address.latitude || 0,
    longitude: property.address.longitude || 0,
    
    // Additional info
    description: property.mls?.description || '',
    images: property.photos || [],
    
    // Add owner occupied status if available
    ownerOccupied: property.owner?.ownerOccupied || false,
    
    // Add foreclosure status if available
    foreclosureStatus: property.foreclosure?.status || null,
    
    // Add valuation data if available
    estimatedValue: property.valuation?.estimatedValue || 0,
    equityPercent: property.valuation?.equityPercent || 0
  };
}

/**
 * Extract location from text using patterns and common locations
 * 
 * @param text - Text to extract location from
 * @returns Location object if found, null otherwise
 */
export function extractLocationFromText(text: string): { city: string; state: string; zip?: string; county?: string } | null {
  if (!text || typeof text !== 'string') return null;
  
  // Try to extract location from text using simple patterns
  // City and state pattern: City, ST or City ST
  const cityStatePatterns = [
    /\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*),\s*([A-Z]{2})\b/i,
    /\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*)\s+([A-Z]{2})\b/i
  ];
  
  for (const pattern of cityStatePatterns) {
    const match = text.match(pattern);
    if (match) {
      return {
        city: match[1].trim(),
        state: match[2].trim().toUpperCase()
      };
    }
  }
  
  // City, state, zip pattern: City, ST 12345
  const cityStateZipPattern = /\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)\b/i;
  const zipMatch = text.match(cityStateZipPattern);
  if (zipMatch) {
    return {
      city: zipMatch[1].trim(),
      state: zipMatch[2].trim().toUpperCase(),
      zip: zipMatch[3].trim()
    };
  }
  
  // County pattern: County County, ST
  const countyPattern = /\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*)\s+County,\s*([A-Z]{2})\b/i;
  const countyMatch = text.match(countyPattern);
  if (countyMatch) {
    return {
      city: '', // County-level search won't have city
      state: countyMatch[2].trim().toUpperCase(),
      county: countyMatch[1].trim()
    };
  }

  // Try some common cities/states as fallback
  const commonLocations = [
    { term: 'new york', city: 'New York', state: 'NY' },
    { term: 'los angeles', city: 'Los Angeles', state: 'CA' },
    { term: 'chicago', city: 'Chicago', state: 'IL' },
    { term: 'houston', city: 'Houston', state: 'TX' },
    { term: 'phoenix', city: 'Phoenix', state: 'AZ' },
    { term: 'philadelphia', city: 'Philadelphia', state: 'PA' },
    { term: 'san antonio', city: 'San Antonio', state: 'TX' },
    { term: 'san diego', city: 'San Diego', state: 'CA' },
    { term: 'dallas', city: 'Dallas', state: 'TX' },
    { term: 'austin', city: 'Austin', state: 'TX' },
    { term: 'frisco', city: 'Frisco', state: 'TX' },
    { term: 'miami', city: 'Miami', state: 'FL' },
    { term: 'denver', city: 'Denver', state: 'CO' },
    { term: 'seattle', city: 'Seattle', state: 'WA' },
    { term: 'boston', city: 'Boston', state: 'MA' },
    { term: 'atlanta', city: 'Atlanta', state: 'GA' },
    { term: 'nashville', city: 'Nashville', state: 'TN' },
    { term: 'las vegas', city: 'Las Vegas', state: 'NV' },
    { term: 'portland', city: 'Portland', state: 'OR' }
  ];

  const lowerText = text.toLowerCase();
  for (const loc of commonLocations) {
    if (lowerText.includes(loc.term)) {
      return { city: loc.city, state: loc.state };
    }
  }

  return null;
}

/**
 * Create a unique request ID for API calls
 * 
 * @returns UUID for a request
 */
export function createRequestId(): string {
  return crypto.randomUUID();
}

/**
 * Create geographic point for radius searches
 * 
 * @param latitude - Latitude coordinate
 * @param longitude - Longitude coordinate
 * @returns GeoPoint object for radius searches
 */
export function createGeoPoint(latitude: number, longitude: number): GeoPoint {
  return { latitude, longitude };
}

/**
 * Create a numeric range for search criteria
 * 
 * @param min - Minimum value (optional)
 * @param max - Maximum value (optional)
 * @returns NumericRange object for search criteria
 */
export function createNumericRange(min?: number, max?: number): NumericRange {
  const range: NumericRange = {};
  if (min !== undefined) range.min = min;
  if (max !== undefined) range.max = max;
  return range;
}

/**
 * Create a date range for search criteria
 * 
 * @param minDate - Minimum date (optional)
 * @param maxDate - Maximum date (optional)
 * @returns DateRange object for search criteria
 */
export function createDateRange(minDate?: Date | string, maxDate?: Date | string): DateRange {
  const range: DateRange = {};
  
  if (minDate) {
    range.minDate = minDate instanceof Date 
      ? minDate.toISOString() 
      : minDate;
  }
  
  if (maxDate) {
    range.maxDate = maxDate instanceof Date 
      ? maxDate.toISOString() 
      : maxDate;
  }
  
  return range;
}

/**
 * Create building criteria for property searches
 * 
 * @param params - Building parameters
 * @returns BuildingCriteria object for search
 */
export function createBuildingCriteria({
  yearBuilt,
  bedrooms,
  bathrooms,
  squareFeet
}: {
  yearBuilt?: { min?: number; max?: number };
  bedrooms?: { min?: number; max?: number };
  bathrooms?: { min?: number; max?: number };
  squareFeet?: { min?: number; max?: number };
} = {}): BuildingCriteria {
  const criteria: BuildingCriteria = {};
  
  if (yearBuilt) criteria.yearBuilt = yearBuilt;
  if (bedrooms) criteria.bedroomCount = bedrooms;
  if (bathrooms) criteria.bathroomCount = bathrooms;
  if (squareFeet) criteria.livingAreaSquareFeet = squareFeet;
  
  return criteria;
}

/**
 * Create MLS criteria for property searches
 * 
 * @param params - MLS parameters
 * @returns MLSCriteria object for search
 */
export function createMLSCriteria({
  status,
  notStatus,
  listingPrice,
  daysOnMarket,
  listingDate
}: {
  status?: string[];
  notStatus?: string[];
  listingPrice?: { min?: number; max?: number };
  daysOnMarket?: { min?: number; max?: number };
  listingDate?: { minDate?: string; maxDate?: string };
} = {}): MLSCriteria {
  const criteria: MLSCriteria = {};
  
  if (status) criteria.status = { inList: status };
  if (notStatus) criteria.status = { ...criteria.status, notInList: notStatus };
  if (listingPrice) criteria.listingPrice = listingPrice;
  if (daysOnMarket) criteria.daysOnMarket = daysOnMarket;
  if (listingDate) criteria.listingDate = listingDate;
  
  return criteria;
}

/**
 * Parse and validate location input
 * 
 * @param locationInput - Location input (can be partial)
 * @returns Complete validated location object or null if invalid
 */
export function validateLocation(locationInput: Partial<Location>): Location | null {
  // Validate required fields
  if (!locationInput.city || !locationInput.state) {
    return null;
  }
  
  // Create validated location object
  const location: Location = {
    city: locationInput.city,
    state: locationInput.state.toUpperCase()
  };
  
  // Add optional fields if present
  if (locationInput.zip) location.zip = locationInput.zip;
  if (locationInput.county) location.county = locationInput.county;
  
  return location;
}

/**
 * Format a location object as a readable string
 * 
 * @param location - Location object
 * @returns Formatted location string
 */
export function formatLocationString(location: Location): string {
  let formatted = '';
  
  if (location.county) {
    formatted = `${location.county} County, ${location.state}`;
  } else {
    formatted = `${location.city}, ${location.state}`;
  }
  
  if (location.zip) {
    formatted += ` ${location.zip}`;
  }
  
  return formatted;
}