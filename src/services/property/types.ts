// services/property/types.ts
import { House } from '../ai/types';

/** Address object for property requests */
export interface Address {
  street: string;
  city: string;
  state: string;
  zip: string;
}

/** Geographic point for radius searches */
export interface GeoPoint {
  longitude: number;
  latitude: number;
}

/** Geographic distance search criteria */
export interface GeoLocationDistance {
  geoPoint: GeoPoint;
  distanceMiles: number;
}

/** Property request object for lookups */
export interface PropertyRequest {
  address: Address;
  requestId?: string;
  apn?: string;
  countyFipsCode?: string;
}

/** Lookup request options */
export interface LookupOptions {
  images?: boolean;
  dateFormat?: 'iso-date' | 'iso-date-time';
}

/** Lookup request payload */
export interface LookupRequest {
  requests: PropertyRequest[];
  options?: LookupOptions;
}

/** Range value for numeric search criteria */
export interface NumericRange {
  min?: number;
  max?: number;
}

/** Range value for date search criteria */
export interface DateRange {
  minDate?: string;
  maxDate?: string;
}

/** Text search operations */
export interface TextSearch {
  equals?: string;
  contains?: string;
  startsWith?: string;
  endsWith?: string;
  inList?: string[];
  notInList?: string[];
  matches?: string[];
}

/** Address search criteria */
export interface AddressCriteria {
  cityState?: { inList?: string[] };
  city?: { inList?: string[] };
  state?: { equals?: string };
  zip?: { inList?: string[] | string; notInList?: string[] };
  county?: { inList?: string[] };
  locality?: { contains?: string };
  geoLocationDistance?: GeoLocationDistance;
}

/** MLS search criteria */
export interface MLSCriteria {
  status?: { inList?: string[]; notInList?: string[] };
  listingPrice?: NumericRange;
  daysOnMarket?: NumericRange;
  listingDate?: DateRange;
}

/** Building characteristics search criteria */
export interface BuildingCriteria {
  yearBuilt?: NumericRange;
  bedroomCount?: NumericRange;
  bathroomCount?: NumericRange;
  livingAreaSquareFeet?: NumericRange;
  totalBuildingAreaSquareFeet?: NumericRange;
  storyCount?: NumericRange;
}

/** Lot characteristics search criteria */
export interface LotCriteria {
  lotSizeAcres?: NumericRange;
  lotSizeSquareFeet?: NumericRange;
}

/** Owner information search criteria */
export interface OwnerCriteria {
  ownerStatusType?: { equals?: string; inList?: string[] };
  lengthOfResidenceYears?: NumericRange;
  ownerOccupied?: boolean;
}

/** Property valuation search criteria */
export interface ValuationCriteria {
  estimatedValue?: NumericRange;
  equityPercent?: NumericRange;
  value?: NumericRange;
}

/** Sale history search criteria */
export interface SaleCriteria {
  lastSalePrice?: NumericRange;
  lastSaleDate?: DateRange;
}

/** Property general details criteria */
export interface GeneralCriteria {
  propertyTypeCategory?: { equals?: string };
  propertyTypeDetail?: { inList?: string[]; equals?: string };
}

/** Foreclosure information criteria */
export interface ForeClosureCriteria {
  recordingDate?: DateRange;
  auctionDate?: DateRange;
  status?: { inList?: string[] };
}

/** Open lien search criteria */
export interface OpenLienCriteria {
  firstLoanType?: { inList?: string[] };
  firstLoanInterestRate?: NumericRange;
  firstLoanAmount?: NumericRange;
}

/** Property owner profile criteria */
export interface PropertyOwnerProfile {
  propertiesCount?: NumericRange;
}

/** Search criteria for property searches */
export interface SearchCriteria {
  query?: string;
  quickList?: string;
  quickLists?: string[];
  orQuickLists?: string[];
  address?: AddressCriteria;
  compAddress?: Address;
  sale?: SaleCriteria;
  lot?: LotCriteria;
  building?: BuildingCriteria;
  general?: GeneralCriteria;
  mls?: MLSCriteria;
  valuation?: ValuationCriteria;
  foreclosure?: ForeClosureCriteria;
  openLien?: OpenLienCriteria;
  propertyOwnerProfile?: PropertyOwnerProfile;
  owner?: OwnerCriteria;
  intel?: {
    lastSoldDate?: DateRange;
  };
}

