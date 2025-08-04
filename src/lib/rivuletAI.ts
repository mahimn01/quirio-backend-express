import axios from 'axios';
import environment from '../config/environment';
import { circuitBreakerManager, CIRCUIT_BREAKER_CONFIGS } from '../services/circuitBreaker';
import { createSecureHTTPSAgent } from '../config/ssl';
import logger from './logger';

type AIResponse = Record<string, unknown>;

interface PropertyAnalysis {
	estimatedValue: number;
	marketTrend: 'Upward' | 'Downward';
	recommendedActions: string[];
}

interface MarketReport {
	averagePrice: number;
	inventory: number;
	daysOnMarket: number;
}

class RivuletAIService {
	private apiKey: string;
	private baseURL: string;
	private circuitBreaker;
	private httpsAgent;

	constructor() {
		this.apiKey = environment.RIVULET_AI_API_KEY;
		this.baseURL = 'https://api.rivulet.ai'; // Replace with actual API URL
		this.circuitBreaker = circuitBreakerManager.getBreaker('RIVULET_AI', CIRCUIT_BREAKER_CONFIGS.RIVULET_AI);
		this.httpsAgent = createSecureHTTPSAgent('RIVULET_AI');
	}

	async generateResponse(
		prompt: string,
		context: Record<string, unknown>,
	): Promise<AIResponse> {
		try {
			return await this.circuitBreaker.execute(async () => {
				const response = await axios.post(
					`${this.baseURL}/generate`,
					{
						prompt,
						context,
					},
					{
						headers: {
							Authorization: `Bearer ${this.apiKey}`,
						},
						httpsAgent: this.httpsAgent,
						timeout: 60000
					},
				);

				return response.data;
			});
		} catch (error) {
			logger.error('Error calling Rivulet AI:', error);
			
			// Provide fallback response when circuit is open
			const errorMessage = error instanceof Error ? error.message : String(error);
			if (errorMessage?.includes('Circuit breaker') && errorMessage?.includes('OPEN')) {
				logger.warn('Rivulet AI service unavailable, providing fallback response');
				return {
					error: 'AI service temporarily unavailable',
					fallback: true,
					message: 'The AI service is currently experiencing issues. Please try again later.'
				};
			}
			
			throw new Error('Failed to generate AI response');
		}
	}

	// add propertyData param in the future
	async analyzeProperty(): Promise<PropertyAnalysis> {
		// Mock implementation
		return {
			estimatedValue: Math.floor(Math.random() * 1000000),
			marketTrend: Math.random() > 0.5 ? 'Upward' : 'Downward',
			recommendedActions: ['Renovate kitchen', 'Improve curb appeal'],
		};
	}

	// add location of the house param in the future
	async generateMarketReport(): Promise<MarketReport> {
		// Mock implementation
		return {
			averagePrice: Math.floor(Math.random() * 500000),
			inventory: Math.floor(Math.random() * 1000),
			daysOnMarket: Math.floor(Math.random() * 60),
		};
	}
}

export default new RivuletAIService();
