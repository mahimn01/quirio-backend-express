// models/chat.model.ts
import { Model, DataTypes, Sequelize } from 'sequelize';
import { Message } from './message.model';

export const DEFAULT_CHAT_TITLE = 'New Chat';

export class Chat extends Model {
	public id!: string;
	public userId!: string;
	public title!: string; // Ensure this uses the default below
	public summary?: string; // Optional: Add a summary field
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
				defaultValue: 'system', // Add a default value
			},
			title: {
				type: DataTypes.STRING,
				allowNull: false,
				defaultValue: DEFAULT_CHAT_TITLE, // Set the default title
			},
			summary: {
				// Optional: Add if you want a summary
				type: DataTypes.TEXT,
				allowNull: true,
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
		},
	);

	//   Chat.hasMany(Message, {
	//     foreignKey: 'chatId',
	//     as: 'messages',
	//   });
}
