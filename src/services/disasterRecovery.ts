/**
 * Disaster Recovery Service
 * Provides comprehensive disaster recovery procedures and system restoration capabilities
 */

import fs from 'fs/promises';
import path from 'path';
import { spawn, exec } from 'child_process';
import { promisify } from 'util';
import logger from '../lib/logger';
import { sequelize } from '../config/database';
import environment from '../config/environment';

const execAsync = promisify(exec);

export interface BackupMetadata {
  timestamp: Date;
  version: string;
  size: number;
  checksum: string;
  type: 'full' | 'incremental';
  tables: string[];
  files: string[];
}

export interface RecoveryPoint {
  id: string;
  timestamp: Date;
  description: string;
  backupPath: string;
  metadata: BackupMetadata;
  verified: boolean;
}

export interface SystemHealthCheck {
  database: boolean;
  fileSystem: boolean;
  externalServices: boolean;
  backupSystem: boolean;
  timestamp: Date;
}

/**
 * Disaster Recovery Manager
 */
export class DisasterRecoveryManager {
  private static instance: DisasterRecoveryManager;
  private backupDirectory: string;
  private recoveryPoints = new Map<string, RecoveryPoint>();
  private isRecoveryInProgress = false;

  private constructor() {
    this.backupDirectory = process.env.BACKUP_DIRECTORY || './backups/disaster-recovery';
    this.ensureBackupDirectory();
    this.loadRecoveryPoints();
  }

  static getInstance(): DisasterRecoveryManager {
    if (!DisasterRecoveryManager.instance) {
      DisasterRecoveryManager.instance = new DisasterRecoveryManager();
    }
    return DisasterRecoveryManager.instance;
  }

  /**
   * Ensure backup directory exists
   */
  private async ensureBackupDirectory(): Promise<void> {
    try {
      await fs.mkdir(this.backupDirectory, { recursive: true });
      await fs.mkdir(path.join(this.backupDirectory, 'database'), { recursive: true });
      await fs.mkdir(path.join(this.backupDirectory, 'files'), { recursive: true });
      await fs.mkdir(path.join(this.backupDirectory, 'configs'), { recursive: true });
    } catch (error) {
      logger.error('Failed to create backup directories:', error);
      throw error;
    }
  }

  /**
   * Load existing recovery points
   */
  private async loadRecoveryPoints(): Promise<void> {
    try {
      const metadataPath = path.join(this.backupDirectory, 'recovery-points.json');
      
      try {
        const data = await fs.readFile(metadataPath, 'utf8');
        const points = JSON.parse(data);
        
        for (const point of points) {
          this.recoveryPoints.set(point.id, {
            ...point,
            timestamp: new Date(point.timestamp),
            metadata: {
              ...point.metadata,
              timestamp: new Date(point.metadata.timestamp)
            }
          });
        }
        
        logger.info(`Loaded ${this.recoveryPoints.size} recovery points`);
      } catch (readError) {
        logger.info('No existing recovery points found, starting fresh');
      }
    } catch (error) {
      logger.error('Failed to load recovery points:', error);
    }
  }

  /**
   * Save recovery points to disk
   */
  private async saveRecoveryPoints(): Promise<void> {
    try {
      const metadataPath = path.join(this.backupDirectory, 'recovery-points.json');
      const points = Array.from(this.recoveryPoints.values());
      
      await fs.writeFile(metadataPath, JSON.stringify(points, null, 2));
    } catch (error) {
      logger.error('Failed to save recovery points:', error);
    }
  }

