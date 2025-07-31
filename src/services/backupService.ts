import { exec } from 'child_process';
import fs from 'fs';
import path from 'path';
import * as cron from 'node-cron';
import environment from '../config/environment';
import logger from '../lib/logger';
import { promisify } from 'util';

const execAsync = promisify(exec);

interface BackupConfig {
  enabled: boolean;
  schedule: string; // Cron expression
  retentionDays: number;
  backupPath: string;
  encryptionEnabled: boolean;
  compressionEnabled: boolean;
}

interface BackupResult {
  success: boolean;
  filePath?: string;
  error?: string;
  timestamp: Date;
  size?: number;
  duration?: number;
}

/**
 * Automated database backup service with encryption, compression, and rotation
 */
class BackupService {
  private config: BackupConfig;
  private cronJob?: cron.ScheduledTask;

  constructor() {
    this.config = {
      enabled: environment.NODE_ENV === 'production' || environment.BACKUP_ENABLED === 'true',
      schedule: environment.BACKUP_SCHEDULE || '0 2 * * *', // Daily at 2 AM
      retentionDays: parseInt(environment.BACKUP_RETENTION_DAYS || '30'),
      backupPath: environment.BACKUP_PATH || path.join(process.cwd(), 'backups'),
      encryptionEnabled: environment.BACKUP_ENCRYPTION === 'true',
      compressionEnabled: environment.BACKUP_COMPRESSION !== 'false' // Default true
    };

    this.ensureBackupDirectory();
  }

  /**
   * Initialize backup service with scheduling
   */
  public async initialize(): Promise<void> {
    if (!this.config.enabled) {
      logger.info('Backup service disabled');
      return;
    }

    logger.info('Initializing backup service', {
      schedule: this.config.schedule,
      retentionDays: this.config.retentionDays,
      backupPath: this.config.backupPath,
      encryptionEnabled: this.config.encryptionEnabled,
      compressionEnabled: this.config.compressionEnabled
    });

    // Schedule automatic backups
    this.cronJob = cron.schedule(this.config.schedule, async () => {
      try {
        await this.performBackup();
      } catch (error) {
        logger.error('Scheduled backup failed:', error);
      }
    });
    logger.info('Backup service initialized and scheduled');

    // Perform initial cleanup
    await this.cleanupOldBackups();
  }

  /**
   * Stop backup service
   */
  public stop(): void {
    if (this.cronJob) {
      this.cronJob.stop();
      logger.info('Backup service stopped');
    }
  }

  /**
   * Perform database backup
   */
  public async performBackup(): Promise<BackupResult> {
    const startTime = Date.now();
    const timestamp = new Date();
    const backupFileName = this.generateBackupFileName(timestamp);
    const backupFilePath = path.join(this.config.backupPath, backupFileName);

    try {
      logger.info('Starting database backup', { fileName: backupFileName });

      // Create database backup using pg_dump
      const backupCommand = this.buildBackupCommand(backupFilePath);
      
      logger.debug('Executing backup command');
      await execAsync(backupCommand);

      // Get file size
      const stats = fs.statSync(backupFilePath);
      const fileSize = stats.size;

      // Compress if enabled
      let finalFilePath = backupFilePath;
      if (this.config.compressionEnabled) {
        finalFilePath = await this.compressBackup(backupFilePath);
        // Remove uncompressed file
        fs.unlinkSync(backupFilePath);
      }

      // Encrypt if enabled
      if (this.config.encryptionEnabled) {
        finalFilePath = await this.encryptBackup(finalFilePath);
        // Remove unencrypted file
        if (finalFilePath !== backupFilePath) {
          fs.unlinkSync(this.config.compressionEnabled ? backupFilePath + '.gz' : backupFilePath);
        }
      }

      const duration = Date.now() - startTime;
      const finalStats = fs.statSync(finalFilePath);

      logger.info('Database backup completed successfully', {
        fileName: path.basename(finalFilePath),
        originalSize: fileSize,
        finalSize: finalStats.size,
        compressionRatio: fileSize > 0 ? ((fileSize - finalStats.size) / fileSize * 100).toFixed(2) + '%' : '0%',
        duration: `${duration}ms`
      });

      // Cleanup old backups
      await this.cleanupOldBackups();

      return {
        success: true,
        filePath: finalFilePath,
        timestamp,
        size: finalStats.size,
        duration
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      logger.error('Database backup failed', {
        fileName: backupFileName,
        error: error instanceof Error ? error.message : String(error),
        duration: `${duration}ms`
      });

      // Clean up partial backup file
      try {
        if (fs.existsSync(backupFilePath)) {
          fs.unlinkSync(backupFilePath);
        }
      } catch (cleanupError) {
        logger.error('Failed to cleanup partial backup file:', cleanupError);
      }

      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        timestamp,
        duration
      };
    }
  }

