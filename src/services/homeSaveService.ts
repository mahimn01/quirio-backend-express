/**
 * @file homeSaveService.ts
 * Comprehensive service to manage property data lifecycle
 * Handles saving, retrieving, client associations, and search functionality
 */

import logger from '../lib/logger';
import { Home } from '../models/home.model';
import { Client } from '../models/client.model';
import { User } from '../models/user.model';
import { ClientSuggestedHomes } from '../models/clientSuggestedHomes.model';
import { PropertyTaxHistory } from '../models/propertyTaxHistory.model';
import { DeedHistory } from '../models/deedHistory.model';
import { MortgageHistory } from '../models/mortgageHistory.model';
import { Op, Transaction, WhereOptions } from 'sequelize';
import { v4 as uuidv4 } from 'uuid';

interface PropertyDetail {
	_id?: string;
	address?: any;
	assessment?: any;
	building?: any;
	deedHistory?: any[];
	demographics?: any;
	foreclosure?: any;
	general?: any;
	ids?: any;
	intel?: any;
	legal?: any;
	lot?: any;
	mls?: any;
	mortgageHistory?: any[];
	openLien?: any;
	owner?: any;
	propertyOwnerProfile?: any;
	quickLists?: any;
	sale?: any;
	tax?: any;
	valuation?: any;
	meta?: any;
}

interface SaveResult {
	totalProperties: number;
	newHomesCreated: number;
	existingHomesUpdated: number;
	duplicatesSkipped: number;
	savedHomeIds: string[];
	errors: string[];
}

interface SearchFilters {
	minPrice?: number;
	maxPrice?: number;
	minBedrooms?: number;
	maxBedrooms?: number;
	minBathrooms?: number;
	maxBathrooms?: number;
	propertyType?: string;
	city?: string;
	state?: string;
	zipCode?: string;
	minSquareFootage?: number;
	maxSquareFootage?: number;
	minYearBuilt?: number;
	maxYearBuilt?: number;
	features?: string[];
	quickListFilters?: string[];
	hasHoa?: boolean;
	isActiveListing?: boolean;
	dataSource?: string;
	sortBy?: string;
	sortOrder?: 'ASC' | 'DESC';
	limit?: number;
	offset?: number;
}

interface ClientAssociationResult {
	clientId: string;
	homeId: string;
	associationType: 'suggested' | 'final_pick';
	success: boolean;
	error?: string;
}

interface HomeWithCompatibility extends Home {
	compatibilityScore?: number;
	matchReason?: string[];
}

export class HomeSaveService {
	/**
	 * Save an array of properties to the Home database with transaction support
	 */
	async savePropertiesToDatabase(
		properties: PropertyDetail[],
		messageId: string,
		chatId?: string,
		userId?: string,
		transaction?: Transaction,
	): Promise<SaveResult> {
		const requestId = messageId.substring(0, 8);

		logger.info(
			`[${requestId}] Starting to save ${properties.length} properties to Home database`,
		);

		const result: SaveResult = {
			totalProperties: properties.length,
			newHomesCreated: 0,
			existingHomesUpdated: 0,
			duplicatesSkipped: 0,
			savedHomeIds: [],
			errors: [],
		};

		if (!properties || properties.length === 0) {
			return result;
		}

		// Use provided transaction or create new one
		const t = transaction || (await Home.sequelize!.transaction());

		try {
			for (const property of properties) {
				try {
					const saveResult = await this.savePropertyToDatabase(
						property,
						messageId,
						chatId,
						userId,
						t,
					);

					if (saveResult.created) {
						result.newHomesCreated++;
					} else if (saveResult.updated) {
						result.existingHomesUpdated++;
					} else {
						result.duplicatesSkipped++;
					}

					if (saveResult.homeId) {
						result.savedHomeIds.push(saveResult.homeId);
						
						// Save historical data for this home
						await this.saveHistoricalData(property, saveResult.homeId, t);
					}
				} catch (error) {
					const errorMsg = `Error saving property ${property._id || 'unknown'}: ${error instanceof Error ? error.message : 'Unknown error'}`;
					logger.error(`[${requestId}] ${errorMsg}`, error);
					result.errors.push(errorMsg);
				}
			}

			// Commit transaction if we created it
			if (!transaction) {
				await t.commit();
			}

			logger.info(`[${requestId}] Property save completed:`, {
				total: result.totalProperties,
				created: result.newHomesCreated,
				updated: result.existingHomesUpdated,
				skipped: result.duplicatesSkipped,
				errors: result.errors.length,
			});

			return result;
		} catch (error) {
			// Rollback transaction if we created it
			if (!transaction) {
				await t.rollback();
			}
			throw error;
		}
	}

