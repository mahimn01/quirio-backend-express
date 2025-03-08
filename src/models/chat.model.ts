// models/chat.model.ts
import { Model, DataTypes, Sequelize } from 'sequelize';
import { Message } from './message.model';

export class Chat extends Model {
  public id!: string;
  public userId!: string;
  public title!: string;
  public lastMessage?: string;
  public messageCount!: number;
  public settings!: any;
  public clientId?: string;
  public claudeThreadId?: string;
  public readonly createdAt!: Date;
  public readonly updatedAt!: Date;

  // New fields
  public activeStreamingId?: string; // ID of currently streaming message
  public lastActivity!: Date;
  public status!: 'active' | 'idle' | 'archived';
}

export function initChatModel(sequelize: Sequelize): void {
  Chat.init(
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
      },
      userId: {
        type: DataTypes.STRING,
        allowNull: false,
		defaultValue: 'system' // Add a default value
      },
      title: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      lastMessage: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },
      messageCount: {
        type: DataTypes.INTEGER,
        defaultValue: 0,
      },
      settings: {
        type: DataTypes.JSONB,
        defaultValue: {},
      },
      clientId: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      claudeThreadId: {
        type: DataTypes.STRING,
        allowNull: true,
      },
      activeStreamingId: {
        type: DataTypes.UUID,
        allowNull: true,
      },
      lastActivity: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
      },
      status: {
        type: DataTypes.ENUM('active', 'idle', 'archived'),
        defaultValue: 'active',
      },
    },
    {
      sequelize,
      tableName: 'chats',
      indexes: [
        { fields: ['userId'] },
        { fields: ['clientId'] },
        { fields: ['lastActivity'] },
      ],
    }
  );

//   Chat.hasMany(Message, {
//     foreignKey: 'chatId',
//     as: 'messages',
//   });
}