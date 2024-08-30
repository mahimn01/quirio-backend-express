import {
	Table,
	Column,
	Model,
	DataType,
	BelongsTo,
	BelongsToMany,
	HasOne,
	ForeignKey,
} from 'sequelize-typescript';
import { User } from './user.model';
import { Client } from './client.model';
import { ClientSuggestedHomes } from './clientSuggestedHomes.model';

export function formatCurrency(value: number): string {
	return value.toFixed(2);
}

interface HomeAttributes {
	id: string;
	street: string;
	city: string;
	state: string;
	zipCode: string;
	price: number;
	squareFootage: number;
	bedrooms: number;
	bathrooms: number;
	propertyType: string;
	yearBuilt: number;
	lotSize?: number;
	stories?: number;
	garage?: object;
	heatingCooling?: string;
	architecturalStyle?: string;
	schoolDistrict?: string;
	propertyTaxes?: number;
	hoaFees?: number;
	specialFeatures?: string[];
	images?: string[];
	listingDate: Date;
	listingAgentId: string;
	status: 'active' | 'pending' | 'sold';
	description?: string;
	virtualTourLink?: string;
	latitude?: number;
	longitude?: number;
}

@Table({
	tableName: 'homes',
	timestamps: true,
	underscored: true,
})
export class Home extends Model<HomeAttributes> {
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
	street!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	city!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	state!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	zipCode!: string;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: false,
	})
	price!: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
	})
	squareFootage!: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
	})
	bedrooms!: number;

	@Column({
		type: DataType.DECIMAL(3, 1),
		allowNull: false,
	})
	bathrooms!: number;

	@Column({
		type: DataType.STRING,
		allowNull: false,
	})
	propertyType!: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
	})
	yearBuilt!: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
	})
	lotSize?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
	})
	stories?: number;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
	})
	garage?: object;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	heatingCooling?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	architecturalStyle?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	schoolDistrict?: string;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
	})
	propertyTaxes?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
	})
	hoaFees?: number;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
	})
	specialFeatures?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
	})
	images?: string[];

	@Column({
		type: DataType.DATE,
		allowNull: false,
	})
	listingDate!: Date;

	@ForeignKey(() => User)
	@Column({
		type: DataType.UUID,
		allowNull: false,
	})
	listingAgentId!: string;

	@Column({
		type: DataType.ENUM('active', 'pending', 'sold'),
		allowNull: false,
		defaultValue: 'active',
	})
	status!: 'active' | 'pending' | 'sold';

	@Column({
		type: DataType.TEXT,
		allowNull: true,
	})
	description?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
	})
	virtualTourLink?: string;

	@Column({
		type: DataType.DECIMAL(10, 8),
		allowNull: true,
	})
	latitude?: number;

	@Column({
		type: DataType.DECIMAL(11, 8),
		allowNull: true,
	})
	longitude?: number;

	@BelongsTo(() => User, 'listingAgentId')
	listingAgent!: User;

	@BelongsToMany(() => Client, () => ClientSuggestedHomes)
	interestedClients!: Client[];

	@HasOne(() => Client, 'finalPickedHomeId')
	buyerClient!: Client;

	toJSON(): HomeAttributes {
		const attributes = super.toJSON() as HomeAttributes;
		return attributes; // No need for any transformations
	}
}

export default Home;
