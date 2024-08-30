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
}

type Config = Record<string, DbConfig>;

const createConfig = (env: string): DbConfig => {
	console.log(`Creating config for environment: ${env}`);
	console.log('Environment variables:', {
		DB_USERNAME: environment.DB_USERNAME,
		DB_NAME: environment.DB_NAME,
		DB_HOST: environment.DB_HOST,
		DB_PORT: environment.DB_PORT,
		DB_DIALECT: environment.DB_DIALECT,
		DATABASE_URL: environment.DATABASE_URL,
	});

	if (env === 'test') {
		return {
			username: environment.DB_USERNAME,
			password: environment.DB_PASSWORD,
			database: `${environment.DB_NAME}_test`,
			host: environment.DB_HOST,
			port: Number(environment.DB_PORT),
			dialect: environment.DB_DIALECT as Dialect,
		};
	}

	// Prefer individual parameters over DATABASE_URL
	if (
		environment.DB_USERNAME &&
		environment.DB_PASSWORD &&
		environment.DB_NAME
	) {
		console.log('Using individual config parameters');
		return {
			username: environment.DB_USERNAME,
			password: environment.DB_PASSWORD,
			database: environment.DB_NAME,
			host: environment.DB_HOST,
			port: Number(environment.DB_PORT),
			dialect: environment.DB_DIALECT as Dialect,
		};
	} else if (environment.DATABASE_URL) {
		console.log('Using DATABASE_URL for configuration');
		return {
			url: environment.DATABASE_URL,
			dialect: environment.DB_DIALECT as Dialect,
		};
	} else {
		throw new Error(
			'Invalid database configuration. Please provide either individual parameters or DATABASE_URL.',
		);
	}
};

const config: Config = {
	development: createConfig('development'),
	test: createConfig('test'),
	production: createConfig('production'),
};

console.log('Final config:', JSON.stringify(config, null, 2));

export default config;
