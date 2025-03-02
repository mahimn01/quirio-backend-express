import axios, { AxiosError } from 'axios';
import logger from '../lib/logger';
import { House } from './aiService';
import * as crypto from 'crypto';

// Interfaces aligned with BatchData API specifications

/** Address object for property requests */
interface Address {
	street: string;
	city: string;
	state: string;
	zip: string;
}

/** Property request object for lookups */
interface PropertyRequest {
	address: Address;
	requestId?: string;
	apn?: string;
	countyFipsCode?: string;
}

/** Lookup request options */
interface LookupOptions {
	images?: boolean;
	dateFormat?: 'iso-date' | 'iso-date-time';
}

/** Lookup request payload */
interface LookupRequest {
	requests: PropertyRequest[];
	options?: LookupOptions;
}

/** Search criteria for property searches */
interface SearchCriteria {
	query?: string;
	quickList?: string;
	quickLists?: string[];
	orQuickLists?: string[];
	address?: {
		cityState?: { inList?: string[] };
		city?: { inList?: string[] };
		state?: { equals?: string };
		zip?: { inList?: string[] | string; notInList?: string[] };
		county?: { inList?: string[] };
		locality?: { contains?: string };
	};
	compAddress?: Address;
	sale?: {
		lastSalePrice?: { min?: number; max?: number };
		lastSaleDate?: { minDate?: string; maxDate?: string };
	};
	lot?: {
		lotSizeAcres?: { min?: number; max?: number };
		lotSizeSquareFeet?: { min?: number; max?: number };
	};
	building?: {
		bedrooms?: { min?: number; max?: number };
		bathrooms?: { min?: number; max?: number };
		livingAreaSquareFeet?: { min?: number; max?: number };
		yearBuilt?: { min?: number; max?: number };
	};
	general?: {
		propertyTypeCategory?: { equals?: string };
		propertyTypeDetail?: { inList?: string[] };
	};
	mls?: {
		status?: { inList?: string[]; notInList?: string[] };
		listingPrice?: { min?: number; max?: number };
	};
	valuation?: {
		estimatedValue?: { min?: number; max?: number };
	};
}

