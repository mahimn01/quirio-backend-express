import { Table, Column, Model, DataType, ForeignKey, BelongsTo, Index } from 'sequelize-typescript';
import { Home } from './home.model';

export interface MortgageHistoryAttributes {
  id: string;
  homeId: string;
  loanAmount?: number;
  interestRate?: number;
  loanTermMonths?: number;
  loanType?: string;
  loanTypeCode?: string;
  borrowers?: string[];
  lenderName?: string;
  saleDate?: Date;
  dueDate?: Date;
  recordingDate?: Date;
  bookNumber?: string;
  pageNumber?: string;
  documentNumber?: string;
  financingType?: string;
  financingTypeCode?: string;
  loanTerm?: string;
  dataSource: string;
  createdAt: Date;
  updatedAt: Date;
}

@Table({
  tableName: 'mortgage_histories',
  timestamps: true,
  underscored: true,
})
export class MortgageHistory extends Model<MortgageHistoryAttributes> {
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
    type: DataType.DECIMAL(12, 2),
    allowNull: true,
  })
  @Index
  loanAmount?: number;

  @Column({
    type: DataType.DECIMAL(5, 2),
    allowNull: true,
  })
  @Index
  interestRate?: number;

  @Column({
    type: DataType.INTEGER,
    allowNull: true,
  })
  loanTermMonths?: number;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  @Index
  loanType?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  loanTypeCode?: string;

  @Column({
    type: DataType.ARRAY(DataType.STRING),
    allowNull: true,
  })
  borrowers?: string[];

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  @Index
  lenderName?: string;

  @Column({
    type: DataType.DATE,
    allowNull: true,
  })
  @Index
  saleDate?: Date;

  @Column({
    type: DataType.DATE,
    allowNull: true,
  })
  dueDate?: Date;

  @Column({
    type: DataType.DATE,
    allowNull: true,
  })
  @Index
  recordingDate?: Date;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  bookNumber?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  pageNumber?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  documentNumber?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  financingType?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  financingTypeCode?: string;

  @Column({
    type: DataType.STRING,
    allowNull: true,
  })
  loanTerm?: string;

  @Column({
    type: DataType.STRING,
    allowNull: false,
    defaultValue: 'BatchData',
  })
  dataSource!: string;

  @BelongsTo(() => Home)
  home!: Home;
}