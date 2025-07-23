/**
 * @file rateLimitController.ts
 * Controller for rate limit configuration management
 * Provides admin endpoints for managing rate limits at runtime
 */

import { Request, Response } from 'express';
import { aiRateLimiter } from '../services/ai/aiRateLimiter';
import { rateLimitConfigManager, validateRateLimitConfig, RateLimitTierConfig, UserTier } from '../config/rateLimitTiers.config';
import logger from '../lib/logger';

// Interface for authenticated requests
interface AuthenticatedRequest extends Request {
  user?: {
    userId: string;
    role?: string;
    isAdmin?: boolean;
  };
}

/**
 * Get current rate limit configuration
 */
export const getRateLimitConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const config = aiRateLimiter.getCurrentConfig();
    const runtimeOverrides = aiRateLimiter.getRuntimeOverrides();
    
    res.json({
      success: true,
      data: {
        currentConfig: config,
        runtimeOverrides,
        hasRuntimeOverrides: Object.keys(runtimeOverrides).length > 0
      }
    });
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error getting configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get rate limit configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Get rate limit configuration for a specific tier
 */
export const getTierConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { tier } = req.params;
    
    // Validate tier
    if (!Object.values(UserTier).includes(tier as UserTier)) {
      res.status(400).json({
        success: false,
        error: 'Invalid tier',
        validTiers: Object.values(UserTier)
      });
      return;
    }
    
    const config = aiRateLimiter.getTierConfig(tier as UserTier);
    
    res.json({
      success: true,
      data: {
        tier,
        config
      }
    });
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error getting tier configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get tier configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Update rate limit configuration at runtime
 */
export const updateRateLimitConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const updates = req.body;
    
    // Validate request body
    if (!updates || typeof updates !== 'object') {
      res.status(400).json({
        success: false,
        error: 'Invalid request body. Expected configuration object.'
      });
      return;
    }
    
    // Log the update attempt
    logger.info(`[RATE_LIMIT_CONTROLLER] Configuration update attempted by user ${req.user?.userId}:`, updates);
    
    // Apply the updates
    const result = aiRateLimiter.updateConfig(updates);
    
    if (result.success) {
      const newConfig = aiRateLimiter.getCurrentConfig();
      
      res.json({
        success: true,
        message: 'Rate limit configuration updated successfully',
        data: {
          updatedConfig: newConfig,
          warnings: result.warnings
        }
      });
      
      logger.info(`[RATE_LIMIT_CONTROLLER] Configuration updated successfully by user ${req.user?.userId}`);
    } else {
      res.status(400).json({
        success: false,
        error: 'Configuration validation failed',
        details: {
          errors: result.errors,
          warnings: result.warnings
        }
      });
      
      logger.warn(`[RATE_LIMIT_CONTROLLER] Configuration update failed for user ${req.user?.userId}:`, result.errors);
    }
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error updating configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update rate limit configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Update configuration for a specific tier
 */
export const updateTierConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { tier } = req.params;
    const tierConfig = req.body;
    
    // Validate tier
    if (!Object.values(UserTier).includes(tier as UserTier)) {
      res.status(400).json({
        success: false,
        error: 'Invalid tier',
        validTiers: Object.values(UserTier)
      });
      return;
    }
    
    // Validate tier configuration
    if (!tierConfig || typeof tierConfig !== 'object') {
      res.status(400).json({
        success: false,
        error: 'Invalid tier configuration. Expected configuration object.'
      });
      return;
    }
    
    // Create partial update for this tier only
    const updates = {
      [tier]: tierConfig
    };
    
    logger.info(`[RATE_LIMIT_CONTROLLER] Tier ${tier} configuration update attempted by user ${req.user?.userId}:`, tierConfig);
    
    // Apply the updates
    const result = aiRateLimiter.updateConfig(updates);
    
    if (result.success) {
      const newTierConfig = aiRateLimiter.getTierConfig(tier as UserTier);
      
      res.json({
        success: true,
        message: `Rate limit configuration for ${tier} tier updated successfully`,
        data: {
          tier,
          updatedConfig: newTierConfig,
          warnings: result.warnings
        }
      });
      
      logger.info(`[RATE_LIMIT_CONTROLLER] Tier ${tier} configuration updated successfully by user ${req.user?.userId}`);
    } else {
      res.status(400).json({
        success: false,
        error: 'Configuration validation failed',
        details: {
          errors: result.errors,
          warnings: result.warnings
        }
      });
      
      logger.warn(`[RATE_LIMIT_CONTROLLER] Tier ${tier} configuration update failed for user ${req.user?.userId}:`, result.errors);
    }
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error updating tier configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update tier configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Reset rate limit configuration to defaults
 */
