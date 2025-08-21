import {
	Table,
	Column,
	Model,
	DataType,
	ForeignKey,
	BelongsTo,
	BelongsToMany,
	HasMany,
	Index,
	BeforeCreate,
	BeforeUpdate,
	AfterFind,
} from 'sequelize-typescript';
import { User } from './user.model';
import { Home } from './home.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';
import { v4 as uuidv4 } from 'uuid';
import { Op } from 'sequelize';

interface ClientAttributes {
	id?: string;
	fullName: string;
	email: string;
	phoneNumber?: string;
	annualIncome?: number;
	birthDate?: Date;
	creditScore?: number;
	employmentStatus?: string;
	desiredPropertyType?: string;
	budgetMin?: number;
	budgetMax?: number;
	preferredLocations?: string[];
	desiredBedrooms?: number;
	desiredBathrooms?: number;
	desiredGarageSpaces?: number;
	desiredStories?: number;
	desiredLivingAreaMin?: number;
	desiredLivingAreaMax?: number;
	desiredLotSizeMin?: number;
	desiredLotSizeMax?: number;
	otherPreferences?: object;
	currentStage?: string;
	clientType: 'Current Buyer' | 'Current Seller' | 'Unactive' | 'Past Client';
	buyerPreferences?: object;
	realtorId: string;
	finalPickedHomeId?: string;
	// New home-related properties
	homeBeingSold?: string;
	currentHome?: string;
	isSellingCurrentHome?: boolean;
	notes?: {
		id?: string;
		date: Date;
		content: string;
		author: string;
		category?: string;
		isPrivate?: boolean;
	}[];
	// New fields for enhanced home management
	searchCriteria?: {
		lastUpdated: Date;
		maxPrice?: number;
		minPrice?: number;
		preferredAreas?: string[];
		mustHaveFeatures?: string[];
		dealBreakers?: string[];
		timeline?: string;
	};
	homeSearchStats?: {
		totalHomesViewed: number;
		totalHomesLiked: number;
		averageViewingTime: number;
		lastSearchDate: Date;
		preferredPriceRange: { min: number; max: number };
	};
}

