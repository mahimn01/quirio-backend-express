// models/message.model.ts
import { Model, DataTypes, Sequelize } from 'sequelize';

// Message status enum - enhanced with additional gathering phases
export enum MessageStatus {
	CREATING = 'creating',
	THINKING = 'thinking',
	GATHERING = 'gathering', // Initial knowledge gathering
	GATHERING_DEEP = 'gathering_deep', // Added for deep knowledge dives
	SYNTHESIZING = 'synthesizing', // Added for knowledge synthesis
	FORMING = 'forming', // Transition to response phase
	STREAMING = 'streaming',
	PROCESSING = 'processing',
	TOOL_STARTING = 'tool_starting',
	TOOL_RUNNING = 'tool_running',
	TOOL_COMPLETE = 'tool_complete',
	FINISHING = 'finishing',
	SENT = 'sent',
	ERROR = 'error',
}

// Message phases for clearer frontend representation
export enum MessagePhase {
	THINKING = 'thinking',
	KNOWLEDGE = 'knowledge',
	KNOWLEDGE_DEEP = 'knowledge_deep', // Added for deeper knowledge exploration
	RESPONSE = 'response',
	COMPLETE = 'complete',
}

// Message attachment interface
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

// Enhanced knowledge source interface
export interface KnowledgeSource {
	id: string;
	type: string; // e.g., 'market_data', 'property_listing', 'document'
	title: string;
	content: string;
	confidence: number;
	timestamp: Date;
	metadata?: Record<string, any>;
}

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
	public phase!: MessagePhase; // Added explicit phase tracking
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

	// New fields for enhanced knowledge gathering
	public gatheredKnowledge?: string; // Structured knowledge gathered during knowledge phase
	public knowledgeSources?: KnowledgeSource[]; // Sources of knowledge with confidence scores
	public knowledgeToolResults?: any[]; // Results from knowledge gathering tools
	public knowledgeProgress?: number; // Progress percentage for frontend display
	public knowledgeSummary?: string; // Concise summary of gathered knowledge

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
		[
			'attachments',
			'toolResults',
			'uiControls',
			'knowledgeSources',
			'knowledgeToolResults',
		].forEach((field) => {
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
			phase: {
				type: DataTypes.ENUM(...Object.values(MessagePhase)),
				defaultValue: MessagePhase.THINKING,
				allowNull: false,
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
			// New fields for enhanced knowledge gathering
			gatheredKnowledge: {
				type: DataTypes.TEXT,
				allowNull: true,
			},
			knowledgeSources: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('knowledgeSources'),
				set: getJsonSetter('knowledgeSources'),
			},
			knowledgeToolResults: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('knowledgeToolResults'),
				set: getJsonSetter('knowledgeToolResults'),
			},
			knowledgeProgress: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
			},
			knowledgeSummary: {
				type: DataTypes.TEXT,
				allowNull: true,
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
			indexes: [
                { fields: ['chatId'] }, 
                { fields: ['status'] },
                { fields: ['phase'] } // Added index for phase queries
            ],
		},
	);
}
