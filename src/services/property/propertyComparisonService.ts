// services/property/propertyComparisonService.ts
import logger from '../../lib/logger';
import { House } from '../ai/types';
import propertySearchService from './propertySearchService';
import propertyLookupService from './propertyLookupService';
import { PropertyDetail, SearchOptions } from './types';

/**
 * Service for comparing properties and finding comparable listings
 */
class PropertyComparisonService {
	/**
	 * Get comparable properties for a given property
	 * @param property House or PropertyDetail to find comparable properties for
	 * @param options Optional search options
	 * @returns Array of comparable properties
	 */
	async getComparableProperties(
		property: House | PropertyDetail,
		options: Partial<SearchOptions> = {}
	): Promise<PropertyDetail[]> {
		if (!propertySearchService) {
			logger.warn('Property search service not available');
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
				'Missing required address information for comparable properties search'
			);
			return [];
		}

		const searchCriteria = {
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

		return propertySearchService.searchProperties(searchCriteria, compOptions);
	}

	/**
	 * Get comparable properties by address
	 * @param street Street address
	 * @param city City name
	 * @param state State code
	 * @param zip ZIP code
	 * @param options Optional search options
	 * @returns Array of comparable properties
	 */
	async getComparablePropertiesByAddress(
		street: string,
		city: string,
		state: string,
		zip: string,
		options: Partial<SearchOptions> = {}
	): Promise<PropertyDetail[]> {
		// First, try to look up the reference property
		const property = await propertyLookupService.lookupPropertyByAddress(
			street,
			city,
			state,
			zip
		);

		if (!property) {
			logger.warn(`No property found at ${street}, ${city}, ${state} ${zip}`);
			
			// Fall back to a basic search in the area
			const searchCriteria = {
				query: `${city}, ${state}${zip ? ' ' + zip : ''}`,
				quickList: 'active-listing',
				address: { city: { inList: [city] }, state: { equals: state } },
				mls: { status: { inList: ['Active'] } },
			};
			
			return propertySearchService.searchProperties(searchCriteria, {
				skip: 0,
				take: 10,
				...options
			});
		}

		return this.getComparableProperties(property, options);
	}

	/**
	 * Compare multiple properties against a reference property
	 * @param referenceProperty Property to use as a reference
	 * @param propertiesToCompare Properties to compare against the reference
	 * @returns Comparison results with scores
	 */
	compareProperties(
		referenceProperty: House | PropertyDetail,
		propertiesToCompare: PropertyDetail[]
	): Array<{ property: PropertyDetail; similarityScore: number; differences: Record<string, any> }> {
		const results = [];

		for (const property of propertiesToCompare) {
			// Calculate similarity score (simple implementation)
			let similarityScore = 0;
			const differences: Record<string, any> = {};
			
			// Compare bedrooms
			const refBedrooms = 'bedrooms' in referenceProperty 
				? referenceProperty.bedrooms 
				: referenceProperty.building?.bedrooms;
				
			const propBedrooms = property.building?.bedrooms;
			
			if (refBedrooms && propBedrooms) {
				const bedroomDiff = Math.abs(refBedrooms - propBedrooms);
				similarityScore += bedroomDiff === 0 ? 0.2 : (bedroomDiff === 1 ? 0.1 : 0);
				if (bedroomDiff !== 0) {
					differences.bedrooms = { reference: refBedrooms, comparison: propBedrooms };
				}
			}
			
			// Compare bathrooms
			const refBathrooms = 'bathrooms' in referenceProperty 
				? referenceProperty.bathrooms 
				: referenceProperty.building?.bathroomCount;
				
			const propBathrooms = property.building?.bathroomCount;
			
			if (refBathrooms && propBathrooms) {
				const bathroomDiff = Math.abs(refBathrooms - propBathrooms);
				similarityScore += bathroomDiff === 0 ? 0.2 : (bathroomDiff <= 1 ? 0.1 : 0);
				if (bathroomDiff !== 0) {
					differences.bathrooms = { reference: refBathrooms, comparison: propBathrooms };
				}
			}
			
			// Compare square footage
			const refArea = 'squareFootage' in referenceProperty 
				? referenceProperty.squareFootage 
				: referenceProperty.building?.livingAreaSquareFeet;
				
			const propArea = property.building?.livingAreaSquareFeet;
			
			if (refArea && propArea) {
				const areaDiffPercent = Math.abs(refArea - propArea) / refArea;
				similarityScore += areaDiffPercent < 0.1 ? 0.3 : (areaDiffPercent < 0.2 ? 0.15 : 0);
				if (areaDiffPercent > 0.05) {
					differences.squareFootage = { reference: refArea, comparison: propArea };
				}
			}
			
			// Compare year built
			const refYear = 'yearBuilt' in referenceProperty 
				? referenceProperty.yearBuilt 
				: referenceProperty.building?.yearBuilt;
				
			const propYear = property.building?.yearBuilt;
			
			if (refYear && propYear) {
				const yearDiff = Math.abs(refYear - propYear);
				similarityScore += yearDiff < 5 ? 0.2 : (yearDiff < 10 ? 0.1 : 0);
				if (yearDiff > 3) {
					differences.yearBuilt = { reference: refYear, comparison: propYear };
				}
			}
			
			// Compare property type if available
			const refType = 'propertyType' in referenceProperty 
				? referenceProperty.propertyType 
				: referenceProperty.general?.propertyTypeDetail;
				
			const propType = property.general?.propertyTypeDetail;
			
			if (refType && propType) {
				const typeMatch = refType.toLowerCase() === propType.toLowerCase();
				similarityScore += typeMatch ? 0.1 : 0;
				if (!typeMatch) {
					differences.propertyType = { reference: refType, comparison: propType };
				}
			}
			
			results.push({
				property,
				similarityScore,
				differences
			});
		}
		
		// Sort by similarity score (highest first)
		return results.sort((a, b) => b.similarityScore - a.similarityScore);
	}
}

export default new PropertyComparisonService();