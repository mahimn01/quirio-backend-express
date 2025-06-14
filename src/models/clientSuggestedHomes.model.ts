import {
	Table,
	Column,
	Model,
	ForeignKey,
	DataType,
} from 'sequelize-typescript';
import { Client } from './client.model';
import { Home } from './home.model';

@Table({
	tableName: 'client_suggested_homes',
	timestamps: false,
	underscored: true,
})
export class ClientSuggestedHomes extends Model<ClientSuggestedHomes> {
	@ForeignKey(() => Client)
	@Column({
		type: DataType.UUID,
		allowNull: false,
		field: 'client_id'
	})
	clientId!: string;

	@ForeignKey(() => Home)
	@Column({
		type: DataType.UUID,
		allowNull: false,
		field: 'home_id'
	})
	homeId!: string;
}
