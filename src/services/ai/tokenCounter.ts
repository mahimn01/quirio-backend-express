/**
 * @file Claude API Token Counter Service
 * Implements accurate token counting using Claude's official API
 * Replaces estimated token counting with real measurements
 */

import axios from 'axios';
import logger from '../../lib/logger';
import type { PropertyDetail } from '../property/types';

interface ClaudeTokenCountRequest {
	model: string;
	messages: Array<{
		role: 'user' | 'assistant';
		content: string;
	}>;
}

interface ClaudeTokenCountResponse {
	input_tokens: number;
}

/**
 * Token Counter Service using Claude's official API
 */
export class TokenCounterService {
	private static instance: TokenCounterService;
	private readonly apiKey: string;
	private readonly apiUrl = 'https://api.anthropic.com/v1/messages/count_tokens';
	private readonly defaultModel = 'claude-3-5-sonnet-20241022';

	constructor() {
		this.apiKey = process.env.ANTHROPIC_API_KEY || '';
		if (!this.apiKey) {
			logger.warn('[TokenCounter] ANTHROPIC_API_KEY not found - token counting will be disabled');
		}
	}

	public static getInstance(): TokenCounterService {
		if (!TokenCounterService.instance) {
			TokenCounterService.instance = new TokenCounterService();
		}
		return TokenCounterService.instance;
	}

	/**
	 * Count tokens for property data using Claude's API
	 */
	public async countPropertyTokens(
		properties: PropertyDetail[],
		model?: string
	): Promise<{
		totalTokens: number;
		averageTokensPerProperty: number;
		success: boolean;
		error?: string;
	}> {
		if (!this.apiKey) {
			logger.warn('[TokenCounter] API key not available - returning estimated count');
			return {
				totalTokens: properties.length * 100, // Fallback estimate
				averageTokensPerProperty: 100,
				success: false,
				error: 'API key not configured'
			};
		}

		try {
			// Convert properties to JSON string for token counting
			const propertiesJson = JSON.stringify(properties, null, 2);
			
			const request: ClaudeTokenCountRequest = {
				model: model || this.defaultModel,
				messages: [
					{
						role: 'user',
						content: `Property data for analysis:\n\n${propertiesJson}`
					}
				]
			};

			logger.debug(`[TokenCounter] Counting tokens for ${properties.length} properties`);

			const response = await axios.post<ClaudeTokenCountResponse>(
				this.apiUrl,
				request,
				{
					headers: {
						'Content-Type': 'application/json',
						'x-api-key': this.apiKey,
						'anthropic-version': '2023-06-01'
					},
					timeout: 10000 // 10 second timeout
				}
			);

			const totalTokens = response.data.input_tokens;
			const averageTokensPerProperty = Math.round(totalTokens / properties.length);

			logger.info(`[TokenCounter] Actual token count: ${totalTokens} total, ${averageTokensPerProperty} per property`);

			return {
				totalTokens,
				averageTokensPerProperty,
				success: true
			};

		} catch (error) {
			logger.error('[TokenCounter] Error counting tokens with Claude API:', error);
			
			// Fallback to estimated count
			const fallbackTokens = properties.length * 100;
			return {
				totalTokens: fallbackTokens,
				averageTokensPerProperty: 100,
				success: false,
				error: error instanceof Error ? error.message : 'Unknown error'
			};
		}
	}

	/**
	 * Count tokens for filtered properties and compare with original
	 */
	public async compareFilteringTokens(
		originalProperties: PropertyDetail[],
		filteredProperties: Partial<PropertyDetail>[],
		intensityLevel: number,
		model?: string
	): Promise<{
		original: { totalTokens: number; averageTokensPerProperty: number; };
		filtered: { totalTokens: number; averageTokensPerProperty: number; };
		savings: { tokens: number; percentage: number; };
		intensityLevel: number;
		success: boolean;
		error?: string;
	}> {
		try {
			// Count tokens for both original and filtered data
			const [originalResult, filteredResult] = await Promise.all([
				this.countPropertyTokens(originalProperties, model),
				this.countPropertyTokens(filteredProperties as PropertyDetail[], model)
			]);

			const tokenSavings = originalResult.totalTokens - filteredResult.totalTokens;
			const savingsPercentage = originalResult.totalTokens > 0 
				? Math.round((tokenSavings / originalResult.totalTokens) * 100)
				: 0;

			logger.info(`[TokenCounter] Filtering Level ${intensityLevel} saves ${tokenSavings} tokens (${savingsPercentage}%)`);

			return {
				original: {
					totalTokens: originalResult.totalTokens,
					averageTokensPerProperty: originalResult.averageTokensPerProperty
				},
				filtered: {
					totalTokens: filteredResult.totalTokens,
					averageTokensPerProperty: filteredResult.averageTokensPerProperty
				},
				savings: {
					tokens: tokenSavings,
					percentage: savingsPercentage
				},
				intensityLevel,
				success: originalResult.success && filteredResult.success,
				error: originalResult.error || filteredResult.error
			};

		} catch (error) {
			logger.error('[TokenCounter] Error comparing filtering tokens:', error);
			return {
				original: { totalTokens: 0, averageTokensPerProperty: 0 },
				filtered: { totalTokens: 0, averageTokensPerProperty: 0 },
				savings: { tokens: 0, percentage: 0 },
				intensityLevel,
				success: false,
				error: error instanceof Error ? error.message : 'Unknown error'
			};
		}
	}

	/**
	 * Count tokens for a single text string
	 */
	public async countTextTokens(
		text: string,
		model?: string
	): Promise<{
		totalTokens: number;
		success: boolean;
		error?: string;
	}> {
		if (!this.apiKey) {
			return {
				totalTokens: Math.round(text.length / 4), // Rough estimate: 4 chars per token
				success: false,
				error: 'API key not configured'
			};
		}

		try {
			const request: ClaudeTokenCountRequest = {
				model: model || this.defaultModel,
				messages: [
					{
						role: 'user',
						content: text
					}
				]
			};

			const response = await axios.post<ClaudeTokenCountResponse>(
				this.apiUrl,
				request,
				{
					headers: {
						'Content-Type': 'application/json',
						'x-api-key': this.apiKey,
						'anthropic-version': '2023-06-01'
					},
					timeout: 5000
				}
			);

			return {
				totalTokens: response.data.input_tokens,
				success: true
			};

		} catch (error) {
			logger.error('[TokenCounter] Error counting text tokens:', error);
			return {
				totalTokens: Math.round(text.length / 4),
				success: false,
				error: error instanceof Error ? error.message : 'Unknown error'
			};
		}
	}
}

// Export singleton instance
export const tokenCounter = TokenCounterService.getInstance();