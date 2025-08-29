import { Model, DataTypes, Sequelize } from 'sequelize';

export class MessageEvent extends Model {
  public id!: string;
  public messageId!: string;
  public chatId!: string;
  public eventType!: string; // text_chunk, tool_update, status_change, meta
  public payload!: any; // JSONB
  public sequence!: number;
  public createdAt!: Date;
}

export function initMessageEventModel(sequelize: Sequelize): void {
  MessageEvent.init(
    {
      id: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        primaryKey: true,
        field: 'id',
      },
      messageId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'message_id',
      },
      chatId: {
        type: DataTypes.UUID,
        allowNull: false,
        field: 'chat_id',
      },
      eventType: {
        type: DataTypes.STRING,
        allowNull: false,
        field: 'event_type',
      },
      payload: {
        type: DataTypes.JSONB,
        allowNull: false,
        defaultValue: {},
        field: 'payload',
      },
      sequence: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
        field: 'sequence',
      },
      createdAt: {
        type: DataTypes.DATE,
        defaultValue: DataTypes.NOW,
        field: 'created_at',
      },
    },
    {
      sequelize,
      tableName: 'message_events',
      timestamps: false,
      underscored: true,
      indexes: [
        { fields: ['message_id'] },
        { fields: ['chat_id'] },
        { fields: ['event_type'] },
        { fields: ['sequence'] },
      ],
    }
  );
}
