// config/database.ts - FIXED VERSION with Secrets Manager Integration
//
// RECOMMENDATION: Disable verbose SQL logging in production by setting DB_LOG_SQL=false in your environment.
// For performance and security, only enable SQL logging for debugging or slow query analysis (set DB_LOG_SLOW_MS to e.g. 2000).
// Example (production .env):
//   DB_LOG_SQL=false
//   DB_LOG_SLOW_MS=2000
import { Sequelize } from 'sequelize';
import environment, { initializeSecrets } from './environment';
import { getDatabaseSSLConfig } from './ssl';

console.log('Current NODE_ENV:', environment.NODE_ENV);
console.log('Database connection details:', {
	database: environment.DB_NAME,
	username: environment.DB_USERNAME,
	host: environment.DB_HOST,
	port: environment.DB_PORT,
	dialect: environment.DB_DIALECT,
});

// Configure conditional SQL logging (logs only slow queries if enabled)
const SLOW_SQL_MS = Number(process.env.DB_LOG_SLOW_MS || 2000);
const ENABLE_SQL_LOG = String(process.env.DB_LOG_SQL || '').toLowerCase() === 'true';
const ENABLE_RAG_SQL_LOG = String(process.env.DB_LOG_RAG || '').toLowerCase() === 'true';
const sqlLogger = ENABLE_SQL_LOG
	? (sql: string, timing?: number) => {
		// Suppress connection keep-alives
		if (sql.includes('SELECT 1+1')) return;
		// Suppress RAG queue maintenance queries unless explicitly enabled
		if (!ENABLE_RAG_SQL_LOG && /rag_processing_queue/.test(sql)) return;
		const truncatedSql = sql.length > 160 ? sql.substring(0, 160) + '...' : sql;
		if (typeof timing === 'number') {
			if (timing >= SLOW_SQL_MS) {
				console.log(`[SQL ${timing}ms] ${truncatedSql}`);
			}
		} else {
			console.log(`[SQL] ${truncatedSql}`);
		}
	}
	: false as any;

const sequelize = new Sequelize(
	environment.DB_NAME,
	environment.DB_USERNAME,
	environment.DB_PASSWORD,
	{
		host: environment.DB_HOST,
		port: Number(environment.DB_PORT),
		dialect: environment.DB_DIALECT as 'postgres',
		logging: environment.NODE_ENV === 'test' ? false : sqlLogger,
		
		// Optimized connection pooling for 200+ concurrent users + RAG processing
		pool: {
			// Lower defaults in production to reduce DB contention across pods
			max: Number(process.env.DB_POOL_MAX) || (environment.NODE_ENV === 'development' ? 40 : 12),
			min: Number(process.env.DB_POOL_MIN) || (environment.NODE_ENV === 'development' ? 5 : 2),
			acquire: environment.NODE_ENV === 'development' ? 45000 : 30000,
			idle: environment.NODE_ENV === 'development' ? 30000 : 10000,
			evict: 2000
		},
		
		// Connection timeout and retry settings - optimized for high concurrency
		retry: {
			max: 4,
			timeout: environment.NODE_ENV === 'development' ? 90000 : 45000,
			backoffBase: 500,
			backoffExponent: 1.5
		},
		
		// SSL and security settings
		dialectOptions: {
			ssl: getDatabaseSSLConfig(),
			
			// Connection timeouts - tightened for resiliency under load
			connectTimeout: environment.NODE_ENV === 'development' ? 90000 : 30000,
			acquireTimeout: environment.NODE_ENV === 'development' ? 90000 : 30000,
			timeout: environment.NODE_ENV === 'development' ? 90000 : 30000,
			
			// Keep alive settings - optimized for high concurrency
			keepAlive: true,
			keepAliveInitialDelayMillis: 0,
			
			// Statement timeouts - slightly lower in production to prevent pile-ups
			statement_timeout: environment.NODE_ENV === 'development' ? 60000 : 30000,
			query_timeout: environment.NODE_ENV === 'development' ? 60000 : 30000,
			idle_in_transaction_session_timeout: environment.NODE_ENV === 'development' ? 45000 : 30000,
			
			// Additional performance settings for high concurrency
			application_name: 'quirio-backend',
			...(environment.NODE_ENV === 'development' && {
				// Local development optimizations
				shared_preload_libraries: 'pg_stat_statements',
				log_min_duration_statement: 1000, // Log slow queries (1s+)
				tcp_keepalives_idle: 600,          // Keep connections alive
				tcp_keepalives_interval: 30,
				tcp_keepalives_count: 3
			})
		},
		
		// Additional Sequelize options for production
		define: {
			timestamps: true,    // Add createdAt and updatedAt by default
			underscored: false,  // Use camelCase instead of snake_case
			paranoid: false,     // Don't use soft deletes by default
			freezeTableName: true // Don't pluralize table names
		},
		
		// Benchmarking and performance monitoring
		// Enable benchmarking when SQL logging is enabled to capture timings
		benchmark: ENABLE_SQL_LOG,
		
		// Query optimization settings
		isolationLevel: 'READ_COMMITTED', // Default isolation level
		
		// Timezone handling
		timezone: '+00:00', // Use UTC
	});

