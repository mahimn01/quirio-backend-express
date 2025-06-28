import {
	Table,
	Column,
	Model,
	DataType,
	BelongsTo,
	BelongsToMany,
	HasOne,
	ForeignKey,
	Index,
} from 'sequelize-typescript';
import { User } from './user.model';
import { Client } from './client.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';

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
	listingDate?: Date; // ADD THIS LINE - this is the missing field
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

	// Relationships
	@BelongsToMany(() => Client, () => ClientSuggestedHomes)
	interestedClients!: Client[];

	@HasOne(() => Client, 'finalPickedHomeId')
	buyerClient!: Client;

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