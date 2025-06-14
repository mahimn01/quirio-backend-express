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
	},
);

const connectDB = async (): Promise<void> => {
	try {
		await sequelize.authenticate();
		console.log('PostgreSQL connected successfully');
		console.log(`Connected to database: ${environment.DB_NAME}`);
		console.log(`Using username: ${environment.DB_USERNAME}`);
		console.log(`Database host: ${environment.DB_HOST}`);
		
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
		process.exit(1);
	}
};

export { sequelize, connectDB };