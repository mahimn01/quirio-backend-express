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
		// Fallback to simple pattern matching
		const cityStatePattern =
			/\b([A-Z][a-z]+(?:[\s-][A-Z][a-z]+)*),\s*([A-Z]{2})\b/;
		const match = text.match(cityStatePattern);

		if (match) {
			location = {
				city: match[1],
				state: match[2],
			};
			logger.info(
				`Extracted location from pattern match: ${location.city}, ${location.state}`,
			);
			return location;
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
const VALID_QUICKLISTS = [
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
): Promise<any> {
	try {
		const action = args.action;
		logger.info(`Processing property data lookup with action: ${action}`);

		// BASIC PROPERTY LOOKUPS

		if (action === 'lookup_by_address') {
			// Validate required parameters
			if (!args.street || !args.city || !args.state) {
				throw new Error(
					'Missing required address parameters (street, city, state)',
				);
			}

			// Since PropertySearchService doesn't have a direct lookup by address method,
			// we'll need to use searchProperties with appropriate criteria
			const searchCriteria = {
				address: {
					street: { equals: args.street },
					city: { inList: [args.city] },
					state: { equals: args.state },
				},
			};

			if (args.zip) {
				(searchCriteria.address as any).zip = { inList: [args.zip] };
			}

			logger.info(
				`Looking up property by address: ${args.street}, ${args.city}, ${args.state} ${args.zip || ''}`,
			);

			const properties = await propertySearchService.searchProperties(
				searchCriteria,
				{ take: 1 },
			);
			const propertyData = properties.length > 0 ? properties[0] : null;

			// Log the result for debugging
			if (propertyData) {
				logger.info(
					`Property found! Address: ${propertyData.address?.formattedStreetAddress || 'N/A'}`,
				);
				logger.info(
					`Property details: Type: ${propertyData.general?.propertyTypeDetail || 'N/A'}, Year built: ${propertyData.building?.yearBuilt || 'N/A'}`,
				);
				logger.info(
					`Here is the property data: ${JSON.stringify(propertyData)}`,
				)

				// Log financial information if available
				if (propertyData.sale?.lastSale) {
					logger.info(
						`Last sale: ${propertyData.sale.lastSale.salePrice} on ${propertyData.sale.lastSale.saleDate || 'N/A'}`,
					);
				}

				// Log valuation info if available
				if (propertyData.valuation) {
					logger.info(
						`Estimated value: ${propertyData.valuation.value || 'N/A'}, Equity: ${propertyData.valuation.equityPercent || 'N/A'}%`,
					);
				}

				// Log structure for debugging
				logger.debug(
					`Full property data structure: ${JSON.stringify(propertyData, null, 2)}`,
				);
			} else {
				logger.info(
					`No property found at ${args.street}, ${args.city}, ${args.state} ${args.zip || ''}`,
				);
			}

			if (propertyData) {
				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: true,
						property: propertyData,
					}),
				};
			} else {
				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: false,
						error: `No property found at ${args.street}, ${args.city}, ${args.state} ${args.zip || ''}`,
					}),
				};
			}
		} else if (action === 'get_comparable_properties') {
			let address: Partial<Location> = {};

			// Check if we're using a property from attachments
			if (
				args.attachmentIndex !== undefined &&
				attachments &&
				attachments.length > args.attachmentIndex
			) {
				const attachment = attachments[args.attachmentIndex];

				if (isListingAttachment(attachment) && attachment.house) {
					address = {
						street: attachment.house.street,
						city: attachment.house.city,
						state: attachment.house.state,
						zip: attachment.house.zipCode,
					};
				} else {
					throw new Error(
						'The specified attachment is not a property listing',
					);
				}
			}
			// Otherwise, use provided address
			else if (args.street && args.city && args.state) {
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



			// Get comparable properties
			const options = prepareSearchOptions(args);
			const comparableProperties =
				await propertySearchService.getComparableProperties(
					address,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					baseAddress: address,
					comparableProperties,
					count: comparableProperties.length,
				}),
			};
		} else if (action === 'get_market_statistics') {
			const location = extractLocation(args, attachments, text);

			// Check if we have valid location data
			if (!location) {
				throw new Error(
					'Could not determine location. Please provide city and state parameters.',
				);
			}

			const marketStats =
				await propertySearchService.getMarketStatistics(location);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					marketStatistics: marketStats,
				}),
			};
		} else if (action === 'get_recently_sold') {
			const location = extractLocation(args, attachments, text);

			// Check if we have valid location data
			if (!location) {
				throw new Error(
					'Could not determine location. Please provide city and state parameters.',
				);
			}

			// Get options
			const months = args.options?.recentMonths || 6;
			const searchOptions = prepareSearchOptions(args);

			const recentlySold =
				await propertySearchService.getRecentlySoldProperties(
					location,
					months,
					searchOptions,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					months,
					recentlySold,
					count: recentlySold.length,
				}),
			};
		} else if (action === 'get_active_listings') {
			const location = extractLocation(args, attachments, text);

			// Check if location is valid
			if (!location) {
				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: false,
						error: 'Could not determine location. Please provide city and state.',
					}),
				};
			}

			// Proceed with the search
			let priceRange: PriceRange | undefined;
			if (
				args.options &&
				(args.options.minPrice !== undefined ||
					args.options.maxPrice !== undefined)
			) {
				priceRange = {
					min: args.options.minPrice,
					max: args.options.maxPrice,
				};
			}

			const searchOptions = prepareSearchOptions(args);
			const activeListings =
				await propertySearchService.getActiveListings(
					location,
					priceRange,
					searchOptions,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					priceRange,
					activeListings,
					count: activeListings.length,
					message:
						activeListings.length === 0
							? `No active listings found in ${location.city}, ${location.state}.`
							: `Found ${activeListings.length} active listings in ${location.city}, ${location.state}.`,
				}),
			};
		} else if (action === 'analyze_attached_property') {
			// Validate attachment index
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

			if (!isListingAttachment(attachment)) {
				throw new Error(
					'The specified attachment is not a property listing',
				);
			}

			const property = attachment.house;
			const location: Location = {
				city: property.city,
				state: property.state,
				zip: property.zipCode,
			};

			// Get enriched property data if available
			const searchCriteria = {
				address: {
					street: { equals: property.street },
					city: { inList: [property.city] },
					state: { equals: property.state },
				},
			};

			if (property.zipCode) {
				(searchCriteria.address as any).zip = {
					inList: [property.zipCode],
				};
			}

			let enrichedData: PropertyDetail[] = [];
			try {
				enrichedData = await propertySearchService.searchProperties(
					searchCriteria,
					{ take: 1 },
				);
			} catch (enrichError) {
				logger.warn(`Could not enrich property data: ${enrichError}`);
			}

            const comparableProperties: PropertyDetail[] = [];

			// Get comparable properties
			try {
				const options = prepareSearchOptions(args);
				const comparableProperties =
					await propertySearchService.getComparableProperties(
						{
							street: property.street,
							city: property.city,
							state: property.state,
							zip: property.zipCode,
						},
						{ skip: 0, take: 5 },
					);

				logger.info(
					`Found ${comparableProperties.length} comparable properties`,
				);

				// Log sample comparable property details
				if (comparableProperties.length > 0) {
					const sample = comparableProperties[0];
					logger.info(
						`Sample comparable: ${sample.address?.formattedStreetAddress || 'N/A'}, ${sample.valuation?.value || 'N/A'}`,
					);
					logger.info(
						`Comparable property details: Beds: ${sample.building?.bedroomCount || 'N/A'}, Baths: ${sample.building?.bathroomCount || 'N/A'}, SqFt: ${sample.building?.livingAreaSquareFeet || 'N/A'}`,
					);

					// Log all comp addresses
					logger.info(
						`All comparable addresses: ${comparableProperties.map((p) => p.address?.formattedStreetAddress).join(', ')}`,
					);
				}
			} catch (error) {
				logger.error(`Error getting comparable properties: ${error}`);
			}

			// Get market statistics
			let marketStats = null;
			try {
				marketStats =
					await propertySearchService.getMarketStatistics(location);
				logger.info(
					`Market statistics retrieved for ${location.city}, ${location.state}`,
				);
				logger.info(
					`Active listings: ${marketStats.activeListingsCount}, Recent sales: ${marketStats.recentlySoldCount}`,
				);
				logger.info(
					`Avg sale price: ${marketStats.averageSalePrice}, Median sale price: ${marketStats.medianSalePrice}`,
				);
			} catch (error) {
				logger.error(`Error getting market statistics: ${error}`);
			}

			// Return comprehensive analysis
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					property,
					enrichedData:
						enrichedData.length > 0 ? enrichedData[0] : null,
					comparableProperties: {
						count: comparableProperties.length,
						properties: comparableProperties,
					},
					marketStatistics: marketStats,
				}),
			};
		}

		// ENHANCED SEARCH CAPABILITIES
		else if (action === 'search_by_quicklist') {
			if (!args.quicklist) {
				throw new Error('Missing required parameter: quicklist');
			}

			try {
				// Normalize and validate quicklist name
				const normalizedQuicklist = normalizeAndValidateQuickList(
					args.quicklist,
				);
				logger.info(
					`Validated and normalized quicklist from '${args.quicklist}' to '${normalizedQuicklist}'`,
				);

				const location = extractLocation(args, attachments, text);
				const options = prepareSearchOptions(args);

				logger.info(
					`Performing '${normalizedQuicklist}' search in ${location?.city || 'unknown'}, ${location?.state || 'unknown'}`,
				);

				// Special case for not_vacant_not_owner_occupied which needs to be handled as multiple quicklists
				if (normalizedQuicklist === 'not-vacant-not-owner-occupied') {
					logger.info(
						`Treating 'not-vacant-not-owner-occupied' as multiple quicklists: ['not-vacant', 'not-owner-occupied']`,
					);

					const properties =
						await propertySearchService.searchByMultipleQuicklists(
							['not-vacant', 'not-owner-occupied'],
							location,
							options,
						);

					// Log results
					logger.info(
						`Found ${properties.length} properties matching ['not-vacant', 'not-owner-occupied']`,
					);

					if (properties.length > 0) {
						logger.info(`Sample properties from search:`);
						properties.slice(0, 3).forEach((prop, index) => {
							logger.info(
								`Property ${index + 1}: ${prop.address?.formattedStreetAddress || 'N/A'}, ${prop.valuation?.value || 'N/A'}`,
							);
							logger.info(
								`  Details: Beds: ${prop.building?.bedroomCount || 'N/A'}, Baths: ${prop.building?.bathroomCount || 'N/A'}, SqFt: ${prop.building?.livingAreaSquareFeet || 'N/A'}`,
							);
							if (prop.owner) {
								logger.info(
									`  Owner: ${prop.owner.name || 'N/A'}, Type: ${prop.owner.ownerStatusType || 'N/A'}`,
								);
							}
						});

						// Log the data structure of the first property for debugging
						logger.debug(
							`Sample property data structure: ${JSON.stringify(properties[0], null, 2)}`,
						);
					}

					return {
						tool_call_id: toolCallId,
						output: JSON.stringify({
							success: true,
							location,
							quicklist: args.quicklist,
							normalizedQuicklists: [
								'not-vacant',
								'not-owner-occupied',
							],
							properties,
							count: properties.length,
							message:
								properties.length === 0
									? `No properties found matching quicklist '${args.quicklist}'.`
									: `Found ${properties.length} properties matching quicklist '${args.quicklist}'.`,
						}),
					};
				}

				// Normal case - use the normalized quicklist
				const properties =
					await propertySearchService.searchByQuicklist(
						normalizedQuicklist,
						location,
						options,
					);

				// Log results
				logger.info(
					`Found ${properties.length} properties matching quicklist '${normalizedQuicklist}'`,
				);

				if (properties.length > 0) {
					logger.info(`Sample properties from search:`);
					properties.slice(0, 3).forEach((prop, index) => {
						logger.info(
							`Property ${index + 1}: ${prop.address?.formattedStreetAddress || 'N/A'}, ${prop.valuation?.value || 'N/A'}`,
						);
						logger.info(
							`  Details: Beds: ${prop.building?.bedroomCount || 'N/A'}, Baths: ${prop.building?.bathroomCount || 'N/A'}, SqFt: ${prop.building?.livingAreaSquareFeet || 'N/A'}`,
						);
						if (prop.owner) {
							logger.info(
								`  Owner: ${prop.owner.name || 'N/A'}, Type: ${prop.owner.ownerStatusType || 'N/A'}`,
							);
						}
					});

					// Log the data structure of the first property for debugging
					logger.debug(
						`Sample property data structure: ${JSON.stringify(properties[0], null, 2)}`,
					);
				}

				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: true,
						location,
						quicklist: args.quicklist,
						normalizedQuicklist,
						properties,
						count: properties.length,
						message:
							properties.length === 0
								? `No properties found matching quicklist '${normalizedQuicklist}'.`
								: `Found ${properties.length} properties matching quicklist '${normalizedQuicklist}'.`,
					}),
				};
			} catch (error) {
				// Handle QuickList validation errors with a clear message
				logger.error(`QuickList validation error: ${error}`);
				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: false,
						error:
							error instanceof Error
								? error.message
								: 'Invalid QuickList name',
						validQuickLists: VALID_QUICKLISTS,
					}),
				};
			}
		} else if (action === 'search_by_multiple_quicklists') {
			if (
				!args.quicklists ||
				!Array.isArray(args.quicklists) ||
				args.quicklists.length === 0
			) {
				throw new Error(
					'Missing required parameter: quicklists (array)',
				);
			}

			try {
				// Normalize and validate all quicklist names
				const normalizedQuicklists = normalizeAndValidateQuickListArray(
					args.quicklists,
				);
				logger.info(
					`Validated and normalized quicklists from [${args.quicklists.join(', ')}] to [${normalizedQuicklists.join(', ')}]`,
				);

				const location = extractLocation(args, attachments, text);
				const options = prepareSearchOptions(args);

				const properties =
					await propertySearchService.searchByMultipleQuicklists(
						normalizedQuicklists,
						location,
						options,
					);

				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: true,
						location,
						quicklists: args.quicklists,
						normalizedQuicklists,
						properties,
						count: properties.length,
						message:
							properties.length === 0
								? `No properties found matching all quicklists: ${normalizedQuicklists.join(', ')}.`
								: `Found ${properties.length} properties matching all quicklists: ${normalizedQuicklists.join(', ')}.`,
					}),
				};
			} catch (error) {
				// Handle QuickList validation errors with a clear message
				logger.error(`QuickList validation error: ${error}`);
				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: false,
						error:
							error instanceof Error
								? error.message
								: 'Invalid QuickList name in array',
						validQuickLists: VALID_QUICKLISTS,
					}),
				};
			}
		} else if (action === 'search_by_radius') {
			if (args.latitude === undefined || args.longitude === undefined) {
				throw new Error(
					'Missing required parameters: latitude and longitude',
				);
			}

			const geoPoint: GeoPoint = {
				latitude: args.latitude,
				longitude: args.longitude,
			};

			const radiusMiles = args.radiusMiles || 1;
			const options = prepareSearchOptions(args);

			const properties = await propertySearchService.searchByRadius(
				geoPoint,
				radiusMiles,
				options,
			);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					geoPoint,
					radiusMiles,
					properties,
					count: properties.length,
					message:
						properties.length === 0
							? `No properties found within ${radiusMiles} miles of the specified location.`
							: `Found ${properties.length} properties within ${radiusMiles} miles of the specified location.`,
				}),
			};
		} else if (action === 'search_by_owner_property_count') {
			const location = extractLocation(args, attachments, text);

			if (!location) {
				throw new Error(
					'Could not determine location. Please provide city and state parameters.',
				);
			}

			const minCount = args.minPropertyCount ?? 1;
			const maxCount = args.maxPropertyCount ?? 100;
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.searchByOwnerPropertyCount(
					location,
					minCount,
					maxCount,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					minCount,
					maxCount,
					properties,
					count: properties.length,
					message:
						properties.length === 0
							? `No properties found with owners owning between ${minCount} and ${maxCount} properties.`
							: `Found ${properties.length} properties with owners owning between ${minCount} and ${maxCount} properties.`,
				}),
			};
		} else if (action === 'search_by_mls') {
			const location = extractLocation(args, attachments, text);

			if (!location) {
				throw new Error(
					'Could not determine location. Please provide city and state parameters.',
				);
			}

			const mlsCriteria: any = {};

			// Add listing price range if provided
			if (
				args.options?.minPrice !== undefined ||
				args.options?.maxPrice !== undefined
			) {
				mlsCriteria.listingPrice = {
					min: args.options?.minPrice,
					max: args.options?.maxPrice,
				};
			}

			// Add days on market if provided
			if (
				args.minDaysOnMarket !== undefined ||
				args.maxDaysOnMarket !== undefined
			) {
				mlsCriteria.daysOnMarket = {
					min: args.minDaysOnMarket,
					max: args.maxDaysOnMarket,
				};
			}

			// Add specific MLS status if provided
			if (args.mlsStatus) {
				mlsCriteria.status = {
					inList: Array.isArray(args.mlsStatus)
						? args.mlsStatus
						: [args.mlsStatus],
				};
			}

			const options = prepareSearchOptions(args);

			const properties = await propertySearchService.searchByMLS(
				location,
				mlsCriteria,
				options,
			);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					mlsCriteria,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_recent_listings') {
			const location = extractLocation(args, attachments, text);

			if (!location) {
				throw new Error(
					'Could not determine location. Please provide city and state parameters.',
				);
			}

			const maxDaysOnMarket = args.maxDaysOnMarket ?? 7;
			const options = prepareSearchOptions(args);

			const properties = await propertySearchService.getRecentListings(
				location,
				maxDaysOnMarket,
				options,
			);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					maxDaysOnMarket,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_pre_foreclosures') {
			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties = await propertySearchService.getPreForeclosures(
				location,
				options,
			);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_notice_of_default_properties') {
			// Validate required parameters
			if (!args.startDate || !args.endDate) {
				throw new Error(
					'Missing required parameters: startDate and endDate',
				);
			}

			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const startDate = new Date(args.startDate);
			const endDate = new Date(args.endDate);

			const properties =
				await propertySearchService.getNoticeOfDefaultProperties(
					startDate,
					endDate,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					startDate: startDate.toISOString(),
					endDate: endDate.toISOString(),
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_properties_with_auction_dates') {
			// Validate required parameters
			if (!args.startDate || !args.endDate) {
				throw new Error(
					'Missing required parameters: startDate and endDate',
				);
			}

			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const startDate = new Date(args.startDate);
			const endDate = new Date(args.endDate);

			const properties =
				await propertySearchService.getPropertiesWithAuctionDates(
					startDate,
					endDate,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					startDate: startDate.toISOString(),
					endDate: endDate.toISOString(),
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_vacant_properties') {
			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties = await propertySearchService.getVacantProperties(
				location,
				options,
			);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_not_vacant_not_owner_occupied') {
			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getNotVacantNotOwnerOccupiedProperties(
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_residential_vacant_land') {
			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getResidentialVacantLandProperties(
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_properties_with_loan_types') {
			if (
				!args.loanTypes ||
				!Array.isArray(args.loanTypes) ||
				args.loanTypes.length === 0
			) {
				throw new Error(
					'Missing required parameter: loanTypes (array)',
				);
			}

			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getPropertiesWithSpecificLoanTypes(
					args.loanTypes,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					loanTypes: args.loanTypes,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_off_market_properties_with_loan_types') {
			if (
				!args.loanTypes ||
				!Array.isArray(args.loanTypes) ||
				args.loanTypes.length === 0
			) {
				throw new Error(
					'Missing required parameter: loanTypes (array)',
				);
			}

			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getOffMarketPropertiesWithSpecificLoanTypes(
					args.loanTypes,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					loanTypes: args.loanTypes,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_single_family_properties') {
			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getSingleFamilyProperties(
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_multi_family_properties') {
			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getMultiFamilyProperties(
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_off_market_subject_to_properties') {
			const location = extractLocation(args, attachments, text);
			const maxInterestRate = args.maxInterestRate || 3;
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getOffMarketSubjectToProperties(
					maxInterestRate,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					maxInterestRate,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_on_market_long_listing_properties') {
			const location = extractLocation(args, attachments, text);
			const minDaysOnMarket = args.minDaysOnMarket || 90;
			const maxInterestRate = args.maxInterestRate || 3;
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getOnMarketLongListingProperties(
					minDaysOnMarket,
					maxInterestRate,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					minDaysOnMarket,
					maxInterestRate,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_vacant_pre_foreclosures') {
			const location = extractLocation(args, attachments, text);
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getVacantPreForeclosures(
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_older_pre_foreclosures') {
			const location = extractLocation(args, attachments, text);
			const maxYearBuilt = args.maxYearBuilt || 1990;
			const maxRecordingDate = args.endDate
				? new Date(args.endDate)
				: new Date();
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getOlderPreForeclosures(
					maxYearBuilt,
					maxRecordingDate,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					maxYearBuilt,
					maxRecordingDate: maxRecordingDate.toISOString(),
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_small_vacant_properties') {
			const location = extractLocation(args, attachments, text);
			const maxYearBuilt = args.maxYearBuilt || 1990;
			const maxSqFt = args.maxSquareFeet || 1200;
			const minOwnershipYears = args.minOwnershipYears || 5;
			const maxPrice = args.maxPrice || 200000;
			const minEquityPercent = args.minEquityPercent || 50;
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getSmallVacantProperties(
					maxYearBuilt,
					maxSqFt,
					minOwnershipYears,
					maxPrice,
					minEquityPercent,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					criteria: {
						maxYearBuilt,
						maxSqFt,
						minOwnershipYears,
						maxPrice,
						minEquityPercent,
					},
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_mid_range_vacant_properties') {
			const location = extractLocation(args, attachments, text);
			const minBedrooms = args.minBedrooms || 3;
			const minBathrooms = args.minBathrooms || 2;
			const minOwnershipYears = args.minOwnershipYears || 5;
			const options = prepareSearchOptions(args);

			const properties =
				await propertySearchService.getMidRangeVacantProperties(
					minBedrooms,
					minBathrooms,
					minOwnershipYears,
					location,
					options,
				);

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					criteria: {
						minBedrooms,
						minBathrooms,
						minOwnershipYears,
					},
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'get_cash_buyer_properties') {
			const location = extractLocation(args, attachments, text);
			const ownerType = args.ownerType || 'Individual';
			const options = prepareSearchOptions(args);

			let properties: PropertyDetail[] = [];

			if (ownerType === 'Individual') {
				properties =
					await propertySearchService.getCashBuyerIndividualProperties(
						location,
						options,
					);
			} else if (ownerType === 'Company Owned') {
				properties =
					await propertySearchService.getCashBuyerCorporateProperties(
						location,
						options,
					);
			} else {
				throw new Error(
					`Invalid owner type: ${ownerType}. Must be 'Individual' or 'Company Owned'.`,
				);
			}

			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					location,
					ownerType,
					properties,
					count: properties.length,
				}),
			};
		} else if (action === 'build_complex_search') {
			const location = extractLocation(args, attachments, text);

			// Log detailed information for debugging
			logger.info(
				`Building complex search with parameters:`,
				JSON.stringify(args, null, 2),
			);

			// Prepare property type criteria
			let propertyType:
				| { category?: string; details?: string[] }
				| undefined;

			if (args.propertyTypeCategory || args.propertyTypeDetails) {
				propertyType = {
					category: args.propertyTypeCategory,
					details: Array.isArray(args.propertyTypeDetails)
						? args.propertyTypeDetails
						: undefined,
				};
			}

			// Extract building criteria - handle both direct properties and nested object
			let buildingCriteria: BuildingCriteria | undefined;

			if (args.buildingCriteria) {
				// Use the provided object
				buildingCriteria = args.buildingCriteria;
			} else {
				// Try to construct from direct properties
				const tempBuildingCriteria: any = {};
				let hasBuildingCriteria = false;

				// Check for bedroom criteria
				if (
					args.minBedrooms !== undefined ||
					args.maxBedrooms !== undefined
				) {
					tempBuildingCriteria.bedroomCount = {};
					if (args.minBedrooms !== undefined)
						tempBuildingCriteria.bedroomCount.min =
							args.minBedrooms;
					if (args.maxBedrooms !== undefined)
						tempBuildingCriteria.bedroomCount.max =
							args.maxBedrooms;
					hasBuildingCriteria = true;
				}

				// Check for bathroom criteria
				if (
					args.minBathrooms !== undefined ||
					args.maxBathrooms !== undefined
				) {
					tempBuildingCriteria.bathroomCount = {};
					if (args.minBathrooms !== undefined)
						tempBuildingCriteria.bathroomCount.min =
							args.minBathrooms;
					if (args.maxBathrooms !== undefined)
						tempBuildingCriteria.bathroomCount.max =
							args.maxBathrooms;
					hasBuildingCriteria = true;
				}

				// Check for square footage criteria
				if (
					args.minSquareFeet !== undefined ||
					args.maxSquareFeet !== undefined
				) {
					tempBuildingCriteria.livingAreaSquareFeet = {};
					if (args.minSquareFeet !== undefined)
						tempBuildingCriteria.livingAreaSquareFeet.min =
							args.minSquareFeet;
					if (args.maxSquareFeet !== undefined)
						tempBuildingCriteria.livingAreaSquareFeet.max =
							args.maxSquareFeet;
					hasBuildingCriteria = true;
				}

				// Check for year built criteria
				if (
					args.minYearBuilt !== undefined ||
					args.maxYearBuilt !== undefined
				) {
					tempBuildingCriteria.yearBuilt = {};
					if (args.minYearBuilt !== undefined)
						tempBuildingCriteria.yearBuilt.min = args.minYearBuilt;
					if (args.maxYearBuilt !== undefined)
						tempBuildingCriteria.yearBuilt.max = args.maxYearBuilt;
					hasBuildingCriteria = true;
				}

				// Use the constructed criteria if any properties were set
				if (hasBuildingCriteria) {
					buildingCriteria = tempBuildingCriteria;
				}
			}

			// Extract sale criteria - handle both direct properties and nested object
			let saleCriteria: SaleCriteria | undefined;

			if (args.saleCriteria) {
				// Use the provided object
				saleCriteria = args.saleCriteria;
			} else {
				// Try to construct from direct properties
				const tempSaleCriteria: any = {};
				let hasSaleCriteria = false;

				// Check for price criteria
				if (
					args.minPrice !== undefined ||
					args.maxPrice !== undefined ||
					args.options?.minPrice !== undefined ||
					args.options?.maxPrice !== undefined
				) {
					tempSaleCriteria.lastSalePrice = {};

					const minPrice = args.minPrice ?? args.options?.minPrice;
					const maxPrice = args.maxPrice ?? args.options?.maxPrice;

					if (minPrice !== undefined)
						tempSaleCriteria.lastSalePrice.min = minPrice;
					if (maxPrice !== undefined)
						tempSaleCriteria.lastSalePrice.max = maxPrice;
					hasSaleCriteria = true;
				}

				// Use the constructed criteria if any properties were set
				if (hasSaleCriteria) {
					saleCriteria = tempSaleCriteria;
				}
			}

			// Get other criteria from arguments
			const ownerCriteria = args.ownerCriteria || undefined;
			const foreclosureCriteria = args.foreclosureCriteria || undefined;
			const mlsCriteria = args.mlsCriteria || undefined;
			const openLienCriteria = args.openLienCriteria || undefined;
			const valuationCriteria = args.valuationCriteria || undefined;
			const lotCriteria = args.lotCriteria || undefined;

			// Get and normalize/validate quicklists if provided
			let quicklists: string[] | undefined;

			try {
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
			} catch (error) {
				logger.error(
					`QuickList validation error in complex search: ${error}`,
				);
				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: false,
						error:
							error instanceof Error
								? error.message
								: 'Invalid QuickList name in complex search',
						validQuickLists: VALID_QUICKLISTS,
					}),
				};
			}

			// Get search options
			const options = prepareSearchOptions(args);

			// Log the constructed search criteria for debugging
			logger.info(
				`Complex search criteria:`,
				JSON.stringify(
					{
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
					},
					null,
					2,
				),
			);

			try {
				logger.info(`Executing complex search...`);
				const properties =
					await propertySearchService.buildComplexSearch(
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
					);

				logger.info(
					`Complex search found ${properties.length} properties`,
				);

				// Log sample properties
				if (properties.length > 0) {
					logger.info(`Sample properties from complex search:`);
					properties.slice(0, 5).forEach((prop, index) => {
						logger.info(
							`Property ${index + 1}: ${prop.address?.formattedStreetAddress || 'N/A'}, ${prop.valuation?.value || 'N/A'}`,
						);
						logger.info(
							`  Details: Beds: ${prop.building?.bedroomCount || 'N/A'}, Baths: ${prop.building?.bathroomCount || 'N/A'}`,
						);
						logger.info(
							`  Year built: ${prop.building?.yearBuilt || 'N/A'}, SqFt: ${prop.building?.livingAreaSquareFeet || 'N/A'}`,
						);

						if (prop.owner) {
							logger.info(
								`  Owner: ${prop.owner.name || 'N/A'}, Type: ${prop.owner.ownerStatusType || 'N/A'}`,
							);
						}

						if (prop.sale && prop.sale.lastSale) {
							logger.info(
								`  Last sale: ${prop.sale.lastSale.salePrice || 'N/A'} on ${prop.sale.lastSale.saleDate || 'N/A'}`,
							);
						}
					});

					// Log the data structure of the first property for debugging
					logger.debug(
						`Sample property data structure: ${JSON.stringify(properties[0], null, 2)}`,
					);
				}

				return {
					tool_call_id: toolCallId,
					output: JSON.stringify({
						success: true,
						location,
						criteria: {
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
						properties,
						count: properties.length,
					}),
				};
			} catch (searchError) {
				logger.error(`Error in complex search:`, searchError);
				throw new Error(
					`Complex search failed: ${searchError instanceof Error ? searchError.message : 'Unknown error'}`,
				);
			}
		}

		// Return error for unsupported actions
		else {
			throw new Error(`Unsupported property data action: ${action}`);
		}
	} catch (error) {
		logger.error(
			`Error in property data tool - ${args?.action || 'unknown action'}:`,
			error,
		);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: false,
				error: `Error retrieving property data: ${error instanceof Error ? error.message : 'Unknown error'}`,
			}),
		};
	}
}

export default handlePropertyDataToolCall;
