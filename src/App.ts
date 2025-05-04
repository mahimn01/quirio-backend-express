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
// import User from './models/user.model'; // Adjust this import path as needed
// import Client from './models/client.model'; // Adjust this import path as needed
// import Home from './models/home.model'; // Adjust this import path as needed
// import Document from './models/document.model';
// import Settings from './models/settings.model';
// import { ClientSuggestedHomes } from './models/clientSuggestedHomes.model';
import { apiLimiter } from './middleware/rateLimiter';
import db, { DbType } from './models';
import { Model } from 'sequelize-typescript';
import { QueryTypes } from 'sequelize';
import environment from './config/environment';
import { Server as SocketIOServer, Socket } from 'socket.io';
import logger from './config/logger';
import websocketService from './services/websocketService';
import defaultDocumentsService from './services/defaultDocumentsService';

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

		// connect to postgres database
		await connectDB();

		this.express = express();
		this.httpServer = http.createServer(this.express);

		// add all global middleware like cors
		this.middleware();

		// this.setupWebSocket(); // Add WebSocket setup
		websocketService.initialize(this.httpServer);

		// register the all routes
		this.routes();

		// add the middleware to handle error, make sure to add if after registering routes method
		this.express.use(addErrorHandler);
		this.express.use(apiLimiter); // Apply rate limiting to all routes

		// In a development/test environment, Swagger will be enabled.
		if (NODE_ENV && NODE_ENV !== 'prod') {
			this.setupSwaggerDocs();
		}

		// Sync the models with the database
		await this.syncAllModels();

		// Check if we're in development/test mode
		const isDevelopment = ['development', 'test', 'dev'].includes(
			environment.NODE_ENV || '',
		);
		const shouldForceInit = process.env.FORCE_DEFAULT_DOCS_INIT === 'true';

		// Initialize default documents for RAG system
		// In production, only run if specifically enabled and forced
		if (!isDevelopment && !shouldForceInit) {
			logger.info(
				'Default documents initialization skipped in production (without FORCE_DEFAULT_DOCS_INIT=true)',
			);
			return;
		}

		const startTime = Date.now();
		await defaultDocumentsService.initializeDefaultDocuments();
		const duration = Date.now() - startTime;

		logger.info(
			`Default documents initialization completed in ${duration}ms`,
		);
	}

	async syncAllModels() {
		try {
			const isProduction = environment.NODE_ENV === 'production';
			const shouldResetDB =
				environment.FORCE_DB_SYNC === 'true' && !isProduction;

			console.log(`Starting database sync. Reset mode: ${shouldResetDB}`);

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
			console.log('Models to synchronize:', modelNames);

			if (shouldResetDB) {
				// Only use force: true when explicitly resetting the database
				await db.sequelize.sync({ force: true });
				console.log('Database reset and synchronized.');
			} else {
				// First, sync without strict validation to allow column addition
				await db.sequelize.sync({ alter: true, hooks: false });
				console.log('Initial database sync complete.');

				// If needed, you can run a migration to fill missing values here
				try {
					// Example: Update any null userId values to a default user
					await db.sequelize.query(
						'UPDATE chats SET "userId" = \'default-user-id\' WHERE "userId" IS NULL',
					);
					console.log('Applied data fixes for new columns');
				} catch (migrationError) {
					console.error('Migration error:', migrationError);
				}

				// Finally, sync again with validation
				await db.sequelize.sync({ alter: true });
				console.log(
					'Final database synchronization with validation complete.',
				);
			}

			console.log('Synchronized models:');
			modelNames.forEach((modelName) => {
				console.log(`- ${modelName} synchronized`);
			});

			const results = await db.sequelize.query<{ table_name: string }>(
				"SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';",
				{
					type: QueryTypes.SELECT,
					raw: true,
				},
			);

			console.log(
				'Tables in database after sync:',
				results.map((r: { table_name: string }) => r.table_name),
			);
		} catch (error: any) {
			console.error('Error synchronizing models:', error);
			if (error.parent) {
				console.error('Database error details:', {
					code: error.parent.code,
					sql: error.sql,
					table: error.parent.table,
					column: error.parent.column,
				});
			}
		}
	}

	private async initializeDefaultDocuments(): Promise<void> {
		try {
			logger.info('Initializing default documents for RAG system');

			// Check environment variables for configuration
			const defaultDocsEnabled =
				process.env.DEFAULT_DOCUMENTS_ENABLED === 'true';

			if (!defaultDocsEnabled) {
				logger.info(
					'Default documents initialization skipped (DEFAULT_DOCUMENTS_ENABLED is not true)',
				);
				return;
			}

			// Check if we're in development/test mode
			const isDevelopment = ['development', 'test', 'dev'].includes(
				environment.NODE_ENV || '',
			);
			const shouldForceInit =
				process.env.FORCE_DEFAULT_DOCS_INIT === 'true';

			// In production, only run if specifically enabled and forced
			if (!isDevelopment && !shouldForceInit) {
				logger.info(
					'Default documents initialization skipped in production (without FORCE_DEFAULT_DOCS_INIT=true)',
				);
				return;
			}

			const startTime = Date.now();

			try {
				await defaultDocumentsService.initializeDefaultDocuments();
				const duration = Date.now() - startTime;
				logger.info(
					`Default documents initialization completed in ${duration}ms`,
				);
			} catch (serviceError) {
				logger.error(
					`Default documents service error: ${serviceError instanceof Error ? serviceError.message : String(serviceError)}`,
				);
				logger.error(
					`Stack trace: ${serviceError instanceof Error ? serviceError.stack : 'No stack trace available'}`,
				);
				logger.info(
					'Application will continue despite default documents initialization failure',
				);
			}
		} catch (error) {
			logger.error('Error in initializeDefaultDocuments method:', error);
			logger.error(
				`Stack trace: ${error instanceof Error ? error.stack : 'No stack trace available'}`,
			);
			// Allow application to continue even with errors
			logger.info(
				'Application will continue despite default documents initialization failure',
			);
		}
	}

	/**
	 * here register your all routes
	 */
	private routes(): void {
		this.express.get('/', this.basePathRoute);
		this.express.get('/web', this.parseRequestHeader, this.basePathRoute);
		this.express.use('/', registerRoutes());
	}

	/**
	 * here you can apply your middlewares
	 */
	private middleware(): void {
		// support application/json type post data
		// support application/x-www-form-urlencoded post data
		// Helmet can help protect your app from some well-known web vulnerabilities by setting HTTP headers appropriately.
		this.express.use(helmet({ contentSecurityPolicy: false }));
		this.express.use(express.json({ limit: '100mb' }));
		this.express.use(
			express.urlencoded({ limit: '100mb', extended: true }),
		);
		// add multiple cors options as per your use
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
		// parse request header
		// console.log(req.headers.access_token);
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
