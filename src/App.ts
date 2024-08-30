import cors from 'cors';
import express from 'express';
import http from 'http';
import helmet from 'helmet';
import 'dotenv/config';
import swaggerUi from 'swagger-ui-express';
import swaggerDocument from '../swagger.json';
import registerRoutes from './routes';
import addErrorHandler from './middleware/error-handler';
import { connectDB, sequelize } from './config/database';
import User from './models/user.model'; // Adjust this import path as needed
import Client from './models/client.model'; // Adjust this import path as needed
import Home from './models/home.model'; // Adjust this import path as needed
import Document from './models/document.model';
import { ClientSuggestedHomes } from './models/clientSuggestedHomes.model';
import apiLimiter from './middleware/rateLimiter';

export default class App {
	public express!: express.Application;
	public httpServer!: http.Server;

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

	private async syncAllModels() {
		const models = [User, Client, Home, Document, ClientSuggestedHomes];
		const forceDrop = process.env.FORCE_DB_SYNC === 'true';
		
		console.log(`Starting database sync. Force drop: ${forceDrop}`);
		console.log(`Database URL: ${process.env.DATABASE_URL}`);
		
		try {
			await sequelize.authenticate();
			console.log('Database connection has been established successfully.');
			
			await sequelize.sync({ force: forceDrop });
			console.log(`Synchronized ${models.length} models successfully.`);
			
			// Log the list of synchronized models
			models.forEach(model => {
				console.log(`- ${model.name} synchronized`);
			});
	
			// Query the database to check if the tables exist
			const tables = await sequelize.getQueryInterface().showAllTables();
			console.log('Existing tables:', tables);
		} catch (error) {
			console.error('Error synchronizing models:', error);
			throw error;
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
