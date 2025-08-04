/**
 * @file rateLimitTiers.config.ts
 * Configuration for rate limit tiers and quotas
 * Supports environment-based configuration loading and runtime updates
 */

import environment from './environment';
import logger from '../lib/logger';

// User tier definitions (duplicated to avoid circular dependency)
export enum UserTier {
  FREE = 'free',
  PREMIUM = 'premium',
  ENTERPRISE = 'enterprise'
}

// Rate limit configuration interface (duplicated to avoid circular dependency)
export interface RateLimitConfig {
  requestsPerHour: number;
  requestsPerDay: number;
  requestsPerMonth: number;
  burstLimit: number; // Maximum requests in a short burst (1 minute)
}

// Configuration validation interface
export interface RateLimitTierConfig {
  [UserTier.FREE]: RateLimitConfig;
  [UserTier.PREMIUM]: RateLimitConfig;
  [UserTier.ENTERPRISE]: RateLimitConfig;
}

// Default configuration (fallback values)
// Adjusted for agentic system: single user message can generate up to 10 API calls
export const DEFAULT_TIER_CONFIG: RateLimitTierConfig = {
  [UserTier.FREE]: {
    requestsPerHour: 200, // Increased by 4x from 50 to accommodate ~20 user messages with tool iterations
    requestsPerDay: 800, // Increased by 4x from 200 to accommodate more daily usage
    requestsPerMonth: 8000, // Increased by 4x from 2000 accordingly
    burstLimit: 60 // Increased by 4x from 15 to allow higher burst capacity
  },
  [UserTier.PREMIUM]: {
    requestsPerHour: 100,
    requestsPerDay: 500,
    requestsPerMonth: 10000,
    burstLimit: 10
  },
  [UserTier.ENTERPRISE]: {
    requestsPerHour: 1000,
    requestsPerDay: 5000,
    requestsPerMonth: 100000,
    burstLimit: 50
  }
};

// Environment-based configuration overrides
export const ENVIRONMENT_CONFIG: Partial<RateLimitTierConfig> = {
  [UserTier.FREE]: {
    requestsPerHour: parseInt(process.env.RATE_LIMIT_FREE_HOUR || '200'),
    requestsPerDay: parseInt(process.env.RATE_LIMIT_FREE_DAY || '800'),
    requestsPerMonth: parseInt(process.env.RATE_LIMIT_FREE_MONTH || '8000'),
    burstLimit: parseInt(process.env.RATE_LIMIT_FREE_BURST || '60')
  },
  [UserTier.PREMIUM]: {
    requestsPerHour: parseInt(process.env.RATE_LIMIT_PREMIUM_HOUR || '100'),
    requestsPerDay: parseInt(process.env.RATE_LIMIT_PREMIUM_DAY || '500'),
    requestsPerMonth: parseInt(process.env.RATE_LIMIT_PREMIUM_MONTH || '10000'),
    burstLimit: parseInt(process.env.RATE_LIMIT_PREMIUM_BURST || '10')
  },
  [UserTier.ENTERPRISE]: {
    requestsPerHour: parseInt(process.env.RATE_LIMIT_ENTERPRISE_HOUR || '1000'),
    requestsPerDay: parseInt(process.env.RATE_LIMIT_ENTERPRISE_DAY || '5000'),
    requestsPerMonth: parseInt(process.env.RATE_LIMIT_ENTERPRISE_MONTH || '100000'),
    burstLimit: parseInt(process.env.RATE_LIMIT_ENTERPRISE_BURST || '50')
  }
};

// Configuration validation schema
export interface ConfigValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validate rate limit configuration
 */
