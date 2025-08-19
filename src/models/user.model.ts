import { Table, Column, Model, DataType, HasMany, HasOne, BeforeCreate, BeforeUpdate, AfterFind } from 'sequelize-typescript';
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
		defaultValue: 'user',
		field: 'role',
	})
	role!: string;

	@Column({
		type: DataType.BOOLEAN,
		allowNull: true,  // Makes it optional in input JSON
		defaultValue: false,
		field: 'is_admin',
	})
	isAdmin!: boolean;
	
	@Column({
		type: DataType.UUID,
		defaultValue: DataType.UUIDV4,
		primaryKey: true,
		field: 'id',
	})
	id!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'full_name',
	})
	fullName!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		unique: true,
		validate: {
			isEmail: true,
		},
		field: 'email',
	})
	email!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'password',
	})
	password!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		unique: true,
		field: 'phone_number',
	})
	phoneNumber!: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'license_number',
	})
	licenseNumber?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'agency_affiliation',
	})
	agencyAffiliation?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'profile_picture',
	})
	profilePicture?: string;

	@Column({
		type: DataType.DATE,
		defaultValue: DataType.NOW,
		field: 'date_joined',
	})
	dateJoined!: Date;

	@Column({
		type: DataType.DATE,
		allowNull: true,
		field: 'last_login_date',
	})
	lastLoginDate?: Date;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_login_ip_address',
	})
	lastLoginIpAddress?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'last_login_device',
	})
	lastLoginDevice?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'email_verification_token',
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
		field: 'two_fa_secret'  // Add this line
	})
	twoFASecret?: string;
	
	@Column({
		type: DataType.BOOLEAN,
		defaultValue: false,
		field: 'two_fa_enabled'  // Add this line
	})
	twoFAEnabled!: boolean;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'refresh_token',
	})
	refreshToken?: string;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'recovery_codes',
	})
	recoveryCodes?: string[];

	@HasMany(() => Client, 'realtorId')
	clients!: Client[];

	@HasMany(() => Home, 'listingAgentId')
	listedHomes!: Home[];

	@HasOne(() => Settings)
	settings!: Settings;

	// Encryption hooks
	@BeforeCreate
	static async encryptSensitiveDataOnCreate(instance: User) {
		const { beforeCreateHook } = await import('../middleware/encryptionMiddleware');
		return beforeCreateHook(instance, {});
	}

	@BeforeUpdate
	static async encryptSensitiveDataOnUpdate(instance: User) {
		const { beforeUpdateHook } = await import('../middleware/encryptionMiddleware');
		return beforeUpdateHook(instance, {});
	}

	@AfterFind
	static async decryptSensitiveDataOnFind(instances: User | User[]) {
		const { afterFindHook } = await import('../middleware/encryptionMiddleware');
		return afterFindHook(instances, {});
	}
}

export default User;