	/**
	 * Save a single property to the database with enhanced error handling
	 */
	private async savePropertyToDatabase(
		property: PropertyDetail,
		messageId: string,
		chatId?: string,
		userId?: string,
		transaction?: Transaction,
	): Promise<{ created: boolean; updated: boolean; homeId?: string }> {
		// Transform property to home data
		const homeData = this.transformPropertyToHomeData(property, messageId);
		if (!homeData) {
			// Return early instead of throwing error to allow batch processing to continue
			logger.debug(`Skipping property ${property._id || 'unknown'} due to missing required data`);
			return { created: false, updated: false };
		}

		// Remove id if it exists to let the database auto-generate it
		const { id, ...homeDataWithoutId } = homeData;

		// Ensure all required fields have values
		const homeDataToSave: Omit<
			Partial<Home>,
			'propertyType' | 'dataSource' | 'lastUpdated'
		> & {
			propertyType: string;
			dataSource: string;
			lastUpdated: Date;
		} = {
			...homeDataWithoutId,
			propertyType: homeData.propertyType || 'Residential',
			dataSource: homeData.dataSource || 'BatchData',
			lastUpdated: new Date(),
			// Add other required fields with defaults if needed
		};

		const existingHome = await this.findExistingHome(
			homeDataToSave,
			transaction,
		);

		if (existingHome) {
			// Update existing home with new data (fresher data wins)
			const updatedHome = await this.updateExistingHome(
				existingHome,
				homeDataToSave,
				transaction,
			);
			logger.debug(
				`Updated existing home: ${homeData.formattedAddress} (ID: ${existingHome.id})`,
			);
			return { created: false, updated: true, homeId: existingHome.id };
		} else {
			// Create new home
			const newHome = await Home.create(homeDataToSave, { transaction });
			logger.debug(
				`Created new home: ${homeData.formattedAddress} (ID: ${newHome.id})`,
			);
			return { created: true, updated: false, homeId: newHome.id };
		}
	}

	/**
	 * Enhanced search for homes with comprehensive filtering
	 */
	async searchHomes(filters: SearchFilters = {}): Promise<{
		homes: Home[];
		totalCount: number;
		pagination: {
			currentPage: number;
			totalPages: number;
			hasNext: boolean;
			hasPrevious: boolean;
		};
	}> {
		const {
			limit = 50,
			offset = 0,
			sortBy = 'lastUpdated',
			sortOrder = 'DESC',
			...searchFilters
		} = filters;

		const whereClause: WhereOptions<Home> =
			this.buildSearchWhereClause(searchFilters);

		// Build order clause
		const orderClause: any[] = [];
		if (sortBy === 'price') {
			orderClause.push(['price', sortOrder]);
		} else if (sortBy === 'squareFootage') {
			orderClause.push(['squareFootage', sortOrder]);
		} else if (sortBy === 'yearBuilt') {
			orderClause.push(['yearBuilt', sortOrder]);
		} else {
			orderClause.push(['lastUpdated', sortOrder]);
		}

		const [homes, totalCount] = await Promise.all([
			Home.findAll({
				where: whereClause,
				limit,
				offset,
				order: orderClause,
				attributes: [
					'id',
					'apiId',
					'street',
					'city',
					'state',
					'zipCode',
					'formattedAddress',
					'price',
					'estimatedValue',
					'squareFootage',
					'bedrooms',
					'bathrooms',
					'propertyType',
					'yearBuilt',
					'lastUpdated',
					'dataSource',
					'isActiveListing',
					'mlsStatus',
					'daysOnMarket',
					'features',
					'latitude',
					'longitude',
					'rawApiData',
				],
			}),
			Home.count({ where: whereClause }),
		]);

		const currentPage = Math.floor(offset / limit) + 1;
		const totalPages = Math.ceil(totalCount / limit);

		return {
			homes,
			totalCount,
			pagination: {
				currentPage,
				totalPages,
				hasNext: currentPage < totalPages,
				hasPrevious: currentPage > 1,
			},
		};
	}

	/**
	 * Search homes specifically for a client with compatibility scoring
	 */
	async searchHomesForClient(
		clientId: string,
		additionalFilters: SearchFilters = {},
	): Promise<{
		homes: HomeWithCompatibility[];
		totalCount: number;
		clientCompatibility: {
			highMatch: number;
			mediumMatch: number;
			lowMatch: number;
		};
	}> {
		const client = await Client.findByPk(clientId);
		if (!client) {
			throw new Error('Client not found');
		}

		// Build filters based on client preferences
		const clientFilters: SearchFilters = {
			minPrice: client.budgetMin || undefined,
			maxPrice: client.budgetMax || undefined,
			minBedrooms: client.desiredBedrooms || undefined,
			minBathrooms: client.desiredBathrooms || undefined,
			propertyType: client.desiredPropertyType || undefined,
			...additionalFilters,
		};

		let whereClause: WhereOptions<Home> =
			this.buildSearchWhereClause(clientFilters);

		// Add location preference handling
		if (client.preferredLocations && client.preferredLocations.length > 0) {
			const locationConditions = client.preferredLocations.flatMap(
				(location: string) => [
					{ city: { [Op.iLike]: `%${location}%` } },
					{ state: { [Op.iLike]: `%${location}%` } },
					{ county: { [Op.iLike]: `%${location}%` } },
				],
			);

			if (Object.keys(whereClause).length > 0) {
				whereClause = {
					[Op.and]: [whereClause, { [Op.or]: locationConditions }],
				};
			} else {
				whereClause = {
					[Op.or]: locationConditions,
				};
			}
		}

		const homes = await Home.findAll({
			where: whereClause,
			order: [['lastUpdated', 'DESC']],
			limit: additionalFilters.limit || 100,
		});

		// Calculate compatibility scores
		const homesWithCompatibility: HomeWithCompatibility[] = homes.map(
			(home) => {
				const compatibilityScore = client.getCompatibilityScore(home);
				const matchReason = this.getMatchReasons(client, home);

				return {
					...home.toJSON(),
					compatibilityScore,
					matchReason,
				} as HomeWithCompatibility;
			},
		);

		// Sort by compatibility score
		homesWithCompatibility.sort(
			(a, b) => (b.compatibilityScore || 0) - (a.compatibilityScore || 0),
		);

		// Calculate compatibility distribution
		const compatibility = {
			highMatch: homesWithCompatibility.filter(
				(h) => (h.compatibilityScore || 0) >= 80,
			).length,
			mediumMatch: homesWithCompatibility.filter(
				(h) =>
					(h.compatibilityScore || 0) >= 60 &&
					(h.compatibilityScore || 0) < 80,
			).length,
			lowMatch: homesWithCompatibility.filter(
				(h) => (h.compatibilityScore || 0) < 60,
			).length,
		};

		return {
			homes: homesWithCompatibility,
			totalCount: homesWithCompatibility.length,
			clientCompatibility: compatibility,
		};
	}

