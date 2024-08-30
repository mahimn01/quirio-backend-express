import { Sequelize } from 'sequelize-typescript';
import config from '../config/config';
import { User } from './user.model';
import { Home } from './home.model';
import { Client } from './client.model';
import { Document } from './document.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';

const env = process.env.NODE_ENV || 'development';
console.log('Current NODE_ENV:', env);
const dbConfig = config[env];

if (!dbConfig) {
    console.error('Available configurations:', Object.keys(config));
    throw new Error(`Invalid environment: ${env}`);
}

console.log('Database configuration:', {
    database: dbConfig.database,
    username: dbConfig.username,
    host: dbConfig.host,
    port: dbConfig.port,
    dialect: dbConfig.dialect,
});

// const sequelize = new Sequelize({
// 	...dbConfig,
// 	models: [User, Home, Client, Document, ClientSuggestedHomes],
// });

const sequelize = new Sequelize({
    database: dbConfig.database,
    username: dbConfig.username,
	password: dbConfig.password || process.env.DB_PASSWORD,
    host: dbConfig.host,
    port: dbConfig.port,
    dialect: dbConfig.dialect as 'postgres',
    models: [User, Home, Client, Document, ClientSuggestedHomes],
    logging: console.log, // for debugging
	dialectOptions: {
        ssl: {
            require: true,
            rejectUnauthorized: false
        }
    },
});

sequelize.authenticate()
    .then(() => console.log('Database connection has been established successfully.'))
    .catch(err => console.error('Unable to connect to the database:', err));

const db = {
	sequelize,
	Sequelize,
	User,
	Home,
	Client,
	Document,
	ClientSuggestedHomes,
};

export type DbType = typeof db;
export default db;
