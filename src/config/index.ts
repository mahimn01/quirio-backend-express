import AI_CONFIG from './ai.config';

export const CONFIG = {
  ai: AI_CONFIG,
  
  // Property API configuration
  property: {
    apiBaseUrl: process.env.PROPERTY_API_BASE_URL || 'https://stoplight.io/mocks/batchdata/batchdata/20349728',
    apiToken: process.env.PROPERTY_API_TOKEN || '***REMOVED***',
    cacheTimeout: parseInt(process.env.PROPERTY_CACHE_TIMEOUT || '3600', 10), // 1 hour default
    features: {
      enableComparables: process.env.ENABLE_PROPERTY_COMPARABLES !== 'false',
      enableMarketAnalysis: process.env.ENABLE_MARKET_ANALYSIS !== 'false',
      enablePropertyEnrichment: process.env.ENABLE_PROPERTY_ENRICHMENT === 'true'
    }
  },
  
  // Document service configuration
  document: {
    maxPdfSize: parseInt(process.env.MAX_PDF_SIZE || '10485760', 10), // 10MB default
    allowedFileTypes: (process.env.ALLOWED_FILE_TYPES || 'pdf,docx,xlsx,csv,txt').split(',')
  },
  
  // Client context configuration
  client: {
    enableClientContext: process.env.ENABLE_CLIENT_CONTEXT !== 'false',
    maxClientNotesCount: parseInt(process.env.MAX_CLIENT_NOTES || '50', 10)
  }
};

export default CONFIG;