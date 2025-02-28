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
import apiLimiter from './middleware/rateLimiter';
import db, { DbType } from './models';
import { Model } from 'sequelize-typescript';
import { QueryTypes } from 'sequelize';
import environment from './config/environment';
import { Server as SocketIOServer, Socket } from 'socket.io';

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

		this.setupWebSocket(); // Add WebSocket setup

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
	}

	private setupWebSocket(): void {
		this.io = new SocketIOServer(this.httpServer, {
			cors: {
				origin: ['http://localhost:3000'],
				methods: ['GET', 'POST'],
				credentials: true
			},
			path: '/socket.io'
		});
	
		// Basic connection handling
		this.io.on('connection', (socket: Socket) => {
			console.log('Client connected:', socket.id);
	
			socket.on('joinChat', (chatId: string) => {
				socket.join(chatId);
				console.log(`Socket ${socket.id} joined chat ${chatId}`);
			});
	
			socket.on('disconnect', () => {
				console.log('Client disconnected:', socket.id);
			});
		});
	
		// Add to express middleware
		this.express.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
			req.io = this.io;
			next();
		});
	}

	async syncAllModels() {
        try {
            const isProduction = environment.NODE_ENV === 'production';
            const shouldResetDB = environment.FORCE_DB_SYNC === 'true' && !isProduction;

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
                }
            );

            const modelNames = modelEntries.map(([name]) => name);
            console.log('Models to synchronize:', modelNames);

            if (shouldResetDB) {
                // Only use force: true when explicitly resetting the database
                await db.sequelize.sync({ force: true });
                console.log('Database reset and synchronized.');
            } else {
                // For normal operation, use alter: true to safely apply changes
                await db.sequelize.sync({ alter: true });
                console.log('Database synchronized with alter mode.');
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
                }
            );

            console.log(
                'Tables in database after sync:',
                results.map((r: { table_name: string }) => r.table_name)
            );
        } catch (error) {
            console.error('Error synchronizing models:', error);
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