	/**
	 * Associate a home with a client (suggested or final pick)
	 */
	async associateHomeWithClient(
		homeId: string,
		clientId: string,
		associationType: 'suggested' | 'final_pick',
		userId?: string,
	): Promise<ClientAssociationResult> {
		const result: ClientAssociationResult = {
			clientId,
			homeId,
			associationType,
			success: false,
		};

		try {
			const [home, client] = await Promise.all([
				Home.findByPk(homeId),
				Client.findByPk(clientId),
			]);

			if (!home) {
				result.error = 'Home not found';
				return result;
			}

			if (!client) {
				result.error = 'Client not found';
				return result;
			}

			if (associationType === 'suggested') {
				const [, created] = await ClientSuggestedHomes.findOrCreate({
					where: { clientId, homeId },
				});

				if (created) {
					// Update client stats
					await client.updateSearchStats({
						totalHomesViewed:
							(client.homeSearchStats?.totalHomesViewed || 0) + 1,
					});

					// Add note to client
					if (userId) {
						const user = await User.findByPk(userId);
						await client.addNote(
							`Home suggested: ${home.formattedAddress}`,
							user?.fullName || 'System',
							'home_suggestion',
						);
					}
				}
			} else if (associationType === 'final_pick') {
				await client.update({ finalPickedHomeId: homeId });

				// Add note to client
				if (userId) {
					const user = await User.findByPk(userId);
					await client.addNote(
						`Final home selected: ${home.formattedAddress}`,
						user?.fullName || 'System',
						'final_selection',
					);
				}
			}

			result.success = true;
			logger.info(
				`Successfully associated home ${homeId} with client ${clientId} as ${associationType}`,
			);
		} catch (error) {
			result.error =
				error instanceof Error ? error.message : 'Unknown error';
			logger.error(`Error associating home with client:`, error);
		}

		return result;
	}
	/**
	 * Bulk associate multiple homes with a client
	 */
	async bulkAssociateHomesWithClient(
		homeIds: string[],
		clientId: string,
		userId?: string,
	): Promise<ClientAssociationResult[]> {
		const results: ClientAssociationResult[] = [];

		for (const homeId of homeIds) {
			const result = await this.associateHomeWithClient(
				homeId,
				clientId,
				'suggested',
				userId,
			);
			results.push(result);
		}

		return results;
	}

	/**
	 * Get homes by IDs with full details
	 */
	async getHomesByIds(homeIds: string[]): Promise<Home[]> {
		return Home.findAll({
			where: {
				id: { [Op.in]: homeIds },
			},
			order: [['lastUpdated', 'DESC']],
		});
	}

	/**
	 * Get homes by external API IDs with full details
	 */
	async getHomesByApiIds(apiIds: string[]): Promise<Home[]> {
		return Home.findAll({
			where: {
				apiId: { [Op.in]: apiIds },
			},
			order: [['lastUpdated', 'DESC']],
		});
	}

	/**
	 * Get homes for a specific client (suggested + final pick)
	 */
	async getHomesForClient(clientId: string): Promise<{
		suggestedHomes: Home[];
		finalPickedHome: Home | null;
	}> {
		const client = await Client.findByPk(clientId, {
			include: [
				{
					model: Home,
					as: 'suggestedHomes',
					through: { attributes: [] },
				},
				{
					model: Home,
					as: 'finalPickedHome',
				},
			],
		});

		if (!client) {
			throw new Error('Client not found');
		}

		return {
			suggestedHomes: client.suggestedHomes || [],
			finalPickedHome: client.finalPickedHome || null,
		};
	}

