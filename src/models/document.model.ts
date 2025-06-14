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
		field: 'id'
	})
	id!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'name'
	})
	name!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'document_type'
	})
	documentType!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'file_reference'
	})
	fileReference!: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
		defaultValue: 0,
		field: 'size'
	})
	size!: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'mimetype'
	})
	mimetype?: string;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
		field: 'upload_date'
	})
	uploadDate!: Date;

	@Column({
		type: DataType.DATE,
		allowNull: false,
		defaultValue: DataType.NOW,
		field: 'last_modified_date'
	})
	lastModifiedDate!: Date;

	@ForeignKey(() => Client)
	@Column({
		type: DataType.UUID,
		allowNull: true,
		field: 'client_id'
	})
	clientId?: string;

	@ForeignKey(() => Home)
	@Column({
		type: DataType.UUID,
		allowNull: true,
		field: 'home_id'
	})
	homeId?: string;

	@ForeignKey(() => User)
	@Column({
		type: DataType.UUID,
		allowNull: false,
		field: 'realtor_id'
	})
	realtorId!: string;

	@Column({
		type: DataType.JSONB,
		allowNull: false,
		defaultValue: {},
		field: 'access_permissions'
	})
	accessPermissions!: AccessPermissions;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: false,
		defaultValue: false,
		field: 'is_rag_enabled'
	})
	isRagEnabled!: boolean;
	
	@Column({
		type: DataType.JSONB,
		allowNull: true,
		defaultValue: {},
		field: 'rag_metadata'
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
