// config/config.ts - UPDATED AND FIXED
import environment from './environment';
import { Dialect } from 'sequelize';

interface DbConfig {
	username?: string;
	password?: string;
	database?: string;
	host?: string;
	port?: number;
	dialect: Dialect;
	url?: string;
	dialectOptions?: {
		ssl?: {
			require: boolean;
			rejectUnauthorized: boolean;
		} | boolean;
	};
}

type Config = Record<string, DbConfig>;

const createConfig = (env: string): DbConfig => {
	console.log(`Creating config for environment: ${env}`);
	
	const baseConfig = {
		username: environment.DB_USERNAME,
		password: environment.DB_PASSWORD,
		host: environment.DB_HOST || 'localhost',
		port: Number(environment.DB_PORT) || 5432,
		dialect: (environment.DB_DIALECT as Dialect) || 'postgres',
	};

	switch (env) {
		case 'development':
			return {
				...baseConfig,
				database: environment.DB_NAME || 'your_app_dev',
			};
		
		case 'test':
			return {
				...baseConfig,
				database: `${environment.DB_NAME || 'your_app'}_test`,
			};
		
		case 'staging':
			return {
				...baseConfig,
				database: environment.DB_NAME || 'your_app_staging',
				dialectOptions: {
					ssl: environment.DB_SSL === 'true' ? {
						require: true,
						rejectUnauthorized: false
					} : false
				}
			};
		
		case 'production':
			return {
				...baseConfig,
				database: environment.DB_NAME || 'your_app_prod',
				dialectOptions: {
					ssl: environment.DB_SSL === 'true' ? {
						require: true,
						rejectUnauthorized: false
					} : false
				}
			};
		
		default:
			// Fallback to development config
			console.warn(`Unknown environment: ${env}, falling back to development`);
			return {
				...baseConfig,
				database: environment.DB_NAME || 'your_app_dev',
			};
	}
};

const config: Config = {
	development: createConfig('development'),
	test: createConfig('test'),
	staging: createConfig('staging'),
	production: createConfig('production'),
};

console.log('Final config for environment:', environment.NODE_ENV);

export default config;