const connectDB = async (): Promise<void> => {
	try {
		// Initialize secrets from Google Cloud Secret Manager first (production/staging only)
		await initializeSecrets();

		// After secrets are loaded, refresh LlamaParse keys (if service already imported as singleton elsewhere)
		try {
			const { default: documentProcessingService } = await import('../services/ai/rag/documentProcessingService');
			if (typeof (documentProcessingService as any).refreshLlamaParseKeys === 'function') {
				(documentProcessingService as any).refreshLlamaParseKeys();
				const health = (documentProcessingService as any).llamaHealth?.() || (documentProcessingService as any).getLlamaHealth?.();
				if (health) console.log('LlamaParse health after secrets load:', health);
			}
		} catch (e) {
			console.log('Could not refresh LlamaParse keys (service may not be imported yet):', e instanceof Error ? e.message : e);
		}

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
			
			// Enhanced pool monitoring for development and high-load scenarios
			if (environment.NODE_ENV === 'development') {
				// Detailed health report every 30 seconds in development
				setInterval(() => {
					logConnectionPoolHealth();
				}, 30000);
			} else {
				// Basic monitoring every 60 seconds in production/staging
				setInterval(() => {
					const stats = getConnectionPoolStats();
					if (stats.health === 'warning' || stats.health === 'critical') {
						logConnectionPoolHealth();
					}
				}, 60000);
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
 * Get current connection pool statistics with enhanced metrics
 */
function getConnectionPoolStats(): {
	size: number;
	available: number;
	using: number;
	waiting: number;
	utilization: string;
	health: 'excellent' | 'good' | 'warning' | 'critical';
} {
	try {
		const connectionManager = (sequelize as any).connectionManager;
		const pool = connectionManager?.pool;
		
		if (!pool) {
			return { 
				size: 0, 
				available: 0, 
				using: 0, 
				waiting: 0, 
				utilization: '0%',
				health: 'critical' 
			};
		}
		
		const size = pool.size || 0;
		const available = pool.available || 0;
		const using = pool.using || 0;
		const waiting = pool.waiting || 0;
		
		// Calculate utilization percentage
		const maxConnections = environment.NODE_ENV === 'development' ? 300 : 250;
		const utilization = size > 0 ? Math.round((using / maxConnections) * 100) : 0;
		
		// Determine health status
		let health: 'excellent' | 'good' | 'warning' | 'critical';
		if (waiting > 10 || utilization > 90) {
			health = 'critical';
		} else if (waiting > 5 || utilization > 75) {
			health = 'warning';
		} else if (utilization > 50) {
			health = 'good';
		} else {
			health = 'excellent';
		}
		
		return {
			size,
			available,
			using,
			waiting,
			utilization: `${utilization}%`,
			health
		};
	} catch (error) {
		console.log('Error getting connection pool stats:', error instanceof Error ? error.message : String(error));
		return { 
			size: 0, 
			available: 0, 
			using: 0, 
			waiting: 0, 
			utilization: '0%',
			health: 'critical' 
		};
	}
}

/**
 * Log detailed connection pool health report
 */
function logConnectionPoolHealth(): void {
	const stats = getConnectionPoolStats();
	const maxConnections = environment.NODE_ENV === 'development' ? 300 : 250;
	const minConnections = environment.NODE_ENV === 'development' ? 20 : 15;
	
	const healthEmoji = {
		excellent: '💚',
		good: '💛',
		warning: '🧡',
		critical: '🔴'
	}[stats.health];
	
	console.log(`${healthEmoji} Connection Pool Health: ${stats.health.toUpperCase()}`);
	console.log(`📊 Pool Stats: ${stats.using}/${maxConnections} active (${stats.utilization}), ${stats.available} available, ${stats.waiting} waiting`);
	console.log(`⚙️  Pool Config: min=${minConnections}, max=${maxConnections}, env=${environment.NODE_ENV}`);
	
	if (stats.health === 'warning' || stats.health === 'critical') {
		console.warn('⚠️  High connection pool usage detected!');
		console.warn('💡 Consider scaling or optimizing queries if this persists');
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

export { sequelize, connectDB, getConnectionPoolStats, logConnectionPoolHealth, closeDatabase };