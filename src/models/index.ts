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
import { Feedback } from './feedback.model';
import { SupportRequest } from './supportRequest.model';
import { RagProcessingQueue } from './ragProcessingQueue.model';

const env = process.env.NODE_ENV || 'development';
console.log('Current NODE_ENV:', env);
const dbConfig = config[env];

console.log('Using database configuration:', dbConfig);

// Initialize the Sequelize instance
const sequelize = new Sequelize({
  ...dbConfig,
  models: [
    User, 
    Home, 
    Client, 
    Document, 
    ClientSuggestedHomes, 
    Settings,
    SystemDocument,
    Feedback,
    SupportRequest,
    RagProcessingQueue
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

Chat.belongsTo(User, {
  foreignKey: 'userId',  // This matches the userId field in your Chat model
  as: 'user',
});

User.hasMany(Chat, {
  foreignKey: 'userId',
  as: 'chats',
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
  Feedback,
  SupportRequest,
  RagProcessingQueue,
};

export type DbType = typeof db;
export default db;