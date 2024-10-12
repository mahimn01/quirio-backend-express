import { Sequelize } from 'sequelize-typescript';
import config from '../config/config';
import { User } from './user.model';
import { Home } from './home.model';
import { Client } from './client.model';
import { Document } from './document.model';
import { Settings } from './settings.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';

const env = process.env.NODE_ENV || 'development';
console.log('Current NODE_ENV:', env);
const dbConfig = config[env];

console.log('Using database configuration:', dbConfig);

const sequelize = new Sequelize({
	...dbConfig,
	models: [User, Home, Client, Document, ClientSuggestedHomes, Settings],
});

// console.log("force sync.")
// sequelize.sync({ force: true }); // Force Syncing because we are still using the Typesequelize Code for Models.
// const sequelize = new Sequelize({
// 	database: dbConfig.database,
// 	username: dbConfig.username,
// 	password: dbConfig.password || process.env.DB_PASSWORD,
// 	host: dbConfig.host,
// 	port: dbConfig.port,
// 	dialect: dbConfig.dialect as 'postgres',
// 	models: [User, Home, Client, Document, ClientSuggestedHomes],
// 	logging: console.log, // for debugging
// });

sequelize
	.authenticate()
	.then(() =>
		console.log('Database connection has been established successfully.'),
	)
	.catch((err) => {
		console.error('Unable to connect to the database:', err);
		process.exit(1); // Exit the process if the database connection fails
	});

const db = {
	sequelize,
	Sequelize,
	User,
	Home,
	Client,
	Document,
	Settings,
	ClientSuggestedHomes,
};

export type DbType = typeof db;
export default db;
