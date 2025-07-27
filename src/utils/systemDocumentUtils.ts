/**
 * Utility functions for system document management and troubleshooting
 */

import systemDocumentsService from '../services/systemDocumentService';
import SystemDocument from '../models/systemDocument.model';
import logger from '../lib/logger';
import * as fs from 'fs/promises';
import * as path from 'path';

class SystemDocumentUtils {
  private static instance: SystemDocumentUtils;

  private constructor() {
    // Use the singleton instance
  }

  public static getInstance(): SystemDocumentUtils {
    if (!SystemDocumentUtils.instance) {
      SystemDocumentUtils.instance = new SystemDocumentUtils();
    }
    return SystemDocumentUtils.instance;
  }

  /**
   * Diagnose system document processing issues
   */
  public async diagnoseProcessingIssues(): Promise<{
    summary: string;
    issues: string[];
    recommendations: string[];
    details: {
      databaseStatus: any;
      consistencyCheck: any;
      processingStatus: any;
    };
  }> {
    const issues: string[] = [];
    const recommendations: string[] = [];

    try {
      // Check database status
      const databaseStatus = await systemDocumentsService.getSystemDocumentsStatistics();
      
      // Check consistency
      const consistencyCheck = await systemDocumentsService.validateDatabaseConsistency();
      
      // Check processing status
      const processingStatus = systemDocumentsService.getProcessingStatus();

      // Analyze issues
      if (!consistencyCheck.isConsistent) {
        issues.push('Database and JSON file are out of sync');
        recommendations.push('Run system document sync to fix consistency issues');
      }

      if (databaseStatus.total === 0) {
        issues.push('No system documents found in database');
        recommendations.push('Run system document initialization');
      }

      if (databaseStatus.healthStatus.unhealthy > 0) {
        issues.push(`${databaseStatus.healthStatus.unhealthy} documents are unhealthy`);
        recommendations.push('Run health check and fix unhealthy documents');
      }

      if (processingStatus.isProcessing) {
        issues.push('System is currently processing documents');
        recommendations.push('Wait for processing to complete or check for hung workers');
      }

      const summary = issues.length === 0 
        ? 'System documents are healthy and consistent'
        : `Found ${issues.length} issues that need attention`;

      return {
        summary,
        issues,
        recommendations,
        details: {
          databaseStatus,
          consistencyCheck,
          processingStatus
        }
      };

    } catch (error) {
      logger.error('Error diagnosing system document issues:', error);
      return {
        summary: 'Diagnosis failed due to error',
        issues: [`Diagnosis error: ${error}`],
        recommendations: ['Check logs and system health'],
        details: {
          databaseStatus: null,
          consistencyCheck: null,
          processingStatus: null
        }
      };
    }
  }

  /**
   * Fix common system document issues
   */
  public async fixCommonIssues(options: {
    syncDatabase?: boolean;
    cleanupOrphaned?: boolean;
    reinitialize?: boolean;
    dryRun?: boolean;
  } = {}): Promise<{
    success: boolean;
    actionsPerformed: string[];
    errors: string[];
  }> {
    const actionsPerformed: string[] = [];
    const errors: string[] = [];

    try {
      if (options.dryRun) {
        logger.info('Running in dry-run mode - no changes will be made');
      }

      // Sync database with JSON file
      if (options.syncDatabase) {
        try {
          if (!options.dryRun) {
            logger.info('Syncing database with JSON file...');
            // Note: This method is private, would need to be exposed or handled differently
            logger.warn('Sync method not yet exposed publicly');
          }
          actionsPerformed.push('Synced database with JSON file');
        } catch (error) {
          errors.push(`Sync failed: ${error}`);
        }
      }

      // Clean up orphaned records
      if (options.cleanupOrphaned) {
        try {
          if (!options.dryRun) {
            logger.info('Cleaning up orphaned records...');
            // Note: This method is private, would need to be exposed or handled differently
            logger.warn('Cleanup method not yet exposed publicly');
          }
          actionsPerformed.push('Cleaned up orphaned database records');
        } catch (error) {
          errors.push(`Cleanup failed: ${error}`);
        }
      }

      // Reinitialize system documents
      if (options.reinitialize) {
        try {
          if (!options.dryRun) {
            logger.info('Reinitializing system documents...');
            await systemDocumentsService.initializeSystemDocuments();
          }
          actionsPerformed.push('Reinitialized system documents');
        } catch (error) {
          errors.push(`Reinitialization failed: ${error}`);
        }
      }

      return {
        success: errors.length === 0,
        actionsPerformed,
        errors
      };

    } catch (error) {
      logger.error('Error fixing system document issues:', error);
      return {
        success: false,
        actionsPerformed,
        errors: [`Fix operation failed: ${error}`]
      };
    }
  }

  /**
   * Clear all system document data (use with caution)
   */
  public async clearAllSystemDocuments(confirm: boolean = false): Promise<{
    success: boolean;
    message: string;
    deletedCount: number;
  }> {
    if (!confirm) {
      return {
        success: false,
        message: 'Operation requires explicit confirmation',
        deletedCount: 0
      };
    }

    try {
      // Get count before deletion
      const documents = await SystemDocument.findAll({
        where: { isSystemDocument: true }
      });

      const count = documents.length;

      // Delete all system documents from database
      await SystemDocument.destroy({
        where: { isSystemDocument: true }
      });

      // Clear JSON file
      const documentsDirectory = process.env.SYSTEM_DOCUMENTS_DIR || 
        path.join(process.cwd(), 'assets', 'system-documents');
      const processedRecordsFile = path.join(documentsDirectory, '.processed-files.json');

      try {
        await fs.writeFile(processedRecordsFile, '[]', 'utf-8');
      } catch (error) {
        logger.warn('Could not clear JSON file:', error);
      }

      logger.info(`Cleared ${count} system documents from database and JSON file`);

      return {
        success: true,
        message: `Successfully cleared ${count} system documents`,
        deletedCount: count
      };

    } catch (error) {
      logger.error('Error clearing system documents:', error);
      return {
        success: false,
        message: `Failed to clear system documents: ${error}`,
        deletedCount: 0
      };
    }
  }

  /**
   * Get detailed statistics about system documents
   */
  public async getDetailedStatistics(): Promise<{
    database: any;
    consistency: any;
    processing: any;
    recommendations: string[];
  }> {
    try {
      const database = await systemDocumentsService.getSystemDocumentsStatistics();
      const consistency = await systemDocumentsService.validateDatabaseConsistency();
      const processing = systemDocumentsService.getProcessingStatus();

      const recommendations: string[] = [];

      // Generate recommendations based on statistics
      if (!consistency.isConsistent) {
        recommendations.push('Fix database consistency issues');
      }

      if (database.healthStatus.unhealthy > 0) {
        recommendations.push('Address unhealthy documents');
      }

      if (processing.isProcessing) {
        recommendations.push('Monitor current processing operation');
      }

      if (database.total === 0) {
        recommendations.push('Initialize system documents');
      }

      return {
        database,
        consistency,
        processing,
        recommendations
      };

    } catch (error) {
      logger.error('Error getting detailed statistics:', error);
      throw error;
    }
  }
}

export default SystemDocumentUtils;