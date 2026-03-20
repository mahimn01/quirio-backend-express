import dotenvSafe from 'dotenv-safe';
import fs from 'fs';
import path from 'path';
import secretsManager from './secretsManager';

// Determine which environment file to load based on NODE_ENV
const nodeEnv = process.env.NODE_ENV || 'development';
let envFile: string;

// Priority order: environment-specific file > .env > .env.example
// In production/staging, never fall back to .env.example (it contains placeholder values
// that would override the real env vars provided by Cloud Run / Secret Manager).
if (nodeEnv === 'production' && fs.existsSync('.env.production')) {
	envFile = '.env.production';
} else if (nodeEnv === 'staging' && fs.existsSync('.env.staging')) {
	envFile = '.env.staging';
} else if (nodeEnv === 'production' || nodeEnv === 'staging') {
	envFile = ''; // No env file - all vars come from runtime config / secrets
} else if (fs.existsSync('.env')) {
	envFile = '.env';
} else {
	envFile = '.env.example';
}

console.log(`Loading environment configuration from: ${envFile || '(runtime env vars only)'} (NODE_ENV: ${nodeEnv})`);

// For production/staging, load secrets FIRST, then validate with dotenv-safe
// For development, use standard dotenv-safe validation
if (nodeEnv === 'production' || nodeEnv === 'staging') {
	// Only load env file if one exists for this environment
	if (envFile) {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		require('dotenv').config({
			path: path.resolve(envFile),
		});
	}
} else {
	// Development: use strict validation
	dotenvSafe.config({
		allowEmptyValues: true,
		example: path.resolve('.env.example'),
		path: path.resolve(envFile),
	});
}

// Initialize secrets manager for production/staging environments
export const initializeSecrets = async (): Promise<void> => {
	if (nodeEnv === 'production' || nodeEnv === 'staging') {
		console.log(`🔐 Initializing Google Cloud Secret Manager for ${nodeEnv} environment...`);
		try {
			await secretsManager.loadAllAppSecrets();
			console.log('✅ Secrets loaded successfully from Google Cloud Secret Manager');

			// Now validate that all required secrets are loaded
			validateRequiredSecrets();
		} catch (error) {
			console.error('❌ Failed to load secrets from Google Cloud Secret Manager:', error);
			console.log('⚠️  Falling back to environment file values');
			throw error;
		}
	}
};

// Validate that critical secrets are present after loading from Secret Manager
function validateRequiredSecrets(): void {
	const criticalSecrets = [
		'DB_USERNAME', 'DB_PASSWORD', 'JWT_SECRET', 'ENCRYPTION_SECRET'
	];

	const missing = criticalSecrets.filter(secret => !process.env[secret]);

	if (missing.length > 0) {
		throw new Error(`Critical secrets missing from Google Cloud Secret Manager: ${missing.join(', ')}`);
	}

	console.log(`✅ All ${criticalSecrets.length} critical secrets validated`);
}

interface Environment {
	NODE_ENV: string;
	PORT: number;
	DB_USERNAME: string;
	DB_PASSWORD: string;
	DB_NAME: string;
	DB_HOST: string;
	DB_PORT: number;
	DB_DIALECT: string;
	DATABASE_URL: string;
	JWT_SECRET: string;
	JWT_EXPIRATION: string;
	RIVULET_AI_API_KEY: string;
	FILE_STORAGE_PROVIDER: string;
	AWS_S3_BUCKET: string;
	AWS_ACCESS_KEY_ID: string;
	AWS_SECRET_ACCESS_KEY: string;
	// Google Cloud Storage configuration
	GCS_BUCKET_NAME?: string;
	GCS_PROJECT_ID?: string;
	GCS_KEY_FILE?: string;
	EMAIL_SERVICE: string;
	EMAIL_HOST: string;
	EMAIL_PORT: number;
	EMAIL_USER: string;
	EMAIL_PASS: string;
	ENCRYPTION_SECRET: string;
	REFRESH_TOKEN_SECRET: string;
	APP_URL?: string;
	FORCE_DB_SYNC: string;
	DB_SSL: string; // Added DB_SSL property
	REDIS_URL: string;
	REDIS_HOST: string;
	REDIS_PORT: number;
	REDIS_PASSWORD: string;
	BACKUP_ENABLED: string;
	BACKUP_SCHEDULE: string;
	BACKUP_RETENTION_DAYS: string;
	BACKUP_PATH: string;
	BACKUP_ENCRYPTION: string;
	BACKUP_COMPRESSION: string;
	BACKUP_ENCRYPTION_KEY: string;
	// Validation services
	VERIFALIA_USERNAME: string;
	VERIFALIA_PASSWORD: string;
	IPQS_API_KEY: string;
}

