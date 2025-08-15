import { Table, Column, Model, DataType, ForeignKey, BelongsTo, Index } from 'sequelize-typescript';
import { Home } from './home.model';

export interface PropertyTaxHistoryAttributes {
  id: string;
  homeId: string;
  taxYear: number;
  taxAmount?: number;
  dataSource: string;
  createdAt: Date;
  updatedAt: Date;
}

@Table({
  tableName: 'property_tax_histories',
  timestamps: true,
  underscored: true,
  indexes: [
    {
      unique: true,
      fields: ['home_id', 'tax_year'],
      name: 'unique_home_tax_year'
    }
  ]
})
export class PropertyTaxHistory extends Model<PropertyTaxHistoryAttributes> {
  @Column({
    type: DataType.UUID,
    defaultValue: DataType.UUIDV4,
    primaryKey: true,
    allowNull: false,
  })
  id!: string;

  @ForeignKey(() => Home)
  @Column({
    type: DataType.UUID,
    allowNull: false,
  })
  @Index
  homeId!: string;

  @Column({
    type: DataType.INTEGER,
    allowNull: false,
  })
  @Index
  taxYear!: number;

  @Column({
    type: DataType.DECIMAL(10, 2),
    allowNull: true,
  })
  @Index
  taxAmount?: number;

  @Column({
    type: DataType.STRING,
    allowNull: false,
    defaultValue: 'BatchData',
  })
  dataSource!: string;

  @BelongsTo(() => Home)
  home!: Home;
}