	/**
	 * Remove a suggested home from a client
	 */
	async removeSuggestedHome(
		homeId: string,
		clientId: string,
	): Promise<boolean> {
		try {
			const deleted = await ClientSuggestedHomes.destroy({
				where: { homeId, clientId },
			});

			if (deleted > 0) {
				// Add note to client
				const [home, client] = await Promise.all([
					Home.findByPk(homeId),
					Client.findByPk(clientId),
				]);

				if (home && client) {
					await client.addNote(
						`Removed suggested home: ${home.formattedAddress}`,
						'System',
						'home_removal',
					);
				}

				return true;
			}

			return false;
		} catch (error) {
			logger.error('Error removing suggested home:', error);
			return false;
		}
	}

	/**
	 * Get home statistics
	 */
	async getHomeStatistics(): Promise<{
		totalHomes: number;
		homesBySource: Record<string, number>;
		homesByType: Record<string, number>;
		averagePrice: number;
		priceRanges: {
			under200k: number;
			'200k-400k': number;
			'400k-600k': number;
			'600k-1m': number;
			over1m: number;
		};
		activeListings: number;
		recentlyAdded: number;
	}> {
		const [
			totalHomes,
			homesBySource,
			homesByType,
			avgPrice,
			priceRanges,
			activeListings,
			recentlyAdded,
		] = await Promise.all([
			Home.count(),
			Home.findAll({
				attributes: [
					'dataSource',
					[
						Home.sequelize!.fn('COUNT', Home.sequelize!.col('id')),
						'count',
					],
				],
				group: ['dataSource'],
				raw: true,
			}),
			Home.findAll({
				attributes: [
					'propertyType',
					[
						Home.sequelize!.fn('COUNT', Home.sequelize!.col('id')),
						'count',
					],
				],
				group: ['propertyType'],
				raw: true,
			}),
			Home.findOne({
				attributes: [
					[
						Home.sequelize!.fn('AVG', Home.sequelize!.col('price')),
						'avgPrice',
					],
				],
				raw: true,
			}),
			Promise.all([
				Home.count({ where: { price: { [Op.lt]: 200000 } } }),
				Home.count({
					where: { price: { [Op.between]: [200000, 400000] } },
				}),
				Home.count({
					where: { price: { [Op.between]: [400000, 600000] } },
				}),
				Home.count({
					where: { price: { [Op.between]: [600000, 1000000] } },
				}),
				Home.count({ where: { price: { [Op.gt]: 1000000 } } }),
			]),
			Home.count({ where: { isActiveListing: true } }),
			Home.count({
				where: {
					lastUpdated: {
						[Op.gte]: new Date(
							Date.now() - 7 * 24 * 60 * 60 * 1000,
						), // Last 7 days
					},
				},
			}),
		]);

		return {
			totalHomes,
			homesBySource: Object.fromEntries(
				(homesBySource as any[]).map((item) => [
					item.dataSource,
					parseInt(item.count),
				]),
			),
			homesByType: Object.fromEntries(
				(homesByType as any[]).map((item) => [
					item.propertyType,
					parseInt(item.count),
				]),
			),
			averagePrice: parseFloat((avgPrice as any)?.avgPrice || '0'),
			priceRanges: {
				under200k: priceRanges[0],
				'200k-400k': priceRanges[1],
				'400k-600k': priceRanges[2],
				'600k-1m': priceRanges[3],
				over1m: priceRanges[4],
			},
			activeListings,
			recentlyAdded,
		};
	}

	// Private helper methods
	private buildSearchWhereClause(
		filters: Omit<
			SearchFilters,
			'limit' | 'offset' | 'sortBy' | 'sortOrder'
		>,
	): WhereOptions<Home> {
		const whereClause: WhereOptions<Home> = {};

		if (filters.minPrice !== undefined) {
			whereClause.price = { [Op.gte]: filters.minPrice };
		}
		if (filters.maxPrice !== undefined) {
			whereClause.price = {
				...(whereClause.price as object),
				[Op.lte]: filters.maxPrice,
			};
		}
		if (filters.minBedrooms !== undefined) {
			whereClause.bedrooms = { [Op.gte]: filters.minBedrooms };
		}
		if (filters.maxBedrooms !== undefined) {
			whereClause.bedrooms = {
				...(whereClause.bedrooms as object),
				[Op.lte]: filters.maxBedrooms,
			};
		}
		if (filters.minBathrooms !== undefined) {
			whereClause.bathrooms = { [Op.gte]: filters.minBathrooms };
		}
		if (filters.maxBathrooms !== undefined) {
			whereClause.bathrooms = {
				...(whereClause.bathrooms as object),
				[Op.lte]: filters.maxBathrooms,
			};
		}
		if (filters.propertyType) {
			whereClause.propertyType = filters.propertyType;
		}
		if (filters.city) {
			whereClause.city = { [Op.iLike]: `%${filters.city}%` };
		}
		if (filters.state) {
			whereClause.state = { [Op.iLike]: `%${filters.state}%` };
		}
		if (filters.zipCode) {
			whereClause.zipCode = filters.zipCode;
		}
		if (filters.minSquareFootage !== undefined) {
			whereClause.squareFootage = { [Op.gte]: filters.minSquareFootage };
		}
		if (filters.maxSquareFootage !== undefined) {
			whereClause.squareFootage = {
				...(whereClause.squareFootage as object),
				[Op.lte]: filters.maxSquareFootage,
			};
		}
		if (filters.minYearBuilt !== undefined) {
			whereClause.yearBuilt = { [Op.gte]: filters.minYearBuilt };
		}
		if (filters.hasHoa !== undefined) {
			whereClause.hasHoa = filters.hasHoa;
		}
		if (filters.isActiveListing !== undefined) {
			whereClause.isActiveListing = filters.isActiveListing;
		}
		if (filters.dataSource) {
			whereClause.dataSource = filters.dataSource;
		}
		if (filters.features && filters.features.length > 0) {
			whereClause.features = { [Op.overlap]: filters.features };
		}
		if (filters.quickListFilters && filters.quickListFilters.length > 0) {
			const quickListConditions: any[] = [];
			for (const filter of filters.quickListFilters) {
				switch (filter) {
					case 'vacant':
						quickListConditions.push({ isVacant: true });
						break;
					case 'high_equity':
						quickListConditions.push({ isHighEquity: true });
						break;
					case 'active_listing':
						quickListConditions.push({ isActiveListing: true });
						break;
					// Add more quick list filters as needed
				}
			}
			if (quickListConditions.length > 0) {
				(whereClause as any)[Op.or] = quickListConditions;
			}
		}

		return whereClause;
	}

