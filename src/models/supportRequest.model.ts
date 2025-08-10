import { Table, Column, Model, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { Optional } from 'sequelize';
import { User } from './user.model';

export interface SupportRequestAttributes {
  id: string;
  userId: string;
  subject: string;
  message: string;
  urgency?: 'low' | 'medium' | 'high';
  contactEmail?: string | null;
  contactPhone?: string | null;
  metadata?: any;
  status: 'open' | 'in_progress' | 'resolved';
}

export type SupportRequestCreationAttributes = Optional<
  SupportRequestAttributes,
  'id' | 'urgency' | 'contactEmail' | 'contactPhone' | 'metadata' | 'status'
>;

@Table({
  tableName: 'support_requests',
  timestamps: true,
  underscored: true,
})
export class SupportRequest extends Model<SupportRequestAttributes, SupportRequestCreationAttributes> {
  @Column({
    type: DataType.UUID,
    defaultValue: DataType.UUIDV4,
    primaryKey: true,
  })
  id!: string;

  @ForeignKey(() => User)
  @Column({
    type: DataType.UUID,
    allowNull: false,
    field: 'user_id',
  })
  userId!: string;

  @BelongsTo(() => User)
  user!: User;

  @Column({ type: DataType.STRING, allowNull: false })
  subject!: string;

  @Column({ type: DataType.TEXT, allowNull: false })
  message!: string;

  @Column({ type: DataType.ENUM('low', 'medium', 'high'), allowNull: false, defaultValue: 'low' })
  urgency!: 'low' | 'medium' | 'high';

  @Column({ type: DataType.STRING, allowNull: true, field: 'contact_email' })
  contactEmail?: string | null;

  @Column({ type: DataType.STRING, allowNull: true, field: 'contact_phone' })
  contactPhone?: string | null;

  @Column({ type: DataType.JSONB, allowNull: false, defaultValue: {} })
  metadata?: any;

  @Column({ type: DataType.ENUM('open', 'in_progress', 'resolved'), allowNull: false, defaultValue: 'open' })
  status!: 'open' | 'in_progress' | 'resolved';
}

export default SupportRequest;
