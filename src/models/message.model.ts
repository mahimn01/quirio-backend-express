// models/message.model.ts
import { Model, DataTypes, Sequelize } from 'sequelize';

// Message status enum
export enum MessageStatus {
	// User message states
	CREATING = 'creating', // Initial state when creating message
	SENDING = 'sending', // User message being sent
	SENT = 'sent', // Successfully delivered

	// AI response states
	THINKING = 'thinking', // AI is preparing response (initial state)
	STREAMING = 'streaming', // AI is actively generating text

	// Tool usage states
	TOOL_STARTING = 'tool_starting', // AI is initiating a tool
	TOOL_RUNNING = 'tool_running', // AI is executing a tool
	TOOL_COMPLETE = 'tool_complete', // Tool execution completed

	// Final phases
	FINISHING = 'finishing', // Wrapping up the response
	PROCESSING = 'processing', // Processing general operations (backward compatibility)
	COMPLETE = 'complete', // Fully completed
	ERROR = 'error', // Error occurred
}

// Message attachment interface
export interface MessageAttachment {
	id: string;
	type: string;
	url?: string;
	name?: string;
	size?: number;
	mimeType?: string;
	metadata?: Record<string, any>;
	[key: string]: any; // Allow for additional properties
}

// Custom JSONB getter/setter functions
function getJsonGetter(field: string) {
	return function (this: any) {
		const value = this.getDataValue(field);
		if (typeof value === 'string') {
			try {
				return JSON.parse(value);
			} catch (e) {
				return value;
			}
		}
		return value;
	};
}

function getJsonSetter(field: string) {
	return function (this: any, value: any) {
		if (value === null || value === undefined) {
			this.setDataValue(field, null);
		} else if (typeof value === 'object') {
			this.setDataValue(field, value);
		} else if (typeof value === 'string') {
			try {
				// Attempt to parse if it's a JSON string
				const parsed = JSON.parse(value);
				this.setDataValue(field, parsed);
			} catch (e) {
				// If not valid JSON, store as is
				this.setDataValue(field, value);
			}
		} else {
			this.setDataValue(field, value);
		}
	};
}

export class Message extends Model {
	public id!: string;
	public chatId!: string; // This is critical - must match the foreign key name
	public text!: string;
	public isBot!: boolean;
	public status!: MessageStatus;
	public attachments?: any[];
	public toolCalls?: any[];
	public toolResults?: any[];
	public uiControls?: any;
	public readonly createdAt!: Date;
	public readonly updatedAt!: Date;

	// Fields for streaming
	public streamSequence!: number;
	public streamComplete!: boolean;
	public processingComplete!: boolean;
	public errorMessage?: string;

	// Enhanced toJSON method to ensure proper serialization
	toJSON(): any {
		const values = super.toJSON();

		// Ensure toolCalls is properly serialized
		if (values.toolCalls) {
			// Make sure it's an array
			if (!Array.isArray(values.toolCalls)) {
				values.toolCalls = [];
			}
		}

		// Ensure other JSON fields are properly serialized
		['attachments', 'toolResults', 'uiControls'].forEach((field) => {
			if (values[field] && typeof values[field] === 'string') {
				try {
					values[field] = JSON.parse(values[field]);
				} catch (e) {
					// If parsing fails, keep as is
				}
			}
		});

		return values;
	}
}

export function initMessageModel(sequelize: Sequelize): void {
	Message.init(
		{
			id: {
				type: DataTypes.UUID,
				defaultValue: DataTypes.UUIDV4,
				primaryKey: true,
			},
			chatId: {
				type: DataTypes.UUID,
				allowNull: false,
			},
			text: {
				type: DataTypes.TEXT,
				allowNull: false,
			},
			isBot: {
				type: DataTypes.BOOLEAN,
				allowNull: false,
			},
			status: {
				type: DataTypes.ENUM(...Object.values(MessageStatus)),
				defaultValue: MessageStatus.CREATING,
			},
			attachments: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('attachments'),
				set: getJsonSetter('attachments'),
			},
			toolCalls: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('toolCalls'),
				set: getJsonSetter('toolCalls'),
			},
			toolResults: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('toolResults'),
				set: getJsonSetter('toolResults'),
			},
			uiControls: {
				type: DataTypes.JSONB,
				allowNull: true,
				get: getJsonGetter('uiControls'),
				set: getJsonSetter('uiControls'),
			},
			streamSequence: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
			},
			streamComplete: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
			},
			processingComplete: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
			},
			errorMessage: {
				type: DataTypes.STRING,
				allowNull: true,
			},
		},
		{
			sequelize,
			tableName: 'messages',
			indexes: [{ fields: ['chatId'] }, { fields: ['status'] }],
		},
	);
}
