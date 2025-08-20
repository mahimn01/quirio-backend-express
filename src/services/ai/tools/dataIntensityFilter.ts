/**
 * @file Enterprise Data Intensity Filter
 * Implements the 1-10 scale data intensity filtering system for property data
 * Designed to solve token consumption and context limit issues
 * 
 * ENTERPRISE FEATURES:
 * - Token estimation for each intensity level
 * - Field mapping for progressive data inclusion
 * - Performance optimization for bulk operations
 * - Comprehensive validation and error handling
 */

import logger from '../../../lib/logger';
import type { PropertyDetail } from '../../property/types';
import { tokenCounter } from '../tokenCounter';

/**
 * Enterprise Data Intensity Configuration
 * Defines field sets and token estimates for each intensity level
 */
export interface DataIntensityConfig {
	level: number;
	name: string;
	description: string;
	estimatedTokens: number;
	fields: string[];
	usage: string;
}

/**
 * Enterprise Data Intensity Levels (1-10)
 * Each level includes ALL fields from lower levels plus additional fields
 * FIXED: Removed field duplications, resolved address conflicts, improved structure
 */
export const DATA_INTENSITY_LEVELS: Record<number, DataIntensityConfig> = {
	1: {
		level: 1,
		name: 'Basic Info',
		description: 'Essential property identification only',
		estimatedTokens: 75,
		fields: [
			// Essential ID fields (MUST be preserved for frontend functionality)
			'id', 'apiId', '_id', 'ids',
			// FIXED: Address info from raw API nested structure
			'address.street', 'address.city', 'address.state', 'address.zip', 'address.zipPlus4',
			'address.latitude', 'address.longitude', 'address.county',
			// Core property data from multiple possible locations in raw API
			'mls.price', 'listing.price', 'valuation.estimatedValue',
			'mls.bedroomCount', 'building.bedroomCount', 
			'mls.bathroomCount', 'building.bathroomCount',
			'mls.propertyType', 'building.style',
			'mls.livingArea', 'building.livingAreaSquareFeet',
			// Essential building data (specific nested fields only)
			'building.yearBuilt', 'mls.yearBuilt',
			// Essential general data (specific nested fields only)
			'general.propertyTypeCategory', 'general.propertyTypeDetail',
			// Essential listing data from MLS
			'mls.status', 'mls.daysOnMarket', 'mls.originalListingDate',
			// Data source tracking (essential for debugging)
			'dataSource', 'lastUpdated', 'confidenceScore'
		],
		usage: 'Bulk property searches (20+ homes), initial screening'
	},
	2: {
		level: 2,
		name: 'Essential Details',
		description: 'Basic info + building fundamentals',
		estimatedTokens: 150,
		fields: [
			// Level 2 NEW fields only (level 1 inherited automatically via cumulative function)
			'lot.lotSizeSquareFeet', 'lot.lotSizeAcres', 'mls.lotSizeSquareFeet',
			'mls.fullBathroomCount', 'mls.halfBathroomCount',
			'building.effectiveYearBuilt', 'building.storyCount',
			'mls.maxListPrice', 'mls.minListPrice',
			'valuation.priceRangeMin', 'valuation.priceRangeMax',
			'mls.soldPrice', 'mls.soldDate'
		],
		usage: 'Large property lists (10-15 homes), quick comparisons'
	},
	3: {
		level: 3,
		name: 'Buyer Essentials',
		description: 'Essential details + condition and basic financials',
		estimatedTokens: 300,
		fields: [
			// Level 3 NEW fields only (levels 1-2 inherited automatically)
			'buildingCondition', 'buildingQuality', 'taxAmount', 'propertyTaxes',
			'hoaFees', 'hasHoa', 'pricePerSquareFoot', 'schoolDistrict',
			'elementarySchool', 'middleSchool', 'highSchool',
			'unitCount', 'buildingCount', 'fireplaceCount', 'hasFireplace',
			'waterService', 'sewer', 'heatingFuelType', 'assessmentYear',
			'taxYear', 'listingDescription', 'lotNumber', 'block',
			// Additional building fields for Level 3
			'building.storyCount', 'building.fireplaceCount', 'building.hasFireplace',
			// Additional assessment/tax fields for Level 3
			'assessment.totalAssessedValue', 'assessment.assessmentYear', 'assessment.totalMarketValue',
			// Additional MLS fields for Level 3
			'mls.status', 'mls.listingPrice', 'mls.listingDate', 'mls.daysOnMarket',
			// Additional valuation fields for Level 3
			'valuation.priceRangeMin', 'valuation.priceRangeMax', 'valuation.equityPercent',
			// Additional lot information for Level 3
			'lot.lotSizeAcres', 'lot.lotSizeSquareFeet'
		],
		usage: 'Standard property analysis (5-10 homes) - RECOMMENDED DEFAULT'
	},
	4: {
		level: 4,
		name: 'Investment Basics',
		description: 'Buyer essentials + investment fundamentals',
		estimatedTokens: 500,
		fields: [
			// Level 4 NEW fields only (levels 1-3 inherited automatically)
			'assessedValue', 'marketValue', 'lastSoldDate', 'lastSoldPrice',
			'isVacant', 'isAbsenteeOwner', 'isOwnerOccupied', 'ownerName', 'ownerType',
			'isPreforeclosure', 'isCashBuyer', 'assessedLandValue', 'assessedImprovementValue',
			'landMarketValue', 'improvementMarketValue', 'ownerOccupied', 'lengthOfResidenceYears',
			'ownershipStartDate', 'totalOpenLienCount', 'isCorporateOwned', 'isHighEquity',
			'isLowEquity', 'isFreeAndClear', 'isFixAndFlip', 'isOnMarket', 'isRecentlySold',
			'isSeniorOwner', 'isTaxDefault', 'isTiredLandlord', 'listingDirections'
		],
		usage: 'Investment property analysis (3-5 homes)'
	},
	5: {
		level: 5,
		name: 'Market Analysis',
		description: 'Investment basics + equity and financing data',
		estimatedTokens: 750,
		fields: [
			// Level 5 NEW fields only (levels 1-4 inherited automatically)
			'equityPercent', 'loanToValueRatio', 'totalOpenLienBalance',
			'currentInterestRate', 'mlsNumber', 'listingAgentName',
			'estimatedPaymentAmount', 'porch', 'floorCount', 'lotCode',
			'assessorsMapReference', 'cityTownshipMunicipality', 'listingAgentId',
			'listingAgentEmail', 'listingAgentPhone', 'listingOfficeName',
			'oldApn', 'mlsId', 'mlsName', 'fipsCode', 'addressHash',
			'oldApnCodeDescription', 'lotDepthFeet', 'lotFrontageFeet'
		],
		usage: 'Detailed market analysis (2-4 homes)'
	},
	6: {
		level: 6,
		name: 'Property Features',
		description: 'Market analysis + demographics and features',
		estimatedTokens: 1000,
		fields: [
			// Level 6 NEW fields only (levels 1-5 inherited automatically)
			'ownerAge', 'features', 'appliances', 'heatingTypes', 'coolingTypes', 
			'apn', 'taxId', 'legalDescription', 'subdivisionName', 'taxRateCodeArea',
			'schoolTaxDistrictCodes', 'taxExemptions', 'flipLength', 'flipProfit',
			'flipLengthCategory', 'lastSalePriceCode', 'lastSalePriceCodeDescription',
			'lastSaleBookNumber', 'lastSalePageNumber', 'lastSaleDocumentType',
			'lastSaleDocumentNumber', 'lastSaleDocumentTypeCode', 'lastSaleRecordingDate',
			'lastSalePriceIsEstimated', 'lastSaleBuyers', 'lastSaleSellers'
		],
		usage: 'Comprehensive property evaluation (1-3 homes)'
	},
	7: {
		level: 7,
		name: 'Due Diligence',
		description: 'Property features + legal and loan details',
		estimatedTokens: 1400,
		fields: [
			// Level 7 NEW fields only (levels 1-6 inherited automatically)
			'ownerMailingStreet', 'ownerMailingCity', 'ownerMailingState',
			'ownershipRights', 'firstLoanAmount', 'firstLoanInterestRate',
			'loanTypes', 'foundation', 'roofTypes', 'exteriorWalls',
			'constructionType', 'architecturalStyle', 'ownerFirstName', 'ownerLastName',
			'lengthOfResidenceMonths', 'ownerMailingZip', 'ownerMailingZipPlus4',
			'ownerMailingCounty', 'ownerMailingHash', 'ownerMailingAddressValidity',
			'ownerStatusTypeCode', 'ownershipRightsCode', 'geoStatus', 'geoStatusCode',
			'addressValidity', 'addressNormalized', 'houseNumber', 'streetNoUnit',
			'formattedStreet', 'cityAliases', 'oldHashes', 'countyFipsCode'
		],
		usage: 'Due diligence analysis (1-2 homes)'
	},
	8: {
		level: 8,
		name: 'Professional Analysis',
		description: 'Due diligence + professional investment data',
		estimatedTokens: 1800,
		fields: [
			// Level 8 NEW fields only (levels 1-7 inherited automatically)
			'ownerPropertiesCount', 'ownerMortgagesCount', 'foreclosureStatus',
			'auctionDate', 'trusteeName', 'ownerIncome', 'ownerNetWorth',
			'ownerEducation', 'ownerOccupation', 'timeZone', 'utcOffset',
			'daylightSavingsTime', 'censusTract', 'congressionalDistrict', 'carrierRoute',
			'propertyTypeCategory', 'standardizedLandUseCode', 'parcelCount', 'primaryParcel',
			'mailingAddressVacant', 'listingUrl', 'maxListPrice', 'minListPrice',
			'maxListPriceDate', 'minListPriceDate', 'listingAgentRoles', 'brokeragePhoneNumber',
			'listingStatusCategory', 'listingStatusUpdatedAt', 'newConstruction'
		],
		usage: 'Professional investment analysis (1 home)'
	},
	9: {
		level: 9,
		name: 'Comprehensive Data',
		description: 'Professional analysis + financial and valuation details',
		estimatedTokens: 2200,
		fields: [
			// Level 9 NEW fields only (levels 1-8 inherited automatically)
			'listingProviderId', 'listingProviderName', 'exteriorConstruction',
			'listingPatioDetails', 'listingSoldDate', 'listingLivingArea',
			'listingNumber', 'salePriceIsEstimated', 'roofCover', 'heatSource',
			'airConditioningSource', 'garageSquareFeet', 'garageParkingSpaceCount',
			'garageCode', 'livingAreaSquareFeet', 'groundFloorAreaSquareFeet',
			'totalBuildingAreaSquareFeet', 'calculatedBathroomCount', 'patioDetails',
			'porchDetails', 'patioCode', 'porchCode', 'styleCode', 'foundationCode',
			'heatSourceCode', 'roofCoverCode', 'exteriorWallsCode', 'airConditioningSourceCode',
			'totalBuildingAreaCode', 'totalBuildingAreaCodeDescription', 'roofType',
			'roofTypeCode', 'buildingQualityCode', 'constructionTypeCode', 'buildingConditionCode',
			'residentialUnitCount', 'garageType', 'equityCurrentEstimatedBalance',
			'valuationAsOfDate', 'valuationStandardDeviation', 'marketValueYear',
			'foreclosureStatusCode', 'auctionTime', 'auctionCity', 'auctionLocation',
			'trusteeAddress', 'trusteePhone', 'foreclosureBorrowerName',
			'foreclosureCurrentLenderName', 'foreclosureDocumentType', 'foreclosureDocumentNumber',
			'foreclosureRecordingDate', 'trusteeSaleNumber', 'originalLoanAmount',
			// Demographics & Owner Profile
			'ownerDiscretionaryIncome', 'ownerGender', 'ownerGenderCode', 'ownerReligious',
			'ownerReligiousAffiliation', 'ownerReligiousAffiliationCode', 'ownerHomeownerRenter',
			'ownerHomeownerRenterCode', 'ownerMaritalStatus', 'ownerMaritalStatusCode',
			'ownerMillionaire', 'ownerEducationCode', 'ownerOccupationCode',
			'ownerRecentlyMovedYear', 'ownerRecentlyMovedMonth',
			// Investment Profile
			'ownerPropertiesTotalEstimatedValue', 'ownerPropertiesTotalEquity',
			'ownerMortgagesTotalBalance', 'ownerTotalPurchasePrice', 'ownerAveragePurchasePrice',
			'ownerMortgagesAverageBalance', 'ownerAverageYearBuilt',
			// Additional QuickList Flags
			'isInherited', 'isVacantLot', 'isTrustOwned', 'isUnknownEquity', 'isNoticeOfSale',
			'isNoticeOfDefault', 'isNoticeOfLisPendens', 'isActiveAuction', 'isFailedListing',
			'isExpiredListing', 'isCanceledListing', 'isPendingListing', 'isForSaleByOwner',
			'isListedBelowMarketPrice', 'isOutOfStateOwner', 'isAbsenteeOwnerInState',
			'isAbsenteeOwnerOutOfState', 'isSamePropertyAndMailingAddress', 'hasHoaFees',
			// Loan Details
			'firstLoanType', 'firstLoanTypeCode', 'firstLoanDueDate', 'firstLoanRecordingDate',
			'firstLoanTermMonths', 'firstLoanLenderName', 'assignedLenderName',
			'lastLoanRecordingDate', 'firstLoanRecordingDateLiens', 'currentEstimatedBalance',
			'loanTermMonths', 'financingType', 'financingTypeCode',
			// Metadata fields
			'rawApiData', 'dataSource', 'lastUpdated', 'createdFromMessageId'
		],
		usage: 'Complete property analysis (1 home only)'
	},
	10: {
		level: 10,
		name: 'Complete Dataset',
		description: 'All available property data (400+ fields)',
		estimatedTokens: 3000,
		fields: ['*'], // Special marker for all fields
		usage: 'Research and development, data export (1 home only)'
	}
};

