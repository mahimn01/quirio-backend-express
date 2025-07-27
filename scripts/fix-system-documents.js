#!/usr/bin/env node

/**
 * CLI script to diagnose and fix system document processing issues
 * 
 * Usage:
 *   node scripts/fix-system-documents.js diagnose
 *   node scripts/fix-system-documents.js fix --sync --cleanup
 *   node scripts/fix-system-documents.js clear --confirm
 *   node scripts/fix-system-documents.js stats
 */

const path = require('path');
const { execSync } = require('child_process');

// Ensure we're running from the project root
process.chdir(path.join(__dirname, '..'));

// Set up environment
require('dotenv').config();

// Initialize database connection
const db = require('../dist/models/index').default;
const sequelize = db.sequelize;

// Import after environment is set up
const SystemDocumentUtils = require('../dist/utils/systemDocumentUtils').default;

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  // Initialize database connection
  try {
    await sequelize.authenticate();
    console.log('Database connection established successfully.');
  } catch (error) {
    console.error('Unable to connect to the database:', error);
    process.exit(1);
  }

  if (!command) {
    console.log(`
System Document Management CLI

Commands:
  diagnose                    - Diagnose system document issues
  fix [options]              - Fix common issues
    --sync                   - Sync database with JSON file
    --cleanup                - Clean up orphaned records
    --reinitialize           - Reinitialize system documents
    --dry-run                - Show what would be done without making changes
  clear --confirm            - Clear all system documents (DANGEROUS)
  stats                      - Show detailed statistics

Examples:
  node scripts/fix-system-documents.js diagnose
  node scripts/fix-system-documents.js fix --sync --cleanup --dry-run
  node scripts/fix-system-documents.js clear --confirm
`);
    process.exit(1);
  }

  try {
    const utils = SystemDocumentUtils.getInstance();

    switch (command) {
      case 'diagnose':
        await handleDiagnose(utils);
        break;

      case 'fix':
        await handleFix(utils, args.slice(1));
        break;

      case 'clear':
        await handleClear(utils, args.slice(1));
        break;

      case 'stats':
        await handleStats(utils);
        break;

      default:
        console.error(`Unknown command: ${command}`);
        process.exit(1);
    }

  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  } finally {
    // Close database connection
    await sequelize.close();
  }
}

async function handleDiagnose(utils) {
  console.log('🔍 Diagnosing system document issues...\n');
  
  const diagnosis = await utils.diagnoseProcessingIssues();
  
  console.log(`📊 Summary: ${diagnosis.summary}\n`);
  
  if (diagnosis.issues.length > 0) {
    console.log('❌ Issues found:');
    diagnosis.issues.forEach(issue => console.log(`  • ${issue}`));
    console.log();
  }
  
  if (diagnosis.recommendations.length > 0) {
    console.log('💡 Recommendations:');
    diagnosis.recommendations.forEach(rec => console.log(`  • ${rec}`));
    console.log();
  }
  
  // Show detailed statistics
  if (diagnosis.details.databaseStatus) {
    const db = diagnosis.details.databaseStatus;
    console.log('📈 Database Statistics:');
    console.log(`  • Total documents: ${db.total}`);
    console.log(`  • Healthy: ${db.healthStatus.healthy}`);
    console.log(`  • Unhealthy: ${db.healthStatus.unhealthy}`);
    console.log(`  • Total size: ${formatBytes(db.totalSize)}`);
    console.log();
  }
  
  if (diagnosis.details.consistencyCheck) {
    const cc = diagnosis.details.consistencyCheck;
    console.log('🔄 Consistency Check:');
    console.log(`  • Database records: ${cc.statistics.totalDbRecords}`);
    console.log(`  • JSON records: ${cc.statistics.totalJsonRecords}`);
    console.log(`  • Matching records: ${cc.statistics.matchingRecords}`);
    console.log(`  • Orphaned DB records: ${cc.statistics.orphanedDbRecords}`);
    console.log(`  • Orphaned JSON records: ${cc.statistics.orphanedJsonRecords}`);
    console.log();
  }
}

