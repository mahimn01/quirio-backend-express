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
		field: 'id'
	})
	id!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'street'
	})
	street!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'city'
	})
	city!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'state'
	})
	state!: string;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'zip_code'
	})
	zipCode!: string;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: false,
		field: 'price'
	})
	price!: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
		field: 'square_footage'
	})
	squareFootage!: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
		field: 'bedrooms'
	})
	bedrooms!: number;

	@Column({
		type: DataType.DECIMAL(3, 1),
		allowNull: false,
		field: 'bathrooms'
	})
	bathrooms!: number;

	@Column({
		type: DataType.STRING,
		allowNull: false,
		field: 'property_type'
	})
	propertyType!: string;

	@Column({
		type: DataType.INTEGER,
		allowNull: false,
		field: 'year_built'
	})
	yearBuilt!: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'lot_size'
	})
	lotSize?: number;

	@Column({
		type: DataType.INTEGER,
		allowNull: true,
		field: 'stories'
	})
	stories?: number;

	@Column({
		type: DataType.JSONB,
		allowNull: true,
		field: 'garage'
	})
	garage?: object;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'heating_cooling'
	})
	heatingCooling?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'architectural_style'
	})
	architecturalStyle?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'school_district'
	})
	schoolDistrict?: string;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'property_taxes'
	})
	propertyTaxes?: number;

	@Column({
		type: DataType.DECIMAL(10, 2),
		allowNull: true,
		field: 'hoa_fees'
	})
	hoaFees?: number;

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'special_features'
	})
	specialFeatures?: string[];

	@Column({
		type: DataType.ARRAY(DataType.STRING),
		allowNull: true,
		field: 'images'
	})
	images?: string[];

	@Column({
		type: DataType.DATE,
		allowNull: false,
		field: 'listing_date'
	})
	listingDate!: Date;

	@ForeignKey(() => User)
	@Column({
		type: DataType.UUID,
		allowNull: false,
		field: 'listing_agent_id'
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
		field: 'description'
	})
	description?: string;

	@Column({
		type: DataType.STRING,
		allowNull: true,
		field: 'virtual_tour_link'
	})
	virtualTourLink?: string;

	@Column({
		type: DataType.DECIMAL(10, 8),
		allowNull: true,
		field: 'latitude'
	})
	latitude?: number;

	@Column({
		type: DataType.DECIMAL(11, 8),
		allowNull: true,
		field: 'longitude'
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