export function validateRateLimitConfig(config: RateLimitTierConfig): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Validate each tier
  Object.entries(config).forEach(([tier, tierConfig]) => {
    const tierName = tier as UserTier;

    // Check for required fields
    if (!tierConfig.requestsPerHour || tierConfig.requestsPerHour < 0) {
      errors.push(`${tierName}: requestsPerHour must be a positive number`);
    }
    if (!tierConfig.requestsPerDay || tierConfig.requestsPerDay < 0) {
      errors.push(`${tierName}: requestsPerDay must be a positive number`);
    }
    if (!tierConfig.requestsPerMonth || tierConfig.requestsPerMonth < 0) {
      errors.push(`${tierName}: requestsPerMonth must be a positive number`);
    }
    if (!tierConfig.burstLimit || tierConfig.burstLimit < 0) {
      errors.push(`${tierName}: burstLimit must be a positive number`);
    }

    // Logical validation
    if (tierConfig.requestsPerHour > tierConfig.requestsPerDay) {
      warnings.push(`${tierName}: hourly limit exceeds daily limit`);
    }
    if (tierConfig.requestsPerDay > tierConfig.requestsPerMonth) {
      warnings.push(`${tierName}: daily limit exceeds monthly limit`);
    }
    if (tierConfig.burstLimit > tierConfig.requestsPerHour) {
      warnings.push(`${tierName}: burst limit exceeds hourly limit`);
    }
  });

  // Tier progression validation
  const tiers = [UserTier.FREE, UserTier.PREMIUM, UserTier.ENTERPRISE];
  for (let i = 0; i < tiers.length - 1; i++) {
    const currentTier = config[tiers[i]];
    const nextTier = config[tiers[i + 1]];

    if (currentTier.requestsPerHour >= nextTier.requestsPerHour) {
      warnings.push(`${tiers[i]} hourly limit should be less than ${tiers[i + 1]}`);
    }
    if (currentTier.requestsPerDay >= nextTier.requestsPerDay) {
      warnings.push(`${tiers[i]} daily limit should be less than ${tiers[i + 1]}`);
    }
    if (currentTier.requestsPerMonth >= nextTier.requestsPerMonth) {
      warnings.push(`${tiers[i]} monthly limit should be less than ${tiers[i + 1]}`);
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings
  };
}

/**
 * Merge configurations with priority: runtime > environment > default
 */
export function mergeConfigurations(
  defaultConfig: RateLimitTierConfig,
  envConfig: Partial<RateLimitTierConfig>,
  runtimeConfig?: Partial<RateLimitTierConfig>
): RateLimitTierConfig {
  const merged: RateLimitTierConfig = { ...defaultConfig };

  // Apply environment overrides
  Object.entries(envConfig).forEach(([tier, config]) => {
    if (config) {
      merged[tier as UserTier] = { ...merged[tier as UserTier], ...config };
    }
  });

  // Apply runtime overrides
  if (runtimeConfig) {
    Object.entries(runtimeConfig).forEach(([tier, config]) => {
      if (config) {
        merged[tier as UserTier] = { ...merged[tier as UserTier], ...config };
      }
    });
  }

  return merged;
}

// Configuration manager class
export class RateLimitConfigManager {
  private static instance: RateLimitConfigManager;
  private currentConfig: RateLimitTierConfig;
  private runtimeOverrides: Partial<RateLimitTierConfig> = {};
  private configChangeListeners: ((config: RateLimitTierConfig) => void)[] = [];

  private constructor() {
    this.currentConfig = this.loadConfiguration();
    this.validateCurrentConfig();
  }

  public static getInstance(): RateLimitConfigManager {
    if (!RateLimitConfigManager.instance) {
      RateLimitConfigManager.instance = new RateLimitConfigManager();
    }
    return RateLimitConfigManager.instance;
  }

  /**
   * Load configuration from all sources
   */
  private loadConfiguration(): RateLimitTierConfig {
    return mergeConfigurations(
      DEFAULT_TIER_CONFIG,
      ENVIRONMENT_CONFIG,
      this.runtimeOverrides
    );
  }

