#!/usr/bin/env ts-node

import { databaseManager } from './DatabaseManager';

async function initializeDatabase() {
  try {
    console.log('Initializing Real Estate Tools database...');
    
    // Initialize the database manager
    await databaseManager.initialize();
    
    // Run health check
    const health = await databaseManager.healthCheck();
    console.log('Health check:', health);
    
    // Get initial stats
    const stats = await databaseManager.getStats();
    console.log('Database stats:', stats);
    
    console.log('✅ Real Estate Tools database initialized successfully');
    
  } catch (error) {
    console.error('❌ Failed to initialize database:', error);
    process.exit(1);
  } finally {
    await databaseManager.close();
  }
}

// Run if called directly
if (require.main === module) {
  initializeDatabase();
}

export { initializeDatabase };