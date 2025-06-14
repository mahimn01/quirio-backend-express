// config/systemDocuments.ts
import * as path from 'path';
import logger from '../lib/logger';

export interface SystemDocumentsConfig {
	// Directory settings
	documentsDirectory: string;
	uploadsDirectory: string;
	tempDirectory: string;
	
	// Processing settings
	enabledByDefault: boolean;
	forceInitialization: boolean;
	maxFileSize: number; // in bytes
	allowedMimeTypes: string[];
	
	// Health monitoring
	healthCheckInterval: number; // in minutes
	healthCheckEnabled: boolean;
	healthCheckCronSchedule: string;
	
	// RAG integration
	ragEnabled: boolean;
	ragProcessingBatchSize: number;
	ragProcessingInterval: number; // in milliseconds
	ragMaxRetries: number;
	
	// Performance settings
	maxConcurrentHealthChecks: number;
	fileProcessingTimeout: number; // in milliseconds
	
	// Maintenance settings
	cleanupOrphanedFiles: boolean;
	cleanupInterval: string; // cron schedule
	maxLogAge: number; // in days
}

/**
 * Load and validate system documents configuration
 */
function loadSystemDocumentsConfig(): SystemDocumentsConfig {
	const config: SystemDocumentsConfig = {
		// Directory settings
		documentsDirectory: process.env.SYSTEM_DOCUMENTS_DIR || 
			path.join(process.cwd(), 'assets', 'system-documents'),
		uploadsDirectory: process.env.UPLOADS_DIR || 
			path.join(process.cwd(), 'uploads'),
		tempDirectory: process.env.TEMP_DIR || 
			path.join(process.cwd(), 'temp'),

		// Processing settings
		enabledByDefault: process.env.SYSTEM_DOCUMENTS_ENABLED !== 'false',
		forceInitialization: process.env.FORCE_SYSTEM_DOCS_INIT === 'true',
		maxFileSize: parseInt(process.env.MAX_SYSTEM_DOC_SIZE || '50') * 1024 * 1024, // Default 50MB
		allowedMimeTypes: [
			'application/pdf',
			'application/msword',
			'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			'text/plain',
			'application/vnd.ms-excel',
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		],

		// Health monitoring
		healthCheckInterval: parseInt(process.env.HEALTH_CHECK_INTERVAL || '15'), // 15 minutes
		healthCheckEnabled: process.env.HEALTH_CHECK_ENABLED !== 'false',
		healthCheckCronSchedule: process.env.HEALTH_CHECK_CRON || '*/15 * * * *',

		// RAG integration
		ragEnabled: process.env.RAG_ENABLED !== 'false',
		ragProcessingBatchSize: parseInt(process.env.RAG_BATCH_SIZE || '5'),
		ragProcessingInterval: parseInt(process.env.RAG_PROCESSING_INTERVAL || '5000'),
		ragMaxRetries: parseInt(process.env.RAG_MAX_RETRIES || '3'),

		// Performance settings
		maxConcurrentHealthChecks: parseInt(process.env.MAX_CONCURRENT_HEALTH_CHECKS || '5'),
		fileProcessingTimeout: parseInt(process.env.FILE_PROCESSING_TIMEOUT || '300000'), // 5 minutes

		// Maintenance settings
		cleanupOrphanedFiles: process.env.CLEANUP_ORPHANED_FILES === 'true',
		cleanupInterval: process.env.CLEANUP_INTERVAL || '0 2 * * *', // Daily at 2 AM
		maxLogAge: parseInt(process.env.MAX_LOG_AGE || '30'), // 30 days
	};

	// Validate configuration
	validateConfig(config);

	return config;
}

/**
 * Validate the configuration values
 */
function validateConfig(config: SystemDocumentsConfig): void {
	const errors: string[] = [];
	const warnings: string[] = [];

	// Validate directories are absolute paths or relative to project root
	if (!path.isAbsolute(config.documentsDirectory) && !config.documentsDirectory.startsWith('./')) {
		warnings.push('Documents directory should be an absolute path or start with "./"');
	}

	// Validate file size limits
	if (config.maxFileSize < 1024 * 1024) { // Less than 1MB
		warnings.push('Max file size is very small (< 1MB)');
	} else if (config.maxFileSize > 500 * 1024 * 1024) { // Greater than 500MB
		warnings.push('Max file size is very large (> 500MB)');
	}

	// Validate health check interval
	if (config.healthCheckInterval < 5) {
		errors.push('Health check interval must be at least 5 minutes');
	} else if (config.healthCheckInterval > 1440) { // More than 24 hours
		warnings.push('Health check interval is very long (> 24 hours)');
	}

	// Validate RAG settings
	if (config.ragProcessingBatchSize < 1 || config.ragProcessingBatchSize > 20) {
		warnings.push('RAG processing batch size should be between 1 and 20');
	}

	if (config.ragProcessingInterval < 1000) { // Less than 1 second
		warnings.push('RAG processing interval is very short (< 1 second)');
	}

	// Validate performance settings
	if (config.maxConcurrentHealthChecks < 1 || config.maxConcurrentHealthChecks > 50) {
		warnings.push('Max concurrent health checks should be between 1 and 50');
	}

	if (config.fileProcessingTimeout < 30000) { // Less than 30 seconds
		warnings.push('File processing timeout is very short (< 30 seconds)');
	}

	// Log validation results
	if (errors.length > 0) {
		logger.error('System Documents configuration errors:', errors);
		throw new Error(`Configuration validation failed: ${errors.join(', ')}`);
	}

	if (warnings.length > 0) {
		logger.warn('System Documents configuration warnings:', warnings);
	}

	logger.info('System Documents configuration loaded successfully');
}

