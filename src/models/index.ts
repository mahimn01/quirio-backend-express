import { Sequelize } from 'sequelize-typescript';
import config from '../config/config';
import { User } from './user.model';
import { Home } from './home.model';
import { Client } from './client.model';
import { Document } from './document.model';
import { Settings } from './settings.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';
import { Chat } from './chat.model';
import { Message } from './message.model';

const env = process.env.NODE_ENV || 'development';
console.log('Current NODE_ENV:', env);
const dbConfig = config[env];

console.log('Using database configuration:', dbConfig);

const sequelize = new Sequelize({
  ...dbConfig,
  models: [User, Home, Client, Document, ClientSuggestedHomes, Settings, Chat, Message],
});

const db = {
  sequelize,
  Sequelize,
  User,
  Home,
  Client,
  Document,
  Settings,
  Chat,
  Message,
  ClientSuggestedHomes,
};

export type DbType = typeof db;
export default db;
