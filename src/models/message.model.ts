// models/message.model.ts
import { Model, DataTypes, Sequelize } from 'sequelize';

// models/message.model.ts
export enum MessageStatus {
    // User message states
    CREATING = "creating",      // Initial state when creating message
    SENDING = "sending",        // User message being sent
    SENT = "sent",              // Successfully delivered
  
    // AI response states
    THINKING = "thinking",      // AI is preparing response (initial state)
    STREAMING = "streaming",    // AI is actively generating text
    
    // Tool usage states
    TOOL_STARTING = "tool_starting", // AI is initiating a tool
    TOOL_RUNNING = "tool_running",   // AI is executing a tool
    TOOL_COMPLETE = "tool_complete", // Tool execution completed
    
    // Final phases
    FINISHING = "finishing",    // Wrapping up the response
    PROCESSING = "processing",  // Processing general operations (backward compatibility)
    COMPLETE = "complete",      // Fully completed
    ERROR = "error"             // Error occurred
  }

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
  
  // New fields for streaming
  public streamSequence?: number;
  public streamComplete?: boolean;
  public processingComplete?: boolean;
  public errorMessage?: string;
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
      },
      toolCalls: {
        type: DataTypes.JSONB,
        defaultValue: [],
      },
      toolResults: {
        type: DataTypes.JSONB,
        defaultValue: [],
      },
      uiControls: {
        type: DataTypes.JSONB,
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
      ],
    }
  );
  
  // DO NOT define associations here - we'll do this in index.ts
}