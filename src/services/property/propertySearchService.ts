// services/property/propertySearchService.ts
import logger from '../../lib/logger';
import propertyApiService from './propertyApiService';
import { getSessionId } from './utils';
import {
  PropertyDetail,
  SearchCriteria,
  SearchOptions,
  SearchRequest,
  BatchDataApiResponse,
  QuicklistCount,
  Location,
  PriceRange,
//   PropertyOwnerProfile,
  MLSCriteria,
  BuildingCriteria,
  SaleCriteria,
  ForeClosureCriteria,
//   GeneralCriteria,
//   AddressCriteria,
  OpenLienCriteria,
  ValuationCriteria,
  LotCriteria,
  OwnerCriteria,
  GeoPoint
} from './types';

/**
 * Enhanced service for comprehensive property search operations
 * Fully utilizing BatchData API capabilities for real estate data
 */
class PropertySearchService {
  private sessionCache = new Map<string, string>();
  
  /**
   * Search for properties based on search criteria
   * Core search method used by all specialized search methods
   * 
   * @param searchCriteria The search criteria
   * @param options Optional search options
   * @returns Array of matching properties
   */
  async searchProperties(
    searchCriteria: SearchCriteria,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    if (!propertyApiService.checkConfiguration()) {
      logger.warn('API not configured. Returning empty result.');
      return [];
    }

    const sessionId = options.sessionId || getSessionId(this.sessionCache, searchCriteria);
    const requestData: SearchRequest = {
      searchCriteria,
      options: {
        skip: options.skip ?? 0,
        take: options.take ?? 25,
        sessionId,
        ...options,
      },
    };

    logger.info(`Searching properties with criteria: ${JSON.stringify(searchCriteria)}`);

    try {
      const response = await propertyApiService.post<BatchDataApiResponse>(
        '/property/search',
        requestData
      );
      
      if (response.status.code !== 200) {
        logger.warn(
          `Non-200 response: ${response.status.code} - ${response.status.message}`
        );
        return [];
      }
      
      const properties =
        response.result?.properties ||
        response.results?.properties ||
        [];
        
      return properties;
    } catch (error) {
      logger.error(`Error searching properties: ${error}`);
      return [];
    }
  }

  /**
   * Get counts of properties in quicklists
   * 
   * @param searchCriteria Base search criteria to use
   * @returns Array of quicklist counts
   */
  async getQuicklistCounts(
    searchCriteria: SearchCriteria
  ): Promise<QuicklistCount[]> {
    if (!propertyApiService.checkConfiguration()) {
      return [];
    }

    const requestData: SearchRequest = {
      searchCriteria,
      options: { skip: 0, take: 0, quicklistCounts: true },
    };

    try {
      const response = await propertyApiService.post<BatchDataApiResponse>(
        '/property/search',
        requestData
      );

      if (
        response.status.code !== 200 ||
        !response.result?.quicklistCounts
      ) {
        logger.warn(
          `No quicklist counts found for search query: ${JSON.stringify(searchCriteria)}`
        );
        return [];
      }

      return response.result.quicklistCounts;
    } catch (error) {
      logger.error(`Error getting quicklist counts: ${error}`);
      return [];
    }
  }