/**
 * Enterprise Token Estimation
 * Estimates total token consumption for a given number of properties and intensity level
 */
export function estimateTokenConsumption(propertyCount: number, intensityLevel: number): {
	totalTokens: number;
	tokensPerProperty: number;
	recommendation: string;
	warning?: string;
} {
	const config = DATA_INTENSITY_LEVELS[intensityLevel];
	if (!config) {
		throw new Error(`Invalid intensity level: ${intensityLevel}. Must be 1-10.`);
	}

	const tokensPerProperty = config.estimatedTokens;
	const totalTokens = propertyCount * tokensPerProperty;

	let recommendation = 'Optimal for your use case';
	let warning: string | undefined;

	// Enterprise recommendations based on token consumption
	if (totalTokens > 20000) {
		warning = 'High token consumption - may hit context limits';
		recommendation = 'Consider reducing intensity level or property count';
	} else if (totalTokens > 10000) {
		warning = 'Moderate token consumption - monitor context usage';
		recommendation = 'Good for detailed analysis of smaller property sets';
	} else if (totalTokens > 5000) {
		recommendation = 'Balanced token usage - suitable for most analysis tasks';
	} else {
		recommendation = 'Low token consumption - efficient for bulk operations';
	}

	return {
		totalTokens,
		tokensPerProperty,
		recommendation,
		warning
	};
}