@Table({
	tableName: 'clients',
	timestamps: true,
	underscored: true,
	indexes: [
		{
			fields: ['realtor_id'],
		},
		{
			fields: ['email'],
			unique: true,
		},
		{
			fields: ['client_type'],
		},
		{
			fields: ['current_stage'],
		},
		{
			fields: ['budget_min', 'budget_max'],
		},
		{
			fields: ['desired_property_type'],
		},
	],
})
export class Client extends Model<ClientAttributes> {
	@Column({
		type: DataType.UUID,
		defaultValue: DataType.UUIDV4,
		primaryKey: true,
		field: 'id',
	})
	id!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'full_name',
	})
	fullName!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		unique: true,
		validate: {
			isEmail: true,
		},
		field: 'email',
	})
	email!: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		unique: true,
		field: 'phone_number',
	})
	phoneNumber?: string;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'birth_date',
	})
	birthDate?: Date;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		field: 'annual_income',
	})
	annualIncome?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		validate: {
			min: 300,
			max: 850,
		},
		field: 'credit_score',
	})
	creditScore?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'employment_status',
	})
	employmentStatus?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'desired_property_type',
	})
	desiredPropertyType?: string;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('budgetMin');
			return value ? parseFloat(value.toString()) : null;
		},
		field: 'budget_min',
	})
	budgetMin?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('budgetMax');
			return value ? parseFloat(value.toString()) : null;
		},
		field: 'budget_max',
	})
	budgetMax?: number;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'preferred_locations',
	})
	preferredLocations?: string[];

	@Column({
		type: DataType.DOUBLE,
		allowNull: true,
		field: 'desired_bedrooms',
	})
	desiredBedrooms?: number;

	@Column({
		type: DataType.DOUBLE,
		allowNull: true,
		field: 'desired_bathrooms',
	})
	desiredBathrooms?: number;

	@Column({
		type: DataType.DOUBLE,
		allowNull: true,
		field: 'desired_garage_spaces',
	})
	desiredGarageSpaces?: number;

	@Column({
		type: DataType.DOUBLE,
		allowNull: true,
		field: 'desired_stories',
	})
	desiredStories?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('desiredLivingAreaMin');
			return value ? parseFloat(value.toString()) : null;
		},
		field: 'desired_living_area_min',
	})
	desiredLivingAreaMin?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('desiredLivingAreaMax');
			return value ? parseFloat(value.toString()) : null;
		},
		field: 'desired_living_area_max',
	})
	desiredLivingAreaMax?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('desiredLotSizeMin');
			return value ? parseFloat(value.toString()) : null;
		},
		field: 'desired_lot_size_min',
	})
	desiredLotSizeMin?: number;

	@Column({
		type: DataType.DECIMAL(12, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('desiredLotSizeMax');
			return value ? parseFloat(value.toString()) : null;
		},
		field: 'desired_lot_size_max',
	})
	desiredLotSizeMax?: number;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'other_preferences',
	})
	otherPreferences?: object;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'current_stage',
	})
	currentStage?: string;

	@Column({
		type: DataType.ENUM(
			'Current Buyer',
			'Current Seller',
			'Unactive',
			'Past Client',
		),
		allowNull: false,
		field: 'client_type',
	})
	clientType!: string;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'buyer_preferences',
	})
	buyerPreferences?: object;

	// New enhanced fields
	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'search_criteria',
		defaultValue: null,
	})
	searchCriteria?: {
		lastUpdated: Date;
		maxPrice?: number;
		minPrice?: number;
		preferredAreas?: string[];
		mustHaveFeatures?: string[];
		dealBreakers?: string[];
		timeline?: string;
	};

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'home_search_stats',
		defaultValue: {
			totalHomesViewed: 0,
			totalHomesLiked: 0,
			averageViewingTime: 0,
			lastSearchDate: null,
			preferredPriceRange: { min: 0, max: 0 },
		},
	})
	homeSearchStats?: {
		totalHomesViewed: number;
		totalHomesLiked: number;
		averageViewingTime: number;
		lastSearchDate: Date;
		preferredPriceRange: { min: number; max: number };
	};

	@ForeignKey(() => User)
	@Column({
		type: DataType.UUID,
		allowNull: false,
		field: 'realtor_id',
	})
	realtorId!: string;

	@ForeignKey(() => Home)
	@Column({
		type: DataType.UUID,
		allowNull: true,
		field: 'final_picked_home_id',
	})
	finalPickedHomeId?: string;

	// New home-related properties
	// Can be UUID (if referencing homes in our system) or address string (if external property)
	@Column({
		type: DataType.TEXT,
		allowNull: true,
		field: 'home_being_sold',
		comment: 'Can be UUID referencing homes table or address string for external properties',
	})
	homeBeingSold?: string;

	@Column({
		type: DataType.TEXT,
		allowNull: true,
		field: 'current_home',
		comment: 'Can be UUID referencing homes table or address string for external properties',
	})
	currentHome?: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,
		defaultValue: null,
		field: 'is_selling_current_home',
	})
	isSellingCurrentHome?: boolean;

	@BelongsTo(() => User, 'realtorId')
	realtor!: User;

	@BelongsToMany(() => Home, () => ClientSuggestedHomes)
	suggestedHomes!: Home[];

	@BelongsTo(() => Home, 'finalPickedHomeId')
	finalPickedHome?: Home;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		defaultValue: [],
		field: 'notes',
	})
	notes?: {
		id?: string;
		date: Date;
		content: string;
		author: string;
		category?: string;
		isPrivate?: boolean;
	}[];

	// Instance methods
	/**
	 * Add a note to the client
	 */
	async addNote(
		content: string,
		author: string,
		category?: string,
		isPrivate: boolean = false,
	): Promise<void> {
		const currentNotes = this.notes || [];
		const newNote = {
			id: uuidv4(),
			date: new Date(),
			content,
			author,
			category,
			isPrivate,
		};

		await this.update({
			notes: [...currentNotes, newNote],
		});
	}

	/**
	 * Update search criteria and stats
	 */
	async updateSearchCriteria(criteria: Partial<ClientAttributes['searchCriteria']>): Promise<void> {
		const currentCriteria = this.searchCriteria || {};
		await this.update({
			searchCriteria: {
				...currentCriteria,
				...criteria,
				lastUpdated: new Date(),
			},
		});
	}

	/**
	 * Update home search statistics
	 */
	async updateSearchStats(stats: Partial<ClientAttributes['homeSearchStats']>): Promise<void> {
		const currentStats = this.homeSearchStats || {
			totalHomesViewed: 0,
			totalHomesLiked: 0,
			averageViewingTime: 0,
			lastSearchDate: new Date(),
			preferredPriceRange: { min: 0, max: 0 },
		};

		await this.update({
			homeSearchStats: {
				...currentStats,
				...stats,
				lastSearchDate: new Date(),
			},
		});
	}

	/**
	 * Get budget range formatted
	 */
	getBudgetRange(): string {
		if (!this.budgetMin && !this.budgetMax) {
			return 'Budget not specified';
		}
		const min = this.budgetMin ? `$${this.budgetMin.toLocaleString()}` : 'No minimum';
		const max = this.budgetMax ? `$${this.budgetMax.toLocaleString()}` : 'No maximum';
		return `${min} - ${max}`;
	}

	/**
	 * Check if client matches home criteria
	 */
	matchesHomeCriteria(home: Home): boolean {
		// Budget check
		if (this.budgetMax && home.price && home.price > this.budgetMax) {
			return false;
		}
		if (this.budgetMin && home.price && home.price < this.budgetMin) {
			return false;
		}

		// Bedroom check
		if (this.desiredBedrooms && home.bedrooms && home.bedrooms < this.desiredBedrooms) {
			return false;
		}

		// Bathroom check
		if (this.desiredBathrooms && home.bathrooms && home.bathrooms < this.desiredBathrooms) {
			return false;
		}

		// Property type check
		if (this.desiredPropertyType && home.propertyType !== this.desiredPropertyType) {
			return false;
		}

		// Location check
		if (this.preferredLocations && this.preferredLocations.length > 0) {
			const homeLocation = `${home.city}, ${home.state}`.toLowerCase();
			const matchesLocation = this.preferredLocations.some(loc => 
				homeLocation.includes(loc.toLowerCase()) || 
				loc.toLowerCase().includes(home.city?.toLowerCase() || '') ||
				loc.toLowerCase().includes(home.state?.toLowerCase() || '')
			);
			if (!matchesLocation) {
				return false;
			}
		}

		return true;
	}

	/**
	 * Get compatibility score with a home (0-100)
	 */
	getCompatibilityScore(home: Home): number {
		let score = 0;
		let factors = 0;

		// Budget compatibility (30% weight)
		if (this.budgetMin && this.budgetMax && home.price) {
			const budgetRange = this.budgetMax - this.budgetMin;
			const pricePosition = (home.price - this.budgetMin) / budgetRange;
			
			if (pricePosition >= 0 && pricePosition <= 1) {
				// Sweet spot is 60-80% of budget
				if (pricePosition >= 0.6 && pricePosition <= 0.8) {
					score += 30;
				} else if (pricePosition >= 0.4 && pricePosition <= 0.9) {
					score += 25;
				} else {
					score += 15;
				}
			}
			factors++;
		}

		// Bedroom/bathroom match (25% weight)
		if (this.desiredBedrooms && home.bedrooms) {
			if (home.bedrooms === this.desiredBedrooms) {
				score += 15;
			} else if (home.bedrooms > this.desiredBedrooms) {
				score += 10;
			} else {
				score += 5;
			}
		}

		if (this.desiredBathrooms && home.bathrooms) {
			if (home.bathrooms >= this.desiredBathrooms) {
				score += 10;
			} else {
				score += 5;
			}
		}
		factors++;

		// Property type match (20% weight)
		if (this.desiredPropertyType && home.propertyType) {
			if (home.propertyType === this.desiredPropertyType) {
				score += 20;
			} else {
				score += 5;
			}
			factors++;
		}

		// Location preference (25% weight)
		if (this.preferredLocations && this.preferredLocations.length > 0 && home.city && home.state) {
			const homeLocation = `${home.city}, ${home.state}`.toLowerCase();
			let locationScore = 0;
			
			for (const prefLocation of this.preferredLocations) {
				if (homeLocation.includes(prefLocation.toLowerCase())) {
					locationScore = Math.max(locationScore, 25);
				} else if (prefLocation.toLowerCase().includes(home.city.toLowerCase())) {
					locationScore = Math.max(locationScore, 20);
				} else if (prefLocation.toLowerCase().includes(home.state.toLowerCase())) {
					locationScore = Math.max(locationScore, 10);
				}
			}
			score += locationScore;
			factors++;
		}

		// Normalize score based on available factors
		return factors > 0 ? Math.min(100, Math.round(score / factors * 100 / 25)) : 0;
	}

	// Static methods
	/**
	 * Find clients that might be interested in a specific home
	 */
	static async findPotentialBuyers(homeId: string, realtorId?: string): Promise<Client[]> {
		const home = await Home.findByPk(homeId);
		if (!home) {
			throw new Error('Home not found');
		}

		const whereClause: any = {
			clientType: 'Current Buyer',
		};

		if (realtorId) {
			whereClause.realtorId = realtorId;
		}

		// Add budget filters
		if (home.price) {
			whereClause.budgetMax = { [Op.gte]: home.price };
		}

		const clients = await Client.findAll({
			where: whereClause,
			include: [
				{
					model: User,
					as: 'realtor',
					attributes: ['id', 'fullName', 'email'],
				},
			],
		});

		// Filter and sort by compatibility
		return clients
			.filter(client => client.matchesHomeCriteria(home))
			.sort((a, b) => b.getCompatibilityScore(home) - a.getCompatibilityScore(home));
	}

	// Encryption hooks
	@BeforeCreate
	static async encryptSensitiveDataOnCreate(instance: Client) {
		const { beforeCreateHook } = await import('../middleware/encryptionMiddleware');
		return beforeCreateHook(instance, {});
	}

	@BeforeUpdate
	static async encryptSensitiveDataOnUpdate(instance: Client) {
		const { beforeUpdateHook } = await import('../middleware/encryptionMiddleware');
		return beforeUpdateHook(instance, {});
	}

	@AfterFind
	static async decryptSensitiveDataOnFind(instances: Client | Client[]) {
		const { afterFindHook } = await import('../middleware/encryptionMiddleware');
		return afterFindHook(instances, {});
	}
}

export default Client;