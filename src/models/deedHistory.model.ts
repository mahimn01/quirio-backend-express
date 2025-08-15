import { Table, Column, Model, DataType, ForeignKey, BelongsTo, Index } from 'sequelize-typescript';
import { Home } from './home.model';

export interface DeedHistoryAttributes {
  id: string;
  homeId: string;
  buyers?: string[];
  sellers?: string[];
  saleDate?: Date;
  salePrice?: number;
  documentType?: string;
  documentTypeCode?: string;
  documentNumber?: string;
  recordingDate?: Date;
  recordingBook?: string;
  recordingPage?: string;
  transactionId?: string;
  transactionType?: string;
  transactionTypeCode?: string;
  newConstruction?: boolean;
  resale?: boolean;
  interFamily?: boolean;
  foreclosure?: boolean;
  reoSale?: boolean;
  mailingAddressStreet?: string;
  mailingAddressCity?: string;
  mailingAddressState?: string;
  mailingAddressZip?: string;
  mailingAddressHash?: string;
  dataSource: string;
  createdAt: Date;
  updatedAt: Date;
}

@Table({
  tableName: 'deed_histories',
  timestamps: true,
  underscored: true,
})
export class DeedHistory extends Model<DeedHistoryAttributes> {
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
    type: DataType.ARRAY(DataType.STRING),
    allowNull: true,
  })
  buyers?: string[];

  @Column({
    type: DataType.ARRAY(DataType.STRING),
    allowNull: true,
  })
  sellers?: string[];

  @Column({
    type: DataType.DATE,
    allowNull: true,
  })
  @Index
  saleDate?: Date;

  @Column({
    type: DataType.DECIMAL(12, 2),
    allowNull: true,
  })
  salePrice?: number;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  @Index
  documentType?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  documentTypeCode?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  documentNumber?: string;

  @Column({
    type: DataType.DATE,
    allowNull: true,
  })
  recordingDate?: Date;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  recordingBook?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  recordingPage?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  transactionId?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  @Index
  transactionType?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  transactionTypeCode?: string;

  @Column({
    type: DataType.BOOLEAN,
    allowNull: true,
  })
  @Index
  newConstruction?: boolean;

  @Column({
    type: DataType.BOOLEAN,
    allowNull: true,
  })
  resale?: boolean;

  @Column({
    type: DataType.BOOLEAN,
    allowNull: true,
  })
  interFamily?: boolean;

  @Column({
    type: DataType.BOOLEAN,
    allowNull: true,
  })
  @Index
  foreclosure?: boolean;

  @Column({
    type: DataType.BOOLEAN,
    allowNull: true,
  })
  reoSale?: boolean;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  mailingAddressStreet?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  mailingAddressCity?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  mailingAddressState?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  mailingAddressZip?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  mailingAddressHash?: string;

  @Column({
    type: DataType.STRING,
    allowNull: false,
    defaultValue: 'BatchData',
  })
  dataSource!: string;

  @BelongsTo(() => Home)
  home!: Home;
}