/**
 * Get cumulative field list for an intensity level
 * Returns all fields from level 1 up to the specified level
 */
function getCumulativeFields(targetLevel: number): string[] {
	const cumulativeFields = new Set<string>();
	
	// Add fields from all levels up to target level
	for (let level = 1; level <= targetLevel; level++) {
		const config = DATA_INTENSITY_LEVELS[level];
		if (config) {
			config.fields.forEach(field => cumulativeFields.add(field));
		}
	}
	
	return Array.from(cumulativeFields);
}

/**
 * Enterprise Property Data Filter
 * Filters property data based on specified intensity level
 * Uses flat field structure matching home.model.ts
 */
export function filterPropertyByIntensity(
	property: PropertyDetail,
	intensityLevel: number
): Partial<PropertyDetail> {
	try {
		// Validate input property
		if (!property || typeof property !== 'object') {
			logger.error(`[DataIntensityFilter] Invalid property object received: ${typeof property}`);
			return {};
		}

		// Validate intensity level
		if (intensityLevel < 1 || intensityLevel > 10) {
			logger.warn(`[DataIntensityFilter] Invalid intensity level ${intensityLevel}, defaulting to 3`);
			intensityLevel = 3;
		}

		// Level 10 returns complete data
		if (intensityLevel === 10) {
			logger.debug(`[DataIntensityFilter] Level 10 - returning complete property data`);
			return property;
		}

		// Get cumulative fields for this intensity level
		const allowedFields = getCumulativeFields(intensityLevel);
		logger.debug(`[DataIntensityFilter] Level ${intensityLevel} - filtering with ${allowedFields.length} allowed fields`);
		
		// Filter property object to only include allowed fields
		const filtered: Partial<PropertyDetail> = {};
		let fieldsCopied = 0;
		let fieldsSkipped = 0;
		
		allowedFields.forEach(field => {
			try {
				if (field === '*') return;

				// Handle nested field paths (e.g., 'building.yearBuilt')
				if (field.includes('.')) {
					const [parentField, childField] = field.split('.');
					const parentValue = (property as any)[parentField];
					
					if (parentValue && typeof parentValue === 'object' && childField in parentValue) {
						// Initialize parent object in filtered if not exists
						if (!filtered[parentField as keyof PropertyDetail]) {
							(filtered as any)[parentField] = {};
						}
						
						// Copy the specific nested field
						(filtered as any)[parentField][childField] = parentValue[childField];
						fieldsCopied++;
						
						if (intensityLevel === 1) {
							logger.debug(`[DataIntensityFilter] Level 1 - Copied nested field '${field}': ${parentValue[childField]}`);
						}
					} else {
						fieldsSkipped++;
						if (intensityLevel === 1) {
							logger.debug(`[DataIntensityFilter] Level 1 - MISSING nested field '${field}' in property`);
						}
					}
				} 
				// Handle flat fields
				else if (field in property && property[field as keyof PropertyDetail] !== undefined) {
					(filtered as any)[field] = (property as any)[field];
					fieldsCopied++;
					if (intensityLevel === 1) {
						logger.debug(`[DataIntensityFilter] Level 1 - Copied field '${field}': ${(property as any)[field]}`);
					}
				} else {
					fieldsSkipped++;
					if (intensityLevel === 1 && ['bedrooms', 'bathrooms', 'propertyType', 'squareFootage', 'price'].includes(field)) {
						logger.warn(`[DataIntensityFilter] Level 1 - MISSING essential field '${field}' in property`);
					}
				}
			} catch (fieldError) {
				logger.warn(`[DataIntensityFilter] Error processing field '${field}':`, fieldError);
				fieldsSkipped++;
			}
		});

		logger.debug(`[DataIntensityFilter] Filtering complete - ${fieldsCopied} fields copied, ${fieldsSkipped} fields skipped`);

		// Validate that essential ID fields are preserved
		const typedFiltered = filtered as Record<string, any>;
		const hasId = typedFiltered.id || typedFiltered.apiId || typedFiltered._id;
		if (!hasId) {
			logger.warn(`[DataIntensityFilter] Warning: No ID field found in filtered property`);
		}

		return filtered;
	} catch (error) {
		logger.error(`[DataIntensityFilter] Critical error in filterPropertyByIntensity:`, error);
		// Return at least the ID fields if possible
		try {
			const typedProperty = property as Record<string, any>;
			return {
				id: typedProperty?.id || typedProperty?.apiId || typedProperty?._id,
				error: 'Filtering failed - partial data returned'
			} as Partial<PropertyDetail>;
		} catch {
			return {};
		}
	}
}

