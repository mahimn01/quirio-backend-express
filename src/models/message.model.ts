// models/message.model.ts
import { Model, DataTypes, Sequelize } from 'sequelize';
import { PropertyDetail } from '../services/property/types';

export interface WebSearchResultItem {
	title: string;
	url: string;
	content?: string; // Snippet or main content
	score?: number;
	raw_content?: string; // Optional raw content
}

export interface WebSearchBatchResult {
	queryUsed: string;
	answer?: string; // Tavily's AI answer
	results: WebSearchResultItem[];
	search_id?: string; // Optional ID from Tavily
	timestamp?: string; // When the search was performed
}

// Message status enum - enhanced with additional gathering phases
// Message status enum - enhanced with additional gathering phases
export enum MessageStatus {
	CREATING = 'creating',
	SENT = 'sent',
	STREAMING = 'streaming',
	// Thinking statuses
	THINKING = 'thinking', // General thinking state
	THINKING_BLOCK_COMPLETE = 'thinking_block_complete', // Claude internal event
	THINKING_COMPLETE = 'thinking_complete', // Thinking phase finished
	// Gathering statuses
	GATHERING = 'gathering', // General gathering (can be KG or HG)
	GATHERING_DEEP = 'gathering_deep', // Deeper KG iteration
	SYNTHESIZING = 'synthesizing', // KG Synthesis phase
	// Tool statuses
	TOOL_STARTING = 'tool_starting',
	TOOL_RUNNING = 'tool_running',
	TOOL_COMPLETE = 'tool_complete',
	TOOL_ERROR = 'tool_error',
	// Response generation statuses
	PROCESSING = 'processing', // General backend processing
	FORMING = 'forming', // AI is formulating the response text
	RESPONDING = 'responding', // Actively generating/streaming response
	// Final states
	FINISHING = 'finishing', // Post-response processing
	COMPLETED = 'completed', // Final success state
	ERROR = 'error', // General error state
	CANCELLED = 'cancelled', // User or system cancelled
	DELETED = 'deleted', // Soft delete maybe
	// Legacy/Other
	IN_PROGRESS = 'in_progress', // Generic progress, maybe replace with specific ones
}

// Message phases for clearer frontend representation
export enum MessagePhase {
	SETUP = 'setup', // Initial phase before processing
	INTENT = 'intent', // Classifying intent
	GATHERING = 'gathering', // Combined KG/HG phase
	KNOWLEDGE = 'knowledge', // Specific KG sub-phase
	KNOWLEDGE_DEEP = 'knowledge_deep',
	HOME_GATHERING = 'home_gathering', // Specific HG sub-phase
	SYNTHESIZING = 'synthesizing', // KG synthesis sub-phase
	THINKING = 'thinking', // Response generation thinking sub-phase
	RESPONSE = 'response', // Response generation action/text sub-phase
	COMPLETE = 'complete', // Final state
	ERROR = 'error',
	STANDARD = 'STANDARD', // Error state
}

// Message attachment interface
// Message attachment interface
export interface MessageAttachment {
	id: string;
	type: string; // e.g., 'listing', 'file', 'link'
	url?: string;
	name?: string;
	size?: number;
	mimeType?: string;
	metadata?: Record<string, any>;
	// Claude specific additions if needed
	content_type?: string;
	source?: {
		type: 'base64';
		media_type: string;
		data: string;
	};
	[key: string]: any; // Allow for additional properties
}

// Enhanced knowledge source interface
export interface KnowledgeSource {
	id: string; // Unique ID for the source piece
	type: string; // e.g., 'document_chunk', 'web_result', 'tool_result_item'
	title: string; // Title of the source document or page
	content: string; // The actual text content used
	confidence: number; // Confidence score (0-1) if available from RAG
	timestamp: Date; // When the source was retrieved/processed
	metadata?: {
		toolCallId?: string; // ID of the tool call that generated this
		source?: string; // Original source URI or identifier (e.g., file name, URL)
		documentType?: string; // Category of document
		originalScore?: number; // Raw score from retrieval
		itemId?: string; // ID within a batch result
		indexInBatch?: number;
		extractionMethod?: string;
		isError?: boolean;
		contentType?: string; // 'json', 'text' etc. for generic tool results
		topics?: string[]; // Extracted topics
		[key: string]: any; // Allow other metadata
	};
	[key: string]: any; // Allow other properties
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
	public hasKnowledgeGathering?: boolean;
	public knowledgeStartedAt?: Date;
	public thinkingSignature?: string;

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

