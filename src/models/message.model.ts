// models/message.model.ts
import { Model, DataTypes, Sequelize } from 'sequelize';

// Message status enum - enhanced with additional gathering phases
// Message status enum - enhanced with additional gathering phases
export enum MessageStatus {
	CREATING = 'creating',
	SENT = 'sent',
	STREAMING = 'streaming',
	THINKING = 'thinking',
	THINKING_BLOCK_COMPLETE = 'thinking_block_complete',
	THINKING_COMPLETE = 'thinking_complete',
	GATHERING = 'gathering',
	GATHERING_DEEP = 'gathering_deep',
	SYNTHESIZING = 'synthesizing',
	TOOL_STARTING = 'tool_starting',
	TOOL_RUNNING = 'tool_running',
	TOOL_COMPLETE = 'tool_complete',
	TOOL_ERROR = 'tool_error',
	PROCESSING = 'processing',
	FORMING = 'forming',
	FINISHING = 'finishing',
	ERROR = 'error',
	DELETED = 'deleted',
	  // Add the missing statuses used in assistantService.ts
    RESPONDING = 'responding', // Used during response generation 
    COMPLETED = 'completed',   // Used to mark message as fully completed
	CANCELLED = 'cancelled',
	IN_PROGRESS = "IN_PROGRESS",
}

// Message phases for clearer frontend representation
export enum MessagePhase {
	THINKING = 'thinking',
	KNOWLEDGE = 'knowledge',
	KNOWLEDGE_DEEP = 'knowledge_deep', // Added for deeper knowledge exploration
	SYNTHESIZING = 'synthesizing',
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
	[key: string]: any; // Allow for additional properties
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
	public chatId!: string;
	public text!: string;
	public isBot!: boolean;
	public status!: MessageStatus;
	public phase!: MessagePhase;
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
  
	// Knowledge gathering fields
	public gatheredKnowledge?: string;
	public knowledgeSources?: KnowledgeSource[];
	public knowledgeToolResults?: any[];
	public knowledgeProgress?: number;
	public knowledgeSummary?: string;
	
	// Extended thinking fields
	public hasThinking?: boolean;
	public thinkingContent?: string;
	public thinkingStatus?: string;
	public thinkingProgress?: number;
	public thinkingBudget?: number;
	public thinkingStartedAt?: Date;
	public thinkingCompletedAt?: Date;
	public thinkingUpdatedAt?: Date;
	public thinkingTokens?: number;
	public toolCallPositions?: Map<string, number>;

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
			// Added fields to persist thinking, tool call positions, and parallel metrics
			thinkingContent: {
				type: DataTypes.TEXT,
				allowNull: true,
			},
			thinkingStatus: {
				type: DataTypes.STRING,
				allowNull: true,
			},
			thinkingProgress: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
			},
			thinkingTokens: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
			},
			thinkingStartedAt: {
				type: DataTypes.DATE,
				allowNull: true,
			},
			thinkingCompletedAt: {
				type: DataTypes.DATE,
				allowNull: true,
			},
			thinkingUpdatedAt: {
				type: DataTypes.DATE,
				allowNull: true,
			},
			toolCallPositions: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('toolCallPositions'),
				set: getJsonSetter('toolCallPositions'),
			},
			parallelToolsUsed: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
			},
			parallelToolCount: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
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