/** Search request options */
export interface SearchOptions {
  skip?: number;
  take?: number;
  showRequests?: boolean;
  sessionId?: string;
  quicklistCounts?: boolean;
  images?: boolean;
  dateFormat?: 'iso-date' | 'iso-date-time';
  sort?: {
    sortOrder: 'asc' | 'desc' | 'random';
    field: string;
  };
  useDistance?: boolean;
  distanceMiles?: number;
  useBedrooms?: boolean;
  minBedrooms?: number;
  maxBedrooms?: number;
  useBathrooms?: boolean;
  minBathrooms?: number;
  maxBathrooms?: number;
  useStories?: boolean;
  minStories?: number;
  maxStories?: number;
  useArea?: boolean;
  minAreaPercent?: number;
  maxAreaPercent?: number;
  useYearBuilt?: boolean;
  minYearBuilt?: number;
  maxYearBuilt?: number;
  useLotSize?: boolean;
  minLotSizePercent?: number;
  maxLotSizePercent?: number;
}

/** Search request payload */
export interface SearchRequest {
  searchCriteria: SearchCriteria;
  options?: SearchOptions;
}

/** API response structure */
export interface BatchDataApiResponse<T = PropertyDetail[]> {
  status: {
    code: number;
    text: string;
    message?: string;
  };
  results?: {
    properties: T;
    meta?: {
      apiVersion: string;
      performance: {
        totalRequestTime: number;
        startTime: string;
        endTime: string;
      };
      results: {
        resultCount: number;
        resultsFound: number;
        mlsProviders: string[];
      };
      requestId: string;
    };
  };
  result?: {
    properties: T;
    quicklistCounts?: QuicklistCount[];
    meta?: any;
  };
}

/** Property details from the API */
export interface PropertyDetail {
  _id: string;
  address: {
    houseNumber: string;
    street: string;
    city: string;
    county: string;
    state: string;
    zip: string;
    zipPlus4?: string;
    latitude?: number;
    longitude?: number;
    [key: string]: any;
  };
  assessment?: {
    totalAssessedValue?: number;
    assessmentYear?: number;
    totalMarketValue?: number;
    marketValueYear?: number;
    [key: string]: any;
  };
  building?: {
    livingAreaSquareFeet?: number;
    yearBuilt?: number;
    bedrooms?: number;
    bathroomCount?: number;
    storyCount?: number;
    [key: string]: any;
  };
  sale?: {
    lastSale?: {
      salePrice?: number;
      recordingDate?: string;
      saleDate?: string;
    };
    lastTransfer?: {
      documentNumber?: string;
      documentType?: string;
      recordingDate?: string;
      saleDate?: string;
    };
    [key: string]: any;
  };
  lot?: {
    lotSizeAcres?: number;
    lotSizeSquareFeet?: number;
    [key: string]: any;
  };
  mls?: {
    status?: string;
    listingPrice?: number;
    listingDate?: string;
    daysOnMarket?: number;
    [key: string]: any;
  };
  valuation?: {
    estimatedValue?: number;
    priceRangeMin?: number;
    priceRangeMax?: number;
    equityPercent?: number;
    [key: string]: any;
  };
  general?: {
    propertyTypeCategory?: string;
    propertyTypeDetail?: string;
    [key: string]: any;
  };
  owner?: {
    name?: string;
    ownerStatusType?: string;
    lengthOfResidenceYears?: number;
    ownerOccupied?: boolean;
    [key: string]: any;
  };
  foreclosure?: {
    status?: string;
    auctionDate?: string;
    recordingDate?: string;
    [key: string]: any;
  };
  openLien?: {
    firstLoanType?: string;
    firstLoanAmount?: number;
    firstLoanInterestRate?: number;
    [key: string]: any;
  };
  [key: string]: any;
}

/** Quicklist count object */
export interface QuicklistCount {
  quicklist: string;
  count: number;
  description?: string;
}

/** Location information */
export interface Location {
  city: string;
  state: string;
  zip?: string;
  county?: string;
  street?: string;
}

/** Price range information */
export interface PriceRange {
  min?: number;
  max?: number;
}

/** Market statistics information */
export interface MarketStatistics {
  location: Location;
  activeListingsCount: number;
  recentlySoldCount: number;
  averageSalePrice: number;
  medianSalePrice: number;
  lastUpdated: string;
}