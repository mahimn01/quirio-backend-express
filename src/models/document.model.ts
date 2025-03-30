import {
	Table,
	Column,
	Model,
	DataType,
	ForeignKey,
	BelongsTo,
	BeforeUpdate,
} from 'sequelize-typescript';
import { User } from './user.model';
import { Home } from './home.model';
import { Client } from './client.model';

export interface AccessPermissions {
	read: string[];
	write: string[];
	delete: string[];
}

// Update to document.model.ts - Add size and mimetype fields

export interface DocumentAttributes {
	id: string;
	name: string;
	documentType: string;
	fileReference: string;
	size: number; // Add file size
	mimetype?: string; // Add mimetype
	uploadDate: Date;
	lastModifiedDate: Date;
	clientId?: string;
	homeId?: string;
	realtorId: string;
	accessPermissions: AccessPermissions;
	isRagEnabled: boolean; // Flag to indicate if document should be used for RAG
    ragMetadata?: Record<string, any>; // Optional metadata for RAG processing
}

@Table({
	tableName: 'documents',
	timestamps: true,
	underscored: true,
})
export class Document extends Model<
	DocumentAttributes,
	Omit<DocumentAttributes, 'id'>
> {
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
	name!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	documentType!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	fileReference!: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
		defaultValue: 0,
	})
	size!: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	mimetype?: string;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
	})
	uploadDate!: Date;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
	})
	lastModifiedDate!: Date;

	@ForeignKey(() => Client)
	@Column({
		type: DataType.UUID,
		allowNull: true,
	})
	clientId?: string;

	@ForeignKey(() => Home)
	@Column({
		type: DataType.UUID,
		allowNull: true,
	})
	homeId?: string;

	@ForeignKey(() => User)
	@Column({
		type: DataType.UUID,
		allowNull: false,
	})
	realtorId!: string;

	@Column({
		type: DataType.JSONB,
		allowNull: false,
		defaultValue: {},
	})
	accessPermissions!: AccessPermissions;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: false,
		defaultValue: false,
	})
	isRagEnabled!: boolean;
	
	@Column({
		type: DataType.JSONB,
		allowNull: true,
		defaultValue: {},
	})
	ragMetadata?: Record<string, any>;	

	@BelongsTo(() => Client, 'clientId')
	client?: Client;

	@BelongsTo(() => Home, 'homeId')
	home?: Home;

	@BelongsTo(() => User, 'realtorId')
	realtor!: User;

	@BeforeUpdate
	static updateLastModifiedDate(instance: Document) {
		instance.lastModifiedDate = new Date();
	}
}

export default Document;
