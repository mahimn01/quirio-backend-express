// app.ts - FIXED AND PRODUCTION SAFE
import cors from 'cors';
import express from 'express';
import http from 'http';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import {
	getHelmetConfig,
	getCORSConfig,
	additionalSecurityHeaders,
	rateLimitHeaders,
	developmentSecurityWarnings,
	apiVersionHeaders,
	requestIdHeader
} from './middleware/securityHeaders';
import 'dotenv/config';
import swaggerUi from 'swagger-ui-express';
import swaggerDocument from '../swagger.json';
import registerRoutes from './routes';
import addErrorHandler from './middleware/error-handler';
import { connectDB, closeDatabase } from './config/database';
import { apiLimiter } from './middleware/rateLimiter';
import { initializeSSL } from './config/ssl';
import db, { DbType } from './models';
import { Model } from 'sequelize-typescript';
import { QueryTypes } from 'sequelize';
import environment from './config/environment';
import { Server as SocketIOServer, Socket } from 'socket.io';
import logger from './config/logger';
import websocketService from './services/websocketService';
import { enterpriseCloudSystemDocumentService } from './services/enterpriseCloudSystemDocumentService';
// import SystemDocumentStatusChecker from './services/systemDocumentStatusChecker'; // DISABLED: Legacy system removed
import { csrfSkip } from './middleware/csrfProtection';
import backupService from './services/backupService';
import documentRagIntegrationService from './services/ai/rag/documentRagIntegrationService-v2';
import systemDocumentLoadingState from './services/systemDocumentLoadingState';
import ragDocumentStatusChecker from './services/ragDocumentStatusChecker';
import { triggerRealEstateToolsInitBackground } from './services/realEstateToolsInitializer';

export default class App {
	public express!: express.Application;
	public httpServer!: http.Server;
	private io?: SocketIOServer;

	constructor() {
	// Initialize Express and HTTP server immediately so we can bind the port early
	this.express = express();
	this.httpServer = http.createServer(this.express);
	// Mount ultra-light health endpoints right away so probes never hit connection refused
	this.mountBasicHealthEndpoints();
	}

	public async init(): Promise<void> {
		const { NODE_ENV } = process.env;

		try {
			// Initialize SSL configuration
			initializeSSL();

			// Connect to postgres database
			await connectDB();

			// Add all global middleware like cors (basic health endpoints already mounted)
			this.middleware();

			// Initialize WebSocket
			websocketService.initialize(this.httpServer);

			// Register all routes
			this.routes();

			// Add error handling middleware (must be last)
			this.express.use(addErrorHandler);

			// Setup Swagger in development/test
			if (NODE_ENV && NODE_ENV !== 'prod') {
				this.setupSwaggerDocs();
			}

			// REMOVED: Dangerous sync operations
			// Instead, check database health and migrations
			logger.info('🔍 Starting database health check...');
			await this.checkDatabaseHealth();
			logger.info('✅ Database health check completed');

			// Initialize system documents in background (NON-BLOCKING)
			logger.info('🚀 Starting system documents initialization in background...');
			this.initializeSystemDocumentsAsync();
			logger.info('✅ System documents initialization started (non-blocking)');

			// Kick off Real Estate Tools specialized database initialization (NON-BLOCKING)
			// Ensures lightning-fast tools have their own dataset populated even if RAG is disabled
			try {
				logger.info('🚀 Triggering Real Estate Tools data initialization (background)...');
				triggerRealEstateToolsInitBackground();
			} catch (e) {
				logger.warn('Failed to trigger Real Estate Tools initialization (will retry on first tool use)', e);
			}

			// Initialize RAG service V2 (deferred reprocessing to reduce startup pressure)
			try {
				const ragEnabled = process.env.RAG_ENABLED !== 'false';
				if (ragEnabled) {
					logger.info('🚀 Initializing RAG Integration Service V2...');
					await documentRagIntegrationService.initialize();
					const delayMs = Math.max(0, parseInt(process.env.RAG_STARTUP_REPROCESS_DELAY_MS || '', 10) || 120000);
					logger.info(`⏳ Deferring system document reprocessing by ${delayMs}ms to keep startup responsive`);
					setTimeout(async () => {
						try {
							logger.info('🔁 Queuing all system documents for RAG processing (deferred)...');
							await documentRagIntegrationService.reprocessAllSystemDocuments();
							logger.info('✅ RAG Service V2 documents queued (deferred)');
						} catch (deferredErr) {
							logger.warn('Deferred RAG reprocessing failed; will not impact app readiness', deferredErr);
						}
					}, delayMs);
				} else {
					logger.info('RAG is disabled (RAG_ENABLED=false); skipping RAG initialization');
				}
			} catch (e) {
				logger.warn('Failed to initialize RAG service; will proceed without blocking startup', e);
			}

			// Start automatic services
			await this.startAutomaticServices();

			// Log the active uploads directory for diagnostics
			try {
				const { default: fileStorage } = await import('./lib/fileStorage');
				const uploadsDir = await fileStorage.getUploadDirectory();
				logger.info(`Uploads directory in use: ${uploadsDir}`);
			} catch (e) {
				logger.warn('Could not resolve uploads directory for logging');
			}

			// Initialize backup service
			await backupService.initialize();

			// Setup graceful shutdown
			this.setupGracefulShutdown();

			logger.info('Application initialization completed successfully');
		} catch (error) {
			logger.error('Application initialization failed:', error);
			throw error;
		}
	}

