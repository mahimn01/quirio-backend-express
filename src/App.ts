// app.ts - Updated initialization with automatic status checker

import cors from 'cors';
import express from 'express';
import http from 'http';
import helmet from 'helmet';
import 'dotenv/config';
import swaggerUi from 'swagger-ui-express';
import swaggerDocument from '../swagger.json';
import registerRoutes from './routes';
import addErrorHandler from './middleware/error-handler';
import { connectDB } from './config/database';
import { apiLimiter } from './middleware/rateLimiter';
import db, { DbType } from './models';
import { Model } from 'sequelize-typescript';
import { QueryTypes } from 'sequelize';
import environment from './config/environment';
import { Server as SocketIOServer, Socket } from 'socket.io';
import logger from './config/logger';
import websocketService from './services/websocketService';
import SystemDocumentsService from './services/systemDocumentService';
import SystemDocumentStatusChecker from './services/systemDocumentStatusChecker';

export default class App {
	public express!: express.Application;
	public httpServer!: http.Server;
	private io?: SocketIOServer;

	constructor() {
		this.express = express();
		this.httpServer = http.createServer(this.express);
	}

	public async init(): Promise<void> {
		const { NODE_ENV } = process.env;

		try {
			// Connect to postgres database
			await connectDB();

			this.express = express();
			this.httpServer = http.createServer(this.express);

			// Add all global middleware like cors
			this.middleware();

			// Initialize WebSocket
			websocketService.initialize(this.httpServer);

			// Register all routes
			this.routes();

			// Add error handling middleware
			this.express.use(addErrorHandler);
			this.express.use(apiLimiter);

			// Setup Swagger in development/test
			if (NODE_ENV && NODE_ENV !== 'prod') {
				this.setupSwaggerDocs();
			}

			// Sync database models
			await this.syncAllModels();

			// Initialize system documents
			await this.initializeSystemDocuments();

			// Start automatic status checker
			await this.startAutomaticServices();

			// Setup graceful shutdown
			this.setupGracefulShutdown();

			logger.info('Application initialization completed successfully');
		} catch (error) {
			logger.error('Application initialization failed:', error);
			throw error;
		}
	}

	async syncAllModels() {
		try {
			const isProduction = environment.NODE_ENV === 'production';
			const shouldResetDB =
				environment.FORCE_DB_SYNC === 'true' && !isProduction;

			logger.info(`Starting database sync. Reset mode: ${shouldResetDB}`);

			type ModelKey = Exclude<keyof DbType, 'sequelize' | 'Sequelize'>;
			type ModelValue = DbType[ModelKey];

			const modelEntries = Object.entries(db).filter(
				(entry): entry is [ModelKey, ModelValue] => {
					const [key, value] = entry;
					return (
						key !== 'sequelize' &&
						key !== 'Sequelize' &&
						typeof value === 'function' &&
						value.prototype instanceof Model
					);
				},
			);

			const modelNames = modelEntries.map(([name]) => name);
			logger.info('Models to synchronize:', modelNames);

			if (shouldResetDB) {
				await db.sequelize.sync({ force: true });
				logger.info('Database reset and synchronized.');
			} else {
				// Initial sync with alter to allow schema changes
				await db.sequelize.sync({ alter: true, hooks: false });
				logger.info('Initial database sync complete.');

				// Apply any necessary data migrations
				try {
					// Example migration for new columns
					await db.sequelize.query(
						'UPDATE chats SET "userId" = \'default-user-id\' WHERE "userId" IS NULL',
					);
					logger.info('Applied data fixes for new columns');
				} catch (migrationError) {
					logger.warn(
						'Migration error (may be expected):',
						migrationError,
					);
				}

				// Final sync with validation
				await db.sequelize.sync({ alter: true });
				logger.info('Final database synchronization complete.');
			}

			// Verify tables were created
			const results = await db.sequelize.query<{ table_name: string }>(
				"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';",
				{
					type: QueryTypes.SELECT,
					raw: true,
				},
			);

			const tableNames = results.map(
				(r: { table_name: string }) => r.table_name,
			);
			logger.info('Tables in database after sync:', tableNames);

			// Verify SystemDocument table was created
			if (tableNames.includes('system_documents')) {
				logger.info('✓ SystemDocument table created successfully');
			} else {
				logger.warn(
					'⚠ SystemDocument table not found - check model registration',
				);
			}
		} catch (error: any) {
			logger.error('Error synchronizing models:', error);
			if (error.parent) {
				logger.error('Database error details:', {
					code: error.parent.code,
					sql: error.sql,
					table: error.parent.table,
					column: error.parent.column,
				});
			}
			throw error;
		}
	}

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

			// In production, only run if forced
			if (!isDevelopment && !shouldForceInit) {
				logger.info(
					'System documents initialization skipped in production (set FORCE_SYSTEM_DOCS_INIT=true to enable)',
				);
				return;
			}

			const startTime = Date.now();

			try {
				const result =
					await SystemDocumentsService.initializeSystemDocuments();
				const duration = Date.now() - startTime;

				logger.info('System documents initialization completed:', {
					duration: `${duration}ms`,
					total: result.total,
					processed: result.processed,
					skipped: result.skipped,
					failed: result.failed,
				});

				// Log any failures for attention
				if (result.failed > 0) {
					logger.warn(
						`${result.failed} system documents failed to process`,
					);
					result.details
						.filter((d) => d.status === 'failed')
						.forEach((d) =>
							logger.warn(`Failed: ${d.filePath} - ${d.error}`),
						);
				}

				// Perform initial health check
				logger.info(
					'Performing initial health check on system documents...',
				);
				const healthStats =
					await SystemDocumentsService.performBulkHealthCheck();
				logger.info('Health check completed:', {
					total: healthStats.total,
					healthy: healthStats.healthy,
					unhealthy: healthStats.unhealthy,
				});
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

			// Start the system document status checker
			const statusCheckerEnabled = process.env.STATUS_CHECKER_ENABLED !== 'false';
			
			if (statusCheckerEnabled) {
				SystemDocumentStatusChecker.start();
				logger.info('✓ System document status checker started');
			} else {
				logger.info('System document status checker disabled');
			}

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
		const gracefulShutdown = (signal: string) => {
			logger.info(`${signal} received. Starting graceful shutdown...`);

			// Stop automatic services
			try {
				SystemDocumentStatusChecker.stop();
				logger.info('✓ Status checker stopped');
			} catch (error) {
				logger.error('Error stopping status checker:', error);
			}

			// Close database connections
			try {
				db.sequelize.close();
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

		process.on('unhandledRejection', (reason, promise) => {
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
		this.express.use(helmet({ contentSecurityPolicy: false }));
		this.express.use(express.json({ limit: '100mb' }));
		this.express.use(
			express.urlencoded({ limit: '100mb', extended: true }),
		);

		const corsOptions = {
			origin: [
				'http://localhost:3000',
				'http://localhost:8080/',
				'http://example.com/',
				'http://127.0.0.1:8080',
			],
		};
		this.express.use(cors(corsOptions));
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
}