/**
 * Enterprise Bulk Property Filter with Real Token Counting
 * Optimized for filtering multiple properties efficiently
 */
export async function filterPropertiesByIntensity(
	properties: PropertyDetail[],
	intensityLevel: number = 3
): Promise<{
	filteredProperties: Partial<PropertyDetail>[];
	metadata: {
		originalCount: number;
		filteredCount: number;
		intensityLevel: number;
		config: DataIntensityConfig;
		tokenEstimate: ReturnType<typeof estimateTokenConsumption>;
		actualTokenCount?: {
			original: { totalTokens: number; averageTokensPerProperty: number; };
			filtered: { totalTokens: number; averageTokensPerProperty: number; };
			savings: { tokens: number; percentage: number; };
			success: boolean;
		};
	};
}> {
	const startTime = Date.now();
	
	// Validate and get configuration
	const config = DATA_INTENSITY_LEVELS[intensityLevel] || DATA_INTENSITY_LEVELS[3];
	const actualLevel = config.level;
	
	// Log enterprise metrics
	logger.info(`[DataIntensityFilter] Processing ${properties.length} properties at level ${actualLevel}`);
	
	// Filter properties
	const filteredProperties = properties.map(property => 
		filterPropertyByIntensity(property, actualLevel)
	);
	
	// Calculate estimated tokens (fallback)
	const tokenEstimate = estimateTokenConsumption(properties.length, actualLevel);
	
	// Get actual token counts from Claude API (async, non-blocking)
	let actualTokenCount;
	try {
		const tokenComparison = await tokenCounter.compareFilteringTokens(
			properties,
			filteredProperties,
			actualLevel
		);
		actualTokenCount = tokenComparison;
		
		if (tokenComparison.success) {
			logger.info(`[DataIntensityFilter] ACTUAL token count: ${tokenComparison.filtered.totalTokens} total (${tokenComparison.filtered.averageTokensPerProperty}/property)`);
			logger.info(`[DataIntensityFilter] Token savings: ${tokenComparison.savings.tokens} tokens (${tokenComparison.savings.percentage}%) vs unfiltered`);
		}
	} catch (error) {
		logger.warn(`[DataIntensityFilter] Could not get actual token count, using estimates:`, error);
	}
	
	const processingTime = Date.now() - startTime;
	
	// Enterprise logging with field information
	logger.info(`[DataIntensityFilter] Completed in ${processingTime}ms - Level ${actualLevel} (${config.name})`);
	logger.info(`[DataIntensityFilter] Estimated tokens: ${tokenEstimate.totalTokens} total (${tokenEstimate.tokensPerProperty}/property)`);
	logger.info(`[DataIntensityFilter] Filtered fields applied: ${getCumulativeFields(actualLevel).length} total fields`);
	
	if (tokenEstimate.warning) {
		logger.warn(`[DataIntensityFilter] ${tokenEstimate.warning}`);
	}

	return {
		filteredProperties,
		metadata: {
			originalCount: properties.length,
			filteredCount: filteredProperties.length,
			intensityLevel: actualLevel,
			config,
			tokenEstimate,
			actualTokenCount
		}
	};
}