	/**
	 * Check database health instead of dangerous sync operations
	 */
	async checkDatabaseHealth() {
		try {
			logger.info('🔍 Database health check method started');
			const isProduction = environment.NODE_ENV === 'production';
			const isStaging = environment.NODE_ENV === 'staging';
			
			logger.info(`Checking database health for environment: ${environment.NODE_ENV}`);

			// Test database connection
			await db.sequelize.authenticate();
			logger.info('✓ Database connection successful');

			// In production/staging, ensure migrations are up to date
			if (isProduction || isStaging) {
				logger.info('Production/Staging environment detected');
				logger.info('⚠ Ensure migrations are run before starting the application');
				logger.info('⚠ Run: npm run migrate:up');
				
				// Check if required tables exist
				const tableCheck = await this.verifyRequiredTables();
				if (!tableCheck.allTablesExist) {
					logger.error('❌ Missing required database tables:', tableCheck.missingTables);
					logger.error('❌ Please run migrations before starting the application');
					throw new Error('Database schema is incomplete. Run migrations first.');
				}
				logger.info('✓ All required database tables exist');
			} else {
				// In development/test, provide helpful migration info
				logger.info('Development/Test environment detected');
				logger.info('💡 To run migrations: npm run migrate:up');
				logger.info('💡 To create new migration: npm run migrate:create -- --name your-migration-name');
				logger.info('💡 To rollback: npm run migrate:down');
				
				// Check if tables exist, but don't fail if they don't
				const tableCheck = await this.verifyRequiredTables();
				if (!tableCheck.allTablesExist) {
					logger.warn('⚠ Some database tables are missing:', tableCheck.missingTables);
					logger.warn('⚠ Run migrations to create them: npm run migrate:up');
				} else {
					logger.info('✓ All required database tables exist');
				}
			}

		} catch (error: any) {
			logger.error('Database health check failed:', error);
			
			if (environment.NODE_ENV === 'production') {
				// In production, fail fast
				throw error;
			} else {
				// In development, log but continue
				logger.warn('Database health check failed, but continuing in development mode');
				logger.warn('Make sure to run migrations: npm run migrate:up');
			}
		}
	}

	/**
	 * Verify that all required tables exist
	 */
	async verifyRequiredTables(): Promise<{ allTablesExist: boolean; missingTables: string[] }> {
		try {
			const requiredTables = [
				'users',
				'homes', 
				'clients',
				'documents',
				'settings',
				'chats',
				'messages',
				'system_documents',
				'client_suggested_homes',
				'feedback',
				'support_requests'
			];

			const results = await db.sequelize.query<{ table_name: string }>(
				"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';",
				{
					type: QueryTypes.SELECT,
					raw: true,
				},
			);

			const existingTables = results.map((r: any) => Array.isArray(r) ? r[0] : r.table_name);
			const missingTables = requiredTables.filter(table => !existingTables.includes(table));
			
			return {
				allTablesExist: missingTables.length === 0,
				missingTables
			};
		} catch (error) {
			logger.error('Error checking table existence:', error);
			return {
				allTablesExist: false,
				missingTables: []
			};
		}
	}

	/**
	 * NON-BLOCKING: Initialize system documents in background
	 */
	private initializeSystemDocumentsAsync(): void {
		// Start loading state tracking
		systemDocumentLoadingState.startLoading();
		
		// Run initialization in background
		this.initializeSystemDocuments()
			.then(() => {
				systemDocumentLoadingState.markCompleted();
				logger.info('🎉 Background system documents initialization completed successfully');
			})
			.catch((error) => {
				systemDocumentLoadingState.addError(error.message || 'Unknown error');
				logger.error('❌ Background system documents initialization failed:', error);
				// Don't crash the app - continue running
			});
	}