/** Search request options */
interface SearchOptions {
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
interface SearchRequest {
	searchCriteria: SearchCriteria;
	options?: SearchOptions;
}

/** API response structure */
interface BatchDataApiResponse<T = PropertyDetail[]> {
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
		[key: string]: any;
	};
	valuation?: {
		estimatedValue?: number;
		priceRangeMin?: number;
		priceRangeMax?: number;
		[key: string]: any;
	};
	general?: {
		propertyTypeCategory?: string;
		propertyTypeDetail?: string;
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

/** PropertyDataService class */
class PropertyDataService {
	private apiBaseUrl: string;
	private apiToken: string;
	private sessionCache = new Map<string, string>();

	constructor(
		apiBaseUrl = 'https://stoplight.io/mocks/batchdata/batchdata/20349728',
		apiToken = '***REMOVED***',
	) {
		this.apiBaseUrl = apiBaseUrl;
		this.apiToken = apiToken;
	}

	private isConfigured(): boolean {
		return !!this.apiBaseUrl && !!this.apiToken;
	}

	private getSessionId(searchCriteria: SearchCriteria): string {
		const criteriaString = JSON.stringify(searchCriteria);
		const criteriaHash = crypto
			.createHash('md5')
			.update(criteriaString)
			.digest('hex');
		if (this.sessionCache.has(criteriaHash)) {
			// eslint-disable-next-line @typescript-eslint/no-non-null-assertion
			return this.sessionCache.get(criteriaHash)!;
		}
		const sessionId = crypto.randomUUID();
		this.sessionCache.set(criteriaHash, sessionId);
		if (this.sessionCache.size > 1000) {
			const oldestKeys = Array.from(this.sessionCache.keys()).slice(
				0,
				100,
			);
			for (const key of oldestKeys) {
				this.sessionCache.delete(key);
			}
		}
		return sessionId;
	}

	/** Lookup a property by address */
	async lookupPropertyByAddress(
		street: string,
		city: string,
		state: string,
		zip: string,
		options: Partial<LookupOptions> = {},
	): Promise<PropertyDetail | null> {
		if (!this.isConfigured()) {
			logger.warn('API not configured.');
			return null;
		}

		const requestData: LookupRequest = {
			requests: [
				{
					address: { street, city, state, zip },
					requestId: crypto.randomUUID(),
				},
			],
			options: { images: true, ...options },
		};

		try {
			const response = await axios.post<BatchDataApiResponse>(
				`${this.apiBaseUrl}/property/lookup/all-attributes`,
				requestData,
				{
					headers: {
						Authorization: `Bearer ${this.apiToken}`,
						'Content-Type': 'application/json',
					},
				},
			);

			if (
				response.data.status.code !== 200 ||
				!response.data.results?.properties?.length
			) {
				logger.warn(
					`No property data found for address: ${street}, ${city}, ${state} ${zip}`,
				);
				return null;
			}

			return response.data.results.properties[0];
		} catch (error) {
			this.handleApiError(error, 'Error looking up property data');
			return null;
		}
	}

	/** Search for properties */
	async searchProperties(
		searchCriteria: SearchCriteria,
		options: Partial<SearchOptions> = {},
	): Promise<PropertyDetail[]> {
		if (!this.isConfigured()) {
			logger.warn('API not configured. Returning empty result.');
			return [];
		}

		const sessionId =
			options.sessionId || this.getSessionId(searchCriteria);
		const requestData: SearchRequest = {
			searchCriteria,
			options: {
				skip: options.skip ?? 0,
				take: options.take ?? 25,
				sessionId,
				...options,
			},
		};

		logger.info(
			`Searching properties with criteria: ${JSON.stringify(requestData)}`,
		);

		try {
			const response = await axios.post<BatchDataApiResponse>(
				`${this.apiBaseUrl}/property/search`,
				requestData,
				{
					headers: {
						Authorization: `Bearer ${this.apiToken}`,
						'Content-Type': 'application/json',
					},
				},
			);
			logger.info(`API response: ${JSON.stringify(response.data)}`); // Add this
			if (response.data.status.code !== 200) {
				logger.warn(
					`Non-200 response: ${response.data.status.code} - ${response.data.status.message}`,
				);
				return [];
			}
			const properties =
				response.data.result?.properties ||
				response.data.results?.properties ||
				[];
			return properties;
		} catch (error) {
			this.handleApiError(error, 'Error searching properties');
			return [];
		}
	}

	/** Get quicklist counts */
	async getQuicklistCounts(
		searchCriteria: SearchCriteria,
	): Promise<QuicklistCount[]> {
		if (!this.isConfigured()) {
			return [];
		}

		const requestData: SearchRequest = {
			searchCriteria,
			options: { skip: 0, take: 0, quicklistCounts: true },
		};

		try {
			const response = await axios.post<BatchDataApiResponse>(
				`${this.apiBaseUrl}/property/search`,
				requestData,
				{
					headers: {
						Authorization: `Bearer ${this.apiToken}`,
						'Content-Type': 'application/json',
					},
				},
			);

			if (
				response.data.status.code !== 200 ||
				!response.data.result?.quicklistCounts
			) {
				logger.warn(
					`No quicklist counts found for search query: ${searchCriteria.query}`,
				);
				return [];
			}

			return response.data.result.quicklistCounts;
		} catch (error) {
			this.handleApiError(error, 'Error getting quicklist counts');
			return [];
		}
	}

	/** Get comparable properties */
	async getComparableProperties(
		property: House | PropertyDetail,
		options: Partial<SearchOptions> = {},
	): Promise<PropertyDetail[]> {
		if (!this.isConfigured()) {
			return [];
		}

		const street =
			'street' in property ? property.street : property.address.street;
		const city = 'city' in property ? property.city : property.address.city;
		const state =
			'state' in property ? property.state : property.address.state;
		const zip =
			'zipCode' in property ? property.zipCode : property.address.zip;

		if (!street || !city || !state) {
			logger.warn(
				'Missing required address information for comparable properties search',
			);
			return [];
		}

		const searchCriteria: SearchCriteria = {
			query: `${city}, ${state}${zip ? ' ' + zip : ''}`,
			quickList: 'active-listing',
			address: { city: { inList: [city] }, state: { equals: state } },
			mls: { status: { inList: ['Active'] } },
		};

		const compOptions: SearchOptions = {
			skip: 0,
			take: 10,
			useBedrooms: true,
			useBathrooms: true,
			useArea: true,
			useYearBuilt: true,
			...options,
		};

		if ('bedrooms' in property && property.bedrooms) {
			compOptions.minBedrooms = Math.max(0, property.bedrooms - 1);
			compOptions.maxBedrooms = property.bedrooms + 1;
		}

		if ('bathrooms' in property && property.bathrooms) {
			compOptions.minBathrooms = Math.max(0, property.bathrooms - 1);
			compOptions.maxBathrooms = property.bathrooms + 1;
		}

		const area =
			'squareFootage' in property
				? property.squareFootage
				: property.building?.livingAreaSquareFeet;
		if (area) {
			compOptions.minAreaPercent = 80;
			compOptions.maxAreaPercent = 120;
		}

		const year =
			'yearBuilt' in property
				? property.yearBuilt
				: property.building?.yearBuilt;
		if (year) {
			compOptions.minYearBuilt = year - 10;
			compOptions.maxYearBuilt = year + 10;
		}

		return this.searchProperties(searchCriteria, compOptions);
	}

	/** Get recently sold properties */
	async getRecentlySoldProperties(
		location: { city: string; state: string; zip?: string },
		months = 6,
		options: Partial<SearchOptions> = {},
	): Promise<PropertyDetail[]> {
		if (!this.isConfigured()) {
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
			searchCriteria.address.zip = { inList: location.zip };
		}

		return this.searchProperties(searchCriteria, options);
	}

	/** Get active listings */
	async getActiveListings(
		location: {
			city: string;
			state: string;
			zip?: string;
			county?: string;
		},
		priceRange?: { min?: number; max?: number },
		options: Partial<SearchOptions> = {},
	): Promise<PropertyDetail[]> {
		if (!this.isConfigured()) {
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
			searchCriteria.address.zip = { inList: location.zip };
		if (location.county && searchCriteria.address)
			searchCriteria.address.county = { inList: [location.county] };
		if (priceRange && searchCriteria.mls) searchCriteria.mls.listingPrice = priceRange;

		logger.info(
			`getActiveListings criteria: ${JSON.stringify(searchCriteria)}`,
		);
		logger.info(`getActiveListings options: ${JSON.stringify(options)}`);

		const properties = await this.searchProperties(searchCriteria, options);
		logger.info(
			`getActiveListings returned ${properties.length} properties`,
		);

		return properties;
	}

	/** Get market statistics */
	async getMarketStatistics(location: {
		city: string;
		state: string;
		zip?: string;
	}): Promise<any | null> {
		if (!this.isConfigured()) {
			return null;
		}

		const baseCriteria: SearchCriteria = {
			query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
			address: {
				city: { inList: [location.city] },
				state: { equals: location.state },
			},
		};
		if (location.zip && baseCriteria.address) {
			baseCriteria.address.zip = { inList: location.zip };
		}

		const [activeListings, recentlySold, recentSales] = await Promise.all([
			this.getQuicklistCounts({
				...baseCriteria,
				quickList: 'active-listing',
			}),
			this.getQuicklistCounts({
				...baseCriteria,
				quickList: 'recently-sold',
			}),
			this.getRecentlySoldProperties(location, 6, {
				take: 25,
				sort: { sortOrder: 'desc', field: 'sale.lastSaleDate' },
			}),
		]);

		let averageSalePrice = 0;
		let medianSalePrice = 0;
		if (recentSales.length > 0) {
			const salePrices = recentSales
				.filter((p) => p.sale?.lastSale?.salePrice !== undefined)
				.map((p) => p.sale?.lastSale?.salePrice ?? 0);
			if (salePrices.length > 0) {
				averageSalePrice =
					salePrices.reduce((sum, price) => sum + price, 0) /
					salePrices.length;
				const sortedPrices = [...salePrices].sort((a, b) => a - b);
				const midIndex = Math.floor(sortedPrices.length / 2);
				medianSalePrice =
					sortedPrices.length % 2 === 0
						? (sortedPrices[midIndex - 1] +
								sortedPrices[midIndex]) /
							2
						: sortedPrices[midIndex];
			}
		}

		return {
			location,
			activeListingsCount:
				activeListings.length > 0 ? activeListings[0].count : 0,
			recentlySoldCount:
				recentlySold.length > 0 ? recentlySold[0].count : 0,
			averageSalePrice,
			medianSalePrice,
			lastUpdated: new Date().toISOString(),
		};
	}

	/** Parse address string */
	parseAddressString(
		addressString: string,
	): { street: string; city: string; state: string; zip: string } | null {
		const patterns = [
			/^(.+?),\s*(.+?),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/i,
			/^(.+?),\s*(.+?),\s*([A-Z]{2})$/i,
			/^(.+?),\s*(.+?)\s+([A-Z]{2})\s*(\d{5}(?:-\d{4})?)$/i,
		];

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

	/** Convert House to SearchCriteria */
	convertHouseToSearchCriteria(house: House): SearchCriteria {
		const searchCriteria: SearchCriteria = {
			query: `${house.city}, ${house.state}`,
			address: {
				city: { inList: [house.city] },
				state: { equals: house.state },
			},
		};

		if (house.zipCode && searchCriteria.address)
			searchCriteria.address.zip = { inList: house.zipCode };
		if (house.bedrooms)
			searchCriteria.building = {
				bedrooms: { min: house.bedrooms, max: house.bedrooms },
			};
		if (house.bathrooms)
			searchCriteria.building = {
				...searchCriteria.building,
				bathrooms: {
					min: Math.floor(house.bathrooms),
					max: Math.ceil(house.bathrooms),
				},
			};
		if (house.squareFootage)
			searchCriteria.building = {
				...searchCriteria.building,
				livingAreaSquareFeet: {
					min: house.squareFootage * 0.9,
					max: house.squareFootage * 1.1,
				},
			};
		if (house.price)
			searchCriteria.mls = {
				listingPrice: {
					min: house.price * 0.9,
					max: house.price * 1.1,
				},
			};

		return searchCriteria;
	}

	/** Convert PropertyDetail to House */
	convertPropertyToHouse(property: PropertyDetail): House {
		return {
			id: property._id,
			street: property.address.street,
			city: property.address.city,
			state: property.address.state,
			zipCode: property.address.zip,
			price:
				property.mls?.listingPrice ||
				property.sale?.lastSale?.salePrice ||
				property.valuation?.estimatedValue ||
				0,
			squareFootage: property.building?.livingAreaSquareFeet || 0,
			bedrooms: property.building?.bedrooms || 0,
			bathrooms: property.building?.bathroomCount || 0,
			propertyType: property.general?.propertyTypeDetail || '',
			yearBuilt: property.building?.yearBuilt || 0,
			lotSize: property.lot?.lotSizeSquareFeet || 0,
			stories: property.building?.storyCount || 0,
			architecturalStyle: property.building?.architecturalStyle || '',
			status:
				(property.mls?.status?.toLowerCase() as
					| 'active'
					| 'pending'
					| 'sold') || 'sold',
			listingDate: property.mls?.listingDate || new Date().toISOString(),
			latitude: property.address.latitude || 0,
			longitude: property.address.longitude || 0,
			description: property.mls?.description || '',
			images: property.photos || [],
		};
	}

	/** Handle API errors */
	private handleApiError(error: unknown, message: string): void {
		if (error instanceof AxiosError && error.response) {
			logger.error(`${message}: Status ${error.response.status}`, {
				data: error.response.data,
				headers: error.response.headers,
			});
		} else {
			logger.error(`${message}:`, (error as Error).message);
		}
	}
}

export default new PropertyDataService();