export const resetRateLimitConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    logger.info(`[RATE_LIMIT_CONTROLLER] Configuration reset attempted by user ${req.user?.userId}`);
    
    // Reset configuration
    aiRateLimiter.resetConfig();
    
    const newConfig = aiRateLimiter.getCurrentConfig();
    
    res.json({
      success: true,
      message: 'Rate limit configuration reset to defaults',
      data: {
        config: newConfig
      }
    });
    
    logger.info(`[RATE_LIMIT_CONTROLLER] Configuration reset successfully by user ${req.user?.userId}`);
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error resetting configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reset rate limit configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Validate rate limit configuration without applying changes
 */
export const validateConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const config = req.body;
    
    if (!config || typeof config !== 'object') {
      res.status(400).json({
        success: false,
        error: 'Invalid request body. Expected configuration object.'
      });
      return;
    }
    
    // Validate the configuration
    const validation = validateRateLimitConfig(config);
    
    res.json({
      success: true,
      data: {
        isValid: validation.isValid,
        errors: validation.errors,
        warnings: validation.warnings
      }
    });
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error validating configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to validate configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Export current configuration for backup
 */
export const exportConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const exportData = aiRateLimiter.exportConfig();
    
    res.json({
      success: true,
      data: exportData
    });
    
    logger.info(`[RATE_LIMIT_CONTROLLER] Configuration exported by user ${req.user?.userId}`);
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error exporting configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to export configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Import configuration from backup
 */
export const importConfig = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const importData = req.body;
    
    if (!importData || typeof importData !== 'object') {
      res.status(400).json({
        success: false,
        error: 'Invalid import data. Expected configuration object.'
      });
      return;
    }
    
    logger.info(`[RATE_LIMIT_CONTROLLER] Configuration import attempted by user ${req.user?.userId}`);
    
    // Import the configuration
    const result = rateLimitConfigManager.importConfig(importData);
    
    if (result.isValid) {
      const newConfig = aiRateLimiter.getCurrentConfig();
      
      res.json({
        success: true,
        message: 'Configuration imported successfully',
        data: {
          config: newConfig,
          warnings: result.warnings
        }
      });
      
      logger.info(`[RATE_LIMIT_CONTROLLER] Configuration imported successfully by user ${req.user?.userId}`);
    } else {
      res.status(400).json({
        success: false,
        error: 'Configuration import validation failed',
        details: {
          errors: result.errors,
          warnings: result.warnings
        }
      });
      
      logger.warn(`[RATE_LIMIT_CONTROLLER] Configuration import failed for user ${req.user?.userId}:`, result.errors);
    }
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error importing configuration:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to import configuration',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Get rate limit status for a specific user
 */
export const getUserRateLimitStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { userId } = req.params;
    const { userRole } = req.query;
    
    if (!userId) {
      res.status(400).json({
        success: false,
        error: 'User ID is required'
      });
      return;
    }
    
    const status = await aiRateLimiter.getRemainingQuota(userId, userRole as string);
    
    res.json({
      success: true,
      data: {
        userId,
        status
      }
    });
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error getting user rate limit status:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get user rate limit status',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Reset rate limits for a specific user
 */
export const resetUserRateLimits = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { userId } = req.params;
    
    if (!userId) {
      res.status(400).json({
        success: false,
        error: 'User ID is required'
      });
      return;
    }
    
    logger.info(`[RATE_LIMIT_CONTROLLER] User ${userId} rate limits reset by admin ${req.user?.userId}`);
    
    await aiRateLimiter.resetUserLimits(userId);
    
    res.json({
      success: true,
      message: `Rate limits reset for user ${userId}`
    });
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error resetting user rate limits:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to reset user rate limits',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

/**
 * Get rate limiter health status
 */
export const getHealthStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const health = await aiRateLimiter.healthCheck();
    const config = aiRateLimiter.getCurrentConfig();
    const runtimeOverrides = aiRateLimiter.getRuntimeOverrides();
    
    res.json({
      success: true,
      data: {
        health,
        configStatus: {
          hasRuntimeOverrides: Object.keys(runtimeOverrides).length > 0,
          tierCount: Object.keys(config).length
        }
      }
    });
  } catch (error) {
    logger.error('[RATE_LIMIT_CONTROLLER] Error getting health status:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get health status',
      details: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

export default {
  getRateLimitConfig,
  getTierConfig,
  updateRateLimitConfig,
  updateTierConfig,
  resetRateLimitConfig,
  validateConfig,
  exportConfig,
  importConfig,
  getUserRateLimitStatus,
  resetUserRateLimits,
  getHealthStatus
};