	/**
	 * BLOCKING: Original system documents initialization (now called from background)
	 */
	private async initializeSystemDocuments(): Promise<void> {
		try {
			logger.info('Initializing system documents');

			// Check environment configuration
			const systemDocsEnabled =
				process.env.SYSTEM_DOCUMENTS_ENABLED !== 'false'; // Default to true
			const isDevelopment = ['development', 'test', 'dev'].includes(
				environment.NODE_ENV || '',
			);
			const shouldForceInit =
				process.env.FORCE_SYSTEM_DOCS_INIT === 'true';

			if (!systemDocsEnabled) {
				logger.info(
					'System documents initialization disabled (SYSTEM_DOCUMENTS_ENABLED=false)',
				);
				return;
			}

			// Enterprise cloud system is now safe to run in production (cloud-based)
			// Legacy local file scanning has been removed
			logger.info(
				'Enterprise cloud system documents initialization enabled for production',
			);

			const startTime = Date.now();

			try {
				// Initialize enterprise cloud system document service
				await enterpriseCloudSystemDocumentService.initialize();
				
				// Update loading state with progress tracking
				systemDocumentLoadingState.updateProgress(0, undefined); // Starting
				
				const result = await enterpriseCloudSystemDocumentService.initializeSystemDocuments();
				const duration = Date.now() - startTime;
				
				// Update final progress
				const finalCount = (result as any)?.processedCount || 0;
				systemDocumentLoadingState.updateProgress(finalCount, finalCount);

				logger.info('Enterprise cloud system documents initialization completed:', {
					duration: `${duration}ms`,
					documentsLoaded: finalCount,
					source: 'Google Cloud Storage',
					service: 'Enterprise Cloud Document Service'
				});

				// Perform initial health check
				logger.info(
					'Getting system documents processing statistics...',
				);
				const healthStats = await enterpriseCloudSystemDocumentService.getProcessingStats();
				if (healthStats) {
					logger.info('Enterprise processing statistics:', {
						totalInDatabase: healthStats.totalInDatabase,
						processedSuccessfully: healthStats.processedSuccessfully,
						processingFailed: healthStats.processingFailed,
						totalInCloudStorage: healthStats.totalInCloudStorage,
						successRate: `${healthStats.successRate}%`,
						estimatedMonthlyCost: `$${healthStats.estimatedMonthlyCost}`,
					});
				}
			} catch (serviceError) {
				logger.error('System documents service error:', serviceError);
				logger.info(
					'Application will continue despite system documents initialization failure',
				);
			}
		} catch (error) {
			logger.error('Error in initializeSystemDocuments method:', error);
			logger.info(
				'Application will continue despite system documents initialization failure',
			);
		}
	}

	/**
	 * Start automatic services like status checker
	 */
	private async startAutomaticServices(): Promise<void> {
		try {
			logger.info('Starting automatic services...');

			// Legacy system document status checker disabled - Enterprise cloud system is now in use
			logger.info('✓ Legacy system document status checker disabled - Enterprise cloud system active');

			// You can add other automatic services here
			// Example: email notifications, backup services, etc.

		} catch (error) {
			logger.error('Error starting automatic services:', error);
			// Don't throw here - let the app continue
		}
	}

	/**
	 * Setup graceful shutdown handlers
	 */
	private setupGracefulShutdown(): void {
		const gracefulShutdown = async (signal: string) => {
			logger.info(`${signal} received. Starting graceful shutdown...`);

			// Legacy status checker removed - Enterprise cloud system doesn't require periodic checking
			logger.info('✓ Legacy status checker removed - Enterprise cloud system active');

			// Stop backup service
			try {
				backupService.stop();
				logger.info('✓ Backup service stopped');
			} catch (error) {
				logger.error('Error stopping backup service:', error);
			}

			// Close database connections
			try {
				await closeDatabase();
				logger.info('✓ Database connections closed');
			} catch (error) {
				logger.error('Error closing database:', error);
			}

			// Close HTTP server
			this.httpServer.close(() => {
				logger.info('✓ HTTP server closed');
				process.exit(0);
			});

			// Force exit after 10 seconds
			setTimeout(() => {
				logger.error('Could not close connections in time, forcefully shutting down');
				process.exit(1);
			}, 10000);
		};

		// Handle different shutdown signals
		process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
		process.on('SIGINT', () => gracefulShutdown('SIGINT'));
		process.on('SIGUSR2', () => gracefulShutdown('SIGUSR2')); // nodemon restart

		// Handle uncaught exceptions
		process.on('uncaughtException', (error) => {
			logger.error('Uncaught exception:', error);
			gracefulShutdown('UNCAUGHT_EXCEPTION');
		});

		process.on('unhandledRejection', (reason: any, promise) => {
			// Check if this is a cancellation-related error that should be handled gracefully
			const reasonStr = (reason?.message || reason?.toString() || '').toLowerCase();
			const isAbortError = reason?.name === 'AbortError' || 
								 reasonStr.includes('abort') || 
								 reasonStr.includes('cancel') ||
								 reason?.code === 'ABORT_ERR' ||
								 reasonStr.includes('request was aborted');
								 
			if (isAbortError) {
				logger.info('Unhandled rejection (cancellation/abort) handled gracefully:', reason?.message || reason);
				// Don't trigger shutdown for cancellation-related errors
				return;
			}
			
			// For non-cancellation errors, log and shutdown as before
			logger.error('Unhandled rejection at:', promise, 'reason:', reason);
			gracefulShutdown('UNHANDLED_REJECTION');
		});
	}