	private getMatchReasons(client: Client, home: Home): string[] {
		const reasons: string[] = [];

		// Budget match
		if (client.budgetMin && client.budgetMax && home.price) {
			if (
				home.price >= client.budgetMin &&
				home.price <= client.budgetMax
			) {
				reasons.push('Within budget range');
			}
		}

		// Bedroom match
		if (client.desiredBedrooms && home.bedrooms) {
			if (home.bedrooms >= client.desiredBedrooms) {
				reasons.push('Meets bedroom requirements');
			}
		}

		// Bathroom match
		if (client.desiredBathrooms && home.bathrooms) {
			if (home.bathrooms >= client.desiredBathrooms) {
				reasons.push('Meets bathroom requirements');
			}
		}

		// Property type match
		if (
			client.desiredPropertyType &&
			home.propertyType === client.desiredPropertyType
		) {
			reasons.push('Matches preferred property type');
		}

		// Location match
		if (
			client.preferredLocations &&
			client.preferredLocations.length > 0 &&
			home.city &&
			home.state
		) {
			const homeLocation = `${home.city}, ${home.state}`.toLowerCase();
			for (const prefLocation of client.preferredLocations) {
				if (homeLocation.includes(prefLocation.toLowerCase())) {
					reasons.push('In preferred location');
					break;
				}
			}
		}

		return reasons;
	}

	// Keep existing methods from original HomeSaveService
	private async findExistingHome(
		homeData: Partial<Home>,
		transaction?: Transaction,
	): Promise<Home | null> {
		// First try to find by API ID (most reliable)
		if (homeData.apiId) {
			const homeByApiId = await Home.findOne({
				where: {
					apiId: homeData.apiId,
					dataSource: homeData.dataSource || 'BatchData',
				},
				transaction,
			});
			if (homeByApiId) {
				return homeByApiId;
			}
		}

		// Fallback to address matching
		if (homeData.street && homeData.city && homeData.state) {
			const whereClause: any = {
				street: homeData.street,
				city: homeData.city,
				state: homeData.state,
			};

			if (homeData.zipCode) {
				whereClause.zipCode = homeData.zipCode;
			}

			const homeByAddress = await Home.findOne({
				where: whereClause,
				transaction,
			});

			if (homeByAddress) {
				return homeByAddress;
			}
		}

		return null;
	}

	private async updateExistingHome(
		existingHome: Home,
		newData: Omit<Partial<Home>, 'propertyType'> & {
			propertyType?: string;
		},
		transaction?: Transaction,
	): Promise<Home> {
		newData.lastUpdated = new Date();
		const { id, ...updateData } = newData;
		await existingHome.update(updateData, { transaction });
		return existingHome;
	}

