// src/config/config.ts
import { Dialect } from 'sequelize';

// Helper to get environment variables with type checking and defaults
function getEnv(key: string, defaultValue?: string): string {
  const value = process.env[key];
  if (value === undefined) {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    // In production, critical variables should cause a failure if not set.
    // For non-critical or those with sensible defaults, defaultValue can be used.
    if (process.env.NODE_ENV === 'production') {
        console.error(`[Config] FATAL: Missing required environment variable: ${key}`);
        process.exit(1);
    } else {
        // For development/test, it might be acceptable to log a warning and proceed with caution or a fallback.
        // However, for DB credentials, it's usually better to fail early.
        console.warn(`[Config] WARNING: Missing environment variable: ${key}. Using undefined or a hardcoded default if any.`);
        // For this example, we'll still throw if essential DB vars are missing even in dev,
        // unless a specific DATABASE_URL is provided.
        if (['DB_USERNAME', 'DB_PASSWORD', 'DB_NAME', 'DB_HOST', 'DB_PORT'].includes(key) && !process.env.DATABASE_URL) {
            console.error(`[Config] FATAL: Missing essential DB environment variable: ${key} and no DATABASE_URL fallback.`);
            process.exit(1);
        }
        return ''; // Or throw an error
    }
  }
  return value;
}

function getEnvNumber(key: string, defaultValue?: number): number {
  const value = process.env[key];
  if (value === undefined) {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    if (process.env.NODE_ENV === 'production') {
        console.error(`[Config] FATAL: Missing required numeric environment variable: ${key}`);
        process.exit(1);
    } else {
        console.warn(`[Config] WARNING: Missing numeric environment variable: ${key}. Using NaN or default.`);
        if (['DB_PORT'].includes(key) && !process.env.DATABASE_URL) {
             console.error(`[Config] FATAL: Missing essential DB_PORT and no DATABASE_URL fallback.`);
            process.exit(1);
        }
        return NaN; // Or throw an error
    }
  }
  const num = parseInt(value, 10);
  if (isNaN(num)) {
    console.error(`[Config] FATAL: Environment variable ${key} is not a valid number: ${value}`);
    process.exit(1);
  }
  return num;
}

interface DbConfig {
  username?: string;
  password?: string;
  database?: string;
  host?: string;
  port?: number;
  dialect: Dialect;
  url?: string;
  logging?: false | ((sql: string, timing?: number) => void); // For Sequelize logging
  dialectOptions?: {
    ssl?: {
      require: boolean;
      rejectUnauthorized: boolean;
      // ca?: string; // If using self-signed certs for DB
    };
  };
}

export interface AppConfig {
  env: string;
  port: number;
  db: DbConfig;
  jwtSecret: string;
  jwtExpiration: string;
  refreshTokenSecret: string;
  applyEncryption: boolean;
  encryptionSecret: string;
  forceDbSync: boolean;

  // AI & Embeddings
  anthropicApiKey: string;
  claudeModel: string;
  claudeModelFast: string;
  claudeMaxTokens: number;
  openaiApiKey?: string;
  openaiAssistantId?: string;
  openaiEmbeddingModel?: string;
  rivuletAiApiKey?: string;
  tavilyApiKey?: string;

  // Qdrant
  qdrantUrl?: string;
  qdrantApiKey?: string;
  qdrantCollection?: string;

  // Property/Attom
  propertyApiBaseUrl?: string;
  propertyApiToken?: string;
  enablePropertyDataTool?: boolean;
  enablePropertyDataEnrichment?: boolean;
  attomApiBaseUrl?: string; // May be commented out
  attomApiKey?: string;     // May be commented out

  // File Storage
  fileStorageProvider?: string;
  awsS3Bucket?: string;
  awsAccessKeyId?: string;
  awsSecretAccessKey?: string;

  // Email
  emailService?: string;
  emailHost?: string;
  emailPort?: string | number;
  emailUser?: string;
  emailPass?: string;

  // Document Processing
  documentsDirectory: string;
  tempDir: string;
  defaultDocumentsEnabled: boolean;
  defaultDocumentsDir: string;

  // Unstructured
  unstructuredApiKey?: string;
  unstructuredApiUrl?: string;

  // Misc
  frontendUrl?: string;
  appUrl?: string;
  githubToken?: string;
  systemUserId?: string;
  enableMetadataEnhancement: boolean;
  fallbackToPdfjs: boolean;
  fallbackToBasicParsing: boolean;
};

const NODE_ENV = getEnv('NODE_ENV', 'development');