  /**
   * Validate current configuration
   */
  private validateCurrentConfig(): void {
    const validation = validateRateLimitConfig(this.currentConfig);

    if (!validation.isValid) {
      logger.error('[RATE_LIMIT_CONFIG] Configuration validation failed:', validation.errors);
      throw new Error(`Rate limit configuration is invalid: ${validation.errors.join(', ')}`);
    }

    if (validation.warnings.length > 0) {
      logger.warn('[RATE_LIMIT_CONFIG] Configuration warnings:', validation.warnings);
    }
  }

  /**
   * Get current configuration
   */
  public getConfig(): RateLimitTierConfig {
    return { ...this.currentConfig };
  }

  /**
   * Get configuration for specific tier
   */
  public getTierConfig(tier: UserTier): RateLimitConfig {
    return { ...this.currentConfig[tier] };
  }

  /**
   * Update runtime configuration
   */
  public updateRuntimeConfig(updates: Partial<RateLimitTierConfig>): ConfigValidationResult {
    // Create temporary merged config for validation
    const tempConfig = mergeConfigurations(
      DEFAULT_TIER_CONFIG,
      ENVIRONMENT_CONFIG,
      { ...this.runtimeOverrides, ...updates }
    );

    // Validate the new configuration
    const validation = validateRateLimitConfig(tempConfig);

    if (!validation.isValid) {
      logger.error('[RATE_LIMIT_CONFIG] Runtime update validation failed:', validation.errors);
      return validation;
    }

    // Apply the updates
    this.runtimeOverrides = { ...this.runtimeOverrides, ...updates };
    this.currentConfig = this.loadConfiguration();

    logger.info('[RATE_LIMIT_CONFIG] Runtime configuration updated:', updates);

    // Notify listeners
    this.notifyConfigChange();

    return validation;
  }

  /**
   * Reset runtime overrides
   */
  public resetRuntimeConfig(): void {
    this.runtimeOverrides = {};
    this.currentConfig = this.loadConfiguration();

    logger.info('[RATE_LIMIT_CONFIG] Runtime configuration reset to defaults');

    // Notify listeners
    this.notifyConfigChange();
  }

  /**
   * Get runtime overrides
   */
  public getRuntimeOverrides(): Partial<RateLimitTierConfig> {
    return { ...this.runtimeOverrides };
  }

  /**
   * Add configuration change listener
   */
  public addConfigChangeListener(listener: (config: RateLimitTierConfig) => void): void {
    this.configChangeListeners.push(listener);
  }

  /**
   * Remove configuration change listener
   */
  public removeConfigChangeListener(listener: (config: RateLimitTierConfig) => void): void {
    const index = this.configChangeListeners.indexOf(listener);
    if (index > -1) {
      this.configChangeListeners.splice(index, 1);
    }
  }

  /**
   * Notify all listeners of configuration changes
   */
  private notifyConfigChange(): void {
    this.configChangeListeners.forEach(listener => {
      try {
        listener(this.currentConfig);
      } catch (error) {
        logger.error('[RATE_LIMIT_CONFIG] Error in config change listener:', error);
      }
    });
  }

  /**
   * Export current configuration for backup/restore
   */
  public exportConfig(): {
    timestamp: string;
    environment: string;
    config: RateLimitTierConfig;
    runtimeOverrides: Partial<RateLimitTierConfig>;
  } {
    return {
      timestamp: new Date().toISOString(),
      environment: environment.NODE_ENV,
      config: this.currentConfig,
      runtimeOverrides: this.runtimeOverrides
    };
  }

  /**
   * Import configuration from backup
   */
  public importConfig(backup: {
    config?: RateLimitTierConfig;
    runtimeOverrides?: Partial<RateLimitTierConfig>;
  }): ConfigValidationResult {
    if (backup.runtimeOverrides) {
      return this.updateRuntimeConfig(backup.runtimeOverrides);
    }

    return { isValid: true, errors: [], warnings: [] };
  }
}

// Export singleton instance
export const rateLimitConfigManager = RateLimitConfigManager.getInstance();

// Export current configuration getter for backward compatibility
export function getCurrentRateLimitConfig(): RateLimitTierConfig {
  return rateLimitConfigManager.getConfig();
}