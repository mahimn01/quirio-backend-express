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
	phoneNumber!: string;
  
	@Column({
	  type: DataType.DECIMAL(10, 2),
	  allowNull: true,
	})
	annualIncome?: number;
  
	@Column({
	  type: DataType.INTEGER,
	  allowNull: true,
	})
	creditScore?: number;
  
	@Column({
	  type: DataType.STRING,
	  allowNull: true,
	})
	employmentStatus?: string;
  
	@Column({
	  type: DataType.STRING,
	  allowNull: true,
	})
	desiredPropertyType?: string;
  
	@Column({
	  type: DataType.DECIMAL(10, 2),
	  allowNull: true,
	  get() {
		const value = this.getDataValue('budgetMin');
		return value ? parseFloat(value.toString()).toFixed(2) : null;
	  },
	})
	budgetMin?: number;
  
	@Column({
	  type: DataType.DECIMAL(10, 2),
	  allowNull: true,
	  get() {
		const value = this.getDataValue('budgetMax');
		return value ? parseFloat(value.toString()).toFixed(2) : null;
	  },
	})
	budgetMax?: number;
  
	@Column({
	  type: DataType.ARRAY(DataType.STRING),
	  allowNull: true,
	})
	preferredLocations?: string[];
  
	@Column({
	  type: DataType.INTEGER,
	  allowNull: true,
	})
	desiredBedrooms?: number;
  
	@Column({
	  type: DataType.INTEGER,
	  allowNull: true,
	})
	desiredBathrooms?: number;
  
	@Column({
	  type: DataType.JSONB,
	  allowNull: true,
	})
	otherPreferences?: object;
  
	@Column({
	  type: DataType.STRING,
	  allowNull: true,
	})
	currentStage?: string;
  
	@Column({
	  type: DataType.ENUM('Current Buyer', 'Current Seller', 'Unactive', 'Past Client'),
	  allowNull: false,
	})
	clientType!: string;
  
	@Column({
	  type: DataType.JSONB,
	  allowNull: true,
	})
	buyerPreferences?: object;
  
	@ForeignKey(() => User)
	@Column({
	  type: DataType.UUID,
	  allowNull: false,
	})
	realtorId!: string;
  
	@ForeignKey(() => Home)
	@Column({
	  type: DataType.UUID,
	  allowNull: true,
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
	  })
	  notes?: {
		date: Date;
		content: string;
		author: string;
		category?: string;
	  }[];
  }
  
  export default Client;