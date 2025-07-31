// config/database.ts - FIXED VERSION
import { Sequelize } from 'sequelize';
import environment from './environment';

console.log('Current NODE_ENV:', environment.NODE_ENV);
console.log('Database connection details:', {
	database: environment.DB_NAME,
	username: environment.DB_USERNAME,
	host: environment.DB_HOST,
	port: environment.DB_PORT,
	dialect: environment.DB_DIALECT,
});

const sequelize = new Sequelize(
	environment.DB_NAME,
	environment.DB_USERNAME,
	environment.DB_PASSWORD,
	{
		host: environment.DB_HOST,
		port: Number(environment.DB_PORT),
		dialect: environment.DB_DIALECT as 'postgres',
		logging: environment.NODE_ENV === 'test' ? false : console.log,
		
		// Production-ready connection pooling
		pool: {
			max: 25,           // Maximum number of connections in pool
			min: 5,            // Minimum number of connections in pool
			acquire: 60000,    // Maximum time to get connection (60 seconds)
			idle: 10000,       // Maximum time connection can be idle before release (10 seconds)
			evict: 1000        // Time to run eviction to free up connections (1 second)
		},
		
		// Connection timeout and retry settings
		retry: {
			max: 3,            // Maximum retry attempts
			timeout: 60000,    // Timeout for connection attempts
			backoffBase: 1000, // Base time for exponential backoff
			backoffExponent: 2 // Exponent for exponential backoff
		},
		
		// SSL and security settings
		dialectOptions: {
			ssl: environment.NODE_ENV === 'production' ? {
				require: true,
				rejectUnauthorized: false // For managed databases like AWS RDS
			} : false,
			
			// Connection timeouts
			connectTimeout: 60000,       // Connection timeout (60 seconds)
			acquireTimeout: 60000,       // Query timeout (60 seconds)
			timeout: 60000,              // Query execution timeout
			
			// Keep alive settings
			keepAlive: true,
			keepAliveInitialDelayMillis: 0,
			
			// Statement timeouts for safety
			statement_timeout: 30000,             // 30 second statement timeout
			query_timeout: 30000,                 // 30 second query timeout
			idle_in_transaction_session_timeout: 30000, // 30 second idle transaction timeout
		},
		
		// Additional Sequelize options for production
		define: {
			timestamps: true,    // Add createdAt and updatedAt by default
			underscored: false,  // Use camelCase instead of snake_case
			paranoid: false,     // Don't use soft deletes by default
			freezeTableName: true // Don't pluralize table names
		},
		
		// Benchmarking and performance monitoring
		benchmark: environment.NODE_ENV !== 'production', // Disable in production for performance
		
		// Query optimization settings
		isolationLevel: 'READ_COMMITTED', // Default isolation level
		
		// Timezone handling
		timezone: '+00:00', // Use UTC
	},
);

