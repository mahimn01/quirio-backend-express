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
import { DeedHistory } from './deedHistory.model';
import { MortgageHistory } from './mortgageHistory.model';
import { PropertyTaxHistory } from './propertyTaxHistory.model';
import { MessageEvent, initMessageEventModel } from './messageEvent.model';

const env = process.env.NODE_ENV || 'development';
console.log('Current NODE_ENV:', env);
const dbConfig = config[env];

console.log('Using database configuration:', dbConfig);

// Conditional logging (this instance is what the RAG service uses)
const ENABLE_SQL_LOG = String(process.env.DB_LOG_SQL || '').toLowerCase() === 'true';
const ENABLE_RAG_SQL_LOG = String(process.env.DB_LOG_RAG || '').toLowerCase() === 'true';
const SLOW_SQL_MS = Number(process.env.DB_LOG_SLOW_MS || 2000);
const loggingFn = ENABLE_SQL_LOG
  ? (sql: string, timing?: number) => {
      if (sql.includes('SELECT 1+1')) return; // suppress keepalive
      if (!ENABLE_RAG_SQL_LOG && /rag_processing_queue/.test(sql)) return; // suppress noisy RAG maintenance
      const truncated = sql.length > 160 ? sql.slice(0, 160) + '...' : sql;
      if (typeof timing === 'number') {
        if (timing >= SLOW_SQL_MS) console.log(`[SQL ${timing}ms] ${truncated}`);
      } else {
        console.log(`[SQL] ${truncated}`);
      }
    }
  : false;

// Initialize the Sequelize instance
const sequelize = new Sequelize({
  ...dbConfig,
  logging: loggingFn,
  benchmark: ENABLE_SQL_LOG,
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
    RagProcessingQueue,
    DeedHistory,
    MortgageHistory,
    PropertyTaxHistory
  ],
});

// Initialize Chat and Message models manually
console.log('Initializing Chat and Message models...');
initChatModel(sequelize);
initMessageModel(sequelize);
initMessageEventModel(sequelize);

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
  DeedHistory,
  MortgageHistory,
  PropertyTaxHistory,
  MessageEvent,
};

export type DbType = typeof db;
export default db;