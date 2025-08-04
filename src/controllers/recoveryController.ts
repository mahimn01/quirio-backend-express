/**
 * Disaster Recovery Controller
 * Provides API endpoints for disaster recovery operations
 */

import { Request, Response } from 'express';
import { disasterRecoveryManager } from '../services/disasterRecovery';
import logger from '../lib/logger';

interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    role?: string;
    isAdmin?: boolean;
  };
}

/**
 * Recovery Controller Class
 */
class RecoveryController {
  /**
   * Create a new backup
   */
  async createBackup(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      // Only super admins can create backups
      if (!req.user?.isAdmin) {
        res.status(403).json({ error: 'Insufficient privileges for backup operations' });
        return;
      }

      const { description } = req.body;

      logger.info(`Backup creation initiated by user ${req.user.userId}`);

      const recoveryPoint = await disasterRecoveryManager.createFullBackup(description);

      logger.info(`Backup created successfully: ${recoveryPoint.id}`);

      res.status(201).json({
        success: true,
        message: 'Backup created successfully',
        recoveryPoint: {
          id: recoveryPoint.id,
          timestamp: recoveryPoint.timestamp,
          description: recoveryPoint.description,
          verified: recoveryPoint.verified,
          size: recoveryPoint.metadata.size,
          type: recoveryPoint.metadata.type
        }
      });
    } catch (error) {
      logger.error('Backup creation failed:', error);
      
      res.status(500).json({
        error: 'Backup creation failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  /**
   * List all recovery points
   */
  async listRecoveryPoints(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      // Only admins can view recovery points
      if (!req.user?.isAdmin) {
        res.status(403).json({ error: 'Insufficient privileges for recovery operations' });
        return;
      }

      const recoveryPoints = disasterRecoveryManager.getRecoveryPoints();

      const formattedPoints = recoveryPoints.map(point => ({
        id: point.id,
        timestamp: point.timestamp,
        description: point.description,
        verified: point.verified,
        size: point.metadata.size,
        type: point.metadata.type,
        tables: point.metadata.tables.length,
        version: point.metadata.version
      }));

      res.json({
        success: true,
        recoveryPoints: formattedPoints,
        total: formattedPoints.length
      });
    } catch (error) {
      logger.error('Failed to list recovery points:', error);
      
      res.status(500).json({
        error: 'Failed to list recovery points',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  /**
   * Get recovery point details
   */
  async getRecoveryPoint(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      // Only admins can view recovery point details
      if (!req.user?.isAdmin) {
        res.status(403).json({ error: 'Insufficient privileges for recovery operations' });
        return;
      }

      const { recoveryPointId } = req.params;
      const recoveryPoints = disasterRecoveryManager.getRecoveryPoints();
      const recoveryPoint = recoveryPoints.find(point => point.id === recoveryPointId);

      if (!recoveryPoint) {
        res.status(404).json({ error: 'Recovery point not found' });
        return;
      }

      res.json({
        success: true,
        recoveryPoint: {
          id: recoveryPoint.id,
          timestamp: recoveryPoint.timestamp,
          description: recoveryPoint.description,
          backupPath: recoveryPoint.backupPath,
          verified: recoveryPoint.verified,
          metadata: {
            timestamp: recoveryPoint.metadata.timestamp,
            version: recoveryPoint.metadata.version,
            size: recoveryPoint.metadata.size,
            checksum: recoveryPoint.metadata.checksum,
            type: recoveryPoint.metadata.type,
            tables: recoveryPoint.metadata.tables,
            files: recoveryPoint.metadata.files.length
          }
        }
      });
    } catch (error) {
      logger.error('Failed to get recovery point details:', error);
      
      res.status(500).json({
        error: 'Failed to get recovery point details',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  /**
   * Perform system recovery (DANGEROUS - USE WITH EXTREME CAUTION)
   */
  async performRecovery(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      // Only super admins can perform recovery
      if (!req.user?.isAdmin) {
        res.status(403).json({ error: 'Insufficient privileges for recovery operations' });
        return;
      }

      const { recoveryPointId, confirmationToken } = req.body;

      // Require explicit confirmation token for recovery operations
      const expectedToken = `RECOVERY_CONFIRM_${recoveryPointId}`;
      if (confirmationToken !== expectedToken) {
        res.status(400).json({ 
          error: 'Invalid confirmation token',
          requiredToken: expectedToken,
          message: 'Recovery operations require explicit confirmation'
        });
        return;
      }

      // Check if recovery is already in progress
      if (disasterRecoveryManager.isRecoveryOperationInProgress()) {
        res.status(409).json({ error: 'Recovery operation already in progress' });
        return;
      }

      logger.warn(`CRITICAL: System recovery initiated by user ${req.user.userId} using recovery point ${recoveryPointId}`);

      // Start recovery operation asynchronously
      const recoveryPromise = disasterRecoveryManager.performRecovery(recoveryPointId);

      // Respond immediately that recovery has started
      res.status(202).json({
        success: true,
        message: 'Recovery operation started',
        recoveryPointId,
        warning: 'System recovery in progress. Monitor logs for status updates.',
        estimatedDuration: '15-30 minutes'
      });

      // Log completion or failure
      recoveryPromise
        .then(() => {
          logger.info(`System recovery completed successfully: ${recoveryPointId}`);
        })
        .catch((error) => {
          logger.error(`System recovery failed: ${recoveryPointId}`, error);
        });

    } catch (error) {
      logger.error('Recovery operation failed:', error);
      
      res.status(500).json({
        error: 'Recovery operation failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  /**
   * Delete a recovery point
   */
  async deleteRecoveryPoint(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      // Only super admins can delete recovery points
      if (!req.user?.isAdmin) {
        res.status(403).json({ error: 'Insufficient privileges for recovery operations' });
        return;
      }

      const { recoveryPointId } = req.params;

      logger.warn(`Recovery point deletion initiated by user ${req.user.userId}: ${recoveryPointId}`);

      await disasterRecoveryManager.deleteRecoveryPoint(recoveryPointId);

      logger.info(`Recovery point deleted successfully: ${recoveryPointId}`);

      res.json({
        success: true,
        message: 'Recovery point deleted successfully',
        recoveryPointId
      });
    } catch (error) {
      logger.error('Failed to delete recovery point:', error);
      
      res.status(500).json({
        error: 'Failed to delete recovery point',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  /**
   * Perform system health check
   */
  async performHealthCheck(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      // Only admins can perform health checks
      if (!req.user?.isAdmin) {
        res.status(403).json({ error: 'Insufficient privileges for health check operations' });
        return;
      }

      const healthCheck = await disasterRecoveryManager.performHealthCheck();

      const overallHealth = healthCheck.database && 
                           healthCheck.fileSystem && 
                           healthCheck.backupSystem;

      res.json({
        success: true,
        overallHealth,
        details: healthCheck,
        message: overallHealth ? 'System is healthy' : 'System issues detected'
      });
    } catch (error) {
      logger.error('Health check failed:', error);
      
      res.status(500).json({
        error: 'Health check failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }

  /**
   * Get recovery operation status
   */
  async getRecoveryStatus(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      // Only admins can check recovery status
      if (!req.user?.isAdmin) {
        res.status(403).json({ error: 'Insufficient privileges for recovery operations' });
        return;
      }

      const isInProgress = disasterRecoveryManager.isRecoveryOperationInProgress();

      res.json({
        success: true,
        recoveryInProgress: isInProgress,
        message: isInProgress ? 'Recovery operation in progress' : 'No recovery operation in progress'
      });
    } catch (error) {
      logger.error('Failed to get recovery status:', error);
      
      res.status(500).json({
        error: 'Failed to get recovery status',
        message: error instanceof Error ? error.message : 'Unknown error'
      });
    }
  }
}

export default new RecoveryController();