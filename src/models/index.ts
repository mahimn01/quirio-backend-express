// models/index.ts
import { Sequelize } from 'sequelize-typescript';
import config from '../config/config';
import { User } from './user.model';
import { Home } from './home.model';
import { Client } from './client.model';
import { Document } from './document.model';
import { Settings } from './settings.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';
import { Chat, initChatModel } from './chat.model';
import { Message, MessageStatus, initMessageModel } from './message.model';
import { SystemDocument } from './systemDocument.model';
import { RagProcessingQueue } from './ragProcessingQueue.model';
import { DeedHistory } from './deedHistory.model';
import { MortgageHistory } from './mortgageHistory.model';
import { PropertyTaxHistory } from './propertyTaxHistory.model';

const env = process.env.NODE_ENV || 'development';
console.log('Current NODE_ENV:', env);
const appConfig = config[env];

console.log('Using database configuration:', { ...appConfig.db, password: appConfig.db.password ? '********' : undefined });

// Initialize the Sequelize instance
// Models referenced in associations (e.g. Home's @HasMany) must be registered here
const sequelize = new Sequelize({
  ...appConfig.db,
  models: [
    User, Home, Client, Document, ClientSuggestedHomes, Settings,
    SystemDocument, RagProcessingQueue,
    DeedHistory, MortgageHistory, PropertyTaxHistory,
  ],
});

// Initialize Chat and Message models manually
console.log('Initializing Chat and Message models...');
initChatModel(sequelize);
initMessageModel(sequelize);

// Now set up associations (only after both models are initialized)
console.log('Setting up associations...');
Chat.hasMany(Message, {
  foreignKey: 'chatId',
  as: 'messages',
  onDelete: 'CASCADE',
});

Message.belongsTo(Chat, {
  foreignKey: 'chatId',
  as: 'chat',
});

console.log('Models initialized and associations established successfully');

// Create database object with all models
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
  MessageStatus,
  SystemDocument,
  RagProcessingQueue,
};

export type DbType = typeof db;
export default db;