	private transformPropertyToHomeData(
		property: PropertyDetail,
		messageId: string,
	): Partial<Home> | null {
		// Keep the existing transformation logic from the original HomeSaveService
		try {
			if (!property.address) {
				logger.warn(
					`Property ${property._id || 'unknown'} missing address data, skipping`,
				);
				return null;
			}

			const address = property.address;
			const building = property.building || {};
			const assessment = property.assessment || {};
			const mls = property.mls || {};
			const owner = property.owner || {};
			const quickLists = property.quickLists || {};
			const valuation = property.valuation || {};
			const sale = property.sale || {};
			const openLien = property.openLien || {};
			const tax = property.tax || {};
			const legal = property.legal || {};
			const lot = property.lot || {};
			const intel = property.intel || {};
			const general = property.general || {};

			// Validate required fields
			if (!address.street || !address.city || !address.state) {
				logger.warn(
					`Property ${property._id || 'unknown'} missing required address fields`,
				);
				return null;
			}

			const homeData: Partial<Home> = {
				// API and metadata
				apiId: property._id,
				dataSource: 'BatchData',
				lastUpdated: new Date(),
				createdFromMessageId: messageId,
				rawApiData: property,

				// Address (required fields)
				street: address.street || address.streetNoUnit,
				city: address.city,
				state: address.state,
				zipCode: address.zip || address.zipCode || '',
				zipPlus4: address.zipPlus4,
				county: address.county,
				latitude: address.latitude,
				longitude: address.longitude,
				formattedAddress:
					`${address.street}, ${address.city}, ${address.state} ${address.zip || ''}`.trim(),

				// Property basics
				propertyType:
					general.propertyTypeDetail ||
					general.propertyTypeCategory ||
					mls.propertyType,
				propertySubtype: mls.propertySubtype,

				// Pricing
				price: mls.price || valuation.estimatedValue,
				estimatedValue: valuation.estimatedValue,
				priceRangeMin: valuation.priceRangeMin,
				priceRangeMax: valuation.priceRangeMax,
				confidenceScore: valuation.confidenceScore,

				// Building details
				squareFootage:
					building.totalBuildingAreaSquareFeet ||
					building.livingAreaSquareFeet ||
					mls.totalBuildingAreaSquareFeet ||
					mls.livingArea,
				bedrooms: building.bedroomCount || mls.bedroomCount,
				bathrooms:
					building.calculatedBathroomCount || building.bathroomCount,
				fullBathrooms:
					building.fullBathroomCount || mls.fullBathroomCount,
				partialBathrooms:
					building.partialBathroomCount || mls.halfBathroomCount,
				yearBuilt: building.yearBuilt || mls.yearBuilt,
				effectiveYearBuilt: building.effectiveYearBuilt,
				stories: building.storyCount,
				roomCount: building.roomCount,
				unitCount: building.unitCount,
				buildingCount: building.buildingCount,

				// Lot information
				lotSizeSquareFeet: lot.lotSizeSquareFeet,
				lotSizeAcres: lot.lotSizeAcres,

				// Features and condition
				features: building.features,
				buildingCondition: building.buildingCondition,
				buildingQuality: building.buildingQuality,
				constructionType: building.constructionType,
				exteriorWalls: building.exteriorWalls,
				architecturalStyle: building.style || mls.architecturalStyle,
				roofTypes: mls.roofTypes,
				heatingTypes: mls.heatingTypes,
				coolingTypes: mls.coolingTypes,
				appliances: mls.appliances,
				fireplaceCount: building.fireplaceCount,

				// Utilities
				waterService: building.waterService,
				sewer: building.sewer,
				heatingFuelType: building.heatingFuelType,

				// Assessment & Tax
				assessedValue: assessment.totalAssessedValue,
				assessedLandValue: assessment.assessedLandValue,
				assessedImprovementValue: assessment.assessedImprovementValue,
				marketValue: assessment.totalMarketValue,
				landMarketValue: assessment.landMarketValue,
				improvementMarketValue: assessment.improvementMarketValue,
				assessmentYear: assessment.assessmentYear,
				taxAmount: tax.taxAmount,
				taxYear: tax.taxYear,
				propertyTaxes: tax.taxAmount,

				// HOA
				hasHoa: quickLists.hasHoa,

				// MLS Information
				mlsNumber: mls.mlsNumber || mls.listingNumber,
				mlsStatus: mls.status,
				daysOnMarket: mls.daysOnMarket,
				originalListingDate: mls.originalListingDate
					? new Date(mls.originalListingDate)
					: undefined,
				listingDate: mls.originalListingDate
					? new Date(mls.originalListingDate)
					: mls.listingDate
						? new Date(mls.listingDate)
						: new Date(), // Default to current date if no listing date found
				listingDescription: mls.description,
				listingDirections: mls.directions,
				mlsId: mls.mlsId,
				mlsName: mls.mlsName,
				listingNumber: mls.listingNumber || mls.mlsNumber,
				listingStatusCategory: mls.statusCategory,
				listingStatusUpdatedAt: mls.statusUpdatedAt ? new Date(mls.statusUpdatedAt) : undefined,
				brokeragePhoneNumber: mls.brokerage?.phoneNumber,
				salePriceIsEstimated: mls.salePriceIsEstimated,
				listingUrl: mls.listingUrl,
				maxListPrice: mls.maxListPrice,
				minListPrice: mls.minListPrice,
				maxListPriceDate: mls.maxListPriceDate ? new Date(mls.maxListPriceDate) : undefined,
				minListPriceDate: mls.minListPriceDate ? new Date(mls.minListPriceDate) : undefined,

				// School Information
				schoolDistrict: general.schoolDistrict,
				elementarySchool: this.extractSchoolByCategory(
					mls.schools,
					'Elementary',
				),
				middleSchool: this.extractSchoolByCategory(
					mls.schools,
					'Middle',
				),
				highSchool: this.extractSchoolByCategory(mls.schools, 'High'),

				// Legal Information
				legalDescription: legal.legalDescription,
				subdivisionName: legal.subdivisionName || mls.subDivision,
				lotNumber: legal.lotNumber,
				block: legal.block,
				apn: property.ids?.apn,
				taxId: property.ids?.taxId,
				lotCode: legal.lotCode,
				assessorsMapReference: legal.assessorsMapReference,
				cityTownshipMunicipality: legal.cityTownshipMunicipality,

				// Ownership Information
				ownerName: owner.fullName,
				ownerType: owner.ownerStatusType,
				ownerOccupied: owner.ownerOccupied,
				lengthOfResidenceYears: owner.lengthOfResidenceYears,
				lengthOfResidenceMonths: owner.lengthOfResidenceMonths,
				ownershipStartDate: owner.ownershipStartDate
					? new Date(owner.ownershipStartDate)
					: undefined,
				// Extract individual owner names from names array
				ownerFirstName: owner.names?.[0]?.first,
				ownerLastName: owner.names?.[0]?.last,
				// Owner mailing address
				ownerMailingStreet: owner.mailingAddress?.street,
				ownerMailingCity: owner.mailingAddress?.city,
				ownerMailingState: owner.mailingAddress?.state,
				ownerMailingZip: owner.mailingAddress?.zip,
				ownerMailingZipPlus4: owner.mailingAddress?.zipPlus4,
				ownerMailingCounty: owner.mailingAddress?.county,
				ownerMailingHash: owner.mailingAddress?.hash,
				ownerMailingAddressValidity: owner.mailingAddress?.addressValidity,
				ownerStatusTypeCode: owner.ownerStatusTypeCode,

				// Financial Information
				lastSoldDate: intel.lastSoldDate
					? new Date(intel.lastSoldDate)
					: sale.lastSale?.saleDate
						? new Date(sale.lastSale.saleDate)
						: undefined,
				lastSoldPrice: intel.lastSoldPrice || sale.lastSale?.price,
				pricePerSquareFoot: sale.lastSale?.pricePerSquareFoot,

				// Mortgage Information
				totalOpenLienBalance: openLien.totalOpenLienBalance,
				totalOpenLienCount: openLien.totalOpenLienCount,
				currentInterestRate:
					openLien.mortgages?.[0]?.currentEstimatedInterestRate,
				estimatedPaymentAmount:
					openLien.mortgages?.[0]?.estimatedPaymentAmount,
				loanTypes: openLien.allLoanTypes,

				// QuickList Flags
				isVacant: quickLists.vacant,
				isAbsenteeOwner: quickLists.absenteeOwner,
				isOwnerOccupied: quickLists.ownerOccupied,
				isActiveListing: quickLists.activeListing,
				isPreforeclosure: quickLists.preforeclosure,
				isCashBuyer: quickLists.cashBuyer,
				isCorporateOwned: quickLists.corporateOwned,
				isHighEquity: quickLists.highEquity,
				isLowEquity: quickLists.lowEquity,
				isFreeAndClear: quickLists.freeAndClear,
				isFixAndFlip: quickLists.fixAndFlip,
				isOnMarket: quickLists.onMarket,
				isRecentlySold: quickLists.recentlySold,
				isSeniorOwner: quickLists.seniorOwner,
				isTaxDefault: quickLists.taxDefault,
				isTiredLandlord: quickLists.tiredLandlord,

				// Listing Agent Information
				listingAgentName: mls.agents?.[0]?.name,
				listingAgentEmail: mls.agents?.[0]?.email,
				listingAgentPhone: mls.agents?.[0]?.primaryPhoneNumber,
				listingOfficeName: mls.agentOffices?.[0]?.name,
			};

			// Extract and add missing fields from rawApiData
			const demographics = property.demographics || {};
			const firstMortgage = openLien.mortgages?.[0] || {};
			
			// Add the new fields we identified
			homeData.ownerAge = demographics.age;
			homeData.ownerMaritalStatus = demographics.maritalStatus;
			homeData.ownerMaritalStatusCode = demographics.maritalStatusCode;
			homeData.ownerMillionaire = demographics.millionaire;
			homeData.ownerEducation = demographics.individualEducation;
			homeData.ownerEducationCode = demographics.individualEducationCode;
			homeData.ownerOccupation = demographics.individualOccupation;
			homeData.ownerOccupationCode = demographics.individualOccupationCode;
			
			// Building details - COMPLETE EXTRACTION from building section
			homeData.hasFireplace = mls.hasFireplace;
			homeData.porch = building.porch;                                      // "Porch - Open"
			homeData.floorCount = mls.floorCount || building.storyCount;          // 2
			homeData.roofType = building.roofType;                                // "Hip"
			homeData.roofCover = building.roofCover;                              // "Composition Shingle"
			homeData.garageType = building.garage;                                // "Attached Garage"
			homeData.heatSource = building.heatSource;                            // "Central"
			homeData.airConditioningSource = building.airConditioningSource;     // "Central"
			homeData.garageSquareFeet = building.garageSquareFeet;                // 716
			homeData.garageParkingSpaceCount = building.garageParkingSpaceCount;  // 3
			homeData.garageCode = building.garageCode;                            // "A"
			homeData.livingAreaSquareFeet = building.livingAreaSquareFeet;        // 4785
			homeData.totalBuildingAreaSquareFeet = building.totalBuildingAreaSquareFeet; // 5501
			homeData.calculatedBathroomCount = building.calculatedBathroomCount;  // 6
			homeData.porchCode = building.porchCode;                              // "B"
			homeData.heatSourceCode = building.heatSourceCode;                    // "B"
			homeData.roofCoverCode = building.roofCoverCode;                      // "H"
			homeData.airConditioningSourceCode = building.airConditioningSourceCode; // "A"
			homeData.roofTypeCode = building.roofTypeCode;                        // "G"
			homeData.buildingQualityCode = building.buildingQualityCode;          // "G"
			homeData.buildingConditionCode = building.buildingConditionCode;      // "F"
			homeData.totalBuildingAreaCode = building.totalBuildingAreaCode;      // "B"
			homeData.totalBuildingAreaCodeDescription = building.totalBuildingAreaCodeDescription; // "Living Area"
			homeData.residentialUnitCount = building.unitCount;                   // 1
			
			// Financial details
			homeData.currentEstimatedBalance = firstMortgage.currentEstimatedBalance;
			homeData.loanTermMonths = firstMortgage.loanTermMonths;
			homeData.financingType = firstMortgage.financingType;
			homeData.financingTypeCode = firstMortgage.financingTypeCode;

			return homeData;
		} catch (error) {
			logger.error(
				`Error transforming property ${property._id || 'unknown'} to home data:`,
				error,
			);
			return null;
		}
	}
	
