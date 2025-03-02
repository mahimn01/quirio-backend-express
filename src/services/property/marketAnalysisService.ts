// services/property/marketAnalysisService.ts
import logger from '../../lib/logger';
import propertySearchService from './propertySearchService';
import { extractLocationFromText } from './utils';
import { Location, MarketStatistics, SearchCriteria } from './types';

/**
 * Service for market analysis and statistics
 */
class MarketAnalysisService {
	/**
	 * Get market statistics for a location
	 * @param location Location to get statistics for
	 * @returns Market statistics or null if unavailable
	 */
	async getMarketStatistics(
		location: Location,
	): Promise<MarketStatistics | null> {
		if (!propertySearchService) {
			logger.warn('Property search service not available');
			return null;
		}

		const baseCriteria: SearchCriteria = {
			query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
			address: {
				city: { inList: [location.city] },
				state: { equals: location.state },
			},
		};

		// Add zip to address if available
		if (location.zip) {
			// Safely assign with type assertion
			(baseCriteria.address as any).zip = { inList: location.zip };
		}

		try {
			const [activeListings, recentlySold, recentSales] =
				await Promise.all([
					propertySearchService.getQuicklistCounts({
						...baseCriteria,
						quickList: 'active-listing',
					}),
					propertySearchService.getQuicklistCounts({
						...baseCriteria,
						quickList: 'recently-sold',
					}),
					propertySearchService.getRecentlySoldProperties(
						location,
						6,
						{
							take: 25,
							sort: {
								sortOrder: 'desc',
								field: 'sale.lastSaleDate',
							},
						},
					),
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
		} catch (error) {
			logger.error(`Error getting market statistics: ${error}`);
			return null;
		}
	}

	/**
	 * Get market statistics based on a text query
	 * @param query Text query that might contain location information
	 * @returns Market statistics or null if location couldn't be extracted or stats unavailable
	 */
	async getMarketStatisticsByQuery(
		query: string,
	): Promise<MarketStatistics | null> {
		const extractedLocation = extractLocationFromText(query);

		if (!extractedLocation) {
			logger.warn(`Could not extract location from query: ${query}`);
			return null;
		}

		return this.getMarketStatistics(extractedLocation);
	}

	/**
	 * Get price trends for a location
	 * @param location Location to get trends for
	 * @param months Number of months to analyze
	 * @returns Price trend data
	 */
	async getPriceTrends(
		location: Location,
		months = 24,
	): Promise<{ month: string; medianPrice: number; count: number }[]> {
		// Calculate start date
		const endDate = new Date();
		const startDate = new Date();
		startDate.setMonth(endDate.getMonth() - months);

		// Create monthly buckets for the analysis period
		const monthlyData: Record<string, { prices: number[]; count: number }> =
			{};

		for (let i = 0; i < months; i++) {
			const date = new Date(startDate);
			date.setMonth(date.getMonth() + i);
			const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
			monthlyData[monthKey] = { prices: [], count: 0 };
		}

		try {
			// Get recent sales in larger batches
			const recentSales =
				await propertySearchService.getRecentlySoldProperties(
					location,
					months,
					{ take: 200 },
				);

			// Process sales data into monthly buckets
			for (const property of recentSales) {
				if (
					property.sale?.lastSale?.saleDate &&
					property.sale.lastSale.salePrice
				) {
					const saleDate = new Date(property.sale.lastSale.saleDate);
					const monthKey = `${saleDate.getFullYear()}-${String(saleDate.getMonth() + 1).padStart(2, '0')}`;

					if (monthlyData[monthKey]) {
						monthlyData[monthKey].prices.push(
							property.sale.lastSale.salePrice,
						);
						monthlyData[monthKey].count++;
					}
				}
			}

			// Calculate median prices for each month
			const trends = Object.entries(monthlyData).map(([month, data]) => {
				let medianPrice = 0;

				if (data.prices.length > 0) {
					const sortedPrices = [...data.prices].sort((a, b) => a - b);
					const midIndex = Math.floor(sortedPrices.length / 2);

					medianPrice =
						sortedPrices.length % 2 === 0
							? (sortedPrices[midIndex - 1] +
									sortedPrices[midIndex]) /
								2
							: sortedPrices[midIndex];
				}

				return {
					month,
					medianPrice,
					count: data.count,
				};
			});

			// Sort by month
			return trends.sort((a, b) => a.month.localeCompare(b.month));
		} catch (error) {
			logger.error(`Error getting price trends: ${error}`);
			return [];
		}
	}

	/**
	 * Get inventory trends for a location
	 * @param location Location to get trends for
	 * @param months Number of months to analyze
	 * @returns Inventory trend data
	 */
	async getInventoryTrends(
		location: Location,
		propertyType?: string,
	): Promise<{
		active: number;
		pending: number;
		recentlySold: number;
		monthsOfInventory: number | null;
		averageDaysOnMarket: number | null;
	}> {
		try {
			// Base search criteria with proper typing
			const baseCriteria: SearchCriteria = {
				query: `${location.city}, ${location.state}${location.zip ? ' ' + location.zip : ''}`,
				address: {
					city: { inList: [location.city] },
					state: { equals: location.state },
				},
			};

			if (location.zip) {
				// Safely assign with type assertion
				(baseCriteria.address as any).zip = { inList: location.zip };
			}

			// Add property type filter if specified
			if (propertyType) {
				// Safely add general property with type assertion
				(baseCriteria as any).general = {
					propertyTypeDetail: { inList: [propertyType] },
				};
			}

			// Get counts for different statuses
			const [active, pending, recentlySold] = await Promise.all([
                propertySearchService.getQuicklistCounts({
                    ...baseCriteria,
                    quickList: 'active-listing',
                }),
                propertySearchService.getQuicklistCounts({
                    ...baseCriteria,
                    quickList: 'pending',
                }),
                propertySearchService.getQuicklistCounts({
                    ...baseCriteria,
                    quickList: 'recently-sold',
                }),
            ]);

			// Calculate months of inventory
            const activeCount = active.length > 0 ? active[0].count : 0;
            const soldCount = recentlySold.length > 0 ? recentlySold[0].count : 0;

			// Get recent listings to calculate average days on market
			const recentListings =
				await propertySearchService.getActiveListings(
					location,
					undefined,
					{ take: 50 },
				);

			let totalDaysOnMarket = 0;
			let listingsWithDates = 0;

			for (const listing of recentListings) {
				if (listing.mls?.listingDate) {
					const listingDate = new Date(listing.mls.listingDate);
					const today = new Date();
					const daysOnMarket = Math.floor(
						(today.getTime() - listingDate.getTime()) /
							(1000 * 60 * 60 * 24),
					);

					if (daysOnMarket >= 0) {
						totalDaysOnMarket += daysOnMarket;
						listingsWithDates++;
					}
				}
			}

			const averageDaysOnMarket =
				listingsWithDates > 0
					? Math.round(totalDaysOnMarket / listingsWithDates)
					: null;

			// Calculate months of inventory (active listings / monthly sales rate)
			// Assume sold count is for last 6 months, so divide by 6 to get monthly rate
			const monthlyRate = soldCount / 6;
			const monthsOfInventory =
				monthlyRate > 0
					? +(activeCount / monthlyRate).toFixed(1)
					: null;

			return {
				active: activeCount,
				pending: pending.length > 0 ? pending[0].count : 0,
				recentlySold: soldCount,
				monthsOfInventory,
				averageDaysOnMarket,
			};
		} catch (error) {
			logger.error(`Error getting inventory trends: ${error}`);
			return {
				active: 0,
				pending: 0,
				recentlySold: 0,
				monthsOfInventory: null,
				averageDaysOnMarket: null,
			};
		}
	}
}

export default new MarketAnalysisService();
