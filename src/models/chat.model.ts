import {
	Table,
	Column,
	Model,
	DataType,
	ForeignKey,
	BelongsTo,
	HasMany,
} from 'sequelize-typescript';
import { User } from './user.model';
import { Message } from './message.model';
import { Optional } from 'sequelize';

export interface ChatSettings {
	tools: {
		enabled: boolean;
		selectedTools: string[];
		customSettings?: Record<string, unknown>;
	};
	files?: unknown[];
	homes?: unknown[];
	clientContext?: {
		enabled: boolean;
		clientId?: string;
		contextType: string;
	};
}

export interface ChatAttributes {
	id: string;
	title: string;
	lastMessage?: string;
	createdAt: Date;
	updatedAt: Date;
	messageCount: number;
	settings: ChatSettings;
	userId: string;
	clientId?: string;
	openaiThreadId?: string; // OpenAI thread ID field (legacy)
	claudeThreadId?: string; // New field for Claude conversation tracking
}

export type ChatCreationAttributes = Optional<
	ChatAttributes,
	'id' | 'createdAt' | 'updatedAt'
>;

@Table({
	tableName: 'chats',
	timestamps: true,
	underscored: true,
})
export class Chat extends Model<ChatAttributes, ChatCreationAttributes> {
	@Column({
		type: DataType.UUID,
		defaultValue: DataType.UUIDV4,
		primaryKey: true,
	})
	id!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	title!: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	lastMessage?: string;

	@Column({
		type: DataType.INTEGER,
		defaultValue: 0,
	})
	messageCount!: number;

	@Column({
		type: DataType.JSONB,
		allowNull: false,
		defaultValue: {
			tools: {
				enabled: false,
				selectedTools: [],
			},
		},
	})
	settings!: ChatSettings;

	@Column({
		type: DataType.UUID,
		allowNull: true,
	})
	clientId?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		comment: 'OpenAI thread ID for persistent conversation context (legacy)'
	})
	openaiThreadId?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		comment: 'Claude conversation tracking ID'
	})
	claudeThreadId?: string;

	@ForeignKey(() => User)
	@Column({
		type: DataType.UUID,
		allowNull: false,
	})
	userId!: string;

	@BelongsTo(() => User)
	user!: User;

	@HasMany(() => Message)
	messages!: Message[];
}

export default Chat;