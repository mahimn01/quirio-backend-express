// config/ai.config.ts

/**
 * AI configuration settings
 */
export const AI_CONFIG = {
	provider: (process.env.AI_PROVIDER || 'openai').toLowerCase(),
	// OpenAI API configuration
	openai: {
		// Default model to use for direct completions
		defaultModel: process.env.OPENAI_MODEL || 'gpt-5',

		// Model to use for intent classification (should be faster)
		intentClassificationModel: process.env.INTENT_CLASSIFICATION_MODEL || 'gpt-3.5',

		// Assistant ID for the Assistants API
		assistantId: process.env.OPENAI_ASSISTANT_ID || '',

		// API request parameters
		completionParams: {
			temperature: 0.7,
			maxTokens: 2048,
			topP: 1,
			frequencyPenalty: 0,
			presencePenalty: 0
		}
	},

	// Expert system settings
	expertSystem: {
		// Whether to enable the expert system
		enabled: process.env.ENABLE_EXPERT_SYSTEM !== 'false',

		// Whether to use direct completion API instead of Assistants API
		// Direct completion is usually faster but may have less context
		useDirectCompletion: process.env.USE_DIRECT_COMPLETION !== 'false',

		// Confidence threshold for using intent-specific prefixes
		intentPrefixThreshold: 0.75
	},

	// Feature flags
	features: {
		// Whether to enable property data lookup
		enablePropertyDataLookup: process.env.ENABLE_PROPERTY_DATA_LOOKUP === 'true',

		// Whether to prefetch market analysis data
		enableMarketDataPrefetch: process.env.ENABLE_MARKET_DATA_PREFETCH === 'true',

		// Whether to use cached responses for similar queries
		enableResponseCaching: process.env.ENABLE_RESPONSE_CACHING === 'true'
	}
};

export default AI_CONFIG;