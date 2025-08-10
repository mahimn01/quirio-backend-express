import { Table, Column, Model, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { Optional } from 'sequelize';
import { User } from './user.model';

export interface FeedbackAttributes {
  id: string;
  userId: string;
  subject?: string | null;
  message: string;
  category?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  metadata?: any;
  status: 'open' | 'in_progress' | 'closed';
}

export type FeedbackCreationAttributes = Optional<
  FeedbackAttributes,
  'id' | 'subject' | 'category' | 'contactEmail' | 'contactPhone' | 'metadata' | 'status'
>;

@Table({
  tableName: 'feedback',
  timestamps: true,
  underscored: true,
})
export class Feedback extends Model<FeedbackAttributes, FeedbackCreationAttributes> {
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

  @Column({ type: DataType.STRING, allowNull: true })
  subject?: string | null;

  @Column({ type: DataType.TEXT, allowNull: false })
  message!: string;

  @Column({ type: DataType.STRING, allowNull: true })
  category?: string | null;

  @Column({ type: DataType.STRING, allowNull: true, field: 'contact_email' })
  contactEmail?: string | null;

  @Column({ type: DataType.STRING, allowNull: true, field: 'contact_phone' })
  contactPhone?: string | null;

  @Column({ type: DataType.JSONB, allowNull: false, defaultValue: {} })
  metadata?: any;

  @Column({
    type: DataType.ENUM('open', 'in_progress', 'closed'),
    allowNull: false,
    defaultValue: 'open',
  })
  status!: 'open' | 'in_progress' | 'closed';
}

export default Feedback;
