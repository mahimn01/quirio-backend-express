// services/property/propertyLookupService.ts
import logger from '../../lib/logger';
import propertyApiService from './propertyApiService';
import { createRequestId, parseAddressString } from './utils';
import {
	PropertyDetail,
	LookupOptions,
	LookupRequest,
	BatchDataApiResponse
} from './types';

/**
 * Service for property lookup operations
 */
class PropertyLookupService {
	/**
	 * Look up a property by address
	 * @param street Street address
	 * @param city City name
	 * @param state State code (e.g., 'TX')
	 * @param zip ZIP code
	 * @param options Optional lookup options
	 * @returns Property details or null if not found
	 */
	async lookupPropertyByAddress(
		street: string,
		city: string,
		state: string,
		zip: string,
		options: Partial<LookupOptions> = {}
	): Promise<PropertyDetail | null> {
		if (!propertyApiService.checkConfiguration()) {
			logger.warn('Property API not configured for lookupPropertyByAddress');
			return null;
		}

		const requestData: LookupRequest = {
			requests: [
				{
					address: { street, city, state, zip },
					requestId: createRequestId(),
				},
			],
			options: { images: true, ...options },
		};

		try {
			const response = await propertyApiService.post<BatchDataApiResponse>(
				'/property/lookup/all-attributes',
				requestData
			);

			if (
				response.status.code !== 200 ||
				!response.results?.properties?.length
			) {
				logger.warn(
					`No property data found for address: ${street}, ${city}, ${state} ${zip}`
				);
				return null;
			}

			logger.info(
				`Property data found for address: ${street}, ${city}, ${state} ${zip}`,
				response.results
			);

			return response.results.properties[0];
		} catch (error) {
			logger.error(`Error looking up property data: ${error}`);
			return null;
		}
	}

	/**
	 * Look up a property by address string
	 * @param addressString Full address as a string
	 * @param options Optional lookup options
	 * @returns Property details or null if not found or address couldn't be parsed
	 */
	async lookupPropertyByAddressString(
		addressString: string,
		options: Partial<LookupOptions> = {}
	): Promise<PropertyDetail | null> {
		const parsedAddress = parseAddressString(addressString);
		
		if (!parsedAddress) {
			logger.warn(`Could not parse address string: ${addressString}`);
			return null;
		}

		return this.lookupPropertyByAddress(
			parsedAddress.street,
			parsedAddress.city,
			parsedAddress.state,
			parsedAddress.zip,
			options
		);
	}

	/**
	 * Look up multiple properties by addresses
	 * @param addresses Array of address objects
	 * @param options Optional lookup options
	 * @returns Array of property details
	 */
	async batchLookupProperties(
		addresses: Array<{
			street: string;
			city: string;
			state: string;
			zip?: string;
		}>,
		options: Partial<LookupOptions> = {}
	): Promise<PropertyDetail[]> {
		if (!propertyApiService.checkConfiguration()) {
			logger.warn('Property API not configured for batchLookupProperties');
			return [];
		}

		if (!addresses.length) {
			return [];
		}

		const requestData: LookupRequest = {
			requests: addresses.map(addr => ({
				address: {
					street: addr.street,
					city: addr.city,
					state: addr.state,
					zip: addr.zip || ''
				},
				requestId: createRequestId()
			})),
			options: { images: true, ...options }
		};

		try {
			const response = await propertyApiService.post<BatchDataApiResponse>(
				'/property/lookup/all-attributes',
				requestData
			);

			if (
				response.status.code !== 200 ||
				!response.results?.properties?.length
			) {
				logger.warn('No properties found in batch lookup');
				return [];
			}

			return response.results.properties;
		} catch (error) {
			logger.error(`Error in batch property lookup: ${error}`);
			return [];
		}
	}
}

export default new PropertyLookupService();