  /**
   * Search for properties by a specific quicklist
   * 
   * @param quicklist Name of the quicklist to search
   * @param location Optional location to filter by
   * @param options Optional search options
   * @returns Array of properties matching the quicklist criteria
   */
  async searchByQuicklist(
    quicklist: string,
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickList: quicklist
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
      
      if (location.county) {
        searchCriteria.address.county = { inList: [location.county] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for properties using multiple quicklists (AND logic)
   * 
   * @param quicklists Array of quicklists to search (will be AND'ed together)
   * @param location Optional location to filter by
   * @param options Optional search options
   * @returns Array of properties matching all quicklist criteria
   */
  async searchByMultipleQuicklists(
    quicklists: string[],
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: quicklists
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
      
      if (location.county) {
        searchCriteria.address.county = { inList: [location.county] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for properties using multiple quicklists with OR logic
   * 
   * @param quicklists Array of quicklists to search (will be OR'ed together)
   * @param location Optional location to filter by
   * @param options Optional search options
   * @returns Array of properties matching any of the quicklist criteria
   */
  async searchByOrQuicklists(
    quicklists: string[],
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      orQuickLists: quicklists
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
      
      if (location.county) {
        searchCriteria.address.county = { inList: [location.county] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Get comparable properties based on a reference property address
   * 
   * @param address Address of the reference property
   * @param options Optional customization options for comparables
   * @returns Array of comparable properties
   */
  async getComparableProperties(
    address: Partial<Location>,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      compAddress: {
		street: address?.street ?? '',
		city: address?.city ?? '',
		state: address?.state ?? '',
		zip: address?.zip ?? '',
	  }
    };

    const compOptions: Partial<SearchOptions> = {
      useDistance: true,
      distanceMiles: 1,
      ...options
    };

    // Add bedroom comparison if specified
    if (options.useBedrooms) {
      compOptions.useBedrooms = true;
      compOptions.minBedrooms = options.minBedrooms ?? -1;
      compOptions.maxBedrooms = options.maxBedrooms ?? 1;
    }

    // Add bathroom comparison if specified
    if (options.useBathrooms) {
      compOptions.useBathrooms = true;
      compOptions.minBathrooms = options.minBathrooms ?? -1;
      compOptions.maxBathrooms = options.maxBathrooms ?? 1;
    }

    // Add area comparison if specified
    if (options.useArea) {
      compOptions.useArea = true;
      compOptions.minAreaPercent = options.minAreaPercent ?? -20;
      compOptions.maxAreaPercent = options.maxAreaPercent ?? 20;
    }

    // Add year built comparison if specified
    if (options.useYearBuilt) {
      compOptions.useYearBuilt = true;
      compOptions.minYearBuilt = options.minYearBuilt ?? -10;
      compOptions.maxYearBuilt = options.maxYearBuilt ?? 10;
    }

    return this.searchProperties(searchCriteria, compOptions);
  }

  /**
   * Find properties owned by individuals or companies with specific property counts
   * 
   * @param location Target location
   * @param minCount Minimum number of properties owned
   * @param maxCount Maximum number of properties owned
   * @param options Optional search options
   * @returns Properties matching owner profile criteria
   */
  async searchByOwnerPropertyCount(
    location: Location,
    minCount: number,
    maxCount: number,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
      propertyOwnerProfile: {
        propertiesCount: {
          min: minCount,
          max: maxCount
        }
      }
    };

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for properties within a specific radius of a geographic point
   * 
   * @param geoPoint Center point coordinates (latitude/longitude)
   * @param distanceMiles Radius distance in miles 
   * @param options Optional search options
   * @returns Properties within the specified radius
   */
  async searchByRadius(
    geoPoint: GeoPoint,
    distanceMiles: number,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      address: {
        geoLocationDistance: {
          geoPoint,
          distanceMiles
        }
      }
    };

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for properties based on MLS listing criteria
   * 
   * @param location Target location
   * @param mlsCriteria MLS-specific search criteria
   * @param options Optional search options
   * @returns Properties matching MLS criteria
   */
  async searchByMLS(
    location: Location,
    mlsCriteria: MLSCriteria,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
      mls: mlsCriteria
    };

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for recently listed properties on the MLS
   * 
   * @param location Target location
   * @param maxDaysOnMarket Maximum days the property has been on the market
   * @param options Optional search options
   * @returns Recently listed properties
   */
  async getRecentListings(
    location: Location,
    maxDaysOnMarket: number = 7,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByMLS(
      location,
      {
        daysOnMarket: {
          min: 1,
          max: maxDaysOnMarket
        },
        status: { inList: ['Active'] }
      },
      options
    );
  }

  /**
   * Get active property listings in a location
   * 
   * @param location Location information
   * @param priceRange Optional price range filter
   * @param options Optional search options
   * @returns Array of active property listings
   */
  async getActiveListings(
    location: Location,
    priceRange?: PriceRange,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    if (!propertyApiService.checkConfiguration()) {
      logger.warn('API not configured. Returning empty result.');
      return [];
    }

    const searchCriteria: SearchCriteria = {
      query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
      quickList: 'active-listing',
      address: {
        city: { inList: [location.city] },
        state: { equals: location.state },
      },
      mls: { status: { inList: ['Active'] } },
    };

    if (location.zip && searchCriteria.address)
      searchCriteria.address.zip = { inList: [location.zip] };
      
    if (location.county && searchCriteria.address)
      searchCriteria.address.county = { inList: [location.county] };
      
    if (priceRange && searchCriteria.mls) 
      searchCriteria.mls.listingPrice = priceRange;

    logger.info(`getActiveListings criteria: ${JSON.stringify(searchCriteria)}`);
    logger.info(`getActiveListings options: ${JSON.stringify(options)}`);

    const properties = await this.searchProperties(searchCriteria, options);
    logger.info(`getActiveListings returned ${properties.length} properties`);

    return properties;
  }

  /**
   * Get recently sold properties in a location
   * 
   * @param location Location information
   * @param months Number of months to look back
   * @param options Optional search options
   * @returns Array of recently sold properties
   */
  async getRecentlySoldProperties(
    location: Location,
    months = 6,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    if (!propertyApiService.checkConfiguration()) {
      return [];
    }

    const endDate = new Date();
    const startDate = new Date();
    startDate.setMonth(startDate.getMonth() - months);

    const searchCriteria: SearchCriteria = {
      query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
      quickList: 'recently-sold',
      address: {
        city: { inList: [location.city] },
        state: { equals: location.state },
      },
      sale: {
        lastSaleDate: {
          minDate: startDate.toISOString().split('T')[0],
          maxDate: endDate.toISOString().split('T')[0],
        },
      },
    };

    if (location.zip && searchCriteria.address) {
      searchCriteria.address.zip = { inList: [location.zip] };
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for pre-foreclosure properties
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Pre-foreclosure properties
   */
  async getPreForeclosures(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByQuicklist('preforeclosure', location, options);
  }

  /**
   * Search for properties with notice of default or lis pendens
   * 
   * @param startDate Start date for recording date range
   * @param endDate End date for recording date range
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties with notice of default
   */
  async getNoticeOfDefaultProperties(
    startDate: Date,
    endDate: Date,
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickList: 'notice-of-default-or-lis-pendens',
      foreclosure: {
        recordingDate: {
          minDate: startDate.toISOString(),
          maxDate: endDate.toISOString()
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for properties with upcoming auction dates
   * 
   * @param startDate Start date for auction date range
   * @param endDate End date for auction date range
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties with upcoming auctions
   */
  async getPropertiesWithAuctionDates(
    startDate: Date,
    endDate: Date,
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      foreclosure: {
        auctionDate: {
          minDate: startDate.toISOString(),
          maxDate: endDate.toISOString()
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for vacant properties
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Vacant properties
   */
  async getVacantProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByQuicklist('vacant', location, options);
  }

  /**
   * Search for properties with vacant mailing addresses
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties with vacant mailing addresses
   */
  async getMailingAddressVacantProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByQuicklist('mailing-address-vacant', location, options);
  }

  /**
   * Search for properties that are not vacant and not owner occupied
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties that are not vacant and not owner occupied
   */
  async getNotVacantNotOwnerOccupiedProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByMultipleQuicklists(
      ['not-vacant', 'not-owner-occupied'],
      location,
      options
    );
  }

  /**
   * Search for residential vacant land properties
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Residential vacant land properties
   */
  async getResidentialVacantLandProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      general: {
        propertyTypeCategory: {
          equals: 'Residential'
        },
        propertyTypeDetail: {
          equals: 'Vacant Land'
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for properties with USDA or VA first loan types
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties with USDA or VA loans
   */
  async getPropertiesWithSpecificLoanTypes(
    loanTypes: string[],
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      openLien: {
        firstLoanType: {
          inList: loanTypes
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for off-market properties with specific loan types 
   * 
   * @param loanTypes Array of loan types to search for
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Off-market properties with specified loan types
   */
  async getOffMarketPropertiesWithSpecificLoanTypes(
    loanTypes: string[],
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: ['not-on-market'],
      openLien: {
        firstLoanType: {
          inList: loanTypes
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for properties by property type category and details
   * 
   * @param propertyTypeCategory Category such as "Residential", "Commercial", etc.
   * @param propertyTypeDetails Array of specific property types
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties matching the specified types
   */
  async searchByPropertyType(
    propertyTypeCategory: string,
    propertyTypeDetails: string[],
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      general: {
        propertyTypeCategory: {
          equals: propertyTypeCategory
        },
        propertyTypeDetail: {
          inList: propertyTypeDetails
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for single family properties
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Single family properties
   */
  async getSingleFamilyProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByPropertyType(
      'Residential',
      ['Single Family', 'Single Family Residential (Assumed)'],
      location,
      options
    );
  }

  /**
   * Search for multi-family properties
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Multi-family properties
   */
  async getMultiFamilyProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByPropertyType(
      'Residential',
      [
        'Apartments',
        'Multi-Family',
        'Duplex',
        'Quadruplex',
        'Apartment House (100+ Units)',
        'Residential Income (Multi-Family)',
        'Multi-Family Dwelling',
        'Triplex',
        'Apartment House (5+ Units)'
      ],
      location,
      options
    );
  }

  /**
   * Search for off-market, low equity, expired listing properties with low interest rates
   * 
   * @param maxInterestRate Maximum first loan interest rate
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties matching subject-to investment criteria
   */
  async getOffMarketSubjectToProperties(
    maxInterestRate = 3,
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: [
        'not-on-market',
        'low-equity',
        'expired-listing'
      ],
      openLien: {
        firstLoanInterestRate: {
          min: 0,
          max: maxInterestRate
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for on-market properties with low equity, low interest rates and long days on market
   * 
   * @param minDaysOnMarket Minimum days on market
   * @param maxInterestRate Maximum interest rate
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties matching the criteria
   */
  async getOnMarketLongListingProperties(
    minDaysOnMarket = 90,
    maxInterestRate = 3,
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: [
        'on-market',
        'low-equity'
      ],
      openLien: {
        firstLoanInterestRate: {
          min: 0,
          max: maxInterestRate
        }
      },
      mls: {
        daysOnMarket: {
          min: minDaysOnMarket
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for vacant pre-foreclosure properties
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Vacant pre-foreclosure properties
   */
  async getVacantPreForeclosures(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    return this.searchByMultipleQuicklists(
      ['vacant', 'preforeclosure'],
      location,
      options
    );
  }

  /**
   * Search for older pre-foreclosure properties
   * 
   * @param maxYearBuilt Maximum year built
   * @param maxRecordingDate Maximum recording date for foreclosure
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Older pre-foreclosure properties
   */
  async getOlderPreForeclosures(
    maxYearBuilt = 1990,
    maxRecordingDate: Date = new Date(),
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: ['vacant'],
      building: {
        yearBuilt: {
          max: maxYearBuilt
        }
      },
      foreclosure: {
        recordingDate: {
          maxDate: maxRecordingDate.toISOString()
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for smaller vacant properties owned by long-term individual owners with low price and good equity
   * 
   * @param maxYearBuilt Maximum year built
   * @param maxSqFt Maximum square footage
   * @param minOwnershipYears Minimum years of ownership
   * @param maxPrice Maximum last sale price
   * @param minEquityPercent Minimum equity percentage
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties matching small vacant investment criteria
   */
  async getSmallVacantProperties(
    maxYearBuilt: number,
    maxSqFt: number,
    minOwnershipYears: number,
    maxPrice : number,
    minEquityPercent: number,
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: ['vacant'],
      general: {
        propertyTypeCategory: {
          equals: 'Residential'
        },
        propertyTypeDetail: {
          inList: [
            'Single Family',
            'Single Family Residential (Assumed)'
          ]
        }
      },
      building: {
        yearBuilt: {
          max: maxYearBuilt
        },
        totalBuildingAreaSquareFeet: {
          max: maxSqFt
        }
      },
      owner: {
        ownerStatusType: {
          equals: 'Individual'
        },
        lengthOfResidenceYears: {
          min: minOwnershipYears
        }
      },
      sale: {
        lastSalePrice: {
          max: maxPrice
        }
      },
      valuation: {
        equityPercent: {
          min: minEquityPercent
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for mid-range vacant single-family properties with long-term owners
   * 
   * @param minBedrooms Minimum number of bedrooms
   * @param minBathrooms Minimum number of bathrooms
   * @param minOwnershipYears Minimum years of ownership
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties matching mid-range vacant investment criteria
   */
  async getMidRangeVacantProperties(
    minBedrooms: number ,
    minBathrooms: number,
    minOwnershipYears: number,
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: [
        'not-on-market',
        'vacant'
      ],
      general: {
        propertyTypeCategory: {
          equals: 'Residential'
        },
        propertyTypeDetail: {
          inList: [
            'Single Family',
            'Single Family Residential (Assumed)'
          ]
        }
      },
      building: {
        bedroomCount: {
          min: minBedrooms
        },
        bathroomCount: {
          min: minBathrooms
        }
      },
      owner: {
        lengthOfResidenceYears: {
          min: minOwnershipYears
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for cash buyer individual investors
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties owned by individual cash buyers
   */
  async getCashBuyerIndividualProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: ['cash-buyer'],
      owner: {
        ownerStatusType: {
          equals: 'Individual'
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Search for cash buyer corporate investors
   * 
   * @param location Optional location filter
   * @param options Optional search options
   * @returns Properties owned by corporate cash buyers
   */
  async getCashBuyerCorporateProperties(
    location?: Location,
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {
      quickLists: ['cash-buyer'],
      owner: {
        ownerStatusType: {
          equals: 'Company Owned'
        }
      }
    };

    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      if (!searchCriteria.address) {
        searchCriteria.address = {};
      }
      
      searchCriteria.address.city = { inList: [location.city] };
      searchCriteria.address.state = { equals: location.state };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Build a highly customized search query with multiple criteria
   * 
   * @param location Optional location information
   * @param propertyType Optional property type criteria
   * @param building Optional building characteristics
   * @param sale Optional sale history criteria
   * @param owner Optional owner information criteria
   * @param foreclosure Optional foreclosure criteria
   * @param mls Optional MLS criteria
   * @param openLien Optional lien criteria
   * @param valuation Optional valuation criteria
   * @param lot Optional lot criteria
   * @param quicklists Optional quicklists to include
   * @param options Optional search options
   * @returns Properties matching the complex search criteria
   */
  async buildComplexSearch(
    location?: Location,
    propertyType?: { category?: string; details?: string[] },
    building?: BuildingCriteria,
    sale?: SaleCriteria,
    owner?: OwnerCriteria,
    foreclosure?: ForeClosureCriteria,
    mls?: MLSCriteria,
    openLien?: OpenLienCriteria,
    valuation?: ValuationCriteria,
    lot?: LotCriteria,
    quicklists?: string[],
    options: Partial<SearchOptions> = {}
  ): Promise<PropertyDetail[]> {
    const searchCriteria: SearchCriteria = {};

    // Add location
    if (location) {
      searchCriteria.query = `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`;
      
      searchCriteria.address = {
        city: { inList: [location.city] },
        state: { equals: location.state }
      };
      
      if (location.zip) {
        searchCriteria.address.zip = { inList: [location.zip] };
      }
      
      if (location.county) {
        searchCriteria.address.county = { inList: [location.county] };
      }
    }

    // Add property type
    if (propertyType) {
      searchCriteria.general = {};
      
      if (propertyType.category) {
        searchCriteria.general.propertyTypeCategory = { equals: propertyType.category };
      }
      
      if (propertyType.details && propertyType.details.length > 0) {
        searchCriteria.general.propertyTypeDetail = { inList: propertyType.details };
      }
    }

    // Add building criteria
    if (building) {
      searchCriteria.building = building;
    }

    // Add sale criteria
    if (sale) {
      searchCriteria.sale = sale;
    }

    // Add owner criteria
    if (owner) {
      searchCriteria.owner = owner;
    }

    // Add foreclosure criteria
    if (foreclosure) {
      searchCriteria.foreclosure = foreclosure;
    }

    // Add MLS criteria
    if (mls) {
      searchCriteria.mls = mls;
    }

    // Add open lien criteria
    if (openLien) {
      searchCriteria.openLien = openLien;
    }

    // Add valuation criteria
    if (valuation) {
      searchCriteria.valuation = valuation;
    }

    // Add lot criteria
    if (lot) {
      searchCriteria.lot = lot;
    }

    // Add quicklists
    if (quicklists && quicklists.length > 0) {
      searchCriteria.quickLists = quicklists;
    }

    return this.searchProperties(searchCriteria, options);
  }

  /**
   * Get market statistics for a location
   * This is a mock implementation since the actual API endpoint isn't documented
   * 
   * @param location Location information
   * @returns Market statistics for the location
   */
  async getMarketStatistics(
    location: Location
  ): Promise<any> {
    try {
      // Get active listings count
      const activeListingsOptions = { skip: 0, take: 1, quicklistCounts: true };
      const activeListingsQuery = {
        query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
        quickList: 'active-listing',
        address: {
          city: { inList: [location.city] },
          state: { equals: location.state },
        }
      };
      
      if (location.zip && activeListingsQuery.address) {
		(activeListingsQuery.address as any).zip = { inList: [location.zip] };
	  }
      
      const activeListingsResponse = await this.getQuicklistCounts(activeListingsQuery);
      
      // Get recently sold count and pricing
      const sixMonthsAgo = new Date();
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
      
      const recentlySoldQuery = {
        query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
        quickList: 'recently-sold',
        address: {
          city: { inList: [location.city] },
          state: { equals: location.state },
        },
        sale: {
          lastSaleDate: {
            minDate: sixMonthsAgo.toISOString().split('T')[0],
          },
        }
      };
      
      if (location.zip && recentlySoldQuery.address) {
		(recentlySoldQuery.address as any).zip = { inList: [location.zip] };
      }
      
      const recentlySoldOptions = { skip: 0, take: 100 };
      const recentlySoldProperties = await this.searchProperties(recentlySoldQuery, recentlySoldOptions);
      
      // Calculate statistics
      let totalSalePrice = 0;
      const salePrices: number[] = [];
      
      recentlySoldProperties.forEach(property => {
        if (property.sale?.lastSale?.salePrice) {
          totalSalePrice += property.sale.lastSale.salePrice;
          salePrices.push(property.sale.lastSale.salePrice);
        }
      });
      
      // Calculate median
      let medianSalePrice = 0;
      if (salePrices.length > 0) {
        salePrices.sort((a, b) => a - b);
        const mid = Math.floor(salePrices.length / 2);
        medianSalePrice = salePrices.length % 2 === 0
          ? (salePrices[mid - 1] + salePrices[mid]) / 2
          : salePrices[mid];
      }
      
      const activeListingsCount = activeListingsResponse.find(item => item.quicklist === 'active-listing')?.count || 0;
      
      return {
        location,
        activeListingsCount,
        recentlySoldCount: recentlySoldProperties.length,
        averageSalePrice: recentlySoldProperties.length > 0 ? Math.round(totalSalePrice / recentlySoldProperties.length) : 0,
        medianSalePrice: Math.round(medianSalePrice),
        lastUpdated: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error getting market statistics: ${error}`);
      return {
        location,
        activeListingsCount: 0,
        recentlySoldCount: 0,
        averageSalePrice: 0,
        medianSalePrice: 0,
        lastUpdated: new Date().toISOString(),
        error: 'Failed to retrieve market statistics'
      };
    }
  }
}

export default new PropertySearchService();