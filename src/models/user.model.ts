import { Table, Column, Model, DataType, HasMany, HasOne } from 'sequelize-typescript';
import { Home } from './home.model';
import { Client } from './client.model';
import { Optional } from 'sequelize';
import {Settings} from './settings.model';

export interface UserAttributes {
	role?: string;
	isAdmin?: boolean;
	id: string;
	fullName: string;
	email: string;
	password: string;
	phoneNumber: string;
	licenseNumber?: string | null;
	agencyAffiliation?: string | null;
	profilePicture?: string | null;
	dateJoined: Date;
	lastLoginDate?: Date | null;
	lastLoginIpAddress?: string | null;
	lastLoginDevice?: string | null;
	emailVerificationToken?: string | null;
	emailVerified: boolean;
	twoFASecret?: string | null;
	twoFAEnabled: boolean;
	refreshToken?: string | null;
	recoveryCodes?: string[] | null;
}

export type UserCreationAttributes = Optional<
	UserAttributes,
	'id' | 'dateJoined' | 'emailVerified' | 'twoFAEnabled' | 'recoveryCodes'
>;

@Table({
	tableName: 'users',
	timestamps: true,
	underscored: true,
})
export class User extends Model<UserAttributes, UserCreationAttributes> {
	@Column({
		type: DataType.STRING,
		allowNull: true,  // Makes it optional in input JSON
		defaultValue: 'user'
	})
	role!: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,  // Makes it optional in input JSON
		defaultValue: false
	})
	isAdmin!: boolean;
	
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
	fullName!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		unique: true,
		validate: {
			isEmail: true,
		},
	})
	email!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	password!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	phoneNumber!: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	licenseNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	agencyAffiliation?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	profilePicture?: string;

	@Column({
		type: DataType.DATE,
		defaultValue: DataType.NOW,
	})
	dateJoined!: Date;

	@Column({
		type: DataType.DATE,
		allowNull: true,
	})
	lastLoginDate?: Date;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	lastLoginIpAddress?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	lastLoginDevice?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	emailVerificationToken?: string;

	@Column({
		type: DataType.BOOLEAN,
		defaultValue: false,
	})
	emailVerified!: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	twoFASecret?: string;

	@Column({
		type: DataType.BOOLEAN,
		defaultValue: false,
	})
	twoFAEnabled!: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	refreshToken?: string;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
	})
	recoveryCodes?: string[];

	@HasMany(() => Client, 'realtorId')
	clients!: Client[];

	@HasMany(() => Home, 'listingAgentId')
	listedHomes!: Home[];

	@HasOne(() => Settings)
	settings!: Settings;
}

export default User;