/**
 * Enterprise Intensity Level Validator
 * Validates and provides recommendations for intensity levels
 */
export function validateIntensityLevel(
	intensityLevel: number,
	propertyCount: number
): {
	isValid: boolean;
	adjustedLevel: number;
	recommendation: string;
	warnings: string[];
} {
	const warnings: string[] = [];
	let adjustedLevel = intensityLevel;
	
	// Validate range
	if (intensityLevel < 1 || intensityLevel > 10) {
		warnings.push(`Invalid intensity level ${intensityLevel}. Must be 1-10.`);
		adjustedLevel = 3; // Default to level 3
	}
	
	// Check token consumption
	const estimate = estimateTokenConsumption(propertyCount, adjustedLevel);
	
	if (estimate.totalTokens > 15000 && propertyCount > 5) {
		warnings.push(`High token consumption (${estimate.totalTokens}) with ${propertyCount} properties`);
		// Suggest lower intensity for bulk operations
		const suggestedLevel = Math.max(1, Math.min(3, Math.floor(10000 / propertyCount / 100)));
		warnings.push(`Consider using level ${suggestedLevel} for better performance`);
	}
	
	// Specific recommendations
	let recommendation = estimate.recommendation;
	if (propertyCount > 10 && adjustedLevel > 4) {
		recommendation = 'Consider level 1-3 for bulk property searches';
	} else if (propertyCount <= 3 && adjustedLevel < 6) {
		recommendation = 'You can use higher intensity levels (6-8) for detailed analysis';
	}
	
	return {
		isValid: warnings.length === 0,
		adjustedLevel,
		recommendation,
		warnings
	};
}

/**
 * Get intensity level information
 */
export function getIntensityLevelInfo(level: number): DataIntensityConfig | null {
	return DATA_INTENSITY_LEVELS[level] || null;
}

/**
 * Get all available intensity levels
 */
export function getAllIntensityLevels(): DataIntensityConfig[] {
	return Object.values(DATA_INTENSITY_LEVELS).sort((a, b) => a.level - b.level);
}