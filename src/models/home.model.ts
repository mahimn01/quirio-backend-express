import {
	Table,
	Column,
	Model,
	DataType,
	BelongsTo,
	BelongsToMany,
	HasOne,
	HasMany,
	ForeignKey,
	Index,
} from 'sequelize-typescript';
import { User } from './user.model';
import { Client } from './client.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';
import { DeedHistory } from './deedHistory.model';
import { MortgageHistory } from './mortgageHistory.model';
import { PropertyTaxHistory } from './propertyTaxHistory.model';

export function formatCurrency(value: number): string {
	return value.toFixed(2);
}

interface HomeAttributes {
	id?: string;  // Made optional with ? since it's auto-generated
	// API ID for deduplication
	apiId?: string;
	
	// Basic Address Information
	street?: string;
	city?: string;
	state?: string;
	zipCode?: string;
	zipPlus4?: string;
	county?: string;
	latitude?: number;
	longitude?: number;
	formattedAddress?: string;
	
	// Property Details
	price?: number;
	estimatedValue?: number;
	priceRangeMin?: number;
	priceRangeMax?: number;
	confidenceScore?: number;
	
	// Building Information
	squareFootage?: number;
	lotSizeSquareFeet?: number;
	lotSizeAcres?: number;
	bedrooms?: number;
	bathrooms?: number;
	fullBathrooms?: number;
	partialBathrooms?: number;
	propertyType: string;
	propertySubtype?: string;
	yearBuilt?: number;
	effectiveYearBuilt?: number;
	listingDate?: Date;
	stories?: number;
	roomCount?: number;
	unitCount?: number;
	buildingCount?: number;
	
	// Property Features & Condition
	features?: string[];
	buildingCondition?: string;
	buildingQuality?: string;
	constructionType?: string;
	exteriorWalls?: string;
	architecturalStyle?: string;
	roofTypes?: string[];
	heatingTypes?: string[];
	coolingTypes?: string[];
	appliances?: string[];
	fireplaceCount?: number;
	hasFireplace?: boolean;
	porch?: string;
	floorCount?: number;
	
	// Utilities & Services
	waterService?: string;
	sewer?: string;
	heatingFuelType?: string;
	
	// Assessment & Tax Information
	assessedValue?: number;
	assessedLandValue?: number;
	assessedImprovementValue?: number;
	marketValue?: number;
	landMarketValue?: number;
	improvementMarketValue?: number;
	assessmentYear?: number;
	taxAmount?: number;
	taxYear?: number;
	propertyTaxes?: number;
	
	// HOA Information
	hasHoa?: boolean;
	hoaFees?: number;
	
	// MLS Information
	mlsNumber?: string;
	mlsStatus?: string;
	daysOnMarket?: number;
	originalListingDate?: Date;
	listingDescription?: string;
	listingDirections?: string;
	
	// School Information
	schoolDistrict?: string;
	elementarySchool?: string;
	middleSchool?: string;
	highSchool?: string;
	
	// Legal Information
	legalDescription?: string;
	subdivisionName?: string;
	lotNumber?: string;
	block?: string;
	apn?: string;
	taxId?: string;
	lotCode?: string;
	assessorsMapReference?: string;
	cityTownshipMunicipality?: string;
	
	// Ownership Information
	ownerName?: string;
	ownerType?: string;
	ownerOccupied?: boolean;
	lengthOfResidenceYears?: number;
	ownershipStartDate?: Date;
	
	// Financial Information
	lastSoldDate?: Date;
	lastSoldPrice?: number;
	pricePerSquareFoot?: number;
	
	// Mortgage/Loan Information
	totalOpenLienBalance?: number;
	totalOpenLienCount?: number;
	currentInterestRate?: number;
	estimatedPaymentAmount?: number;
	loanTypes?: string[];
	
	// Property Status Flags (QuickLists)
	isVacant?: boolean;
	isAbsenteeOwner?: boolean;
	isOwnerOccupied?: boolean;
	isActiveListing?: boolean;
	isPreforeclosure?: boolean;
	isCashBuyer?: boolean;
	isCorporateOwned?: boolean;
	isHighEquity?: boolean;
	isLowEquity?: boolean;
	isFreeAndClear?: boolean;
	isFixAndFlip?: boolean;
	isOnMarket?: boolean;
	isRecentlySold?: boolean;
	isSeniorOwner?: boolean;
	isTaxDefault?: boolean;
	isTiredLandlord?: boolean;
	
	// Listing Information
	listingAgentId?: string;
	listingAgentName?: string;
	listingAgentEmail?: string;
	listingAgentPhone?: string;
	listingOfficeName?: string;
	
