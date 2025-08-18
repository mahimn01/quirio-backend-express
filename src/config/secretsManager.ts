// config/secretsManager.ts
// Programmatically load secrets from Google Cloud Secret Manager

import { SecretManagerServiceClient } from '@google-cloud/secret-manager';

// eslint-disable-next-line @typescript-eslint/consistent-indexed-object-style
interface SecretsCache {
  [key: string]: string;
}

class SecretsManager {
  private client: SecretManagerServiceClient | null = null;
  private cache: SecretsCache = {};
  private projectId: string = '';
  private isInitialized = false;

  constructor() {
    // Only initialize in production/staging environments
    if (this.shouldUseSecretsManager()) {
      this.initialize();
    }
  }

  private shouldUseSecretsManager(): boolean {
    const env = process.env.NODE_ENV;
    return env === 'production' || env === 'staging';
  }

  private initialize() {
    try {
      this.client = new SecretManagerServiceClient();
      this.projectId = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '';
      
      if (!this.projectId) {
        // Try to get from metadata service
        this.detectProjectId();
      }
      
      this.isInitialized = true;
      console.log(`✅ Google Cloud Secret Manager initialized for project: ${this.projectId}`);
    } catch (error) {
      console.warn('⚠️ Failed to initialize Google Cloud Secret Manager:', error);
      this.isInitialized = false;
    }
  }

  private async detectProjectId(): Promise<void> {
    try {
      // Try to detect project ID from gcloud config or metadata
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { execSync } = require('child_process');
      this.projectId = execSync('gcloud config get-value project', { encoding: 'utf8' }).trim();
      console.log(`Detected GCP Project ID: ${this.projectId}`);
    } catch (error) {
      console.warn('Could not auto-detect project ID. Please set GCP_PROJECT_ID environment variable.');
    }
  }

  /**
   * Get a secret value from Google Cloud Secret Manager
   */
  async getSecret(secretName: string, useCache: boolean = true): Promise<string | null> {
    if (!this.shouldUseSecretsManager() || !this.isInitialized || !this.client) {
      return null;
    }

    // Return cached value if available
    if (useCache && this.cache[secretName]) {
      return this.cache[secretName];
    }

    try {
      const name = `projects/${this.projectId}/secrets/${secretName}/versions/latest`;
      console.log(`🔐 Fetching secret: ${secretName}`);
      
      const [version] = await this.client.accessSecretVersion({ name });
      const secretValue = version.payload?.data?.toString() || null;
      
      if (secretValue && useCache) {
        this.cache[secretName] = secretValue;
      }
      
      return secretValue;
    } catch (error) {
      console.warn(`⚠️ Failed to fetch secret ${secretName}:`, error instanceof Error ? error.message : error);
      return null;
    }
  }

  /**
   * Load multiple secrets in parallel
   */
  async getSecrets(secretNames: string[]): Promise<SecretsCache> {
    const results: SecretsCache = {};
    
    if (!this.shouldUseSecretsManager()) {
      return results;
    }

    console.log(`🔐 Loading ${secretNames.length} secrets from Google Cloud Secret Manager...`);
    
    const promises = secretNames.map(async (secretName) => {
      const value = await this.getSecret(secretName);
      if (value !== null) {
        results[secretName] = value;
      }
      return { secretName, value };
    });

    await Promise.all(promises);
    console.log(`✅ Successfully loaded ${Object.keys(results).length}/${secretNames.length} secrets`);
    
    return results;
  }

  /**
   * Load all available secrets for the application
   */
  async loadAllAppSecrets(): Promise<void> {
    if (!this.shouldUseSecretsManager()) {
      console.log('🔧 Development mode: Using local environment variables');
      return;
    }

    console.log('🔐 Loading application secrets from Google Cloud Secret Manager...');

    // Define all the secrets your app needs
    const requiredSecrets = [
      // Database
      'DB_USERNAME',
      'DB_PASSWORD',
      
      // Authentication & Security
      'JWT_SECRET',
      'REFRESH_TOKEN_SECRET',
      'ENCRYPTION_SECRET',
      'SESSION_SECRET',
      'API_SIGNING_SECRET',
      
      // API Keys
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'TAVILY_API_KEY',
      'UNSTRUCTURED_API_KEY',
      'RIVULET_AI_API_KEY',
      'GITHUB_TOKEN',
      'PROPERTY_API_TOKEN',
      
      // LlamaParse API Keys (3 keys for rotation)
      'LLAMA_CLOUD_API_KEY',
  'LLAMA_CLOUD_API_KEY_1',
      'LLAMA_CLOUD_API_KEY_2',
      'LLAMA_CLOUD_API_KEY_3',
      
      // Third-party APIs
      'ATTOM_API_KEY',
      'ATTOM_API_BASE_URL',
      
      // Email Configuration
      'EMAIL_SERVICE',
      'EMAIL_HOST',
      'EMAIL_PORT',
      'EMAIL_USER',
      'EMAIL_PASS',
      
      // GCP Configuration
      'GCP_PROJECT_ID',
      'GCS_BUCKET_USER_UPLOADS',
      
      // Vector Database
      'QDRANT_URL',
      'QDRANT_API_KEY',
      'QDRANT_COLLECTION',
      
      // Redis Configuration
      'REDIS_URL',
      'REDIS_HOST',
      'REDIS_PASSWORD',
      
      // Validation Services
      'VERIFALIA_USERNAME',
      'VERIFALIA_PASSWORD',
      'IPQS_API_KEY',
    ];

    const secrets = await this.getSecrets(requiredSecrets);

    // Override process.env with secret values
    Object.entries(secrets).forEach(([key, value]) => {
      process.env[key] = value;
      console.log(`✓ Loaded secret: ${key}`);
    });

    console.log('✅ All application secrets loaded successfully');
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): { cached: number; keys: string[] } {
    return {
      cached: Object.keys(this.cache).length,
      keys: Object.keys(this.cache)
    };
  }

  /**
   * Clear the cache
   */
  clearCache(): void {
    this.cache = {};
    console.log('🧹 Secrets cache cleared');
  }
}

// Create singleton instance
const secretsManager = new SecretsManager();

export default secretsManager;