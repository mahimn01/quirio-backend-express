#!/usr/bin/env ts-node
/**
 * Purge and rebuild all Real Estate Tools specialized databases.
 */
// Ensure required env is set before any heavy imports (avoids import-time throws)
if (!process.env.OPENAI_API_KEY) {
  process.env.OPENAI_API_KEY = 'sk-dummy-test-key-for-rebuild';
}
// Prefer Postgres in non-local environments unless explicitly overridden
if (!process.env.REAL_ESTATE_DB && process.env.NODE_ENV !== 'development') {
  process.env.REAL_ESTATE_DB = 'postgres';
}
import logger from '../../../lib/logger';
import { DatabaseManager } from '../database/DatabaseManager';
import { DataInitializer } from './initializeData';
import { sequelize } from '../../../config/database';

(async () => {
  const dbm = DatabaseManager.getInstance();
  try {
    // Ensure migrations applied when using Postgres
    if (String(process.env.REAL_ESTATE_DB || '').toLowerCase() === 'postgres') {
      logger.info('[Rebuild] Applying migrations for real estate tools...');
      // Run the migration directly using sequelize query interface
      const migration = await import('../../../migrations/20250811-create-real-estate-tools.js');
      // @ts-ignore
      await migration.up({ sequelize } as any, {} as any);
    }
  await dbm.initialize();
    logger.info('[Rebuild] Clearing all specialized data...');
    await dbm.clearAllData();
    logger.info('[Rebuild] Running full initialization...');
    const init = new DataInitializer();
    const result = await init.initialize();
    if (!result.success) {
      logger.error('[Rebuild] Initialization completed with errors', { errors: result.errors });
      process.exitCode = 1;
    } else {
      logger.info('[Rebuild] Initialization completed successfully');
    }
    await init.cleanup();
  } catch (e) {
    logger.error('[Rebuild] Fatal error', e);
    process.exitCode = 1;
  } finally {
    try { await dbm.close(); } catch (e) { /* ignore close error */ }
  }
})();
