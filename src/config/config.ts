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

	return environment.DATABASE_URL
		? {
				url: environment.DATABASE_URL,
				dialect: environment.DB_DIALECT as Dialect,
			}
		: {
				username: environment.DB_USERNAME,
				password: environment.DB_PASSWORD,
				database: environment.DB_NAME,
				host: environment.DB_HOST,
				port: Number(environment.DB_PORT),
				dialect: environment.DB_DIALECT as Dialect,
			};
};

const config: Config = {
	development: createConfig('development'),
	test: createConfig('test'),
	production: createConfig('production'),
};

export default config;