	/**
	 * Save historical data (taxes, deeds, mortgages) for a home
	 */
	private async saveHistoricalData(
		property: PropertyDetail,
		homeId: string,
		transaction?: Transaction,
	): Promise<void> {
		try {
			// Save tax history from multiple sources
			await this.saveTaxHistory(property, homeId, transaction);
			
			// Save deed history
			if (property.deedHistory && Array.isArray(property.deedHistory)) {
				await this.saveDeedHistory(property.deedHistory, homeId, transaction);
			}
			
			// Save mortgage history
			if (property.mortgageHistory && Array.isArray(property.mortgageHistory)) {
				await this.saveMortgageHistory(property.mortgageHistory, homeId, transaction);
			}
		} catch (error) {
			logger.error(`Error saving historical data for home ${homeId}:`, error);
		}
	}
	
	/**
	 * Extract and save multi-year tax data from various sources
	 */
	private async saveTaxHistory(
		property: PropertyDetail,
		homeId: string,
		transaction?: Transaction,
	): Promise<void> {
		const taxRecords: { year: number; amount: number }[] = [];
		
		// Extract from mls.taxes (primary source)
		if (property.mls?.taxes && Array.isArray(property.mls.taxes)) {
			for (const tax of property.mls.taxes) {
				if (tax.year && tax.amount) {
					taxRecords.push({ year: tax.year, amount: tax.amount });
				}
			}
		}
		
		// Extract from listing.taxes (secondary source)
		if ((property as any).listing?.taxes && Array.isArray((property as any).listing.taxes)) {
			for (const tax of (property as any).listing.taxes) {
				if (tax.year && tax.amount) {
					// Only add if we don't already have this year
					if (!taxRecords.find(t => t.year === tax.year)) {
						taxRecords.push({ year: tax.year, amount: tax.amount });
					}
				}
			}
		}
		
		// Add current year tax from tax object if not already included
		if (property.tax?.taxYear && property.tax?.taxAmount) {
			if (!taxRecords.find(t => t.year === property.tax?.taxYear)) {
				taxRecords.push({ 
					year: property.tax.taxYear, 
					amount: property.tax.taxAmount 
				});
			}
		}
		
		// Save all tax records
		for (const taxRecord of taxRecords) {
			await PropertyTaxHistory.findOrCreate({
				where: {
					homeId: homeId,
					taxYear: taxRecord.year,
				},
				defaults: {
					id: uuidv4(),
					homeId: homeId,
					taxYear: taxRecord.year,
					taxAmount: taxRecord.amount,
					dataSource: 'BatchData',
					createdAt: new Date(),
					updatedAt: new Date(),
				},
				transaction,
			});
		}
		
		logger.debug(`Saved ${taxRecords.length} tax history records for home ${homeId}`);
	}
	
	/**
	 * Save deed history data
	 */
	private async saveDeedHistory(
		deedHistory: any[],
		homeId: string,
		transaction?: Transaction,
	): Promise<void> {
		// Implementation for deed history - create DeedHistory records
		// This would follow similar pattern to tax history
		logger.debug(`Would save ${deedHistory.length} deed history records for home ${homeId}`);
	}
	
	/**
	 * Save mortgage history data
	 */
	private async saveMortgageHistory(
		mortgageHistory: any[],
		homeId: string,
		transaction?: Transaction,
	): Promise<void> {
		// Implementation for mortgage history - create MortgageHistory records
		// This would follow similar pattern to tax history
		logger.debug(`Would save ${mortgageHistory.length} mortgage history records for home ${homeId}`);
	}

	private extractSchoolByCategory(
		schools: any[],
		category: string,
	): string | undefined {
		if (!schools || !Array.isArray(schools)) return undefined;
		const school = schools.find((s) => s.category === category);
		return school?.name;
	}
}

export default new HomeSaveService();