	// 1. IDENTIFIERS & CODES
	oldApn?: string;
	fipsCode?: string;
	addressHash?: string;
	oldApnCodeDescription?: string;
	mlsId?: string;
	mlsName?: string;
	
	// 2. LOT DETAILED MEASUREMENTS
	lotDepthFeet?: number;
	lotFrontageFeet?: number;
	
	// 3. TAX SYSTEM DETAILS
	taxRateCodeArea?: string;
	schoolTaxDistrictCodes?: string[];
	taxExemptions?: string[];
	
	// 4. SALE TRANSACTION DETAILS
	flipLength?: number;
	flipProfit?: number;
	flipLengthCategory?: number;
	lastSalePriceCode?: string;
	lastSalePriceCodeDescription?: string;
	lastSaleBookNumber?: string;
	lastSalePageNumber?: string;
	lastSaleDocumentType?: string;
	lastSaleDocumentNumber?: string;
	lastSaleDocumentTypeCode?: string;
	lastSaleRecordingDate?: Date;
	lastSalePriceIsEstimated?: boolean;
	lastSaleBuyers?: string[];
	lastSaleSellers?: string[];
	
	// 5. OWNER DETAILED INFORMATION
	ownerFirstName?: string;
	ownerLastName?: string;
	lengthOfResidenceMonths?: number;
	ownerMailingStreet?: string;
	ownerMailingCity?: string;
	ownerMailingState?: string;
	ownerMailingZip?: string;
	ownerMailingZipPlus4?: string;
	ownerMailingCounty?: string;
	ownerMailingHash?: string;
	ownerMailingAddressValidity?: string;
	ownershipRights?: string;
	ownerStatusTypeCode?: string;
	ownershipRightsCode?: string;
	
	// 6. ADDRESS GEOCODING DETAILS
	geoStatus?: string;
	geoStatusCode?: string;
	addressValidity?: string;
	addressNormalized?: boolean;
	houseNumber?: string;
	streetNoUnit?: string;
	formattedStreet?: string;
	cityAliases?: string[];
	oldHashes?: string[];
	countyFipsCode?: string;
	
	// 7. GENERAL PROPERTY METADATA
	timeZone?: string;
	utcOffset?: number;
	daylightSavingsTime?: boolean;
	censusTract?: string;
	congressionalDistrict?: string;
	carrierRoute?: string;
	propertyTypeCategory?: string;
	standardizedLandUseCode?: string;
	parcelCount?: number;
	primaryParcel?: boolean;
	mailingAddressVacant?: boolean;
	
	// 8. LISTING & MLS DETAILS
	listingUrl?: string;
	maxListPrice?: number;
	minListPrice?: number;
	maxListPriceDate?: Date;
	minListPriceDate?: Date;
	listingAgentRoles?: string[];
	brokeragePhoneNumber?: string;
	listingStatusCategory?: string;
	listingStatusUpdatedAt?: Date;
	newConstruction?: boolean;
	listingProviderId?: string;
	listingProviderName?: string;
	exteriorConstruction?: string;
	listingPatioDetails?: string;
	listingSoldDate?: Date;
	listingLivingArea?: number;
	listingNumber?: string;
	salePriceIsEstimated?: boolean;
	
	// 9. BUILDING CONSTRUCTION DETAILS
	foundation?: string;
	roofCover?: string;
	heatSource?: string;
	airConditioningSource?: string;
	garageSquareFeet?: number;
	garageParkingSpaceCount?: number;
	garageCode?: string;
	livingAreaSquareFeet?: number;
	groundFloorAreaSquareFeet?: number;
	totalBuildingAreaSquareFeet?: number;
	calculatedBathroomCount?: number;
	patioDetails?: string;
	porchDetails?: string;
	patioCode?: string;
	porchCode?: string;
	styleCode?: string;
	foundationCode?: string;
	heatSourceCode?: string;
	roofCoverCode?: string;
	exteriorWallsCode?: string;
	airConditioningSourceCode?: string;
	totalBuildingAreaCode?: string;
	totalBuildingAreaCodeDescription?: string;
	roofType?: string;
	roofTypeCode?: string;
	buildingQualityCode?: string;
	constructionTypeCode?: string;
	buildingConditionCode?: string;
	residentialUnitCount?: number;
	garageType?: string;
	
	// 10. FINANCIAL & VALUATION DETAILS
	loanToValueRatio?: number;
	equityPercent?: number;
	equityCurrentEstimatedBalance?: number;
	valuationAsOfDate?: Date;
	valuationStandardDeviation?: number;
	marketValueYear?: number;
	