/**
 * Get environment-specific configuration adjustments
 */
function getEnvironmentConfig(): Partial<SystemDocumentsConfig> {
	const env = process.env.NODE_ENV || 'development';

	switch (env) {
		case 'production':
			return {
				forceInitialization: false, // Don't auto-initialize in production
				healthCheckInterval: 30, // More frequent checks in production
				cleanupOrphanedFiles: true, // Enable cleanup in production
				maxConcurrentHealthChecks: 10, // Higher concurrency in production
			};

		case 'test':
			return {
				enabledByDefault: false, // Disabled by default in tests
				healthCheckEnabled: false, // Disable health checks in tests
				ragEnabled: false, // Disable RAG in tests
				cleanupOrphanedFiles: false, // Don't cleanup in tests
			};

		case 'development':
		default:
			return {
				forceInitialization: true, // Auto-initialize in development
				healthCheckInterval: 5, // Frequent checks for development
				cleanupOrphanedFiles: false, // Don't cleanup in development
				maxConcurrentHealthChecks: 3, // Lower concurrency for development
			};
	}
}

/**
 * Load the final configuration with environment overrides
 */
export function getSystemDocumentsConfig(): SystemDocumentsConfig {
	const baseConfig = loadSystemDocumentsConfig();
	const envConfig = getEnvironmentConfig();

	const finalConfig = {
		...baseConfig,
		...envConfig
	};

	// Log final configuration (without sensitive data)
	logger.info('Final System Documents configuration:', {
		enabledByDefault: finalConfig.enabledByDefault,
		forceInitialization: finalConfig.forceInitialization,
		healthCheckEnabled: finalConfig.healthCheckEnabled,
		ragEnabled: finalConfig.ragEnabled,
		environment: process.env.NODE_ENV || 'development'
	});

	return finalConfig;
}

/**
 * Configuration constants for easy import
 */
export const SYSTEM_DOCUMENTS_CONFIG = getSystemDocumentsConfig();

/**
 * Validate required environment variables
 */
export function validateEnvironmentVariables(): void {
	const requiredVars: string[] = [];
	const optionalVars = [
		'SYSTEM_DOCUMENTS_DIR',
		'SYSTEM_DOCUMENTS_ENABLED',
		'FORCE_SYSTEM_DOCS_INIT',
		'MAX_SYSTEM_DOC_SIZE',
		'HEALTH_CHECK_INTERVAL',
		'HEALTH_CHECK_ENABLED',
		'RAG_ENABLED',
		'RAG_BATCH_SIZE',
		'CLEANUP_ORPHANED_FILES'
	];

	// Check required variables
	const missingRequired = requiredVars.filter(varName => !process.env[varName]);
	if (missingRequired.length > 0) {
		logger.error('Missing required environment variables:', missingRequired);
		throw new Error(`Missing required environment variables: ${missingRequired.join(', ')}`);
	}

	// Log available optional variables
	const availableOptional = optionalVars.filter(varName => process.env[varName]);
	if (availableOptional.length > 0) {
		logger.info('Using custom environment variables:', availableOptional);
	}

	logger.info('Environment variables validation passed');
}

/**
 * Example .env configuration
 */
export const EXAMPLE_ENV_CONFIG = `
# System Documents Configuration
SYSTEM_DOCUMENTS_ENABLED=true
SYSTEM_DOCUMENTS_DIR=./assets/system-documents
FORCE_SYSTEM_DOCS_INIT=true
MAX_SYSTEM_DOC_SIZE=50
UPLOADS_DIR=./uploads
TEMP_DIR=./temp

# Health Monitoring
HEALTH_CHECK_ENABLED=true
HEALTH_CHECK_INTERVAL=15
HEALTH_CHECK_CRON="*/15 * * * *"
MAX_CONCURRENT_HEALTH_CHECKS=5

# RAG Integration
RAG_ENABLED=true
RAG_BATCH_SIZE=5
RAG_PROCESSING_INTERVAL=5000
RAG_MAX_RETRIES=3

# Maintenance
CLEANUP_ORPHANED_FILES=false
CLEANUP_INTERVAL="0 2 * * *"
MAX_LOG_AGE=30

# Performance
FILE_PROCESSING_TIMEOUT=300000

# Production overrides (set in production)
# FORCE_SYSTEM_DOCS_INIT=false
# CLEANUP_ORPHANED_FILES=true
# MAX_CONCURRENT_HEALTH_CHECKS=10
`;

export default {
	getSystemDocumentsConfig,
	validateEnvironmentVariables,
	SYSTEM_DOCUMENTS_CONFIG,
	EXAMPLE_ENV_CONFIG
};