import logger from '../lib/logger';
import { DatabaseManager } from './real-estate-tools/database/DatabaseManager';
import { DataInitializer } from './real-estate-tools/scripts/initializeData';

interface RealEstateToolsStatus {
  initializing: boolean;
  initialized: boolean;
  lastInitTime?: string;
  initMode?: 'always' | 'if-empty';
  formIndexCount: number;
  complianceRulesCount: number;
  legalRequirementsCount: number;
  disclosureRulesCount: number;
  errors: string[];
  initDurationMs?: number;
  skipped?: boolean;
}

const status: RealEstateToolsStatus = {
  initializing: false,
  initialized: false,
  formIndexCount: 0,
  complianceRulesCount: 0,
  legalRequirementsCount: 0,
  disclosureRulesCount: 0,
  errors: []
};

export function getRealEstateToolsStatus(): RealEstateToolsStatus {
  return { ...status };
}

/**
 * Ensure the lightning-fast real estate tools specialized databases are initialized.
 * Will only run expensive build if counts are zero unless REAL_ESTATE_TOOLS_INIT_MODE=always.
 */
export async function ensureRealEstateToolsInitialized(): Promise<RealEstateToolsStatus> {
  if (status.initializing) return getRealEstateToolsStatus();
  const initMode = (process.env.REAL_ESTATE_TOOLS_INIT_MODE as 'always' | 'if-empty') || 'if-empty';
  status.initMode = initMode;

  try {
    status.initializing = true;
    const start = Date.now();
    const databaseManager = DatabaseManager.getInstance();

    // Initialize connection layer (idempotent for our wrapper)
    try {
      await databaseManager.initialize();
    } catch (e) {
      logger.debug('RealEstateTools DB initialize attempt', e);
    }

    const preStats = await databaseManager.getStats().catch(() => ({
      formIndexCount: 0,
      complianceRulesCount: 0,
      legalRequirementsCount: 0,
      disclosureRulesCount: 0
    }));

    const hasAllData = preStats.formIndexCount > 0 && preStats.complianceRulesCount > 0 && preStats.legalRequirementsCount > 0 && preStats.disclosureRulesCount > 0;
    if (hasAllData && initMode === 'if-empty') {
      status.formIndexCount = preStats.formIndexCount;
      status.complianceRulesCount = preStats.complianceRulesCount;
      status.legalRequirementsCount = preStats.legalRequirementsCount;
      status.disclosureRulesCount = preStats.disclosureRulesCount;
      status.initialized = true;
      status.initializing = false;
      status.skipped = true;
      status.lastInitTime = new Date().toISOString();
      logger.info('[RealEstateTools] Initialization skipped (data already present)');
      return getRealEstateToolsStatus();
    }
    if (!hasAllData && initMode === 'if-empty') {
      logger.info('[RealEstateTools] Partial data detected (will rebuild). Counts before rebuild: ', preStats);
    }

    logger.info('[RealEstateTools] Starting data initialization (mode=' + initMode + ')');
    const initializer = new DataInitializer();
    const result = await initializer.initialize();

    status.formIndexCount = result.processedIndexes.formIndexes;
    status.complianceRulesCount = result.processedIndexes.complianceRules;
    status.legalRequirementsCount = result.processedIndexes.legalRequirements;
    status.disclosureRulesCount = result.processedIndexes.disclosureRules;
    status.initialized = result.success;
    status.errors = result.errors;
    status.initDurationMs = Date.now() - start;
    status.lastInitTime = new Date().toISOString();
    status.skipped = false;
    logger.info('[RealEstateTools] Initialization completed', { counts: {
      formIndex: status.formIndexCount,
      compliance: status.complianceRulesCount,
      legal: status.legalRequirementsCount,
      disclosure: status.disclosureRulesCount
    }});
  } catch (error: any) {
    status.errors.push(error?.message || 'Unknown error');
    logger.error('[RealEstateTools] Initialization failed', error);
  } finally {
    status.initializing = false;
  }

  return getRealEstateToolsStatus();
}

export function triggerRealEstateToolsInitBackground(): void {
  ensureRealEstateToolsInitialized().catch(err => {
    logger.error('[RealEstateTools] Background init error', err);
  });
}