console.log(`[Config] Initializing configuration for NODE_ENV: ${NODE_ENV}`);

const createDbConfig = (): DbConfig => {
  const dialect = getEnv('DB_DIALECT', 'postgres') as Dialect;
  const dbConfig: DbConfig = {
    dialect,
    logging: NODE_ENV === 'test' ? false : (sql, timing) => console.log(`[SQL] ${sql} - ${timing}ms`),
  };

  // Prefer DATABASE_URL if provided (common for Heroku, Cloud Run, etc.)
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl) {
    console.log('[Config] Using DATABASE_URL for database configuration.');
    dbConfig.url = databaseUrl;
  } else {
    console.log('[Config] Using individual parameters for database configuration.');
    dbConfig.username = getEnv('DB_USERNAME');
    dbConfig.password = getEnv('DB_PASSWORD'); // Ensure this is handled securely, not logged
    dbConfig.database = NODE_ENV === 'test'
      ? `${getEnv('DB_NAME', 'quirio_test')}_test` // Append _test for test environment DB name
      : getEnv('DB_NAME', 'quirio_development');
    dbConfig.host = getEnv('DB_HOST', 'localhost');
    dbConfig.port = getEnvNumber('DB_PORT', 5432);
  }

  // SSL configuration for database, common in production
  if (NODE_ENV === 'production' && getEnv('DB_SSL_REQUIRE', 'false') === 'true') {
    dbConfig.dialectOptions = {
      ssl: {
        require: true,
        // In many cloud environments (like GKE with Cloud SQL Proxy or managed SSL),
        // rejectUnauthorized: true is fine. If using custom CAs, you might need to set ca.
        rejectUnauthorized: getEnv('DB_SSL_REJECT_UNAUTHORIZED', 'true') === 'true',
        // ca: getEnv('DB_SSL_CA_CERT_BASE64') ? Buffer.from(getEnv('DB_SSL_CA_CERT_BASE64'), 'base64').toString('ascii') : undefined,
      },
    };
     console.log('[Config] SSL enabled for database connection.');
  }


  // Log an obfuscated version of DB config for debugging, omitting sensitive details
  const loggableDbConfig = { ...dbConfig };
  if (loggableDbConfig.password) loggableDbConfig.password = '********';
  if (loggableDbConfig.url) {
    try {
        const url = new URL(loggableDbConfig.url);
        url.password = '********';
        loggableDbConfig.url = url.toString();
    } catch (e) { /* ignore parsing error for logging */ }
  }
  console.log('[Config] Database configuration (obfuscated):', JSON.stringify(loggableDbConfig, null, 2));

  return dbConfig;
};

