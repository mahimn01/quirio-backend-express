import {
	Table,
	Column,
	Model,
	DataType,
    ForeignKey,
} from 'sequelize-typescript';
import { Optional } from 'sequelize';
import User from './user.model';

export interface SettingsAttributes {
    id: string;
    userId: string;
    appearanceSettings: {
      theme: 'light' | 'dark';
    };
    notificationSettings: {
      generalNotifications: 'all' | 'direct' | 'none';
      emailNotifications: {
        communicationEmails: boolean;
        marketingEmails: boolean;
        socialEmails: boolean;
        securityEmails: boolean;
      };
      mobileNotifications: {
        notifyForAll: boolean;
        notifyForDirect: boolean;
        notifyForNone: boolean;
      };
    };
    emailPreferences: {
      communicationEmails: boolean;
      marketingEmails: boolean;
      socialEmails: boolean;
      securityEmails: boolean;
    };
    mobileSettings: {
      theme: 'light' | 'dark';
      notificationPreferences: 'all' | 'direct' | 'none';
    };
  }
  
  export type SettingsCreationAttributes = Optional<
    SettingsAttributes,
    'id' | 'appearanceSettings' | 'notificationSettings' | 'emailPreferences' | 'mobileSettings'
  >;
  
  @Table({
    tableName: 'settings',
    timestamps: true,
    underscored: true,
  })
  export class Settings extends Model<SettingsAttributes, SettingsCreationAttributes> {
    @Column({
      type: DataType.UUID,
      defaultValue: DataType.UUIDV4,
      primaryKey: true,
      field: 'id',
    })
    id!: string;
  
    @ForeignKey(() => User)
    @Column({
      type: DataType.UUID,
      allowNull: false,
      field: 'user_id',
    })
    userId!: string;
  
    @Column({
      type: DataType.JSON,
      allowNull: false,
      defaultValue: {
        theme: 'light',
      },
      field: 'appearance_settings',
    })
    appearanceSettings!: {
      theme: 'light' | 'dark';
    };
  
    @Column({
      type: DataType.JSON,
      allowNull: false,
      defaultValue: {
        generalNotifications: 'all',
        emailNotifications: {
          communicationEmails: true,
          marketingEmails: false,
          socialEmails: false,
          securityEmails: true,
        },
        mobileNotifications: {
          notifyForAll: true,
          notifyForDirect: false,
          notifyForNone: false,
        },
      },
      field: 'notification_settings',
    })
    notificationSettings!: {
      generalNotifications: 'all' | 'direct' | 'none';
      emailNotifications: {
        communicationEmails: boolean;
        marketingEmails: boolean;
        socialEmails: boolean;
        securityEmails: boolean;
      };
      mobileNotifications: {
        notifyForAll: boolean;
        notifyForDirect: boolean;
        notifyForNone: boolean;
      };
    };
  
    @Column({
      type: DataType.JSON,
      allowNull: false,
      defaultValue: {
        communicationEmails: true,
        marketingEmails: false,
        socialEmails: false,
        securityEmails: true,
      },
      field: 'email_preferences',
    })
    emailPreferences!: {
      communicationEmails: boolean;
      marketingEmails: boolean;
      socialEmails: boolean;
      securityEmails: boolean;
    };
  
    @Column({
      type: DataType.JSON,
      allowNull: false,
      defaultValue: {
        theme: 'light',
        notificationPreferences: 'all',
      },
      field: 'mobile_settings',
    })
    mobileSettings!: {
      theme: 'light' | 'dark';
      notificationPreferences: 'all' | 'direct' | 'none';
    };
  }
  
  export default Settings;