  /**
   * Build pg_dump command for backup
   */
  private buildBackupCommand(outputPath: string): string {
    const dbConfig = {
      host: environment.DB_HOST,
      port: environment.DB_PORT,
      database: environment.DB_NAME,
      username: environment.DB_USERNAME,
      password: environment.DB_PASSWORD
    };

    // Use environment variables for pg_dump to avoid password in command
    const envVars = `PGPASSWORD="${dbConfig.password}"`;
    
    const pgDumpOptions = [
      '--verbose',
      '--clean',
      '--no-owner',
      '--no-privileges',
      '--format=custom',
      '--compress=9',
      `--host=${dbConfig.host}`,
      `--port=${dbConfig.port}`,
      `--username=${dbConfig.username}`,
      `--file="${outputPath}"`,
      dbConfig.database
    ];

    return `${envVars} pg_dump ${pgDumpOptions.join(' ')}`;
  }

  /**
   * Compress backup file using gzip
   */
  private async compressBackup(filePath: string): Promise<string> {
    const compressedPath = filePath + '.gz';
    const command = `gzip -9 "${filePath}"`;
    
    try {
      await execAsync(command);
      return compressedPath;
    } catch (error) {
      logger.error('Backup compression failed:', error);
      return filePath; // Return original path if compression fails
    }
  }

  /**
   * Encrypt backup file using OpenSSL
   */
  private async encryptBackup(filePath: string): Promise<string> {
    const encryptedPath = filePath + '.enc';
    const encryptionKey = environment.BACKUP_ENCRYPTION_KEY || environment.ENCRYPTION_SECRET;
    
    if (!encryptionKey) {
      logger.warn('No encryption key provided, skipping backup encryption');
      return filePath;
    }

    const command = `openssl enc -aes-256-cbc -salt -in "${filePath}" -out "${encryptedPath}" -k "${encryptionKey}"`;
    
    try {
      await execAsync(command);
      return encryptedPath;
    } catch (error) {
      logger.error('Backup encryption failed:', error);
      return filePath; // Return original path if encryption fails
    }
  }

  /**
   * Generate backup file name with timestamp
   */
  private generateBackupFileName(timestamp: Date): string {
    const dateStr = timestamp.toISOString().split('T')[0];
    const timeStr = timestamp.toISOString().split('T')[1].split('.')[0].replace(/:/g, '-');
    const dbName = environment.DB_NAME || 'database';
    
    return `${dbName}_backup_${dateStr}_${timeStr}.dump`;
  }

  /**
   * Ensure backup directory exists
   */
  private ensureBackupDirectory(): void {
    if (!fs.existsSync(this.config.backupPath)) {
      fs.mkdirSync(this.config.backupPath, { recursive: true, mode: 0o750 });
      logger.info('Created backup directory:', this.config.backupPath);
    }
  }

  /**
   * Clean up old backup files based on retention policy
   */
  private async cleanupOldBackups(): Promise<void> {
    try {
      const files = fs.readdirSync(this.config.backupPath);
      const backupFiles = files.filter(file => 
        file.includes('_backup_') && 
        (file.endsWith('.dump') || file.endsWith('.gz') || file.endsWith('.enc'))
      );

      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - this.config.retentionDays);

      let deletedCount = 0;
      let freedSpace = 0;

      for (const file of backupFiles) {
        const filePath = path.join(this.config.backupPath, file);
        const stats = fs.statSync(filePath);
        
        if (stats.mtime < cutoffDate) {
          freedSpace += stats.size;
          fs.unlinkSync(filePath);
          deletedCount++;
          logger.debug('Deleted old backup file:', file);
        }
      }

      if (deletedCount > 0) {
        logger.info('Cleaned up old backups', {
          deletedFiles: deletedCount,
          freedSpaceBytes: freedSpace,
          freedSpaceMB: (freedSpace / 1024 / 1024).toFixed(2)
        });
      }

    } catch (error) {
      logger.error('Failed to cleanup old backups:', error);
    }
  }

  /**
   * Get backup statistics
   */
  public getBackupStats(): {
    enabled: boolean;
    nextBackup?: Date;
    totalBackups: number;
    totalSize: number;
    oldestBackup?: Date;
    newestBackup?: Date;
  } {
    if (!this.config.enabled) {
      return { enabled: false, totalBackups: 0, totalSize: 0 };
    }

    try {
      const files = fs.readdirSync(this.config.backupPath);
      const backupFiles = files.filter(file => 
        file.includes('_backup_') && 
        (file.endsWith('.dump') || file.endsWith('.gz') || file.endsWith('.enc'))
      );

      let totalSize = 0;
      let oldestDate: Date | undefined;
      let newestDate: Date | undefined;

      backupFiles.forEach(file => {
        const filePath = path.join(this.config.backupPath, file);
        const stats = fs.statSync(filePath);
        totalSize += stats.size;

        if (!oldestDate || stats.mtime < oldestDate) {
          oldestDate = stats.mtime;
        }
        if (!newestDate || stats.mtime > newestDate) {
          newestDate = stats.mtime;
        }
      });

      return {
        enabled: true,
        nextBackup: undefined, // nextDate method not available in this version
        totalBackups: backupFiles.length,
        totalSize,
        oldestBackup: oldestDate,
        newestBackup: newestDate
      };

    } catch (error) {
      logger.error('Failed to get backup stats:', error);
      return { enabled: true, totalBackups: 0, totalSize: 0 };
    }
  }

  /**
   * Manual backup trigger
   */
  public async triggerManualBackup(): Promise<BackupResult> {
    logger.info('Manual backup triggered');
    return await this.performBackup();
  }
}

// Create singleton instance
const backupService = new BackupService();

export default backupService;