const isK8s = !!process.env.KUBERNETES_SERVICE_HOST;
const environment: Environment = {
	NODE_ENV: process.env.NODE_ENV || 'development',
	PORT: Number(process.env.PORT) || 2000,
	DB_USERNAME: process.env.DB_USERNAME || 'default-username',
	DB_PASSWORD: process.env.DB_PASSWORD || 'default-password',
	DB_NAME: process.env.DB_NAME || 'default-database',
	DB_HOST: process.env.DB_HOST || (isK8s ? '127.0.0.1' : 'localhost'),
	DB_PORT: Number(process.env.DB_PORT) || 5432,
	DB_DIALECT: 'postgres',
	DATABASE_URL: process.env.DATABASE_URL || '',
	JWT_SECRET:
		process.env.JWT_SECRET ||
		'default-123984398734298573894709128470123897401238741892374863254712634512034',
	JWT_EXPIRATION: process.env.JWT_EXPIRATION || '1d',
	RIVULET_AI_API_KEY: process.env.RIVULET_AI_API_KEY || '',
	FILE_STORAGE_PROVIDER: process.env.FILE_STORAGE_PROVIDER || 'local',
	AWS_S3_BUCKET: process.env.AWS_S3_BUCKET || '',
	AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID || '',
	AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY || '',
	// Google Cloud Storage configuration
	GCS_BUCKET_NAME: process.env.GCS_BUCKET_NAME || '',
	GCS_PROJECT_ID: process.env.GCS_PROJECT_ID || '',
	GCS_KEY_FILE: process.env.GCS_KEY_FILE || '',
	EMAIL_SERVICE: process.env.EMAIL_SERVICE || 'smtp',
	EMAIL_HOST: process.env.EMAIL_HOST || 'smtp.mailtrap.io',
	EMAIL_PORT: Number(process.env.EMAIL_PORT) || 2525,
	EMAIL_USER: process.env.EMAIL_USER || '',
	EMAIL_PASS: process.env.EMAIL_PASS || '',
	ENCRYPTION_SECRET: process.env.ENCRYPTION_SECRET || 'default',
	REFRESH_TOKEN_SECRET:
		process.env.REFRESH_TOKEN_SECRET || 'default_refresh_token_secret',
	APP_URL: process.env.APP_URL || (nodeEnv === 'production' ? 'https://quirio.io' : 'http://localhost:3000'),
	FORCE_DB_SYNC: process.env.FORCE_DB_SYNC || 'false',
	DB_SSL: process.env.DB_SSL || 'false', // Default to 'false' if not set
	REDIS_URL: process.env.REDIS_URL || '',
	REDIS_HOST: process.env.REDIS_HOST || 'localhost',
	REDIS_PORT: Number(process.env.REDIS_PORT) || 6379,
	REDIS_PASSWORD: process.env.REDIS_PASSWORD || '',
	BACKUP_ENABLED: process.env.BACKUP_ENABLED || 'false',
	BACKUP_SCHEDULE: process.env.BACKUP_SCHEDULE || '0 2 * * *',
	BACKUP_RETENTION_DAYS: process.env.BACKUP_RETENTION_DAYS || '30',
	BACKUP_PATH: process.env.BACKUP_PATH || '',
	BACKUP_ENCRYPTION: process.env.BACKUP_ENCRYPTION || 'false',
	BACKUP_COMPRESSION: process.env.BACKUP_COMPRESSION || 'true',
	BACKUP_ENCRYPTION_KEY: process.env.BACKUP_ENCRYPTION_KEY || '',
	// Validation services
	VERIFALIA_USERNAME: process.env.VERIFALIA_USERNAME || '',
	VERIFALIA_PASSWORD: process.env.VERIFALIA_PASSWORD || '',
	IPQS_API_KEY: process.env.IPQS_API_KEY || '',
};

export default environment;
