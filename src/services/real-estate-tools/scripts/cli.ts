#!/usr/bin/env node

/**
 * CLI wrapper for the Lightning-Fast Real Estate Tools data initialization script
 * 
 * Usage:
 *   npm run init-real-estate-data
 *   node dist/services/real-estate-tools/scripts/cli.js
 *   ts-node src/services/real-estate-tools/scripts/cli.ts
 */

import * as path from 'path';
import { DataInitializer } from './initializeData';

// Set up environment
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

// Configure paths
const rootDir = path.resolve(__dirname, '../../../../..');
process.chdir(rootDir);

console.log('Lightning-Fast Real Estate Tools - Data Initialization CLI');
console.log('=========================================================');
console.log(`Working directory: ${process.cwd()}`);
console.log(`Node environment: ${process.env.NODE_ENV}`);
console.log('');

async function runInitialization() {
  const initializer = new DataInitializer();
  
  try {
    console.log('Starting data initialization...');
    console.log('This may take several minutes depending on the number of documents.');
    console.log('');
    
    const result = await initializer.initialize();
    
    if (result.success) {
      console.log('✅ Data initialization completed successfully!');
      console.log('');
      console.log('Summary:');
      console.log(`  📄 Documents processed: ${result.totalDocuments}`);
      console.log(`  📋 Form indexes: ${result.processedIndexes.formIndexes}`);
      console.log(`  ⚖️  Compliance rules: ${result.processedIndexes.complianceRules}`);
      console.log(`  📜 Legal requirements: ${result.processedIndexes.legalRequirements}`);
      console.log(`  🏠 Disclosure rules: ${result.processedIndexes.disclosureRules}`);
      console.log(`  ⏱️  Processing time: ${(result.processingTime / 1000).toFixed(2)}s`);
      console.log('');
      console.log('The Lightning-Fast Real Estate Tools are now ready to use!');
      process.exit(0);
    } else {
      console.log('❌ Data initialization completed with errors.');
      console.log('');
      console.log('Errors:');
      result.errors.forEach((error, index) => {
        console.log(`  ${index + 1}. ${error}`);
      });
      console.log('');
      console.log('Please check the logs for more details.');
      process.exit(1);
    }
  } catch (error) {
    console.error('❌ Fatal error during initialization:', error);
    process.exit(1);
  } finally {
    await initializer.cleanup();
  }
}

// Handle process signals
process.on('SIGINT', () => {
  console.log('\n⚠️  Initialization interrupted by user');
  process.exit(130);
});

process.on('SIGTERM', () => {
  console.log('\n⚠️  Initialization terminated');
  process.exit(143);
});

// Run the initialization
runInitialization().catch(error => {
  console.error('❌ Unexpected error:', error);
  process.exit(1);
});