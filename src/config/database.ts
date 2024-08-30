import { Sequelize } from 'sequelize';
import environment from './environment';

const sequelize = new Sequelize(
	environment.NODE_ENV === 'test'
		? `${environment.DB_NAME}_test`
		: environment.DB_NAME,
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
		if (environment.NODE_ENV === 'test') {
			await sequelize.sync({ force: true });
			console.log('Test database synced');
		}
	} catch (error) {
		console.error('PostgreSQL connection error:', error);
		process.exit(1);
	}
};

export { sequelize, connectDB };