	// 11. FORECLOSURE DETAILS
	foreclosureStatus?: string;
	foreclosureStatusCode?: string;
	auctionDate?: Date;
	auctionTime?: string;
	auctionCity?: string;
	auctionLocation?: string;
	trusteeName?: string;
	trusteeAddress?: string;
	trusteePhone?: string;
	foreclosureBorrowerName?: string;
	foreclosureCurrentLenderName?: string;
	foreclosureDocumentType?: string;
	foreclosureDocumentNumber?: string;
	foreclosureRecordingDate?: Date;
	trusteeSaleNumber?: string;
	originalLoanAmount?: number;
	
	// 12. DEMOGRAPHICS & OWNER PROFILE
	ownerAge?: number;
	ownerIncome?: number;
	ownerNetWorth?: number;
	ownerDiscretionaryIncome?: number;
	ownerGender?: string;
	ownerGenderCode?: string;
	ownerReligious?: boolean;
	ownerReligiousAffiliation?: string;
	ownerReligiousAffiliationCode?: string;
	ownerHomeownerRenter?: string;
	ownerHomeownerRenterCode?: string;
	ownerMaritalStatus?: string;
	ownerMaritalStatusCode?: string;
	ownerMillionaire?: boolean;
	ownerEducation?: string;
	ownerEducationCode?: string;
	ownerOccupation?: string;
	ownerOccupationCode?: string;
	ownerRecentlyMovedYear?: number;
	ownerRecentlyMovedMonth?: number;
	
	// 13. PROPERTY OWNER INVESTMENT PROFILE
	ownerPropertiesCount?: number;
	ownerMortgagesCount?: number;
	ownerPropertiesTotalEstimatedValue?: number;
	ownerPropertiesTotalEquity?: number;
	ownerMortgagesTotalBalance?: number;
	ownerTotalPurchasePrice?: number;
	ownerAveragePurchasePrice?: number;
	ownerMortgagesAverageBalance?: number;
	ownerAverageYearBuilt?: number;
	
	// 14. MISSING QUICKLIST FLAGS
	isInherited?: boolean;
	isVacantLot?: boolean;
	isTrustOwned?: boolean;
	isUnknownEquity?: boolean;
	isNoticeOfSale?: boolean;
	isNoticeOfDefault?: boolean;
	isNoticeOfLisPendens?: boolean;
	isActiveAuction?: boolean;
	isFailedListing?: boolean;
	isExpiredListing?: boolean;
	isCanceledListing?: boolean;
	isPendingListing?: boolean;
	isForSaleByOwner?: boolean;
	isListedBelowMarketPrice?: boolean;
	isOutOfStateOwner?: boolean;
	isAbsenteeOwnerInState?: boolean;
	isAbsenteeOwnerOutOfState?: boolean;
	isSamePropertyAndMailingAddress?: boolean;
	hasHoaFees?: boolean;
	
	// 15. OPEN LIEN DETAILS
	firstLoanType?: string;
	firstLoanTypeCode?: string;
	firstLoanAmount?: number;
	firstLoanInterestRate?: number;
	firstLoanDueDate?: Date;
	firstLoanRecordingDate?: Date;
	firstLoanTermMonths?: number;
	firstLoanLenderName?: string;
	assignedLenderName?: string;
	lastLoanRecordingDate?: Date;
	firstLoanRecordingDateLiens?: Date;
	currentEstimatedBalance?: number;
	loanTermMonths?: number;
	financingType?: string;
	financingTypeCode?: string;
	
	// Raw Data Storage
	rawApiData?: object; // Store the complete API response for reference
	
	// Metadata
	dataSource: string; // e.g., 'BatchData', 'MLS', etc.
	lastUpdated: Date;
	createdFromMessageId?: string; // Reference to the message that created this home
}

