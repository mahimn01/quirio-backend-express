import { Sequelize } from 'sequelize-typescript';
import config from '../config/config';
import { User } from './user.model';
import { Home } from './home.model';
import { Client } from './client.model';
import { Document } from './document.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';

const env = process.env.NODE_ENV || 'development';
const dbConfig = config[env];

if (!dbConfig) {
	throw new Error(`Invalid environment: ${env}`);
}

const sequelize = new Sequelize({
	...dbConfig,
	models: [User, Home, Client, Document, ClientSuggestedHomes],
});

sequelize.addModels([User, Client, Home, Document, ClientSuggestedHomes]);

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
