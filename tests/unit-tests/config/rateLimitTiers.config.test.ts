/**
 * @file rateLimitTiers.config.test.ts
 * Unit tests for rate limit configuration management
 */

import {
  validateRateLimitConfig,
  mergeConfigurations,
  RateLimitConfigManager,
  DEFAULT_TIER_CONFIG,
  ENVIRONMENT_CONFIG,
  UserTier
} from '../../../src/config/rateLimitTiers.config';

describe('Rate Limit Configuration', () => {
  describe('validateRateLimitConfig', () => {
    it('should validate correct configuration', () => {
      const result = validateRateLimitConfig(DEFAULT_TIER_CONFIG);
      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should detect missing required fields', () => {
      const invalidConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 0,
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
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

      const result = validateRateLimitConfig(invalidConfig);
      expect(result.isValid).toBe(false);
      expect(result.errors).toContain('free: requestsPerHour must be a positive number');
    });

    it('should detect logical inconsistencies', () => {
      const inconsistentConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 100, // Higher than daily limit
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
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

      const result = validateRateLimitConfig(inconsistentConfig);
      expect(result.warnings).toContain('free: hourly limit exceeds daily limit');
    });

    it('should detect tier progression issues', () => {
      const badProgressionConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 1000, // Higher than premium
          requestsPerDay: 5000,
          requestsPerMonth: 100000,
          burstLimit: 50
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

      const result = validateRateLimitConfig(badProgressionConfig);
      expect(result.warnings.some(w => w.includes('should be less than'))).toBe(true);
    });
  });

  describe('mergeConfigurations', () => {
    it('should merge configurations with correct priority', () => {
      const defaultConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 10,
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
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

      const envConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 20, // Override
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
        }
      };

      const runtimeConfig = {
        [UserTier.FREE]: {
          requestsPerHour: 30, // Override env override
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
        }
      };

      const merged = mergeConfigurations(defaultConfig, envConfig, runtimeConfig);
      
      expect(merged[UserTier.FREE].requestsPerHour).toBe(30); // Runtime takes priority
      expect(merged[UserTier.PREMIUM].requestsPerHour).toBe(100); // Unchanged
    });
  });

  describe('RateLimitConfigManager', () => {
    let configManager: RateLimitConfigManager;

    beforeEach(() => {
      // Reset singleton for testing
      (RateLimitConfigManager as any).instance = undefined;
      configManager = RateLimitConfigManager.getInstance();
    });

    it('should be a singleton', () => {
      const instance1 = RateLimitConfigManager.getInstance();
      const instance2 = RateLimitConfigManager.getInstance();
      expect(instance1).toBe(instance2);
    });

    it('should return current configuration', () => {
      const config = configManager.getConfig();
      expect(config).toBeDefined();
      expect(config[UserTier.FREE]).toBeDefined();
      expect(config[UserTier.PREMIUM]).toBeDefined();
      expect(config[UserTier.ENTERPRISE]).toBeDefined();
    });

    it('should return tier-specific configuration', () => {
      const freeConfig = configManager.getTierConfig(UserTier.FREE);
      expect(freeConfig).toBeDefined();
      expect(freeConfig.requestsPerHour).toBeGreaterThan(0);
    });

    it('should update runtime configuration', () => {
      const updates = {
        [UserTier.FREE]: {
          requestsPerHour: 15,
          requestsPerDay: 75,
          requestsPerMonth: 1500,
          burstLimit: 5
        }
      };

      const result = configManager.updateRuntimeConfig(updates);
      expect(result.isValid).toBe(true);

      const updatedConfig = configManager.getTierConfig(UserTier.FREE);
      expect(updatedConfig.requestsPerHour).toBe(15);
    });

    it('should reject invalid runtime configuration', () => {
      const invalidUpdates = {
        [UserTier.FREE]: {
          requestsPerHour: -1, // Invalid
          requestsPerDay: 50,
          requestsPerMonth: 1000,
          burstLimit: 3
        }
      };

      const result = configManager.updateRuntimeConfig(invalidUpdates);
      expect(result.isValid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    it('should reset runtime configuration', () => {
      // First, make some changes
      const updates = {
        [UserTier.FREE]: {
          requestsPerHour: 15,
          requestsPerDay: 75,
          requestsPerMonth: 1500,
          burstLimit: 5
        }
      };
      configManager.updateRuntimeConfig(updates);

      // Then reset
      configManager.resetRuntimeConfig();

      const overrides = configManager.getRuntimeOverrides();
      expect(Object.keys(overrides)).toHaveLength(0);
    });

    it('should handle configuration change listeners', () => {
      let listenerCalled = false;
      let receivedConfig: any = null;

      const listener = (config: any) => {
        listenerCalled = true;
        receivedConfig = config;
      };

      configManager.addConfigChangeListener(listener);

      const updates = {
        [UserTier.FREE]: {
          requestsPerHour: 20,
          requestsPerDay: 100,
          requestsPerMonth: 2000,
          burstLimit: 6
        }
      };

      configManager.updateRuntimeConfig(updates);

      expect(listenerCalled).toBe(true);
      expect(receivedConfig).toBeDefined();
      expect(receivedConfig[UserTier.FREE].requestsPerHour).toBe(20);

      // Test listener removal
      configManager.removeConfigChangeListener(listener);
      listenerCalled = false;

      configManager.resetRuntimeConfig();
      expect(listenerCalled).toBe(false);
    });

    it('should export and import configuration', () => {
      // Make some runtime changes
      const updates = {
        [UserTier.PREMIUM]: {
          requestsPerHour: 150,
          requestsPerDay: 750,
          requestsPerMonth: 15000,
          burstLimit: 15
        }
      };
      configManager.updateRuntimeConfig(updates);

      // Export configuration
      const exported = configManager.exportConfig();
      expect(exported).toBeDefined();
      expect(exported.timestamp).toBeDefined();
      expect(exported.config).toBeDefined();
      expect(exported.runtimeOverrides).toBeDefined();

      // Reset and import
      configManager.resetRuntimeConfig();
      const importResult = configManager.importConfig({
        runtimeOverrides: exported.runtimeOverrides
      });

      expect(importResult.isValid).toBe(true);
      const importedConfig = configManager.getTierConfig(UserTier.PREMIUM);
      expect(importedConfig.requestsPerHour).toBe(150);
    });
  });
});