	// Home Gathering Fields (JSONB for arrays/objects)
	public hasHomeGathering?: boolean; // Flag if HG was attempted
	public homeStartedAt?: Date;
	public homeDataResults?: PropertyDetail[]; // Array of properties found (JSONB)
	public homeProgress?: number; // 0-100 progress (optional)

	// Saved Homes Fields
	public savedHomeIds?: string[]; // Array of home IDs that were saved during this message
	public hasSavedHomes?: boolean; // Flag if any homes were saved
	public homesSavedAt?: Date; // When homes were saved
	public savedHomesCount?: number; // Number of homes saved (for quick stats)

	public hasEncryptedThinking?: boolean;
	public encryptedThinking?: string;
	public thinkingSummary?: string;
	public interleavedThinking?: boolean;
	public parallelToolsUsed?: boolean;
	public parallelToolCount?: number;
	public maxOutputTokens?: number;

	// Web Search Fields (JSONB for arrays/objects)
	public webSearchResults?: WebSearchBatchResult[] | null; // Array of search results (JSONB, Nullable)

	// Claude 4 Stop Message Fields - Request tracking for cancellation
	public requestId?: string; // Claude API request ID for stream management
	public claudeMessageId?: string; // Claude's internal message ID
	public cancellationReason?: string; // Why the message was cancelled
	public cancelledAt?: Date; // When the message was cancelled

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
			'savedHomeIds',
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
				field: 'id',
			},
			chatId: {
				type: DataTypes.UUID,
				allowNull: false,
				field: 'chat_id',
			},
			text: {
				type: DataTypes.TEXT,
				allowNull: false,
				field: 'text',
			},
			isBot: {
				type: DataTypes.BOOLEAN,
				allowNull: false,
				field: 'is_bot',
			},
			status: {
				type: DataTypes.ENUM(...Object.values(MessageStatus)),
				defaultValue: MessageStatus.CREATING,
				field: 'status',
			},
			phase: {
				type: DataTypes.ENUM(...Object.values(MessagePhase)),
				defaultValue: MessagePhase.THINKING,
				allowNull: false,
				field: 'phase',
			},
			attachments: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('attachments'),
				set: getJsonSetter('attachments'),
				field: 'attachments',
			},
			toolCalls: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('toolCalls'),
				set: getJsonSetter('toolCalls'),
				field: 'tool_calls',
			},
			toolResults: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('toolResults'),
				set: getJsonSetter('toolResults'),
				field: 'tool_results',
			},
			uiControls: {
				type: DataTypes.JSONB,
				allowNull: true,
				get: getJsonGetter('uiControls'),
				set: getJsonSetter('uiControls'),
				field: 'ui_controls',
			},
			// New fields for enhanced knowledge gathering
			gatheredKnowledge: {
				type: DataTypes.TEXT,
				allowNull: true,
				field: 'gathered_knowledge',
			},
			knowledgeSources: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('knowledgeSources'),
				set: getJsonSetter('knowledgeSources'),
				field: 'knowledge_sources',
			},
			knowledgeToolResults: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('knowledgeToolResults'),
				set: getJsonSetter('knowledgeToolResults'),
				field: 'knowledge_tool_results',
			},
			knowledgeProgress: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'knowledge_progress',
			},
			knowledgeSummary: {
				type: DataTypes.TEXT,
				allowNull: true,
				field: 'knowledge_summary',
			},
			streamSequence: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'stream_sequence',
			},
			streamComplete: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
				field: 'stream_complete',
			},
			processingComplete: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
				field: 'processing_complete',
			},
			errorMessage: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'error_message',
			},
			// Added fields to persist thinking, tool call positions, and parallel metrics
			thinkingContent: {
				type: DataTypes.TEXT,
				allowNull: true,
				field: 'thinking_content',
			},
			thinkingStatus: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'thinking_status',
			},
			thinkingProgress: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'thinking_progress',
			},
			thinkingTokens: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'thinking_tokens',
			},
			thinkingSignature: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'thinking_signature',
			},
			hasEncryptedThinking: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
				field: 'has_encrypted_thinking',
			},
			encryptedThinking: {
				type: DataTypes.TEXT,
				allowNull: true,
				field: 'encrypted_thinking',
			},
			thinkingSummary: {
				type: DataTypes.TEXT,
				allowNull: true,
				field: 'thinking_summary',
			},
			interleavedThinking: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
				field: 'interleaved_thinking',
			},
			thinkingStartedAt: {
				type: DataTypes.DATE,
				allowNull: true,
				field: 'thinking_started_at',
			},
			thinkingCompletedAt: {
				type: DataTypes.DATE,
				allowNull: true,
				field: 'thinking_completed_at',
			},
			thinkingUpdatedAt: {
				type: DataTypes.DATE,
				allowNull: true,
				field: 'thinking_updated_at',
			},
			toolCallPositions: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('toolCallPositions'),
				set: getJsonSetter('toolCallPositions'),
				field: 'tool_call_positions',
			},
			parallelToolsUsed: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
				field: 'parallel_tools_used',
			},
			parallelToolCount: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'parallel_tool_count',
			},
			webSearchResults: {
				type: DataTypes.JSONB,
				allowNull: true, // Allow null if no web search was done
				defaultValue: null,
				get: getJsonGetter('webSearchResults'),
				set: getJsonSetter('webSearchResults'),
				field: 'web_search_results',
			},
			// --- Home Gathering ---
			hasHomeGathering: { type: DataTypes.BOOLEAN, defaultValue: false, field: 'has_home_gathering' },
			homeStartedAt: { type: DataTypes.DATE, allowNull: true, field: 'home_started_at' },
			homeDataResults: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('homeDataResults'),
				set: getJsonSetter('homeDataResults'),
				field: 'home_data_results',
			},
			homeProgress: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'home_progress',
			}, // Optional
			// --- Saved Homes ---
			savedHomeIds: {
				type: DataTypes.JSONB,
				defaultValue: [],
				get: getJsonGetter('savedHomeIds'),
				set: getJsonSetter('savedHomeIds'),
				field: 'saved_home_ids',
			},
			hasSavedHomes: {
				type: DataTypes.BOOLEAN,
				defaultValue: false,
				field: 'has_saved_homes',
			},
			homesSavedAt: {
				type: DataTypes.DATE,
				allowNull: true,
				field: 'homes_saved_at',
			},
			savedHomesCount: {
				type: DataTypes.INTEGER,
				defaultValue: 0,
				field: 'saved_homes_count',
			},
			// Claude 4 Stop Message Fields - Request tracking for cancellation
			requestId: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'request_id',
				comment: 'Claude API request ID for stream management and cancellation'
			},
			claudeMessageId: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'claude_message_id',
				comment: 'Claude\'s internal message ID for API stop requests'
			},
			cancellationReason: {
				type: DataTypes.STRING,
				allowNull: true,
				field: 'cancellation_reason',
				comment: 'Reason why the message was cancelled (user, timeout, error, etc.)'
			},
			cancelledAt: {
				type: DataTypes.DATE,
				allowNull: true,
				field: 'cancelled_at',
				comment: 'Timestamp when the message was cancelled'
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
            tableName: 'messages',
            timestamps: true,
            createdAt: 'created_at',
            updatedAt: 'updated_at',
            underscored: true,
            indexes: [
                { fields: ['chat_id'] },
                { fields: ['status'] },
                { fields: ['phase'] },
            ],
        },
	);
}