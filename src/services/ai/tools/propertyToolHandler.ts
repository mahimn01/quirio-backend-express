/**
 * @file Property Tool Handler
 * Handles property data tool calls from the OpenAI Assistant using PropertySearchService
 * Directly connects to BatchData API for comprehensive property search capabilities
 *
 * NOTE: BatchData API requires quicklists to use hyphens (e.g., "not-vacant") rather than underscores.
 * This handler will automatically normalize any quicklist names by replacing underscores with hyphens.
 */

import logger from '../../../lib/logger';
import propertySearchService from '../../property/propertySearchService';
import homeSaveService from '../../homeSaveService'; // Added for direct property saving
import {
	filterPropertiesByIntensity,
	validateIntensityLevel,
	getIntensityLevelInfo,
	estimateTokenConsumption,
	DATA_INTENSITY_LEVELS
} from './dataIntensityFilter';

const LOCATION_ERROR_MESSAGE = 'Could not determine location. Please provide location by: 1) Including city and state parameters (e.g., city: "Austin", state: "TX"), 2) Referencing a property attachment with attachmentIndex, or 3) Including location in your query text (e.g., "Austin, TX" or "in Austin Texas").';
import type { MessageAttachment } from '../../../models/message.model';
import { isListingAttachment } from '../types';
import type {
	SearchOptions,
	Location,
	PropertyDetail,
	PriceRange,
	GeoPoint,
	BuildingCriteria,
	SaleCriteria,
	ForeClosureCriteria,
	MLSCriteria,
	OpenLienCriteria,
	ValuationCriteria,
	LotCriteria,
	OwnerCriteria,
} from '../../property/types';

// --- Defensive Utility -----------------------------------------------------
// Normalize potentially non-array returns from propertySearchService to avoid
// runtime errors like `properties.map is not a function`.
function ensureArray<T = any>(val: any): T[] {
	if (Array.isArray(val)) return val as T[];
	if (!val) return [];
	if (typeof val === 'object' && Array.isArray((val as any).data)) {
		return (val as any).data as T[];
	}
	return [val as T];
}

/**
 * Save properties directly to database and return saved home IDs
 * @param properties Properties to save
 * @param messageId Message ID for association
 * @param chatId Chat ID for context
 * @param userId User ID for ownership
 * @returns Array of saved home IDs
 */
async function savePropertiesToDatabase(
	properties: PropertyDetail[],
	messageId: string,
	chatId: string,
	userId: string,
): Promise<string[]> {
	try {
		logger.info(`[PropertyTool] Saving ${properties.length} properties to database...`);
		
		const saveResult = await homeSaveService.savePropertiesToDatabase(
			properties,
			messageId,
			chatId,
			userId,
		);
		
		const savedIds = saveResult.savedHomeIds || [];
		logger.info(`[PropertyTool] Successfully saved ${savedIds.length}/${properties.length} properties to database`);
		
		if (savedIds.length !== properties.length) {
			logger.warn(`[PropertyTool] Some properties failed to save: ${properties.length - savedIds.length} failed`);
		}
		
		return savedIds;
	} catch (error) {
		logger.error(`[PropertyTool] Failed to save properties to database:`, error);
		return []; // Return empty array on failure
	}
}

// --- Define the structured return type ---
interface PropertyHandlerResult {
	tool_call_id: string;
	output: string; // Stringified JSON for Claude
	structuredData?:
		| {
				type: 'propertyList';
				properties: PropertyDetail[];
				// **NEW: Enterprise coordination metadata**
				save_required?: boolean;
				iteration_ready?: boolean;
				source_iteration?: number;
				// **NEW: Direct saving metadata**
				savedHomeIds?: string[];
				databaseSaveComplete?: boolean;
				savedCount?: number;
		  }
		| {
				type: 'marketStats';
				stats: any;
				location: Location;
		  }
		| {
				type: 'propertyAnalysis';
				property: PropertyDetail;
				enrichedData?: PropertyDetail | null;
				comparableProperties?: PropertyDetail[];
				marketStatistics?: any | null;
		  };
}

/**
 * Extract location from various sources
 * Tries to get location data from attachments, arguments, or text
 *
 * @param args - The tool arguments
 * @param attachments - Message attachments
 * @param text - Message text
 * @returns Location object or undefined if not found
 */
function extractLocation(
	args: any,
	attachments: MessageAttachment[] = [],
	text = '',
): Location | undefined {
	let location: Location = { city: '', state: '' };

	logger.info(`Attempting to extract location from args: ${JSON.stringify(args)}, attachments: ${attachments.length}, text: "${text.substring(0, 100)}..."`);

	// First try to get location from attachments if specified
	if (
		args.attachmentIndex !== undefined &&
		attachments &&
		attachments.length > args.attachmentIndex
	) {
		const attachment = attachments[args.attachmentIndex];
		if (isListingAttachment(attachment) && attachment.house) {
			location = {
				city: attachment.house.city,
				state: attachment.house.state,
				zip: attachment.house.zipCode,
			};
			logger.info(
				`Using location from attachment: ${location.city}, ${location.state}`,
			);
			return location;
		} else {
			logger.warn(`Attachment at index ${args.attachmentIndex} does not contain valid house data`);
		}
	}

	// Then try to get location from explicit parameters
	if (args.city && args.state) {
		location = {
			city: args.city,
			state: args.state,
			zip: args.zip,
			county: args.county,
		};
		logger.info(
			`Using location from parameters: ${location.city}, ${location.state}`,
		);
		return location;
	}

	// Try to extract from user query text
	if (text) {
		// Enhanced pattern matching - more flexible patterns
		const patterns = [
			// Standard "City, ST" format
			/\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*),\s*([A-Z]{2})\b/,
			// "City ST" format (without comma)
			/\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*)\s+([A-Z]{2})\b/,
			// "in City, State" format
			/\bin\s+([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*),?\s*([A-Z]{2})\b/i,
			// "City State" format (case insensitive)
			/\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*)\s+([A-Z]{2})\b/i,
		];

		for (const pattern of patterns) {
			const match = text.match(pattern);
			if (match) {
				location = {
					city: match[1].trim(),
					state: match[2].toUpperCase(),
				};
				logger.info(
					`Extracted location from pattern match: ${location.city}, ${location.state}`,
				);
				return location;
			}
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
			{ term: 'atlanta', city: 'Atlanta', state: 'GA' },
			{ term: 'miami', city: 'Miami', state: 'FL' },
			{ term: 'denver', city: 'Denver', state: 'CO' },
			{ term: 'seattle', city: 'Seattle', state: 'WA' },
			{ term: 'boston', city: 'Boston', state: 'MA' },
		];

		const lowerText = text.toLowerCase();
		for (const loc of commonLocations) {
			if (lowerText.includes(loc.term)) {
				location = { city: loc.city, state: loc.state };
				logger.info(
					`Found common location in query: ${location.city}, ${location.state}`,
				);
				return location;
			}
		}
	}

	// Return undefined if location is invalid
	if (!location.city || !location.state) {
		logger.warn(`Could not extract location: city="${location.city}", state="${location.state}"`);
		return undefined;
	}

	return location;
}

