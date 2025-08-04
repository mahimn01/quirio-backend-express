// services/property/propertyApiService.ts
import axios, { AxiosInstance, AxiosRequestConfig } from 'axios';
import logger from '../../lib/logger';
import { CONFIG } from '../../config';
import { handleApiError } from './utils';
import { circuitBreakerManager, CIRCUIT_BREAKER_CONFIGS } from '../circuitBreaker';
import { createSecureHTTPSAgent } from '../../config/ssl';

/**
 * Core service for handling property data API requests
 */
export class PropertyApiService {
	private apiClient: AxiosInstance;
	private isConfigured: boolean;
	private circuitBreaker;

	constructor() {
		const apiBaseUrl = process.env.PROPERTY_API_BASE_URL;
		const apiToken = process.env.PROPERTY_API_TOKEN;
		
		this.isConfigured = !!apiBaseUrl && !!apiToken;
		this.circuitBreaker = circuitBreakerManager.getBreaker('PROPERTY_API', CIRCUIT_BREAKER_CONFIGS.PROPERTY_API);
		
		const httpsAgent = createSecureHTTPSAgent('PROPERTY_API');
		
		this.apiClient = axios.create({
			baseURL: apiBaseUrl,
			httpsAgent: httpsAgent,
			timeout: 30000,
			headers: {
				Authorization: `Bearer ${apiToken}`,
				'Content-Type': 'application/json',
			},
		});

		// Add request interceptor for logging
		this.apiClient.interceptors.request.use((config) => {
			logger.debug(`API Request: ${config.method?.toUpperCase()} ${config.url}`);
			return config;
		});

		// Add response interceptor for logging
		this.apiClient.interceptors.response.use(
			(response) => {
				logger.debug(`API Response: ${response.status} ${response.config.url}`);
				return response;
			},
			(error) => {
				handleApiError(error, `API Error: ${error.config?.url || 'unknown endpoint'}`);
				return Promise.reject(error);
			}
		);
	}

	/**
	 * Check if the API is configured properly
	 */
	public checkConfiguration(): boolean {
		return this.isConfigured;
	}

	/**
	 * Make a request to the property API
	 * @param method The HTTP method
	 * @param endpoint The API endpoint
	 * @param data Optional request data
	 * @param config Optional Axios config
	 * @returns Promise with response data
	 */
	public async request<T = any>(
		method: 'get' | 'post' | 'put' | 'delete',
		endpoint: string,
		data?: any,
		config?: AxiosRequestConfig
	): Promise<T> {
		if (!this.isConfigured) {
			logger.warn('Property API not configured properly');
			throw new Error('Property API not configured');
		}

		try {
			return await this.circuitBreaker.execute(async () => {
				const response = await this.apiClient.request<T>({
					method,
					url: endpoint,
					data,
					...config,
				});

				return response.data;
			});
		} catch (error) {
			// Handle circuit breaker open state
			const errorMessage = error instanceof Error ? error.message : String(error);
			if (errorMessage?.includes('Circuit breaker') && errorMessage?.includes('OPEN')) {
				logger.warn('Property API service unavailable due to circuit breaker');
				throw new Error('Property API service is temporarily unavailable. Please try again later.');
			}
			
			handleApiError(error, `Error in ${method.toUpperCase()} request to ${endpoint}`);
			throw error;
		}
	}

	/**
	 * Make a POST request to the property API
	 * @param endpoint The API endpoint
	 * @param data Request data
	 * @returns Promise with response data
	 */
	public async post<T = any>(endpoint: string, data: any): Promise<T> {
		return this.request<T>('post', endpoint, data);
	}

	/**
	 * Make a GET request to the property API
	 * @param endpoint The API endpoint
	 * @param config Optional Axios config
	 * @returns Promise with response data
	 */
	public async get<T = any>(endpoint: string, config?: AxiosRequestConfig): Promise<T> {
		return this.request<T>('get', endpoint, undefined, config);
	}
}

const propertyApiService = new PropertyApiService();
export default propertyApiService;