const developmentConfig: AppConfig = {
  env: 'development',
  port: getEnvNumber('PORT', 8080),
  db: createDbConfig(),
  jwtSecret: getEnv('JWT_SECRET', 'default-super-secret-jwt-key-dev-only'),
  jwtExpiration: getEnv('JWT_EXPIRATION', '1d'),
  refreshTokenSecret: getEnv('REFRESH_TOKEN_SECRET', 'default-super-secret-refresh-key-dev-only'),
  applyEncryption: getEnv('APPLY_ENCRYPTION', 'true') === 'true',
  encryptionSecret: getEnv('ENCRYPTION_SECRET', 'default-super-secret-encryption-key-dev-only'),
  forceDbSync: getEnv('FORCE_DB_SYNC', 'false') === 'true',

  // AI & Embeddings
  anthropicApiKey: getEnv('ANTHROPIC_API_KEY'),
  claudeModel: getEnv('CLAUDE_MODEL', 'claude-3-opus-20240229'),
  claudeModelFast: getEnv('CLAUDE_MODEL_FAST', 'claude-3-haiku-20240307'),
  claudeMaxTokens: getEnvNumber('CLAUDE_MAX_TOKENS', 4096),
  openaiApiKey: getEnv('OPENAI_API_KEY', ''),
  openaiAssistantId: getEnv('OPENAI_ASSISTANT_ID', ''),
  openaiEmbeddingModel: getEnv('OPENAI_EMBEDDING_MODEL', ''),
  rivuletAiApiKey: getEnv('RIVULET_AI_API_KEY', ''),
  tavilyApiKey: getEnv('TAVILY_API_KEY', ''),

  // Qdrant
  qdrantUrl: getEnv('QDRANT_URL', ''),
  qdrantApiKey: getEnv('QDRANT_API_KEY', ''),
  qdrantCollection: getEnv('QDRANT_COLLECTION', 'quirio_documents'),

  // Property/Attom
  propertyApiBaseUrl: getEnv('PROPERTY_API_BASE_URL', ''),
  propertyApiToken: getEnv('PROPERTY_API_TOKEN', ''),
  enablePropertyDataTool: getEnv('ENABLE_PROPERTY_DATA_TOOL', 'false') === 'true',
  enablePropertyDataEnrichment: getEnv('ENABLE_PROPERTY_DATA_ENRICHMENT', 'false') === 'true',
  attomApiBaseUrl: getEnv('ATTOM_API_BASE_URL', ''), // May be commented out
  attomApiKey: getEnv('ATTOM_API_KEY', ''),           // May be commented out

  // File Storage
  fileStorageProvider: getEnv('FILE_STORAGE_PROVIDER', ''),
  awsS3Bucket: getEnv('AWS_S3_BUCKET', ''),
  awsAccessKeyId: getEnv('AWS_ACCESS_KEY_ID', ''),
  awsSecretAccessKey: getEnv('AWS_SECRET_ACCESS_KEY', ''),

  // Email
  emailService: getEnv('EMAIL_SERVICE', ''),
  emailHost: getEnv('EMAIL_HOST', ''),
  emailPort: getEnv('EMAIL_PORT', ''),
  emailUser: getEnv('EMAIL_USER', ''),
  emailPass: getEnv('EMAIL_PASS', ''),

  // Document Processing
  documentsDirectory: getEnv('DOCUMENTS_DIRECTORY', '/app/data/documents'),
  tempDir: getEnv('TEMP_DIR', '/app/tmp'),
  defaultDocumentsEnabled: getEnv('DEFAULT_DOCUMENTS_ENABLED', 'true') === 'true',
  defaultDocumentsDir: getEnv('DEFAULT_DOCUMENTS_DIR', 'assets/default-documents'),

  // Unstructured
  unstructuredApiKey: getEnv('UNSTRUCTURED_API_KEY', ''),
  unstructuredApiUrl: getEnv('UNSTRUCTURED_API_URL', 'https://api.unstructuredapp.io/general/v0/general'),

  // Misc
  frontendUrl: getEnv('FRONTEND_URL', ''),
  appUrl: getEnv('APP_URL', ''),
  githubToken: getEnv('GITHUB_TOKEN', ''),
  systemUserId: getEnv('SYSTEM_USER_ID', ''),
  enableMetadataEnhancement: getEnv('ENABLE_METADATA_ENHANCEMENT', 'true') === 'true',
  fallbackToPdfjs: getEnv('FALLBACK_TO_PDFJS', 'true') === 'true',
  fallbackToBasicParsing: getEnv('FALLBACK_TO_BASIC_PARSING', 'true') === 'true',
};

const productionConfig: AppConfig = {
  ...developmentConfig,
  env: 'production',
  // You may want to override production-specific settings here
};

const testConfig: AppConfig = {
  ...developmentConfig,
  env: 'test',
  // You may want to override test-specific settings here
};

const config: Record<string, AppConfig> = {
  development: developmentConfig,
  production: productionConfig,
  test: testConfig,
};

// Select the config for the current environment
const selectedConfig = config[NODE_ENV] || config['development'];

// Validate critical configurations post-creation
if (NODE_ENV === 'production') {
  if (selectedConfig.jwtSecret === 'default-super-secret-jwt-key-dev-only' || selectedConfig.jwtSecret.length < 32) {
    console.error('[Config] FATAL: In production, JWT_SECRET must be set to a strong, unique value.');
    process.exit(1);
  }
  if (selectedConfig.encryptionSecret === 'default-super-secret-encryption-key-dev-only' || selectedConfig.encryptionSecret.length < 32) {
    console.error('[Config] FATAL: In production, ENCRYPTION_SECRET must be set to a strong, unique value.');
    process.exit(1);
  }
  if (selectedConfig.forceDbSync) {
    console.warn('[Config] WARNING: FORCE_DB_SYNC is true in a production-like environment. This is dangerous and typically should be false.');
    // consider process.exit(1) if this is unacceptable.
  }
}

if (NODE_ENV !== 'test') {
    console.log('[Config] Final application configuration (sensitive values may be obfuscated or omitted):',
        JSON.stringify(
            { ...selectedConfig, db: 'details logged above', jwtSecret: '********', encryptionSecret: '********', refreshTokenSecret: '********', anthropicApiKey: selectedConfig.anthropicApiKey ? '********' : undefined },
            null,
            2
        )
    );
}

export default config;