/**
 * Prepare common search options from arguments
 * Consolidates options from different possible sources
 *
 * @param args - Tool arguments
 * @returns Search options object
 */

/**
 * List of valid BatchData API QuickList values
 * These are the only QuickList names that the API will accept
 */
export const VALID_QUICKLISTS = [
	'absentee-owner',
	'in-state-absentee-owner',
	'out-of-state-absentee-owner',
	'for-sale-by-owner',
	'active-auction',
	'active-listing',
	'canceled-listing',
	'cash-buyer',
	'corporate-owned',
	'expired-listing',
	'failed-listing',
	'fix-and-flip',
	'free-and-clear',
	'has-hoa',
	'has-hoa-fees',
	'high-equity',
	'inherited',
	'listed-below-market-price',
	'low-equity',
	'mailing-address-vacant',
	'notice-of-default',
	'notice-of-lis-pendens',
	'notice-of-sale',
	'on-market',
	'out-of-state-owner',
	'owner-occupied',
	'pending-listing',
	'preforeclosure',
	'recently-sold',
	'same-property-and-mailing-address',
	'tax-default',
	'tired-landlord',
	'unknown-equity',
	'vacant',
	'vacant-lot',
	'senior-owner',
	// Special cases that map to combined QuickLists
	'not-vacant',
	'not-owner-occupied',
	'not-on-market',
];

/**
 * Validate if a QuickList name is valid
 *
 * @param quicklist - The QuickList name to validate
 * @returns True if the QuickList is valid, false otherwise
 */
function isValidQuickList(quicklist: string): boolean {
	return VALID_QUICKLISTS.includes(quicklist);
}

/**
 * Normalize and validate a QuickList name
 *
 * @param quicklist - The QuickList name to normalize and validate
 * @returns Normalized QuickList name
 * @throws Error if the QuickList is invalid
 */
function normalizeAndValidateQuickList(quicklist: string): string {
	const normalized = normalizeQuicklistName(quicklist);

	if (!isValidQuickList(normalized)) {
		throw new Error(
			`Invalid QuickList name: "${quicklist}" (normalized to "${normalized}"). Must be one of: ${VALID_QUICKLISTS.join(', ')}`,
		);
	}

	return normalized;
}

/**
 * Normalize and validate an array of QuickList names
 *
 * @param quicklists - Array of QuickList names to normalize and validate
 * @returns Normalized array of QuickList names
 * @throws Error if any QuickList is invalid
 */
function normalizeAndValidateQuickListArray(quicklists: string[]): string[] {
	return quicklists.map((q) => {
		const normalized = normalizeQuicklistName(q);
		if (!isValidQuickList(normalized)) {
			throw new Error(
				`Invalid QuickList name: "${q}" (normalized to "${normalized}"). Must be one of: ${VALID_QUICKLISTS.join(', ')}`,
			);
		}
		return normalized;
	});
}

/**
 * Normalize quicklist names by replacing underscores with hyphens
 * BatchData API requires hyphens in quicklist names (e.g., "not-vacant" instead of "not_vacant")
 *
 * @param quicklist - The quicklist name to normalize
 * @returns Normalized quicklist name with hyphens
 */
function normalizeQuicklistName(quicklist: string): string {
	return quicklist.replace(/_/g, '-');
}

/**
 * Normalize an array of quicklist names by replacing underscores with hyphens
 *
 * @param quicklists - Array of quicklist names to normalize
 * @returns Normalized array of quicklist names with hyphens
 */
function normalizeQuicklistArray(quicklists: string[]): string[] {
	return quicklists.map((q) => normalizeQuicklistName(q));
}

/**
 * Prepare common search options from arguments
 * Consolidates options from different possible sources
 *
 * @param args - Tool arguments
 * @returns Search options object
 */
