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
				field: 'id'
			},
			userId: {
				type: DataTypes.STRING,
				allowNull: false,
				defaultValue: 'system', // Add a default value
				field: 'user_id'
			},
			title: {
				type: DataTypes.STRING,
				allowNull: false,
				defaultValue: DEFAULT_CHAT_TITLE, // Set the default title
				field: 'title'
			},
			summary: {
				// Optional: Add if you want a summary
				type: DataTypes.TEXT,
				allowNull: true,
				field: 'summary'
			},
			lastMessage: {
				type: DataTypes.STRING(255),
				allowNull: true,
				field: 'last_message'
			},
			messageCount: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'message_count'
			},
			settings: {
				type: DataTypes.JSONB,
				defaultValue: {},
				field: 'settings'
			},
			clientId: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'client_id'
			},
			claudeThreadId: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'claude_thread_id'
			},
			activeStreamingId: {
				type: DataTypes.UUID,
				allowNull: true,
				field: 'active_streaming_id'
			},
			lastActivity: {
				type: DataTypes.DATE,
				defaultValue: DataTypes.NOW,
				field: 'last_activity'
			},
			status: {
				type: DataTypes.ENUM('active', 'idle', 'archived'),
				defaultValue: 'active',
				field: 'status'
			},
			createdAt: {
                type: DataTypes.DATE,
                allowNull: false,
                defaultValue: DataTypes.NOW,
                field: 'created_at'  // Force the field mapping
            },
            updatedAt: {
                type: DataTypes.DATE,
                allowNull: false,
                defaultValue: DataTypes.NOW,
                field: 'updated_at'  // Force the field mapping
            },
		},
		{
			sequelize,
			tableName: 'chats',
			timestamps: true,           
			createdAt: 'created_at',    
			updatedAt: 'updated_at',    
			underscored: true,          
			indexes: [
				{ fields: ['user_id'] },      
				{ fields: ['client_id'] },    
				{ fields: ['last_activity'] }, 
			],
		},
	);

	//   Chat.hasMany(Message, {
	//     foreignKey: 'chatId',
	//     as: 'messages',
	//   });
}
