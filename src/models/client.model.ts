import {
	Table,
	Column,
	Model,
	DataType,
	ForeignKey,
	BelongsTo,
	BelongsToMany,
} from 'sequelize-typescript';
import { User } from './user.model';
import { Home } from './home.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';

@Table({
	tableName: 'clients',
	timestamps: true,
	underscored: true,
})
export class Client extends Model<Client> {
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
		field: 'phone_number',
	})
	phoneNumber!: string;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'annual_income',
	})
	annualIncome?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'credit_score',
	})
	creditScore?: number;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'employment_status',
	})
	employmentStatus?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'desired_property_type',
	})
	desiredPropertyType?: string;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('budgetMin');
			return value ? parseFloat(value.toString()).toFixed(2) : null;
		},
		field: 'budget_min',
	})
	budgetMin?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		get() {
			const value = this.getDataValue('budgetMax');
			return value ? parseFloat(value.toString()).toFixed(2) : null;
		},
		field: 'budget_max',
	})
	budgetMax?: number;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'preferred_locations',
	})
	preferredLocations?: string[];

	@Column({
		type: DataType.DOUBLE,
		allowNull: true,
		field: 'desired_bedrooms',
	})
	desiredBedrooms?: number;

	@Column({
		type: DataType.DOUBLE,
		allowNull: true,
		field: 'desired_bathrooms',
	})
	desiredBathrooms?: number;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'other_preferences',
	})
	otherPreferences?: object;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'current_stage',
	})
	currentStage?: string;

	@Column({
		type: DataType.ENUM(
			'Current Buyer',
			'Current Seller',
			'Unactive',
			'Past Client',
		),
		allowNull: false,
		field: 'client_type',
	})
	clientType!: string;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'buyer_preferences',
	})
	buyerPreferences?: object;

	@ForeignKey(() => User)
	@Column({
		type: DataType.UUID,
		allowNull: false,
		field: 'realtor_id',
	})
	realtorId!: string;

	@ForeignKey(() => Home)
	@Column({
		type: DataType.UUID,
		allowNull: true,
		field: 'final_picked_home_id',
	})
	finalPickedHomeId?: string;

	@BelongsTo(() => User, 'realtorId')
	realtor!: User;

	@BelongsToMany(() => Home, () => ClientSuggestedHomes)
	suggestedHomes!: Home[];

	@BelongsTo(() => Home, 'finalPickedHomeId')
	finalPickedHome?: Home;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		defaultValue: [],
		field: 'notes',
	})
	notes?: {
		date: Date;
		content: string;
		author: string;
		category?: string;
	}[];
}

export default Client;
