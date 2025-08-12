/* eslint-env node */
/* eslint-disable no-undef */
/* eslint-disable no-console */
import './src/server';

// FORCED STARTUP REBUILD (clears + reinitializes every start) - remove after compliance data verified
(async () => {
	try {
		const flag = '__REAL_ESTATE_FORCED_REBUILD__';
		if ((global)[flag]) return; // already ran
		(global)[flag] = true;
		const logger = (await import('./src/lib/logger')).default;
		if (!process.env.REAL_ESTATE_DB) process.env.REAL_ESTATE_DB = 'postgres';
		const { DatabaseManager } = await import('./src/services/real-estate-tools/database/DatabaseManager');
		const { DataInitializer } = await import('./src/services/real-estate-tools/scripts/initializeData');
		const dbm = DatabaseManager.getInstance();
		await dbm.initialize();
		logger.info('[StartupRebuild] Clearing existing specialized data');
		await dbm.clearAllData();
		logger.info('[StartupRebuild] Running data initialization');
		const init = new DataInitializer();
		const result = await init.initialize();
		if (!result.success) {
			logger.error('[StartupRebuild] Initialization completed with errors', result.errors);
		} else {
			logger.info('[StartupRebuild] Initialization success', { counts: result.processedIndexes });
		}
		await init.cleanup?.();
		logger.info('[StartupRebuild] Complete');
	} catch (e) {
		// eslint-disable-next-line no-console
		console.error('[StartupRebuild] Failed:', e);
	}
})();