@Table({
	tableName: 'homes',
	timestamps: true,
	underscored: true,
	indexes: [
		{
			unique: true,
			fields: ['api_id', 'data_source'], // Composite unique index for deduplication
		},
		{
			fields: ['street', 'city', 'state', 'zip_code'], // Address search index
		},
		{
			fields: ['price'],
		},
		{
			fields: ['bedrooms', 'bathrooms'],
		},
		{
			fields: ['property_type'],
		},
		{
			fields: ['city', 'state'],
		},
		{
			fields: ['is_active_listing'],
		},
		{
			fields: ['latitude', 'longitude'], // Geographic search
		},
	],
})
export class Home extends Model<HomeAttributes> {
	@Column({
		type: DataType.UUID,
		defaultValue: DataType.UUIDV4,
		primaryKey: true,
		field: 'id'
	})
	id!: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'api_id'
	})
	apiId?: string;

	// Address Information
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'street'
	})
	street?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'city'
	})
	city?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'state'
	})
	state?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'zip_code'
	})
	zipCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'zip_plus_4'
	})
	zipPlus4?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'county'
	})
	county?: string;

	@Column({
		type: DataType.DECIMAL(10, 8),
		allowNull: true,
		field: 'latitude'
	})
	latitude?: number;

	@Column({
		type: DataType.DECIMAL(11, 8),
		allowNull: true,
		field: 'longitude'
	})
	longitude?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'formatted_address'
	})
	formattedAddress?: string;

	// Pricing Information
	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'price'
	})
	price?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'estimated_value'
	})
	estimatedValue?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'price_range_min'
	})
	priceRangeMin?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'price_range_max'
	})
	priceRangeMax?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'confidence_score'
	})
	confidenceScore?: number;

	// Building Information
	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'square_footage'
	})
	squareFootage?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'lot_size_square_feet'
	})
	lotSizeSquareFeet?: number;

	@Column({
		type: DataType.DECIMAL(8, 4),
		allowNull: true,
		field: 'lot_size_acres'
	})
	lotSizeAcres?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'bedrooms'
	})
	bedrooms?: number;

	@Column({
		type: DataType.DECIMAL(3, 1),
		allowNull: true,
		field: 'bathrooms'
	})
	bathrooms?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'full_bathrooms'
	})
	fullBathrooms?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'partial_bathrooms'
	})
	partialBathrooms?: number;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'property_type'
	})
	propertyType!: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'property_subtype'
	})
	propertySubtype?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'year_built'
	})
	yearBuilt?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'effective_year_built'
	})
	effectiveYearBuilt?: number;

	@Column({
		type: DataType.DATE,
		allowNull: false, // Set to false if your DB has NOT NULL constraint
		defaultValue: DataType.NOW, // Add default value to handle existing records
		field: 'listing_date'
	})
	listingDate!: Date; // Use ! if it's required, or ?: Date if optional	

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'stories'
	})
	stories?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'room_count'
	})
	roomCount?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'unit_count'
	})
	unitCount?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'building_count'
	})
	buildingCount?: number;

	// Property Features
	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'features'
	})
	features?: string[];

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'building_condition'
	})
	buildingCondition?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'building_quality'
	})
	buildingQuality?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'construction_type'
	})
	constructionType?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'exterior_walls'
	})
	exteriorWalls?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'architectural_style'
	})
	architecturalStyle?: string;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'roof_types'
	})
	roofTypes?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'heating_types'
	})
	heatingTypes?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'cooling_types'
	})
	coolingTypes?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'appliances'
	})
	appliances?: string[];

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'fireplace_count'
	})
	fireplaceCount?: number;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'has_fireplace'
	})
	hasFireplace?: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'porch'
	})
	porch?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'floor_count'
	})
	floorCount?: number;

	// Utilities
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'water_service'
	})
	waterService?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'sewer'
	})
	sewer?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'heating_fuel_type'
	})
	heatingFuelType?: string;

	// Assessment & Tax
	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'assessed_value'
	})
	assessedValue?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'assessed_land_value'
	})
	assessedLandValue?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'assessed_improvement_value'
	})
	assessedImprovementValue?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'market_value'
	})
	marketValue?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'land_market_value'
	})
	landMarketValue?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'improvement_market_value'
	})
	improvementMarketValue?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'assessment_year'
	})
	assessmentYear?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'tax_amount'
	})
	taxAmount?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'tax_year'
	})
	taxYear?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'property_taxes'
	})
	propertyTaxes?: number;

	// HOA Information
	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'has_hoa'
	})
	hasHoa?: boolean;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'hoa_fees'
	})
	hoaFees?: number;

	// MLS Information
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'mls_number'
	})
	mlsNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'mls_status'
	})
	mlsStatus?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'days_on_market'
	})
	daysOnMarket?: number;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'original_listing_date'
	})
	originalListingDate?: Date;

	@Column({
		type: DataType.TEXT,
		allowNull: true,
		field: 'listing_description'
	})
	listingDescription?: string;

	@Column({
		type: DataType.TEXT,
		allowNull: true,
		field: 'listing_directions'
	})
	listingDirections?: string;

	// School Information
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'school_district'
	})
	schoolDistrict?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'elementary_school'
	})
	elementarySchool?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'middle_school'
	})
	middleSchool?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'high_school'
	})
	highSchool?: string;

	// Legal Information
	@Column({
		type: DataType.TEXT,
		allowNull: true,
		field: 'legal_description'
	})
	legalDescription?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'subdivision_name'
	})
	subdivisionName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'lot_number'
	})
	lotNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'block'
	})
	block?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'apn'
	})
	apn?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'tax_id'
	})
	taxId?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'lot_code'
	})
	lotCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'assessors_map_reference'
	})
	assessorsMapReference?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'city_township_municipality'
	})
	cityTownshipMunicipality?: string;

	// Ownership Information
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_name'
	})
	ownerName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_type'
	})
	ownerType?: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'owner_occupied'
	})
	ownerOccupied?: boolean;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'length_of_residence_years'
	})
	lengthOfResidenceYears?: number;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'ownership_start_date'
	})
	ownershipStartDate?: Date;

	// Financial Information
	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'last_sold_date'
	})
	lastSoldDate?: Date;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'last_sold_price'
	})
	lastSoldPrice?: number;

	@Column({
		type: DataType.DECIMAL(8, 2),
		allowNull: true,
		field: 'price_per_square_foot'
	})
	pricePerSquareFoot?: number;

	// Mortgage Information
	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'total_open_lien_balance'
	})
	totalOpenLienBalance?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'total_open_lien_count'
	})
	totalOpenLienCount?: number;

	@Column({
		type: DataType.DECIMAL(5, 2),
		allowNull: true,
		field: 'current_interest_rate'
	})
	currentInterestRate?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'estimated_payment_amount'
	})
	estimatedPaymentAmount?: number;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'loan_types'
	})
	loanTypes?: string[];

	// QuickList Flags
	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_vacant'
	})
	isVacant?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_absentee_owner'
	})
	isAbsenteeOwner?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_owner_occupied'
	})
	isOwnerOccupied?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_active_listing'
	})
	isActiveListing?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_preforeclosure'
	})
	isPreforeclosure?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_cash_buyer'
	})
	isCashBuyer?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_corporate_owned'
	})
	isCorporateOwned?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_high_equity'
	})
	isHighEquity?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_low_equity'
	})
	isLowEquity?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_free_and_clear'
	})
	isFreeAndClear?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_fix_and_flip'
	})
	isFixAndFlip?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_on_market'
	})
	isOnMarket?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_recently_sold'
	})
	isRecentlySold?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_senior_owner'
	})
	isSeniorOwner?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_tax_default'
	})
	isTaxDefault?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_tired_landlord'
	})
	isTiredLandlord?: boolean;

	// Listing Agent Information
	@Column({
		type: DataType.UUID,
		allowNull: true,
		field: 'listing_agent_id'
	})
	listingAgentId?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_agent_name'
	})
	listingAgentName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_agent_email'
	})
	listingAgentEmail?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_agent_phone'
	})
	listingAgentPhone?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_office_name'
	})
	listingOfficeName?: string;

	// Raw Data & Metadata
	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'raw_api_data'
	})
	rawApiData?: object;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		defaultValue: 'BatchData',
		field: 'data_source'
	})
	dataSource!: string;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
		field: 'last_updated'
	})
	lastUpdated!: Date;

	@Column({
		type: DataType.UUID,
		allowNull: true,
		field: 'created_from_message_id'
	})
	createdFromMessageId?: string;

	// 1. IDENTIFIERS & CODES
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'old_apn'
	})
	oldApn?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'mls_id'
	})
	mlsId?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'mls_name'
	})
	mlsName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'fips_code'
	})
	fipsCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'address_hash'
	})
	addressHash?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'old_apn_code_description'
	})
	oldApnCodeDescription?: string;

	// 2. LOT DETAILED MEASUREMENTS
	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'lot_depth_feet'
	})
	lotDepthFeet?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'lot_frontage_feet'
	})
	lotFrontageFeet?: number;

	// 3. TAX SYSTEM DETAILS
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'tax_rate_code_area'
	})
	taxRateCodeArea?: string;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'school_tax_district_codes'
	})
	schoolTaxDistrictCodes?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'tax_exemptions'
	})
	taxExemptions?: string[];

	// 4. SALE TRANSACTION DETAILS
	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'flip_length'
	})
	flipLength?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'flip_profit'
	})
	flipProfit?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'flip_length_category'
	})
	flipLengthCategory?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_sale_price_code'
	})
	lastSalePriceCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_sale_price_code_description'
	})
	lastSalePriceCodeDescription?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_sale_book_number'
	})
	lastSaleBookNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_sale_page_number'
	})
	lastSalePageNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_sale_document_type'
	})
	lastSaleDocumentType?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_sale_document_number'
	})
	lastSaleDocumentNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_sale_document_type_code'
	})
	lastSaleDocumentTypeCode?: string;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'last_sale_recording_date'
	})
	lastSaleRecordingDate?: Date;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'last_sale_price_is_estimated'
	})
	lastSalePriceIsEstimated?: boolean;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'last_sale_buyers'
	})
	lastSaleBuyers?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'last_sale_sellers'
	})
	lastSaleSellers?: string[];

	// 5. OWNER DETAILED INFORMATION
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_first_name'
	})
	ownerFirstName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_last_name'
	})
	ownerLastName?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'length_of_residence_months'
	})
	lengthOfResidenceMonths?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_street'
	})
	ownerMailingStreet?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_city'
	})
	ownerMailingCity?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_state'
	})
	ownerMailingState?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_zip'
	})
	ownerMailingZip?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_zip_plus_4'
	})
	ownerMailingZipPlus4?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_county'
	})
	ownerMailingCounty?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_hash'
	})
	ownerMailingHash?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_mailing_address_validity'
	})
	ownerMailingAddressValidity?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'ownership_rights'
	})
	ownershipRights?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_status_type_code'
	})
	ownerStatusTypeCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'ownership_rights_code'
	})
	ownershipRightsCode?: string;

	// 6. ADDRESS GEOCODING DETAILS
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'geo_status'
	})
	geoStatus?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'geo_status_code'
	})
	geoStatusCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'address_validity'
	})
	addressValidity?: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'address_normalized'
	})
	addressNormalized?: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'house_number'
	})
	houseNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'street_no_unit'
	})
	streetNoUnit?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'formatted_street'
	})
	formattedStreet?: string;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'city_aliases'
	})
	cityAliases?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'old_hashes'
	})
	oldHashes?: string[];

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'county_fips_code'
	})
	countyFipsCode?: string;

	// 7. GENERAL PROPERTY METADATA
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'time_zone'
	})
	timeZone?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'utc_offset'
	})
	utcOffset?: number;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'daylight_savings_time'
	})
	daylightSavingsTime?: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'census_tract'
	})
	censusTract?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'congressional_district'
	})
	congressionalDistrict?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'carrier_route'
	})
	carrierRoute?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'property_type_category'
	})
	propertyTypeCategory?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'standardized_land_use_code'
	})
	standardizedLandUseCode?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'parcel_count'
	})
	parcelCount?: number;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'primary_parcel'
	})
	primaryParcel?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'mailing_address_vacant'
	})
	mailingAddressVacant?: boolean;

	// 8. LISTING & MLS DETAILS
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_url'
	})
	listingUrl?: string;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'max_list_price'
	})
	maxListPrice?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'min_list_price'
	})
	minListPrice?: number;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'max_list_price_date'
	})
	maxListPriceDate?: Date;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'min_list_price_date'
	})
	minListPriceDate?: Date;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'listing_agent_roles'
	})
	listingAgentRoles?: string[];

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'brokerage_phone_number'
	})
	brokeragePhoneNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_status_category'
	})
	listingStatusCategory?: string;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'listing_status_updated_at'
	})
	listingStatusUpdatedAt?: Date;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'new_construction'
	})
	newConstruction?: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_provider_id'
	})
	listingProviderId?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_provider_name'
	})
	listingProviderName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'exterior_construction'
	})
	exteriorConstruction?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_patio_details'
	})
	listingPatioDetails?: string;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'listing_sold_date'
	})
	listingSoldDate?: Date;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'listing_living_area'
	})
	listingLivingArea?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'listing_number'
	})
	listingNumber?: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'sale_price_is_estimated'
	})
	salePriceIsEstimated?: boolean;

	// 9. BUILDING CONSTRUCTION DETAILS
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foundation'
	})
	foundation?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'roof_cover'
	})
	roofCover?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'heat_source'
	})
	heatSource?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'air_conditioning_source'
	})
	airConditioningSource?: string;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'garage_square_feet'
	})
	garageSquareFeet?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'garage_parking_space_count'
	})
	garageParkingSpaceCount?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'garage_code'
	})
	garageCode?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'living_area_square_feet'
	})
	livingAreaSquareFeet?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'ground_floor_area_square_feet'
	})
	groundFloorAreaSquareFeet?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'total_building_area_square_feet'
	})
	totalBuildingAreaSquareFeet?: number;

	@Column({
		type: DataType.DECIMAL(3, 1),
		allowNull: true,
		field: 'calculated_bathroom_count'
	})
	calculatedBathroomCount?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'patio_details'
	})
	patioDetails?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'porch_details'
	})
	porchDetails?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'patio_code'
	})
	patioCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'porch_code'
	})
	porchCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'style_code'
	})
	styleCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foundation_code'
	})
	foundationCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'heat_source_code'
	})
	heatSourceCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'roof_cover_code'
	})
	roofCoverCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'exterior_walls_code'
	})
	exteriorWallsCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'air_conditioning_source_code'
	})
	airConditioningSourceCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'total_building_area_code'
	})
	totalBuildingAreaCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'total_building_area_code_description'
	})
	totalBuildingAreaCodeDescription?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'roof_type'
	})
	roofType?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'roof_type_code'
	})
	roofTypeCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'building_quality_code'
	})
	buildingQualityCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'construction_type_code'
	})
	constructionTypeCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'building_condition_code'
	})
	buildingConditionCode?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'residential_unit_count'
	})
	residentialUnitCount?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'garage_type'
	})
	garageType?: string;

	// 10. FINANCIAL & VALUATION DETAILS
	@Column({
		type: DataType.DECIMAL(5, 2),
		allowNull: true,
		field: 'loan_to_value_ratio'
	})
	loanToValueRatio?: number;

	@Column({
		type: DataType.DECIMAL(5, 2),
		allowNull: true,
		field: 'equity_percent'
	})
	equityPercent?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'equity_current_estimated_balance'
	})
	equityCurrentEstimatedBalance?: number;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'valuation_as_of_date'
	})
	valuationAsOfDate?: Date;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'valuation_standard_deviation'
	})
	valuationStandardDeviation?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'market_value_year'
	})
	marketValueYear?: number;

	// 11. FORECLOSURE DETAILS
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foreclosure_status'
	})
	foreclosureStatus?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foreclosure_status_code'
	})
	foreclosureStatusCode?: string;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'auction_date'
	})
	auctionDate?: Date;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'auction_time'
	})
	auctionTime?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'auction_city'
	})
	auctionCity?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'auction_location'
	})
	auctionLocation?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'trustee_name'
	})
	trusteeName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'trustee_address'
	})
	trusteeAddress?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'trustee_phone'
	})
	trusteePhone?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foreclosure_borrower_name'
	})
	foreclosureBorrowerName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foreclosure_current_lender_name'
	})
	foreclosureCurrentLenderName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foreclosure_document_type'
	})
	foreclosureDocumentType?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'foreclosure_document_number'
	})
	foreclosureDocumentNumber?: string;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'foreclosure_recording_date'
	})
	foreclosureRecordingDate?: Date;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'trustee_sale_number'
	})
	trusteeSaleNumber?: string;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'original_loan_amount'
	})
	originalLoanAmount?: number;

	// 12. DEMOGRAPHICS & OWNER PROFILE
	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'owner_age'
	})
	ownerAge?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'owner_income'
	})
	ownerIncome?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'owner_net_worth'
	})
	ownerNetWorth?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'owner_discretionary_income'
	})
	ownerDiscretionaryIncome?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_gender'
	})
	ownerGender?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_gender_code'
	})
	ownerGenderCode?: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'owner_religious'
	})
	ownerReligious?: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_religious_affiliation'
	})
	ownerReligiousAffiliation?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_religious_affiliation_code'
	})
	ownerReligiousAffiliationCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_homeowner_renter'
	})
	ownerHomeownerRenter?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_homeowner_renter_code'
	})
	ownerHomeownerRenterCode?: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'owner_recently_moved_year'
	})
	ownerRecentlyMovedYear?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'owner_recently_moved_month'
	})
	ownerRecentlyMovedMonth?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_marital_status'
	})
	ownerMaritalStatus?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_marital_status_code'
	})
	ownerMaritalStatusCode?: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'owner_millionaire'
	})
	ownerMillionaire?: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_education'
	})
	ownerEducation?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_education_code'
	})
	ownerEducationCode?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_occupation'
	})
	ownerOccupation?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'owner_occupation_code'
	})
	ownerOccupationCode?: string;

	// 13. PROPERTY OWNER INVESTMENT PROFILE
	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'owner_properties_count'
	})
	ownerPropertiesCount?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'owner_mortgages_count'
	})
	ownerMortgagesCount?: number;

	@Column({
		type: DataType.DECIMAL(15, 2),
		allowNull: true,
		field: 'owner_properties_total_estimated_value'
	})
	ownerPropertiesTotalEstimatedValue?: number;

	@Column({
		type: DataType.DECIMAL(15, 2),
		allowNull: true,
		field: 'owner_properties_total_equity'
	})
	ownerPropertiesTotalEquity?: number;

	@Column({
		type: DataType.DECIMAL(15, 2),
		allowNull: true,
		field: 'owner_mortgages_total_balance'
	})
	ownerMortgagesTotalBalance?: number;

	@Column({
		type: DataType.DECIMAL(15, 2),
		allowNull: true,
		field: 'owner_total_purchase_price'
	})
	ownerTotalPurchasePrice?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'owner_average_purchase_price'
	})
	ownerAveragePurchasePrice?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'owner_mortgages_average_balance'
	})
	ownerMortgagesAverageBalance?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'owner_average_year_built'
	})
	ownerAverageYearBuilt?: number;

	// 14. MISSING QUICKLIST FLAGS
	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_inherited'
	})
	isInherited?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_vacant_lot'
	})
	isVacantLot?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_trust_owned'
	})
	isTrustOwned?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_unknown_equity'
	})
	isUnknownEquity?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_notice_of_sale'
	})
	isNoticeOfSale?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_notice_of_default'
	})
	isNoticeOfDefault?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_notice_of_lis_pendens'
	})
	isNoticeOfLisPendens?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_active_auction'
	})
	isActiveAuction?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_failed_listing'
	})
	isFailedListing?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_expired_listing'
	})
	isExpiredListing?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_canceled_listing'
	})
	isCanceledListing?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_pending_listing'
	})
	isPendingListing?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_for_sale_by_owner'
	})
	isForSaleByOwner?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_listed_below_market_price'
	})
	isListedBelowMarketPrice?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_out_of_state_owner'
	})
	isOutOfStateOwner?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_absentee_owner_in_state'
	})
	isAbsenteeOwnerInState?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_absentee_owner_out_of_state'
	})
	isAbsenteeOwnerOutOfState?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'is_same_property_and_mailing_address'
	})
	isSamePropertyAndMailingAddress?: boolean;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		field: 'has_hoa_fees'
	})
	hasHoaFees?: boolean;

	// 15. OPEN LIEN DETAILS
	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'first_loan_type'
	})
	firstLoanType?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'first_loan_type_code'
	})
	firstLoanTypeCode?: string;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'first_loan_amount'
	})
	firstLoanAmount?: number;

	@Column({
		type: DataType.DECIMAL(5, 2),
		allowNull: true,
		field: 'first_loan_interest_rate'
	})
	firstLoanInterestRate?: number;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'first_loan_due_date'
	})
	firstLoanDueDate?: Date;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'first_loan_recording_date'
	})
	firstLoanRecordingDate?: Date;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'first_loan_term_months'
	})
	firstLoanTermMonths?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'first_loan_lender_name'
	})
	firstLoanLenderName?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'assigned_lender_name'
	})
	assignedLenderName?: string;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'last_loan_recording_date'
	})
	lastLoanRecordingDate?: Date;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'first_loan_recording_date_liens'
	})
	firstLoanRecordingDateLiens?: Date;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'current_estimated_balance'
	})
	currentEstimatedBalance?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'loan_term_months'
	})
	loanTermMonths?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'financing_type'
	})
	financingType?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'financing_type_code'
	})
	financingTypeCode?: string;

	// Relationships
	@BelongsToMany(() => Client, () => ClientSuggestedHomes)
	interestedClients!: Client[];

	@HasOne(() => Client, 'finalPickedHomeId')
	buyerClient!: Client;

	// Historical data relationships
	@HasMany(() => DeedHistory)
	deedHistories!: DeedHistory[];

	@HasMany(() => MortgageHistory)
	mortgageHistories!: MortgageHistory[];

	@HasMany(() => PropertyTaxHistory)
	propertyTaxHistories!: PropertyTaxHistory[];

	// Methods
	toJSON(): HomeAttributes {
		const attributes = super.toJSON() as HomeAttributes;
		return attributes;
	}

	// Helper method to get formatted address
	getFormattedAddress(): string {
		return `${this.street}, ${this.city}, ${this.state} ${this.zipCode}`;
	}

	// Helper method to get price display
	getPriceDisplay(): string {
		const price = this.price || this.estimatedValue;
		return price ? formatCurrency(price) : 'Price not available';
	}

	// Helper method to get bedroom/bathroom summary
	getBedBathSummary(): string {
		const beds = this.bedrooms || 0;
		const baths = this.bathrooms || 0;
		return `${beds} bed, ${baths} bath`;
	}
}

export default Home;