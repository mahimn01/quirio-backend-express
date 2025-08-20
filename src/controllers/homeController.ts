import { Request, Response } from 'express';
import { Op, WhereOptions } from 'sequelize';
import { validate as uuidValidate } from 'uuid';
import { Home } from '../models/home.model';
import { User } from '../models/user.model';
import { Client } from '../models/client.model';
import homeSaveService from '../services/homeSaveService';
import logger from '../lib/logger';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
		role?: string;
		isAdmin?: boolean;
	};
}

interface HomeSearchQuery {
	minPrice?: string;
	maxPrice?: string;
	minBedrooms?: string;
	maxBedrooms?: string;
	minBathrooms?: string;
	maxBathrooms?: string;
	propertyType?: string;
	city?: string;
	state?: string;
	zipCode?: string;
	minSquareFootage?: string;
	maxSquareFootage?: string;
	minYearBuilt?: string;
	maxYearBuilt?: string;
	features?: string | string[];
	quickListFilters?: string | string[];
	hasHoa?: string;
	isActiveListing?: string;
	dataSource?: string;
	sortBy?: string;
	sortOrder?: 'ASC' | 'DESC';
	limit?: string;
	offset?: string;
	page?: string;
}

const homeController = {
	/**
	 * Search homes with comprehensive filtering
	 * GET /api/v1/homes/search
	 */
	async searchHomes(req: Request, res: Response): Promise<void> {
		try {
			const query = req.query as HomeSearchQuery;
			const requestId = req.headers['x-request-id'] as string || 'api-search';

			logger.info(`[${requestId}] Home search request:`, query);

			// Parse and validate query parameters
			const filters = {
				minPrice: query.minPrice ? parseFloat(query.minPrice) : undefined,
				maxPrice: query.maxPrice ? parseFloat(query.maxPrice) : undefined,
				minBedrooms: query.minBedrooms ? parseInt(query.minBedrooms) : undefined,
				maxBedrooms: query.maxBedrooms ? parseInt(query.maxBedrooms) : undefined,
				minBathrooms: query.minBathrooms ? parseFloat(query.minBathrooms) : undefined,
				maxBathrooms: query.maxBathrooms ? parseFloat(query.maxBathrooms) : undefined,
				propertyType: query.propertyType,
				city: query.city,
				state: query.state,
				zipCode: query.zipCode,
				minSquareFootage: query.minSquareFootage ? parseInt(query.minSquareFootage) : undefined,
				maxSquareFootage: query.maxSquareFootage ? parseInt(query.maxSquareFootage) : undefined,
				minYearBuilt: query.minYearBuilt ? parseInt(query.minYearBuilt) : undefined,
				maxYearBuilt: query.maxYearBuilt ? parseInt(query.maxYearBuilt) : undefined,
				features: Array.isArray(query.features) ? query.features : query.features ? [query.features] : undefined,
				quickListFilters: Array.isArray(query.quickListFilters) ? query.quickListFilters : query.quickListFilters ? [query.quickListFilters] : undefined,
				hasHoa: query.hasHoa ? query.hasHoa === 'true' : undefined,
				isActiveListing: query.isActiveListing ? query.isActiveListing === 'true' : undefined,
				dataSource: query.dataSource,
				sortBy: query.sortBy || 'lastUpdated',
				sortOrder: (query.sortOrder as 'ASC' | 'DESC') || 'DESC',
				limit: Math.min(parseInt(query.limit || '50'), 100), // Cap at 100
				offset: parseInt(query.offset || '0'),
			};

			// Handle page-based pagination
			if (query.page) {
				const page = Math.max(1, parseInt(query.page));
				filters.offset = (page - 1) * filters.limit;
			}

			const result = await homeSaveService.searchHomes(filters);

			res.json({
				success: true,
				data: {
					homes: result.homes,
					pagination: {
						...result.pagination,
						limit: filters.limit,
						offset: filters.offset,
					},
					totalCount: result.totalCount,
					filters: filters,
				},
			});

		} catch (error) {
			logger.error('Error searching homes:', error);
			res.status(500).json({
				success: false,
				error: 'An error occurred while searching homes',
				details: error instanceof Error ? error.message : 'Unknown error',
			});
		}
	},

	/**
	 * Get all homes (with basic filtering for backward compatibility)
	 * GET /api/v1/homes
	 */
	async getHomes(req: Request, res: Response): Promise<void> {
		try {
			const {
				minPrice,
				maxPrice,
				minBedrooms,
				minBathrooms,
				propertyType,
				city,
				state,
				limit = '50',
				offset = '0',
			} = req.query as HomeSearchQuery;

			const filters = {
				minPrice: minPrice ? parseFloat(minPrice) : undefined,
				maxPrice: maxPrice ? parseFloat(maxPrice) : undefined,
				minBedrooms: minBedrooms ? parseInt(minBedrooms) : undefined,
				minBathrooms: minBathrooms ? parseFloat(minBathrooms) : undefined,
				propertyType,
				city,
				state,
				limit: Math.min(parseInt(limit), 100),
				offset: parseInt(offset),
				sortBy: 'lastUpdated',
				sortOrder: 'DESC' as const,
			};

			const result = await homeSaveService.searchHomes(filters);

			res.json({
				homes: result.homes,
				pagination: result.pagination,
				totalCount: result.totalCount,
			});

		} catch (error) {
			logger.error('Error fetching homes:', error);
			res.status(500).json({
				error: 'An error occurred while fetching homes',
			});
		}
	},

	/**
	 * Get a specific home by ID
	 * GET /api/v1/homes/:homeId
	 */
	async getHome(req: Request, res: Response): Promise<void> {
		try {
			const homeId = req.params.homeId;
			logger.info(`[HomeController] Looking up home with ID: ${homeId}`);

			// Try both UUID (primary key) and apiId (API hash) lookups
			let home = null;
			
			if (uuidValidate(homeId)) {
				// First try: UUID primary key lookup
				logger.info(`[HomeController] Attempting UUID primary key lookup for: ${homeId}`);
				home = await Home.findByPk(homeId);
			} else if (/^[a-f0-9]{32}$/i.test(homeId)) {
				// Second try: API ID lookup (32-char hex string)
				logger.info(`[HomeController] Attempting apiId lookup for: ${homeId}`);
				home = await Home.findOne({
					where: { apiId: homeId }
				});
			} else {
				res.status(400).json({ error: 'Invalid home ID format. Must be UUID or 32-character hex string.' });
				return;
			}

			if (!home) {
				logger.warn(`[HomeController] Home not found for ID: ${homeId}`);
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			logger.info(`[HomeController] Home found successfully: ${home.id} (apiId: ${home.apiId})`);
			res.json({
				success: true,
				data: home,
			});

		} catch (error) {
			logger.error('Error fetching home:', error);
			if (
				error instanceof Error &&
				error.name === 'SequelizeDatabaseError' &&
				'parent' in error &&
				typeof error.parent === 'object' &&
				error.parent !== null &&
				'code' in error.parent &&
				typeof error.parent.code === 'string' &&
				error.parent.code === '22P02'
			) {
				res.status(400).json({ error: 'Invalid home ID format' });
				return;
			}
			res.status(500).json({
				error: 'An error occurred while fetching the home',
			});
		}
	},

	/**
	 * Search homes specifically for a client with compatibility scoring
	 * GET /api/v1/homes/client/:clientId/search
	 */
	async searchHomesForClient(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const clientId = req.params.clientId;
			const query = req.query as HomeSearchQuery;

			// Validate client access
			const client = await Client.findOne({
				where: { 
					id: clientId, 
					realtorId: req.user.userId 
				}
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found or access denied' });
				return;
			}

			// Parse additional filters from query
			const additionalFilters = {
				minPrice: query.minPrice ? parseFloat(query.minPrice) : undefined,
				maxPrice: query.maxPrice ? parseFloat(query.maxPrice) : undefined,
				minBedrooms: query.minBedrooms ? parseInt(query.minBedrooms) : undefined,
				maxBedrooms: query.maxBedrooms ? parseInt(query.maxBedrooms) : undefined,
				minBathrooms: query.minBathrooms ? parseFloat(query.minBathrooms) : undefined,
				propertyType: query.propertyType,
				city: query.city,
				state: query.state,
				zipCode: query.zipCode,
				features: Array.isArray(query.features) ? query.features : query.features ? [query.features] : undefined,
				quickListFilters: Array.isArray(query.quickListFilters) ? query.quickListFilters : query.quickListFilters ? [query.quickListFilters] : undefined,
				limit: Math.min(parseInt(query.limit || '50'), 100),
				sortBy: query.sortBy || 'compatibility',
				sortOrder: (query.sortOrder as 'ASC' | 'DESC') || 'DESC',
			};

			const result = await homeSaveService.searchHomesForClient(clientId, additionalFilters);

			res.json({
				success: true,
				data: {
					homes: result.homes,
					totalCount: result.totalCount,
					clientCompatibility: result.clientCompatibility,
					clientInfo: {
						id: client.id,
						fullName: client.fullName,
						budgetRange: client.getBudgetRange(),
						preferences: {
							propertyType: client.desiredPropertyType,
							bedrooms: client.desiredBedrooms,
							bathrooms: client.desiredBathrooms,
							locations: client.preferredLocations,
						}
					}
				},
			});

		} catch (error) {
			logger.error('Error searching homes for client:', error);
			res.status(500).json({
				error: 'An error occurred while searching homes for the client',
			});
		}
	},

	/**
	 * Get homes associated with a client (suggested + final pick)
	 * GET /api/v1/homes/client/:clientId
	 */
	async getClientHomes(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const clientId = req.params.clientId;

			// Validate client access
			const client = await Client.findOne({
				where: { 
					id: clientId, 
					realtorId: req.user.userId 
				}
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found or access denied' });
				return;
			}

			const result = await homeSaveService.getHomesForClient(clientId);

			res.json({
				success: true,
				data: {
					client: {
						id: client.id,
						fullName: client.fullName,
						budgetRange: client.getBudgetRange(),
					},
					suggestedHomes: result.suggestedHomes,
					finalPickedHome: result.finalPickedHome,
					counts: {
						suggested: result.suggestedHomes.length,
						finalPicked: result.finalPickedHome ? 1 : 0,
					}
				},
			});

		} catch (error) {
			logger.error('Error fetching client homes:', error);
			res.status(500).json({
				error: 'An error occurred while fetching client homes',
			});
		}
	},

	/**
	 * Associate a home with a client (suggest or final pick)
	 * POST /api/v1/homes/:homeId/associate
	 */
	async associateHomeWithClient(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const homeId = req.params.homeId;
			const { clientId, associationType } = req.body;

			if (!uuidValidate(homeId) || !uuidValidate(clientId)) {
				res.status(400).json({ error: 'Invalid ID format' });
				return;
			}

			if (!['suggested', 'final_pick'].includes(associationType)) {
				res.status(400).json({ error: 'Invalid association type. Must be "suggested" or "final_pick"' });
				return;
			}

			// Validate client access
			const client = await Client.findOne({
				where: { 
					id: clientId, 
					realtorId: req.user.userId 
				}
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found or access denied' });
				return;
			}

			const result = await homeSaveService.associateHomeWithClient(
				homeId,
				clientId,
				associationType,
				req.user.userId
			);

			if (result.success) {
				res.json({
					success: true,
					message: `Home successfully ${associationType === 'suggested' ? 'suggested to' : 'selected as final pick for'} client`,
					data: result,
				});
			} else {
				res.status(400).json({
					success: false,
					error: result.error || 'Failed to associate home with client',
				});
			}

		} catch (error) {
			logger.error('Error associating home with client:', error);
			res.status(500).json({
				error: 'An error occurred while associating home with client',
			});
		}
	},

	/**
	 * Bulk associate multiple homes with a client
	 * POST /api/v1/homes/bulk-associate
	 */
	async bulkAssociateHomes(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { homeIds, clientId } = req.body;

			if (!Array.isArray(homeIds) || homeIds.length === 0) {
				res.status(400).json({ error: 'homeIds must be a non-empty array' });
				return;
			}

			if (!uuidValidate(clientId)) {
				res.status(400).json({ error: 'Invalid client ID format' });
				return;
			}

			// Validate all home IDs
			for (const homeId of homeIds) {
				if (!uuidValidate(homeId)) {
					res.status(400).json({ error: `Invalid home ID format: ${homeId}` });
					return;
				}
			}

			// Validate client access
			const client = await Client.findOne({
				where: { 
					id: clientId, 
					realtorId: req.user.userId 
				}
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found or access denied' });
				return;
			}

			const results = await homeSaveService.bulkAssociateHomesWithClient(
				homeIds,
				clientId,
				req.user.userId
			);

			const successful = results.filter(r => r.success);
			const failed = results.filter(r => !r.success);

			res.json({
				success: true,
				message: `Bulk association completed. ${successful.length} successful, ${failed.length} failed.`,
				data: {
					successful: successful.length,
					failed: failed.length,
					results,
				},
			});

		} catch (error) {
			logger.error('Error bulk associating homes:', error);
			res.status(500).json({
				error: 'An error occurred while bulk associating homes',
			});
		}
	},

	/**
	 * Remove a suggested home from a client
	 * DELETE /api/v1/homes/:homeId/client/:clientId/suggested
	 */
	async removeSuggestedHome(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { homeId, clientId } = req.params;

			if (!uuidValidate(homeId) || !uuidValidate(clientId)) {
				res.status(400).json({ error: 'Invalid ID format' });
				return;
			}

			// Validate client access
			const client = await Client.findOne({
				where: { 
					id: clientId, 
					realtorId: req.user.userId 
				}
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found or access denied' });
				return;
			}

			const success = await homeSaveService.removeSuggestedHome(homeId, clientId);

			if (success) {
				res.json({
					success: true,
					message: 'Suggested home removed successfully',
				});
			} else {
				res.status(404).json({
					success: false,
					error: 'Suggested home association not found',
				});
			}

		} catch (error) {
			logger.error('Error removing suggested home:', error);
			res.status(500).json({
				error: 'An error occurred while removing suggested home',
			});
		}
	},

	/**
	 * Get home statistics and insights
	 * GET /api/v1/homes/statistics
	 */
	async getHomeStatistics(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			// Only allow authenticated users to view statistics
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const stats = await homeSaveService.getHomeStatistics();

			res.json({
				success: true,
				data: stats,
				generatedAt: new Date().toISOString(),
			});

		} catch (error) {
			logger.error('Error fetching home statistics:', error);
			res.status(500).json({
				error: 'An error occurred while fetching home statistics',
			});
		}
	},

	/**
	 * Find potential buyers for a specific home
	 * GET /api/v1/homes/:homeId/potential-buyers
	 */
	async findPotentialBuyers(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const homeId = req.params.homeId;

			if (!uuidValidate(homeId)) {
				res.status(400).json({ error: 'Invalid home ID format' });
				return;
			}

			const home = await Home.findByPk(homeId);
			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			// Find potential buyers (limit to realtor's clients for privacy)
			const potentialBuyers = await Client.findPotentialBuyers(homeId, req.user.userId);

			// Add compatibility scores
			const buyersWithScores = potentialBuyers.map(client => ({
				...client.toJSON(),
				compatibilityScore: client.getCompatibilityScore(home),
				matchReasons: client.matchesHomeCriteria(home) ? ['Meets basic criteria'] : ['Does not meet basic criteria'],
			}));

			res.json({
				success: true,
				data: {
					home: {
						id: home.id,
						address: home.formattedAddress,
						price: home.price,
						bedrooms: home.bedrooms,
						bathrooms: home.bathrooms,
						propertyType: home.propertyType,
					},
					potentialBuyers: buyersWithScores,
					totalCount: buyersWithScores.length,
				},
			});

		} catch (error) {
			logger.error('Error finding potential buyers:', error);
			res.status(500).json({
				error: 'An error occurred while finding potential buyers',
			});
		}
	},

	/**
	 * Get multiple homes by IDs (supports both UUIDs and apiIds)
	 * POST /api/v1/homes/batch
	 */
	async getHomesByIds(req: Request, res: Response): Promise<void> {
		try {
			const { homeIds } = req.body;
			logger.info(`[HomeController] Batch request for ${homeIds?.length} homes:`, homeIds);

			if (!Array.isArray(homeIds) || homeIds.length === 0) {
				res.status(400).json({ error: 'homeIds must be a non-empty array' });
				return;
			}

			if (homeIds.length > 100) {
				res.status(400).json({ error: 'Maximum 100 homes can be requested at once' });
				return;
			}

			// Separate UUIDs from apiIds
			const uuidIds: string[] = [];
			const apiIds: string[] = [];
			const invalidIds: string[] = [];

			for (const homeId of homeIds) {
				if (uuidValidate(homeId)) {
					uuidIds.push(homeId);
				} else if (/^[a-f0-9]{32}$/i.test(homeId)) {
					apiIds.push(homeId);
				} else {
					invalidIds.push(homeId);
				}
			}

			if (invalidIds.length > 0) {
				res.status(400).json({ 
					error: `Invalid home ID formats: ${invalidIds.join(', ')}. Must be UUIDs or 32-character hex strings.` 
				});
				return;
			}

			logger.info(`[HomeController] Batch lookup: ${uuidIds.length} UUIDs, ${apiIds.length} apiIds`);

			// Fetch homes by both methods
			const homesByUuid = uuidIds.length > 0 ? await Home.findAll({
				where: { id: uuidIds }
			}) : [];

			const homesByApiId = apiIds.length > 0 ? await Home.findAll({
				where: { apiId: apiIds }
			}) : [];

			const allHomes = [...homesByUuid, ...homesByApiId];

			logger.info(`[HomeController] Batch result: Found ${allHomes.length}/${homeIds.length} homes`);

			res.json({
				success: true,
				data: {
					homes: allHomes,
					requestedCount: homeIds.length,
					foundCount: allHomes.length,
					breakdown: {
						foundByUuid: homesByUuid.length,
						foundByApiId: homesByApiId.length,
					}
				},
			});

		} catch (error) {
			logger.error('Error fetching homes by IDs:', error);
			res.status(500).json({
				error: 'An error occurred while fetching homes',
			});
		}
	},

	// REMOVED: createHome, updateHome, deleteHome methods since homes come from API calls
	// REMOVED: uploadHomeImages since that's not part of the new flow
	// REMOVED: getHomeMarketAnalysis - this can be handled by AI tools instead

	/**
	 * Health check endpoint for homes service
	 * GET /api/v1/homes/health
	 */
	async healthCheck(req: Request, res: Response): Promise<void> {
		try {
			const stats = await homeSaveService.getHomeStatistics();
			
			res.json({
				success: true,
				status: 'healthy',
				timestamp: new Date().toISOString(),
				data: {
					totalHomes: stats.totalHomes,
					activeListings: stats.activeListings,
					recentlyAdded: stats.recentlyAdded,
					dataSourceDistribution: stats.homesBySource,
				},
			});

		} catch (error) {
			logger.error('Error in homes health check:', error);
			res.status(503).json({
				success: false,
				status: 'unhealthy',
				error: 'Service unavailable',
			});
		}
	},
};

export default homeController;