function prepareSearchOptions(args: any): Partial<SearchOptions> {
	const options: Partial<SearchOptions> = {
		skip: args.options?.skip ?? 0,
		take: args.options?.take ?? 10,
	};

	// Add sorting if provided
	if (args.options?.sort) {
		options.sort = {
			sortOrder: args.options.sort.order || 'asc',
			field: args.options.sort.field,
		};
	}

	// Add bedroom filters if provided
	if (
		args.options?.minBedrooms !== undefined ||
		args.options?.maxBedrooms !== undefined ||
		args.minBedrooms !== undefined ||
		args.maxBedrooms !== undefined
	) {
		options.useBedrooms = true;
		if (args.options?.minBedrooms !== undefined)
			options.minBedrooms = args.options.minBedrooms;
		if (args.options?.maxBedrooms !== undefined)
			options.maxBedrooms = args.options.maxBedrooms;
		if (args.minBedrooms !== undefined)
			options.minBedrooms = args.minBedrooms;
		if (args.maxBedrooms !== undefined)
			options.maxBedrooms = args.maxBedrooms;
	}

	// Add bathroom filters if provided
	if (
		args.options?.minBathrooms !== undefined ||
		args.options?.maxBathrooms !== undefined ||
		args.minBathrooms !== undefined ||
		args.maxBathrooms !== undefined
	) {
		options.useBathrooms = true;
		if (args.options?.minBathrooms !== undefined)
			options.minBathrooms = args.options.minBathrooms;
		if (args.options?.maxBathrooms !== undefined)
			options.maxBathrooms = args.options.maxBathrooms;
		if (args.minBathrooms !== undefined)
			options.minBathrooms = args.minBathrooms;
		if (args.maxBathrooms !== undefined)
			options.maxBathrooms = args.maxBathrooms;
	}

	// Add distance filters if provided
	if (args.options?.radius !== undefined || args.radiusMiles !== undefined) {
		options.useDistance = true;
		options.distanceMiles = args.options?.radius ?? args.radiusMiles ?? 1;
	}

	// Add year built filters if provided
	if (args.minYearBuilt !== undefined || args.maxYearBuilt !== undefined) {
		options.useYearBuilt = true;
		if (args.minYearBuilt !== undefined)
			options.minYearBuilt = args.minYearBuilt;
		if (args.maxYearBuilt !== undefined)
			options.maxYearBuilt = args.maxYearBuilt;
	}

	// Add area filters if provided
	if (
		args.options?.minSquareFeet !== undefined ||
		args.options?.maxSquareFeet !== undefined ||
		args.minSquareFeet !== undefined ||
		args.maxSquareFeet !== undefined
	) {
		options.useArea = true;
		const minSqFt = args.options?.minSquareFeet ?? args.minSquareFeet;
		const maxSqFt = args.options?.maxSquareFeet ?? args.maxSquareFeet;
		if (minSqFt !== undefined) options.minAreaPercent = minSqFt;
		if (maxSqFt !== undefined) options.maxAreaPercent = maxSqFt;
	}

	return options;
}

/**
 * Handle property data tool calls
 * Processes requests for property data and searches using the PropertySearchService
 *
 * @param toolCallId - ID of the tool call
 * @param args - Parsed arguments
 * @param attachments - Message attachments
 * @param text - Message text
 * @returns Tool response
 */
