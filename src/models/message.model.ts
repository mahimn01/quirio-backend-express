import { Table, Column, Model, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { Chat } from './chat.model';
import { Optional } from 'sequelize';

export interface MessageAttachment {
    id: string;
    type: 'link' | 'listing' | 'file';
    createdAt: string;
    // Additional fields based on type
    [key: string]: unknown;
}

export interface MessageAttributes {
    id: string;
    chatId: string;
    text: string;
    isBot: boolean;
    createdAt: Date;
    attachments?: MessageAttachment[];
    status?: 'sending' | 'sent' | 'error';
}

export type MessageCreationAttributes = Optional<MessageAttributes, 'id' | 'createdAt'>;

@Table({
    tableName: 'messages',
    timestamps: true,
    underscored: true,
})
export class Message extends Model<MessageAttributes, MessageCreationAttributes> {
    @Column({
        type: DataType.UUID,
        defaultValue: DataType.UUIDV4,
        primaryKey: true,
    })
    id!: string;

    @ForeignKey(() => Chat)
    @Column({
        type: DataType.UUID,
        allowNull: false,
    })
    chatId!: string;

    @Column({
        type: DataType.TEXT,
        allowNull: false,
    })
    text!: string;

    @Column({
        type: DataType.BOOLEAN,
        allowNull: false,
    })
    isBot!: boolean;

    @Column({
        type: DataType.JSONB,
        allowNull: true,
    })
    attachments?: MessageAttachment[];

    @Column({
        type: DataType.ENUM('sending', 'sent', 'error'),
        allowNull: true,
    })
    status?: 'sending' | 'sent' | 'error';

    @BelongsTo(() => Chat)
    chat!: Chat;
}