async function handleFix(utils, args) {
  const options = {
    syncDatabase: args.includes('--sync'),
    cleanupOrphaned: args.includes('--cleanup'),
    reinitialize: args.includes('--reinitialize'),
    dryRun: args.includes('--dry-run')
  };

  if (!options.syncDatabase && !options.cleanupOrphaned && !options.reinitialize) {
    console.log('No fix options specified. Available options:');
    console.log('  --sync         Sync database with JSON file');
    console.log('  --cleanup      Clean up orphaned records');
    console.log('  --reinitialize Reinitialize system documents');
    console.log('  --dry-run      Show what would be done without making changes');
    return;
  }

  console.log('🔧 Fixing system document issues...\n');
  
  if (options.dryRun) {
    console.log('🔍 DRY RUN MODE - No changes will be made\n');
  }

  const result = await utils.fixCommonIssues(options);
  
  if (result.actionsPerformed.length > 0) {
    console.log('✅ Actions performed:');
    result.actionsPerformed.forEach(action => console.log(`  • ${action}`));
    console.log();
  }
  
  if (result.errors.length > 0) {
    console.log('❌ Errors encountered:');
    result.errors.forEach(error => console.log(`  • ${error}`));
    console.log();
  }
  
  console.log(result.success ? '✅ Fix completed successfully' : '❌ Fix completed with errors');
}

async function handleClear(utils, args) {
  const confirm = args.includes('--confirm');
  
  if (!confirm) {
    console.log('⚠️  This will delete ALL system documents from the database and JSON file.');
    console.log('This action cannot be undone!');
    console.log('');
    console.log('To confirm, run:');
    console.log('  node scripts/fix-system-documents.js clear --confirm');
    return;
  }

  console.log('🗑️  Clearing all system documents...\n');
  
  const result = await utils.clearAllSystemDocuments(true);
  
  if (result.success) {
    console.log(`✅ ${result.message}`);
  } else {
    console.log(`❌ ${result.message}`);
  }
}

async function handleStats(utils) {
  console.log('📊 System Document Statistics\n');
  
  const stats = await utils.getDetailedStatistics();
  
  // Database statistics
  const db = stats.database;
  console.log('📈 Database:');
  console.log(`  • Total documents: ${db.total}`);
  console.log(`  • RAG enabled: ${db.ragEnabled}`);
  console.log(`  • Total size: ${formatBytes(db.totalSize)}`);
  console.log(`  • Average uptime: ${db.avgUptime.toFixed(1)}%`);
  console.log();
  
  // Status breakdown
  console.log('📋 Status Breakdown:');
  Object.entries(db.statusBreakdown).forEach(([status, count]) => {
    console.log(`  • ${status}: ${count}`);
  });
  console.log();
  
  // Document types
  console.log('📄 Document Types:');
  Object.entries(db.documentTypes).forEach(([type, count]) => {
    console.log(`  • ${type}: ${count}`);
  });
  console.log();
  
  // Health status
  console.log('🏥 Health Status:');
  console.log(`  • Healthy: ${db.healthStatus.healthy}`);
  console.log(`  • Unhealthy: ${db.healthStatus.unhealthy}`);
  if (db.healthStatus.lastBulkCheck) {
    console.log(`  • Last check: ${new Date(db.healthStatus.lastBulkCheck).toLocaleString()}`);
  }
  console.log();
  
  // Consistency
  const cc = stats.consistency;
  console.log('🔄 Consistency:');
  console.log(`  • Is consistent: ${cc.isConsistent ? '✅' : '❌'}`);
  console.log(`  • Database records: ${cc.statistics.totalDbRecords}`);
  console.log(`  • JSON records: ${cc.statistics.totalJsonRecords}`);
  console.log(`  • Matching: ${cc.statistics.matchingRecords}`);
  console.log();
  
  // Processing status
  const proc = stats.processing;
  console.log('⚙️  Processing Status:');
  console.log(`  • Is processing: ${proc.isProcessing ? '🔄' : '✅'}`);
  console.log(`  • Is shutting down: ${proc.isShuttingDown ? '⏹️' : '✅'}`);
  console.log(`  • Processed files count: ${proc.processedFilesCount}`);
  console.log();
  
  // Recommendations
  if (stats.recommendations.length > 0) {
    console.log('💡 Recommendations:');
    stats.recommendations.forEach(rec => console.log(`  • ${rec}`));
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Run the CLI
main().catch(error => {
  console.error('Unexpected error:', error);
  process.exit(1);
});