async function handlePropertyDataToolCall(
	toolCallId: string,
	args: any,
	attachments: MessageAttachment[] = [],
	text = '',
	messageId?: string, // Added for direct database saving
	chatId?: string, // Added for direct database saving  
	userId?: string, // Added for direct database saving
): Promise<PropertyHandlerResult> {
	// <--- MODIFIED return type
	try {
		const action = args.action;
		logger.info(`Processing property data lookup with action: ${action}`);

		let payload: any = { success: false };
		let structuredPayload:
			| PropertyHandlerResult['structuredData']
			| undefined = undefined;
		let properties: PropertyDetail[] = [];
		let savedHomeIdsGlobal: string[] = [];
		let marketStats: any = null;
		let location: Location | undefined = extractLocation(
			args,
			attachments,
			text,
		); // Extract location once if possible

		const options = prepareSearchOptions(args); // Prepare options once
		// Extract data intensity parameter (handle both camelCase and snake_case)
		const dataIntensity = args.dataIntensity || args.data_intensity || 3; // Default data intensity level
		logger.info(`[PropertyTool] Data intensity parameter extraction: args.dataIntensity=${args.dataIntensity}, args.data_intensity=${args.data_intensity}, final=${dataIntensity}`);

		// --- Action Logic ---
		switch (action) {
			// --- Actions Returning Property Lists ---
			case 'get_comparable_properties': {
				let address: Partial<Location> = {};
				if (
					args.attachmentIndex !== undefined &&
					attachments &&
					attachments.length > args.attachmentIndex &&
					isListingAttachment(attachments[args.attachmentIndex]) &&
					attachments[args.attachmentIndex].house
				) {
					const house = attachments[args.attachmentIndex].house!;
					address = {
						street: house.street,
						city: house.city,
						state: house.state,
						zip: house.zipCode,
					};
				} else if (args.street && args.city && args.state) {
					address = {
						street: args.street,
						city: args.city,
						state: args.state,
						zip: args.zip || '',
					};
				} else {
					throw new Error(
						'Must provide either attachment index or complete address',
					);
				}
				properties =
					await propertySearchService.getComparableProperties(
						address,
						options,
					);
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_comparable_properties',
					address as Location,
					{
						baseAddress: address,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_comparable_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_recently_sold': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const months = args.options?.recentMonths || 6;
				properties = ensureArray(
					await propertySearchService.getRecentlySoldProperties(
						location,
						months,
						options,
					)
				);
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_recently_sold',
					location,
					{
						months,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA** (will be finalized post-save)
				structuredPayload = {
					type: 'propertyList',
					properties: properties,
				};
				break;
			}
			case 'get_active_listings': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				let priceRange: PriceRange | undefined;
				if (
					args.options?.minPrice !== undefined ||
					args.options?.maxPrice !== undefined
				) {
					priceRange = {
						min: args.options.minPrice,
						max: args.options.maxPrice,
					};
				}
				properties = ensureArray(await propertySearchService.getActiveListings(
					location,
					priceRange,
					options,
				));
				
				// **DIRECT DATABASE SAVE**
				let savedHomeIds: string[] = [];
				if (messageId && chatId && userId && properties.length > 0) {
					savedHomeIds = await savePropertiesToDatabase(properties, messageId, chatId, userId);
				} else {
					logger.warn(`[PropertyTool] Cannot save properties - missing required parameters: messageId=${messageId}, chatId=${chatId}, userId=${userId}`);
				}
				
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_active_listings',
					location,
					{
						priceRange,
						savedHomeIds, // Include saved IDs in response
						savedCount: savedHomeIds.length,
					},
					dataIntensity
				);
				
				// **SIMPLIFIED STRUCTURED DATA - No longer needs save_required**
				structuredPayload = {
					type: 'propertyList',
					properties: properties,
					savedHomeIds,
					databaseSaveComplete: true,
					savedCount: savedHomeIds.length,
				};
				break;
			}
			case 'search_by_quicklist': {
				if (!args.quicklist) {
					throw new Error('Missing required parameter: quicklist');
				}
				const normalizedQuicklist = normalizeAndValidateQuickList(
					args.quicklist,
				);
				if (normalizedQuicklist === 'not-vacant-not-owner-occupied') {
					properties = ensureArray(await propertySearchService.searchByMultipleQuicklists(
						['not-vacant', 'not-owner-occupied'],
						location,
						options,
					));
				} else {
					properties = ensureArray(await propertySearchService.searchByQuicklist(
						normalizedQuicklist,
						location,
						options,
					));
				}
					// **ENHANCED RESPONSE WITH COORDINATION**
	payload = createEnhancedPropertyResponse(
		properties,
		'search_by_quicklist',
		location,
		{
			quicklist: args.quicklist,
			normalizedQuicklist: normalizedQuicklist,
		},
		dataIntensity
	);

	// **ENHANCED STRUCTURED DATA**
	structuredPayload = {
		type: 'propertyList',
		properties: properties.map(prop => ({
			...prop,
			// Ensure consistent ID mapping preparation
			originalApiId: prop.id || prop.apiId,
			databaseId: null, // Will be set after save
			needsSave: true,
			sourceAction: 'search_by_quicklist'
		})),
		save_required: true,
		iteration_ready: true,
		source_iteration: 1 // Will be updated by response generator
	};
				break;
			}
			case 'search_by_multiple_quicklists': {
				if (
					!args.quicklists ||
					!Array.isArray(args.quicklists) ||
					args.quicklists.length === 0
				) {
					throw new Error(
						'Missing required parameter: quicklists (array)',
					);
				}
				const normalizedQuicklists = normalizeAndValidateQuickListArray(
					args.quicklists,
				);
				properties = ensureArray(await propertySearchService.searchByMultipleQuicklists(
					normalizedQuicklists,
					location,
					options,
				));
					// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'search_by_multiple_quicklists',
					location,
					{
						quicklists: args.quicklists,
						normalizedQuicklists,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'search_by_multiple_quicklists'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'search_by_radius': {
				if (
					args.latitude === undefined ||
					args.longitude === undefined
				) {
					throw new Error(
						'Missing required parameters: latitude and longitude',
					);
				}
				const geoPoint: GeoPoint = {
					latitude: args.latitude,
					longitude: args.longitude,
				};
				const radiusMiles = args.radiusMiles || 1;
				properties = ensureArray(await propertySearchService.searchByRadius(
					geoPoint,
					radiusMiles,
					options,
				));
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'search_by_radius',
					location,
					{
						geoPoint,
						radiusMiles,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'search_by_radius'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'search_by_owner_property_count': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const minCount = args.minPropertyCount ?? 1;
				const maxCount = args.maxPropertyCount ?? 100;
				properties = ensureArray(await propertySearchService.searchByOwnerPropertyCount(
					location,
					minCount,
					maxCount,
					options,
				));
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'search_by_owner_property_count',
					location,
					{
						minCount,
						maxCount,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'search_by_owner_property_count'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'search_by_mls': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const mlsCriteria: any = {};
				if (
					args.options?.minPrice !== undefined ||
					args.options?.maxPrice !== undefined
				) {
					mlsCriteria.listingPrice = {
						min: args.options?.minPrice,
						max: args.options?.maxPrice,
					};
				}
				if (
					args.minDaysOnMarket !== undefined ||
					args.maxDaysOnMarket !== undefined
				) {
					mlsCriteria.daysOnMarket = {
						min: args.minDaysOnMarket,
						max: args.maxDaysOnMarket,
					};
				}
				if (args.mlsStatus) {
					mlsCriteria.status = {
						inList: Array.isArray(args.mlsStatus)
							? args.mlsStatus
							: [args.mlsStatus],
					};
				}
				properties = ensureArray(await propertySearchService.searchByMLS(
					location,
					mlsCriteria,
					options,
				));
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'search_by_mls',
					location,
					{
						mlsCriteria,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'search_by_mls'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_recent_listings': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const maxDaysOnMarket = args.maxDaysOnMarket ?? 7;
				properties = ensureArray(await propertySearchService.getRecentListings(
					location,
					maxDaysOnMarket,
					options,
				));
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_recent_listings',
					location,
					{
						maxDaysOnMarket,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_recent_listings'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_pre_foreclosures': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getPreForeclosures(
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_pre_foreclosures',
					location,
					{
						
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_pre_foreclosures'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_notice_of_default_properties': {
				if (!args.startDate || !args.endDate) {
					throw new Error(
						'Missing required parameters: startDate and endDate',
					);
				}
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const startDate = new Date(args.startDate);
				const endDate = new Date(args.endDate);
				properties = ensureArray(await propertySearchService.getNoticeOfDefaultProperties(
					startDate,
					endDate,
					location,
					options,
				));
				
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_notice_of_default_properties',
					location,
					{
						startDate,
						endDate,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_notice_of_default_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_properties_with_auction_dates': {
				if (!args.startDate || !args.endDate) {
					throw new Error(
						'Missing required parameters: startDate and endDate',
					);
				}
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const startDate = new Date(args.startDate);
				const endDate = new Date(args.endDate);
				properties = ensureArray(await propertySearchService.getPropertiesWithAuctionDates(
					startDate,
					endDate,
					location,
					options,
				));
				
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_properties_with_auction_dates',
					location,
					{
						startDate,
						endDate,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_properties_with_auction_dates'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_vacant_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getVacantProperties(
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_vacant_properties',
					location,
					{
						
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_vacant_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_not_vacant_not_owner_occupied': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getNotVacantNotOwnerOccupiedProperties(
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_not_vacant_not_owner_occupied',
					location,
					{
						
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_not_vacant_not_owner_occupied'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_residential_vacant_land': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getResidentialVacantLandProperties(
					location,
					options,
				));


				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_residential_vacant_land',
					location,
					{
						
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_residential_vacant_land'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_properties_with_loan_types': {
				if (
					!args.loanTypes ||
					!Array.isArray(args.loanTypes) ||
					args.loanTypes.length === 0
				) {
					throw new Error(
						'Missing required parameter: loanTypes (array)',
					);
				}
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getPropertiesWithSpecificLoanTypes(
					args.loanTypes,
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_properties_with_loan_types',
					location,
					{
						loanTypes: args.loanTypes,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_properties_with_loan_types'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_off_market_properties_with_loan_types': {
				if (
					!args.loanTypes ||
					!Array.isArray(args.loanTypes) ||
					args.loanTypes.length === 0
				) {
					throw new Error(
						'Missing required parameter: loanTypes (array)',
					);
				}
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getOffMarketPropertiesWithSpecificLoanTypes(
					args.loanTypes,
					location,
					options,
				));

					// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_off_market_properties_with_loan_types',
					location,
					{
						loanTypes: args.loanTypes,
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_off_market_properties_with_loan_types'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_single_family_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getSingleFamilyProperties(
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_single_family_properties',
					location,
					{
						
					},
					dataIntensity
				);

				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_single_family_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_multi_family_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getMultiFamilyProperties(
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_multi_family_properties',
					location,
					{
						
					},
					dataIntensity
				);

				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_multi_family_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_off_market_subject_to_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const maxInterestRate = args.maxInterestRate || 3;
				properties = ensureArray(await propertySearchService.getOffMarketSubjectToProperties(
					maxInterestRate,
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_off_market_subject_to_properties',
					location,
					{
						maxInterestRate,
					},
					dataIntensity
				);

				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_off_market_subject_to_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_on_market_long_listing_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const minDaysOnMarket = args.minDaysOnMarket || 90;
				const maxInterestRate = args.maxInterestRate || 3;
				properties = ensureArray(await propertySearchService.getOnMarketLongListingProperties(
					minDaysOnMarket,
					maxInterestRate,
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_on_market_long_listing_properties',
					location,
					{
						minDaysOnMarket,
						maxInterestRate,
					},
					dataIntensity
				);

				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_on_market_long_listing_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_vacant_pre_foreclosures': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				properties = ensureArray(await propertySearchService.getVacantPreForeclosures(
					location,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_vacant_pre_foreclosures',
					location,
					{
						
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_vacant_pre_foreclosures'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_older_pre_foreclosures': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const maxYearBuilt = args.maxYearBuilt || 1990;
				const maxRecordingDate = args.endDate
					? new Date(args.endDate)
					: new Date();
				properties = ensureArray(await propertySearchService.getOlderPreForeclosures(
					maxYearBuilt,
					maxRecordingDate,
					location,
					options,
				));
				
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_older_pre_foreclosures',
					location,
					{
						maxYearBuilt,
						maxRecordingDate: maxRecordingDate.toISOString(),
					},
					dataIntensity
				);
				
				// **ENHANCED STRUCTURED DATA**
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_older_pre_foreclosures'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'get_small_vacant_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const maxYearBuilt = args.maxYearBuilt || 1990;
				const maxSqFt = args.maxSquareFeet || 1200;
				const minOwnershipYears = args.minOwnershipYears || 5;
				const maxPrice = args.maxPrice || 200000;
				const minEquityPercent = args.minEquityPercent || 50;
				properties = ensureArray(await propertySearchService.getSmallVacantProperties(
					maxYearBuilt,
					maxSqFt,
					minOwnershipYears,
					maxPrice,
					minEquityPercent,
					location,
					options,
				));
				
					// **ENHANCED RESPONSE WITH COORDINATION**
					payload = createEnhancedPropertyResponse(
						properties,
						'get_small_vacant_properties',
						location,
						{
							maxYearBuilt,
							maxSqFt,
							minOwnershipYears,
							maxPrice,
							minEquityPercent,
						},
						dataIntensity
					);
					structuredPayload = {
						type: 'propertyList',
						properties: properties.map(prop => ({
							...prop,
							// Ensure consistent ID mapping preparation
							originalApiId: prop.id || prop.apiId,
							databaseId: null, // Will be set after save
							needsSave: true,
							sourceAction: 'get_small_vacant_properties'
						})),
						save_required: true,
						iteration_ready: true,
						source_iteration: 1 // Will be updated by response generator
					};
				break;
			}
			case 'get_mid_range_vacant_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const minBedrooms = args.minBedrooms || 3;
				const minBathrooms = args.minBathrooms || 2;
				const minOwnershipYears = args.minOwnershipYears || 5;
				properties = ensureArray(await propertySearchService.getMidRangeVacantProperties(
					minBedrooms,
					minBathrooms,
					minOwnershipYears,
					location,
					options,
				));
					
					
					// **ENHANCED RESPONSE WITH COORDINATION**
					payload = createEnhancedPropertyResponse(
						properties,
						'get_mid_range_vacant_properties',
						location,
						{
							minBedrooms,
							minBathrooms,
							minOwnershipYears,
						},
						dataIntensity
					);
					structuredPayload = {
						type: 'propertyList',
						properties: properties.map(prop => ({
							...prop,
							// Ensure consistent ID mapping preparation
							originalApiId: prop.id || prop.apiId,
							databaseId: null, // Will be set after save
							needsSave: true,
							sourceAction: 'get_mid_range_vacant_properties'
						})),
						save_required: true,
						iteration_ready: true,
						source_iteration: 1 // Will be updated by response generator
					};
				break;
			}
			case 'get_cash_buyer_properties': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				const ownerType = args.ownerType || 'Individual';
				if (ownerType === 'Individual') {
					properties = ensureArray(await propertySearchService.getCashBuyerIndividualProperties(
						location,
						options,
					));
				} else if (ownerType === 'Company Owned') {
					properties = ensureArray(await propertySearchService.getCashBuyerCorporateProperties(
						location,
						options,
					));
				} else {
					throw new Error(
						`Invalid owner type: ${ownerType}. Must be 'Individual' or 'Company Owned'.`,
					);
				}
				
				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'get_cash_buyer_properties',
					location,
					{
						ownerType,
					},
					dataIntensity
				);
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'get_cash_buyer_properties'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}
			case 'build_complex_search': {
				// Assuming buildComplexSearch returns PropertyDetail[]
				const propertyType =
					args.propertyTypeCategory || args.propertyTypeDetails
						? {
								category: args.propertyTypeCategory,
								details: Array.isArray(args.propertyTypeDetails)
									? args.propertyTypeDetails
									: undefined,
							}
						: undefined;
				const buildingCriteria = args.buildingCriteria || undefined; // Needs proper extraction if not object
				const saleCriteria = args.saleCriteria || undefined; // Needs proper extraction if not object
				const ownerCriteria = args.ownerCriteria || undefined;
				const foreclosureCriteria =
					args.foreclosureCriteria || undefined;
				const mlsCriteria = args.mlsCriteria || undefined;
				const openLienCriteria = args.openLienCriteria || undefined;
				const valuationCriteria = args.valuationCriteria || undefined;
				const lotCriteria = args.lotCriteria || undefined;
				let quicklists: string[] | undefined;
				if (args.quicklists && Array.isArray(args.quicklists)) {
					quicklists = normalizeAndValidateQuickListArray(
						args.quicklists,
					);
				} else if (
					args.orQuicklists &&
					Array.isArray(args.orQuicklists)
				) {
					quicklists = normalizeAndValidateQuickListArray(
						args.orQuicklists,
					);
				}

				properties = ensureArray(await propertySearchService.buildComplexSearch(
					location,
					propertyType,
					buildingCriteria,
					saleCriteria,
					ownerCriteria,
					foreclosureCriteria,
					mlsCriteria,
					openLienCriteria,
					valuationCriteria,
					lotCriteria,
					quicklists,
					options,
				));

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					properties,
					'build_complex_search',
					location,
					{
						propertyType,
						buildingCriteria,
						saleCriteria,
						ownerCriteria,
						foreclosureCriteria,
						mlsCriteria,
						openLienCriteria,
						valuationCriteria,
						lotCriteria,
						quicklists,
					},
					dataIntensity
				);
				structuredPayload = {
					type: 'propertyList',
					properties: properties.map(prop => ({
						...prop,
						// Ensure consistent ID mapping preparation
						originalApiId: prop.id || prop.apiId,
						databaseId: null, // Will be set after save
						needsSave: true,
						sourceAction: 'build_complex_search'
					})),
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}

			// --- Single Property Lookup ---
			case 'lookup_by_address': {
				if (!args.street || !args.city || !args.state) {
					throw new Error(
						'Missing required address parameters (street, city, state)',
					);
				}
				const searchCriteria = {
					address: {
						street: { equals: args.street },
						city: { inList: [args.city] },
						state: { equals: args.state },
					},
				};
				if (args.zip) {
					(searchCriteria.address as any).zip = {
						inList: [args.zip],
					};
				}
				const props = await propertySearchService.searchProperties(
					searchCriteria,
					{ take: 1 },
				);
				const propertyData = props.length > 0 ? props[0] : null;

				// **ENHANCED RESPONSE WITH COORDINATION**
				payload = createEnhancedPropertyResponse(
					propertyData ? [propertyData] : [],
					'lookup_by_address',
					location,
					{
						street: args.street,
						city: args.city,
						state: args.state,
						zip: args.zip,
					},
					dataIntensity
				);
				structuredPayload = {
					type: 'propertyList',
					properties: propertyData ? [propertyData] : [],
					save_required: true,
					iteration_ready: true,
					source_iteration: 1 // Will be updated by response generator
				};
				break;
			}

			// --- Market Statistics ---
			case 'get_market_statistics': {
				if (!location) {
					throw new Error(LOCATION_ERROR_MESSAGE);
				}
				marketStats =
					await propertySearchService.getMarketStatistics(location);
				
				// Create appropriate payload for market statistics (not using createEnhancedPropertyResponse)
				payload = {
					success: true,
					message: `Market statistics retrieved for ${location.city}, ${location.state}`,
					location,
					marketStatistics: marketStats,
					dataIntensity: {
						level: dataIntensity,
						config: getIntensityLevelInfo(dataIntensity),
						note: 'Market statistics are not filtered by data intensity as they contain aggregate data'
					}
				};
				
				structuredPayload = {
					type: 'marketStats',
					stats: marketStats,
					location: location,
				};
				break;
			}

			// --- Analyze Attached Property ---
			case 'analyze_attached_property': {
				if (
					args.attachmentIndex === undefined ||
					!attachments ||
					attachments.length <= args.attachmentIndex
				) {
					throw new Error(
						'Invalid attachment index or no property attachments available',
					);
				}
				const attachment = attachments[args.attachmentIndex];
				if (!isListingAttachment(attachment) || !attachment.house) {
					throw new Error(
						'The specified attachment is not a property listing',
					);
				}

				// This 'attachedProperty' is of type House (from attachment)
				const attachedProperty = attachment.house;
				location = {
					city: attachedProperty.city,
					state: attachedProperty.state,
					zip: attachedProperty.zipCode,
				};

				// Try enriching to get the full PropertyDetail
				let enrichedData: PropertyDetail | null = null;
				try {
					const searchCriteria = {
						address: {
							street: { equals: attachedProperty.street },
							city: { inList: [location.city!] },
							state: { equals: location.state! },
							...(location.zip && {
								zip: { inList: [location.zip!] },
							}),
						},
					};
					const enrichedProps =
						await propertySearchService.searchProperties(
							searchCriteria,
							{ take: 1 },
						);
					enrichedData =
						enrichedProps.length > 0 ? enrichedProps[0] : null; // This is PropertyDetail | null
					logger.info(
						`Enrichment attempt completed. Found data: ${!!enrichedData}`,
					);
				} catch (enrichError) {
					logger.warn(
						`Could not enrich attached property data: ${enrichError}`,
					);
				}

				// Get Comps (optional)
				let comparableProperties: PropertyDetail[] = [];
				try {
					comparableProperties =
						await propertySearchService.getComparableProperties(
							{
								street: attachedProperty.street,
								city: location.city!,
								state: location.state!,
								zip: location.zip,
							},
							{ take: 5 },
						);
					logger.info(
						`Found ${comparableProperties.length} comparable properties`,
					);
				} catch (compError) {
					logger.warn(
						`Could not get comps for attached property: ${compError}`,
					);
				}

				// Get Market Stats (optional)
				let marketStatsData: any = null;
				try {
					marketStatsData =
						await propertySearchService.getMarketStatistics(
							location,
						);
					logger.info(
						`Market statistics retrieved for ${location.city}, ${location.state}`,
					);
				} catch (statsError) {
					logger.warn(
						`Could not get market stats for attached property location: ${statsError}`,
					);
				}

				// Build the standard payload (for Claude's stringified output)
				payload = {
					success: true, // Indicate the analysis process ran
					propertyFromAttachment: attachedProperty, // Include original attachment data if needed
					enrichedData: enrichedData, // Include the potentially enriched data
					comparableProperties: {
						count: comparableProperties.length,
						properties: comparableProperties,
					},
					marketStatistics: marketStatsData,
				};

				// *** FIX: Conditionally create structuredPayload based on enrichedData ***
				if (enrichedData) {
					// Only create if enrichment was successful and returned data
					structuredPayload = {
						type: 'propertyAnalysis',
						property: enrichedData, // <<<< USE enrichedData (type PropertyDetail) HERE
						enrichedData: enrichedData, // Keep if you want redundancy or rename the main 'property' field
						comparableProperties: comparableProperties,
						marketStatistics: marketStatsData,
					};
					logger.info(
						`[PropertyTool] Created structuredPayload for propertyAnalysis using enriched data.`,
					);
					logger.info(
						`[PropertyTool] DETAILED DATA SENT TO AI: ${JSON.stringify(structuredPayload, null, 2)}`
					);
				} else {
					logger.warn(
						`[PropertyTool] Skipping structuredPayload for propertyAnalysis as enrichment failed or returned null.`,
					);
					structuredPayload = undefined; // Set to undefined if no enriched data
				}
				break; // Exit the case
			}

			default:
				throw new Error(`Unsupported property data action: ${action}`);
		} // End switch

		// --- Final array normalization before building return payload ---
		try {
			// Coerce local properties variable to array defensively (in case any branch skipped ensureArray)
			// This prevents runtime errors like `properties.map is not a function`.
			if (!Array.isArray(properties)) {
				logger.warn('[PropertyTool] properties variable not an array at end of switch; coercing with ensureArray');
				properties = ensureArray(properties);
				// Also normalize any structuredPayload that referenced the previous value
				if (structuredPayload && structuredPayload.type === 'propertyList') {
					(structuredPayload as any).properties = properties;
				}
			}
			// Wrap all existing structuredPayload propertyList arrays with ensureArray (idempotent if already array)
			if (structuredPayload && structuredPayload.type === 'propertyList') {
				(structuredPayload as any).properties = ensureArray(structuredPayload.properties);
			}
		} catch (normErr) {
			logger.error('[PropertyTool] Error during final properties normalization', normErr);
		}

		// --- CRITICAL FIX: Store raw data for database save, then filter for Claude ---
		let rawPropertiesForDatabase: PropertyDetail[] = [];
		
		// First, preserve the raw properties for database saving
		if (payload && payload.properties && Array.isArray(payload.properties) && payload.properties.length > 0) {
			try {
				// CRITICAL: Proper deep copy to prevent data corruption from filtering
				rawPropertiesForDatabase = JSON.parse(JSON.stringify(payload.properties));
				logger.info(`[PropertyTool] Preserved ${rawPropertiesForDatabase.length} raw properties for database save`);
				
				// Validate the deep copy succeeded
				if (!Array.isArray(rawPropertiesForDatabase) || rawPropertiesForDatabase.length !== payload.properties.length) {
					logger.error(`[PropertyTool] Deep copy validation failed - original: ${payload.properties.length}, copied: ${rawPropertiesForDatabase?.length || 0}`);
					rawPropertiesForDatabase = payload.properties; // Fallback to original
				}
				
				// Now apply data intensity filtering only for Claude response
				logger.info(`[PropertyTool] Applying data intensity filtering for Claude response - Level ${dataIntensity}`);
				const filterResult = await filterPropertiesByIntensity(payload.properties, dataIntensity);
				
				// Validate filtering results
				if (!filterResult || !Array.isArray(filterResult.filteredProperties)) {
					logger.error(`[PropertyTool] Data intensity filtering failed - invalid result structure`);
					throw new Error('Filtering returned invalid structure');
				}
				
				// Update payload with filtered properties (for Claude)
				payload.properties = filterResult.filteredProperties;
				payload.dataIntensity = filterResult.metadata;
				
				logger.info(`[PropertyTool] Data intensity filtering applied - ${filterResult.metadata.originalCount} properties filtered to level ${filterResult.metadata.intensityLevel} for Claude`);
				
				// Log filtering effectiveness
				const filteredCount = filterResult.filteredProperties.length;
				const originalCount = filterResult.metadata.originalCount;
				if (filteredCount !== originalCount) {
					logger.warn(`[PropertyTool] Filtering changed property count: ${originalCount} → ${filteredCount}`);
				}
				
			} catch (dataProcessingError) {
				logger.error(`[PropertyTool] Critical error in data processing pipeline:`, dataProcessingError);
				// Fallback: use original data without filtering
				rawPropertiesForDatabase = payload.properties;
				logger.warn(`[PropertyTool] Fallback: Using original properties without filtering due to processing error`);
			}
		} else {
			logger.warn(`[PropertyTool] No valid properties array found in payload for processing`);
		}
		
		// --- DIRECT DATABASE SAVE (Unified) ---------------------------------------
		// Save RAW properties for ANY action that returned a property list.
		if (
			Array.isArray(rawPropertiesForDatabase) &&
			rawPropertiesForDatabase.length > 0 &&
			messageId && chatId && userId
		) {
			try {
				logger.info(
					`[PropertyTool] (Unified) Attempting to save ${rawPropertiesForDatabase.length} properties with messageId=${messageId}, chatId=${chatId}, userId=${userId}`,
				);
				savedHomeIdsGlobal = await savePropertiesToDatabase(
					rawPropertiesForDatabase,
					messageId,
					chatId,
					userId,
				);
				logger.info(
					`[PropertyTool] (Unified) Saved ${savedHomeIdsGlobal.length}/${rawPropertiesForDatabase.length} properties to database`,
				);
			} catch (unifiedSaveErr) {
				logger.error(
					`[PropertyTool] (Unified) Failed saving properties for action ${args?.action}:`,
					unifiedSaveErr,
				);
			}
		} else {
			logger.warn(
				`[PropertyTool] (Unified) Skipped saving: props=${rawPropertiesForDatabase?.length || 0}, messageId=${messageId}, chatId=${chatId}, userId=${userId}`,
			);
		}

		// Finalize structured payload metadata consistently
		if (structuredPayload && structuredPayload.type === 'propertyList') {
			(structuredPayload as any).properties = rawPropertiesForDatabase || [];
			(structuredPayload as any).savedHomeIds = savedHomeIdsGlobal || [];
			(structuredPayload as any).databaseSaveComplete = Array.isArray(savedHomeIdsGlobal);
			(structuredPayload as any).savedCount = savedHomeIdsGlobal?.length || 0;
			(structuredPayload as any).save_required = false;
			logger.info(
				`[PropertyTool] Structured payload finalized: raw=${rawPropertiesForDatabase?.length || 0}, saved=${savedHomeIdsGlobal?.length || 0}`,
			);
		}

		// --- Return structured result ---
		// Final defensive normalization: ensure any downstream mutation didn't convert properties
		try {
			if (structuredPayload && structuredPayload.type === 'propertyList') {
				if (!Array.isArray(structuredPayload.properties)) {
					logger.warn('[PropertyTool] structuredPayload.properties not array at return; coercing and tagging');
					// Coerce to empty array to avoid runtime mapping errors in consumers
					(structuredPayload as any).properties = [];
					(structuredPayload as any).save_required = false;
				}
			}
		} catch (e) {
			logger.warn('[PropertyTool] Final normalization guard failed', e);
		}
		
		// Log detailed data being sent to AI
		logger.info(
			`[PropertyTool] COMPLETE DATA SENT TO AI - Action: ${args?.action}, Tool Call ID: ${toolCallId}`
		);
		logger.info(
			`[PropertyTool] OUTPUT PAYLOAD: ${JSON.stringify(payload, null, 2)}`
		);
		if (structuredPayload) {
			logger.info(
				`[PropertyTool] STRUCTURED PAYLOAD: ${JSON.stringify(structuredPayload, null, 2)}`
			);
		} else {
			logger.info(`[PropertyTool] NO STRUCTURED PAYLOAD`);
		}
		
		return {
			tool_call_id: toolCallId, // <--- ADDED: Required by handlers.ts
			output: JSON.stringify(payload),
			structuredData: structuredPayload,
		};
	} catch (error) {
		logger.error(
			`Error in property data tool - ${args?.action || 'unknown action'}:`,
			error,
		);
		const errorPayload = {
			success: false,
			error: `Error retrieving property data: ${error instanceof Error ? error.message : 'Unknown error'}`,
		};
		return {
			tool_call_id: toolCallId, // <--- ADDED: Required by handlers.ts
				output: JSON.stringify(errorPayload),
			// No structuredData on error
		};
	}

	function createEnhancedPropertyResponse(
		properties: PropertyDetail[],
		action: string,
		location?: Location,
		additionalData?: any,
		intensityLevel: number = 3
	) {
		// Get token estimate for enterprise reporting
		const intensityConfig = getIntensityLevelInfo(intensityLevel) || DATA_INTENSITY_LEVELS[3];
		const tokenEstimate = estimateTokenConsumption(properties.length, intensityLevel);

		const baseResponse = {
			success: true,
			message: `Found ${properties.length} properties matching your criteria (Data Intensity Level ${intensityLevel}: ${intensityConfig.name})`,
			properties: properties, // Will be filtered later in the main function
			count: properties.length,
			...additionalData,

			// **DATA INTENSITY METADATA** (for AI context)
			dataIntensityInfo: {
				level: intensityLevel,
				name: intensityConfig.name,
				description: intensityConfig.description,
				usage: intensityConfig.usage,
				// Token information - may help AI make better decisions about data usage
				estimatedTokens: tokenEstimate.totalTokens,
				tokensPerProperty: tokenEstimate.tokensPerProperty,
				// Commented out - can be enabled if AI needs this context
				// recommendation: tokenEstimate.recommendation,
				// warning: tokenEstimate.warning,
			},
			
			// **ENTERPRISE COORDINATION METADATA**
			coordination: {
				requires_database_save: true,
				iteration_save_enabled: true,
				client_tool_ready: false, // Will be true after save
				properties_found: properties.length,
				action_type: action,
				timestamp: new Date().toISOString(),
			},
			
			// **ID MAPPING PREPARATION**
			id_mapping: {
				api_to_database: {}, // Will be populated after save
				ready_for_client_tools: false,
				save_pending: true,
				properties_pending_save: properties.map(p => {
					// Handle both flat and nested address structures
					const street = p.street || (p.address && (p.address as any).street) || '';
					const city = p.city || (p.address && (p.address as any).city) || '';
					const state = p.state || (p.address && (p.address as any).state) || '';
					const formattedAddress = p.formattedAddress || `${street}, ${city}, ${state}`.replace(/^,\s*|,\s*$/g, '').replace(/,\s*,/g, ',');
					
					return {
						api_id: p.id || p.apiId,
						address: formattedAddress || 'Address unavailable',
						price: p.price
					};
				})
			},
			
			// **AI WORKFLOW GUIDANCE**
			ai_instructions: {
				workflow: "Properties found successfully. RAW data will be saved to database, FILTERED data sent to Claude for analysis.",
				database_save: "Complete raw BatchData properties saved with all 400+ fields",
				claude_response: `Filtered to Level ${intensityLevel} for optimal token usage`,
				wait_for: "database_save_info in next iteration results",
				then_use: "database IDs from save_info for client operations",
				property_count: properties.length,
				estimated_save_time: "end of current iteration",
				data_intensity_applied: `Level ${intensityLevel} (${intensityConfig.name}) - ${intensityConfig.description}`,
				// Token efficiency info - can help AI understand data usage impact
				token_efficiency: `Estimated ${tokenEstimate.totalTokens} tokens total, ${tokenEstimate.tokensPerProperty} per property`,
				data_flow: "BatchData → Save RAW to DB → Filter for Claude → Frontend gets IDs → Fetch full data"
			}
		};
	
		return baseResponse;
	}
	
}



export default handlePropertyDataToolCall;