const connectDB = async (): Promise<void> => {
	try {
		// Test connection with timeout
		const connectionTimeout = setTimeout(() => {
			throw new Error('Database connection timeout after 30 seconds');
		}, 30000);

		await sequelize.authenticate();
		clearTimeout(connectionTimeout);

		console.log('PostgreSQL connected successfully');
		console.log(`Connected to database: ${environment.DB_NAME}`);
		console.log(`Using username: ${environment.DB_USERNAME}`);
		console.log(`Database host: ${environment.DB_HOST}`);
		
		// Log connection pool configuration safely
		try {
			const connectionManager = (sequelize as any).connectionManager;
			if (connectionManager && connectionManager.pool && connectionManager.pool.config) {
				const poolConfig = connectionManager.pool.config;
				console.log('Connection pool configuration:', {
					max: poolConfig.max || 'N/A',
					min: poolConfig.min || 'N/A',
					acquire: poolConfig.acquire || 'N/A',
					idle: poolConfig.idle || 'N/A',
					evict: poolConfig.evict || 'N/A'
				});
			} else {
				console.log('Connection pool not yet initialized, will be available after first query');
			}
		} catch (poolError) {
			console.log('Could not read connection pool config:', poolError instanceof Error ? poolError.message : String(poolError));
		}
		
		// Set up connection pool monitoring
		setupConnectionPoolMonitoring();
		
		// REMOVED: sequelize.sync({ force: true }) - THIS WAS DANGEROUS!
		
		// Only run migrations check in production/staging
		if (environment.NODE_ENV === 'production' || environment.NODE_ENV === 'staging') {
			console.log('✓ Database connected - migrations should be run separately');
		} else if (environment.NODE_ENV === 'development') {
			console.log('✓ Database connected - run migrations manually with: npm run migrate');
		} else if (environment.NODE_ENV === 'test') {
			// For tests, we'll handle this differently
			console.log('✓ Test database connected');
		}
		
	} catch (error) {
		console.error('PostgreSQL connection error:', error);
		console.error('Environment variables:');
		console.error(`NODE_ENV: ${environment.NODE_ENV}`);
		console.error(`DB_NAME: ${environment.DB_NAME}`);
		console.error(`DB_USERNAME: ${environment.DB_USERNAME}`);
		console.error(`DB_HOST: ${environment.DB_HOST}`);
		console.error(`DB_PORT: ${environment.DB_PORT}`);
		
		// In production, retry connection instead of exiting immediately
		if (environment.NODE_ENV === 'production') {
			console.log('Production environment detected. Retrying connection in 5 seconds...');
			setTimeout(() => {
				connectDB().catch((retryError) => {
					console.error('Database connection retry failed:', retryError);
					process.exit(1);
				});
			}, 5000);
		} else {
			process.exit(1);
		}
	}
};

/**
 * Set up connection pool monitoring and health checks
 */
function setupConnectionPoolMonitoring(): void {
	try {
		const connectionManager = (sequelize as any).connectionManager;
		
		if (connectionManager && connectionManager.pool) {
			const pool = connectionManager.pool;
			
			// Log pool statistics every 30 seconds in development
			if (environment.NODE_ENV === 'development') {
				setInterval(() => {
					try {
						console.log('Connection Pool Stats:', {
							size: pool.size || 0,
							available: pool.available || 0,
							using: pool.using || 0,
							waiting: pool.waiting || 0
						});
					} catch (statsError) {
						console.log('Could not get pool stats:', statsError instanceof Error ? statsError.message : String(statsError));
					}
				}, 30000);
			}
			
			// Set up pool event handlers safely
			try {
				pool.on('create', (resource: any) => {
					console.log('New database connection created');
				});
				
				pool.on('destroy', (resource: any) => {
					console.log('Database connection destroyed');
				});
				
				pool.on('error', (error: Error) => {
					console.error('Connection pool error:', error);
				});
			} catch (eventError) {
				console.log('Could not set up pool event handlers:', eventError instanceof Error ? eventError.message : String(eventError));
			}
		} else {
			console.log('Connection pool monitoring will be set up after first database query');
		}
	} catch (monitoringError) {
		console.log('Connection pool monitoring setup failed:', monitoringError instanceof Error ? monitoringError.message : String(monitoringError));
	}
}

/**
 * Get current connection pool statistics
 */
function getConnectionPoolStats(): {
	size: number;
	available: number;
	using: number;
	waiting: number;
} {
	try {
		const connectionManager = (sequelize as any).connectionManager;
		const pool = connectionManager?.pool;
		
		if (!pool) {
			return { size: 0, available: 0, using: 0, waiting: 0 };
		}
		
		return {
			size: pool.size || 0,
			available: pool.available || 0,
			using: pool.using || 0,
			waiting: pool.waiting || 0
		};
	} catch (error) {
		console.log('Error getting connection pool stats:', error instanceof Error ? error.message : String(error));
		return { size: 0, available: 0, using: 0, waiting: 0 };
	}
}

/**
 * Gracefully close database connections
 */
async function closeDatabase(): Promise<void> {
	try {
		await sequelize.close();
		console.log('Database connections closed successfully');
	} catch (error) {
		console.error('Error closing database connections:', error);
		throw error;
	}
}

export { sequelize, connectDB, getConnectionPoolStats, closeDatabase };