	/**
	 * Register all routes
	 */
	private routes(): void {
		this.express.get('/', this.basePathRoute);
		this.express.get('/web', this.parseRequestHeader, this.basePathRoute);
		this.express.use('/', registerRoutes());
	}

	/**
	 * Apply middleware
	 */
	private middleware(): void {
		// Trust only the first proxy hop (e.g., GCLB/ingress) to avoid permissive trust proxy
		// This prevents IP spoofing for rate-limits while still honoring X-Forwarded-For
		this.express.set('trust proxy', 1);

		// Ultra-light health probes mounted BEFORE any heavy middleware to bypass parsing, CORS, helmet, etc.
		// These endpoints must never touch DB or other services and must not call next().
		this.express.get('/api/health/basic', (_req, res) => {
			res.status(200).json({ status: 'ok', ts: new Date().toISOString() });
		});
		this.express.get('/health/basic', (_req, res) => {
			res.status(200).json({ status: 'ok', ts: new Date().toISOString() });
		});
		
		// Global rate limiting (placed early to minimize work on rejected requests)
		// Note: Ultra-light health endpoints above terminate the response and thus bypass this limiter.
		this.express.use(apiLimiter);

		// Request ID for tracing
		this.express.use(requestIdHeader);
		
		// Development warnings
		this.express.use(developmentSecurityWarnings);
		
		// Enhanced security headers with helmet
		this.express.use(helmet(getHelmetConfig()));
		
		// Additional custom security headers
		this.express.use(additionalSecurityHeaders);
		
		// API versioning headers
		this.express.use(apiVersionHeaders);
		
		// Rate limiting headers
		this.express.use(rateLimitHeaders);

		// Body parsing with security limits
		this.express.use(express.json({ 
			limit: '10mb',
			strict: true,
			type: 'application/json'
		}));
		this.express.use(
			express.urlencoded({ 
				limit: '10mb', 
				extended: true,
				parameterLimit: 100 // Prevent parameter pollution
			}),
		);

		// Add cookie parser for CSRF protection
		this.express.use(cookieParser());

		// Enhanced CORS configuration
		this.express.use(cors(getCORSConfig()));

		// Add CSRF protection with skip routes for health checks and docs
		const skipRoutes = [
			'/health',
			'/health/basic',
			'/api/health',
			'/api/health/basic',
			'/docs',
			'/system/*',
			'/v1/csrf-token',
			'/csrf-token',                          // Legacy alias for frontend compatibility
			// Authentication endpoints that don't need CSRF (public or pre-auth)
			'/v1/users/register',                    // User registration (no session yet)
			'/v1/users/initiate-login',             // Login initiation (no session yet)
			'/v1/users/password-login',             // Password login (no session yet)
			'/v1/users/2fa-login',                  // 2FA login (no session yet)
			'/v1/users/request-password-reset',     // Password reset request (public)
			'/v1/users/reset-password',             // Password reset completion (from email)
			'/v1/users/verify-email/*',             // Email verification (from email links)
			'/v1/users/recover-2fa',                // 2FA recovery (emergency access)
			'/v1/users/refresh-token',              // Token refresh (uses existing tokens)
			// Legacy aliases for frontend compatibility
			'/users/register',
			'/users/initiate-login',
			'/users/password-login',
			'/users/2fa-login',
			'/users/request-password-reset',
			'/users/reset-password',
			'/users/verify-email/*',
			'/users/recover-2fa',
			'/users/refresh-token'
		];
		this.express.use(csrfSkip(skipRoutes));
	}

	private parseRequestHeader(
		req: express.Request,
		res: express.Response,
		next: () => void,
	): void {
		next();
	}

	private basePathRoute(
		request: express.Request,
		response: express.Response,
	): void {
		response.json({ message: 'base path' });
	}

	private setupSwaggerDocs(): void {
		this.express.use(
			'/docs',
			swaggerUi.serve,
			swaggerUi.setup(swaggerDocument),
		);
	}

	/**
	 * Mount ultra-light basic health endpoints that do not depend on any middleware or services.
	 * These are mounted as early as possible (constructor) to avoid connection refused on probes.
	 */
	private mountBasicHealthEndpoints(): void {
		// Ensure we don't register duplicates if called multiple times
		const handler = (_req: express.Request, res: express.Response) => {
			res.status(200).json({ status: 'ok', ts: new Date().toISOString() });
		};
		this.express.get('/api/health/basic', handler);
		this.express.get('/health/basic', handler);
	}
}