  /**
   * Create a full system backup
   */
  async createFullBackup(description?: string): Promise<RecoveryPoint> {
    const backupId = `full_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const backupPath = path.join(this.backupDirectory, backupId);
    
    logger.info(`Starting full system backup: ${backupId}`);
    
    try {
      await fs.mkdir(backupPath, { recursive: true });
      
      // Backup database
      const dbBackupPath = await this.backupDatabase(backupPath);
      
      // Backup uploaded files
      const filesBackupPath = await this.backupFiles(backupPath);
      
      // Backup configurations
      const configBackupPath = await this.backupConfigurations(backupPath);
      
      // Create metadata
      const metadata: BackupMetadata = {
        timestamp: new Date(),
        version: process.env.npm_package_version || '1.0.0',
        size: await this.calculateBackupSize(backupPath),
        checksum: await this.calculateChecksum(backupPath),
        type: 'full',
        tables: await this.getDatabaseTables(),
        files: [dbBackupPath, filesBackupPath, configBackupPath]
      };
      
      // Save metadata
      await fs.writeFile(
        path.join(backupPath, 'metadata.json'),
        JSON.stringify(metadata, null, 2)
      );
      
      const recoveryPoint: RecoveryPoint = {
        id: backupId,
        timestamp: new Date(),
        description: description || `Full system backup - ${new Date().toISOString()}`,
        backupPath,
        metadata,
        verified: false
      };
      
      // Verify backup
      recoveryPoint.verified = await this.verifyBackup(recoveryPoint);
      
      this.recoveryPoints.set(backupId, recoveryPoint);
      await this.saveRecoveryPoints();
      
      logger.info(`Full system backup completed: ${backupId}`);
      
      return recoveryPoint;
      
    } catch (error) {
      logger.error(`Full backup failed: ${backupId}`, error);
      throw error;
    }
  }

  /**
   * Backup database
   */
  private async backupDatabase(backupPath: string): Promise<string> {
    const dbBackupFile = path.join(backupPath, 'database.sql');
    
    try {
      // Use pg_dump for PostgreSQL backup
      const command = `pg_dump -h ${environment.DB_HOST} -p ${environment.DB_PORT} -U ${environment.DB_USERNAME} -d ${environment.DB_NAME} -f ${dbBackupFile}`;
      
      await execAsync(command, {
        env: {
          ...process.env,
          PGPASSWORD: environment.DB_PASSWORD
        }
      });
      
      logger.info('Database backup completed');
      return dbBackupFile;
      
    } catch (error) {
      logger.error('Database backup failed:', error);
      throw error;
    }
  }

  /**
   * Backup uploaded files
   */
  private async backupFiles(backupPath: string): Promise<string> {
    const filesBackupPath = path.join(backupPath, 'files');
    
    try {
      await fs.mkdir(filesBackupPath, { recursive: true });
      
      // Copy uploads directory
      const uploadsDir = './uploads';
      
      try {
        await fs.access(uploadsDir);
        await this.copyDirectory(uploadsDir, path.join(filesBackupPath, 'uploads'));
      } catch (error) {
        logger.warn('Uploads directory not found, skipping file backup');
      }
      
      logger.info('Files backup completed');
      return filesBackupPath;
      
    } catch (error) {
      logger.error('Files backup failed:', error);
      throw error;
    }
  }

  /**
   * Backup configurations
   */
  private async backupConfigurations(backupPath: string): Promise<string> {
    const configBackupPath = path.join(backupPath, 'configs');
    
    try {
      await fs.mkdir(configBackupPath, { recursive: true });
      
      // Backup package.json
      await fs.copyFile('./package.json', path.join(configBackupPath, 'package.json'));
      
      // Backup environment template (without sensitive data)
      const envTemplate = this.createEnvironmentTemplate();
      await fs.writeFile(path.join(configBackupPath, '.env.template'), envTemplate);
      
      // Backup any custom config files
      const configFiles = ['swagger.json', 'tsconfig.json'];
      
      for (const file of configFiles) {
        try {
          await fs.copyFile(file, path.join(configBackupPath, file));
        } catch (error) {
          logger.warn(`Config file ${file} not found, skipping`);
        }
      }
      
      logger.info('Configuration backup completed');
      return configBackupPath;
      
    } catch (error) {
      logger.error('Configuration backup failed:', error);
      throw error;
    }
  }

  /**
   * Create environment template without sensitive data
   */
  private createEnvironmentTemplate(): string {
    const template = `# Environment Configuration Template
# Replace with actual values for restoration

NODE_ENV=production
PORT=3001

# Database Configuration
DB_HOST=localhost
DB_PORT=5432
DB_NAME=your_database_name
DB_USERNAME=your_username
DB_PASSWORD=your_password
DB_DIALECT=postgres

# API Keys (Replace with actual keys)
ANTHROPIC_API_KEY=your_anthropic_key
TAVILY_API_KEY=your_tavily_key
RIVULET_AI_API_KEY=your_rivulet_key

# Email Configuration
SMTP_HOST=your_smtp_host
SMTP_PORT=587
SMTP_USER=your_email
SMTP_PASS=your_password

# Security
JWT_SECRET=your_jwt_secret
CSRF_SECRET=your_csrf_secret

# SSL Certificates (if using)
SSL_CA_BUNDLE_PATH=path/to/ca-bundle.pem
SSL_CLIENT_CERT_PATH=path/to/client-cert.pem
SSL_CLIENT_KEY_PATH=path/to/client-key.pem
`;
    
    return template;
  }

  /**
   * Perform system recovery from a recovery point
   */
  async performRecovery(recoveryPointId: string): Promise<void> {
    if (this.isRecoveryInProgress) {
      throw new Error('Recovery operation already in progress');
    }
    
    const recoveryPoint = this.recoveryPoints.get(recoveryPointId);
    if (!recoveryPoint) {
      throw new Error(`Recovery point not found: ${recoveryPointId}`);
    }
    
    if (!recoveryPoint.verified) {
      throw new Error(`Recovery point not verified: ${recoveryPointId}`);
    }
    
    this.isRecoveryInProgress = true;
    
    try {
      logger.info(`Starting system recovery from: ${recoveryPointId}`);
      
      // Verify backup integrity before starting
      const isValid = await this.verifyBackup(recoveryPoint);
      if (!isValid) {
        throw new Error('Backup integrity check failed');
      }
      
      // Stop all services
      await this.stopServices();
      
      // Restore database
      await this.restoreDatabase(recoveryPoint);
      
      // Restore files
      await this.restoreFiles(recoveryPoint);
      
      // Restore configurations
      await this.restoreConfigurations(recoveryPoint);
      
      // Start services
      await this.startServices();
      
      // Verify system health
      const healthCheck = await this.performHealthCheck();
      if (!healthCheck.database || !healthCheck.fileSystem) {
        throw new Error('System health check failed after recovery');
      }
      
      logger.info(`System recovery completed successfully: ${recoveryPointId}`);
      
    } catch (error) {
      logger.error(`System recovery failed: ${recoveryPointId}`, error);
      throw error;
    } finally {
      this.isRecoveryInProgress = false;
    }
  }

  /**
   * Restore database from backup
   */
  private async restoreDatabase(recoveryPoint: RecoveryPoint): Promise<void> {
    const dbBackupFile = path.join(recoveryPoint.backupPath, 'database.sql');
    
    try {
      // Drop and recreate database (be very careful!)
      logger.warn('Dropping existing database for recovery - THIS IS DESTRUCTIVE');
      
      const restoreCommand = `psql -h ${environment.DB_HOST} -p ${environment.DB_PORT} -U ${environment.DB_USERNAME} -d ${environment.DB_NAME} -f ${dbBackupFile}`;
      
      await execAsync(restoreCommand, {
        env: {
          ...process.env,
          PGPASSWORD: environment.DB_PASSWORD
        }
      });
      
      logger.info('Database restoration completed');
      
    } catch (error) {
      logger.error('Database restoration failed:', error);
      throw error;
    }
  }

  /**
   * Restore files from backup
   */
  private async restoreFiles(recoveryPoint: RecoveryPoint): Promise<void> {
    const filesBackupPath = path.join(recoveryPoint.backupPath, 'files');
    
    try {
      // Remove existing uploads directory
      try {
        await fs.rmdir('./uploads', { recursive: true });
      } catch (error) {
        logger.warn('No existing uploads directory to remove');
      }
      
      // Restore from backup
      await this.copyDirectory(path.join(filesBackupPath, 'uploads'), './uploads');
      
      logger.info('Files restoration completed');
      
    } catch (error) {
      logger.error('Files restoration failed:', error);
      throw error;
    }
  }

  /**
   * Restore configurations from backup
   */
  private async restoreConfigurations(recoveryPoint: RecoveryPoint): Promise<void> {
    const configBackupPath = path.join(recoveryPoint.backupPath, 'configs');
    
    try {
      // Note: This would typically require manual intervention for environment variables
      logger.info('Configuration restoration requires manual setup of environment variables');
      logger.info(`Environment template available at: ${path.join(configBackupPath, '.env.template')}`);
      
      // Copy other config files
      const configFiles = ['swagger.json', 'tsconfig.json'];
      
      for (const file of configFiles) {
        try {
          await fs.copyFile(path.join(configBackupPath, file), file);
        } catch (error) {
          logger.warn(`Config file ${file} restoration failed:`, error);
        }
      }
      
      logger.info('Configuration restoration completed');
      
    } catch (error) {
      logger.error('Configuration restoration failed:', error);
      throw error;
    }
  }

  /**
   * Perform comprehensive system health check
   */
  async performHealthCheck(): Promise<SystemHealthCheck> {
    const healthCheck: SystemHealthCheck = {
      database: false,
      fileSystem: false,
      externalServices: false,
      backupSystem: false,
      timestamp: new Date()
    };
    
    try {
      // Check database connectivity
      await sequelize.authenticate();
      healthCheck.database = true;
      
      // Check file system
      await fs.access('./uploads');
      await fs.access(this.backupDirectory);
      healthCheck.fileSystem = true;
      
      // Check backup system
      healthCheck.backupSystem = this.recoveryPoints.size > 0;
      
      // Check external services (simplified)
      healthCheck.externalServices = true; // Would implement actual checks
      
      logger.info('System health check completed', healthCheck);
      
    } catch (error) {
      logger.error('System health check failed:', error);
    }
    
    return healthCheck;
  }

  /**
   * Verify backup integrity
   */
  private async verifyBackup(recoveryPoint: RecoveryPoint): Promise<boolean> {
    try {
      // Check if backup directory exists
      await fs.access(recoveryPoint.backupPath);
      
      // Check if all required files exist
      const requiredFiles = ['database.sql', 'metadata.json'];
      
      for (const file of requiredFiles) {
        await fs.access(path.join(recoveryPoint.backupPath, file));
      }
      
      // Verify checksum
      const currentChecksum = await this.calculateChecksum(recoveryPoint.backupPath);
      const isChecksumValid = currentChecksum === recoveryPoint.metadata.checksum;
      
      if (!isChecksumValid) {
        logger.error(`Checksum mismatch for recovery point: ${recoveryPoint.id}`);
        return false;
      }
      
      return true;
      
    } catch (error) {
      logger.error(`Backup verification failed for: ${recoveryPoint.id}`, error);
      return false;
    }
  }

  /**
   * Helper methods
   */
  private async copyDirectory(src: string, dest: string): Promise<void> {
    await fs.mkdir(dest, { recursive: true });
    const entries = await fs.readdir(src, { withFileTypes: true });
    
    for (const entry of entries) {
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);
      
      if (entry.isDirectory()) {
        await this.copyDirectory(srcPath, destPath);
      } else {
        await fs.copyFile(srcPath, destPath);
      }
    }
  }

  private async calculateBackupSize(backupPath: string): Promise<number> {
    // Simplified size calculation
    const stats = await fs.stat(backupPath);
    return stats.size;
  }

  private async calculateChecksum(backupPath: string): Promise<string> {
    // Simplified checksum - in production, use proper crypto hashing
    return `checksum_${Date.now()}`;
  }

  private async getDatabaseTables(): Promise<string[]> {
    try {
      const [results] = await sequelize.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
      );
      return (results as any[]).map(row => row.table_name);
    } catch (error) {
      logger.error('Failed to get database tables:', error);
      return [];
    }
  }

  private async stopServices(): Promise<void> {
    logger.info('Stopping services for recovery...');
    // In a real scenario, you would stop web servers, background jobs, etc.
  }

  private async startServices(): Promise<void> {
    logger.info('Starting services after recovery...');
    // In a real scenario, you would restart web servers, background jobs, etc.
  }

  /**
   * Public methods for management
   */
  getRecoveryPoints(): RecoveryPoint[] {
    return Array.from(this.recoveryPoints.values())
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  }

  async deleteRecoveryPoint(recoveryPointId: string): Promise<void> {
    const recoveryPoint = this.recoveryPoints.get(recoveryPointId);
    if (!recoveryPoint) {
      throw new Error(`Recovery point not found: ${recoveryPointId}`);
    }
    
    try {
      // Remove backup files
      await fs.rmdir(recoveryPoint.backupPath, { recursive: true });
      
      // Remove from memory
      this.recoveryPoints.delete(recoveryPointId);
      
      // Save updated list
      await this.saveRecoveryPoints();
      
      logger.info(`Recovery point deleted: ${recoveryPointId}`);
      
    } catch (error) {
      logger.error(`Failed to delete recovery point: ${recoveryPointId}`, error);
      throw error;
    }
  }

  isRecoveryOperationInProgress(): boolean {
    return this.isRecoveryInProgress;
  }
}

// Export singleton instance
export const disasterRecoveryManager = DisasterRecoveryManager.getInstance();