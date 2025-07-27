#!/usr/bin/env node

/**
 * Test script to verify that system documents are not reprocessed on restart
 */

const path = require('path');

// Ensure we're running from the project root
process.chdir(path.join(__dirname, '..'));

// Set up environment
require('dotenv').config();

// Initialize database connection
const db = require('../dist/models/index').default;
const sequelize = db.sequelize;

// Import the service
const systemDocumentsService = require('../dist/services/systemDocumentService').default;

async function main() {
  try {
    // Initialize database connection
    await sequelize.authenticate();
    console.log('✅ Database connection established successfully.');

    console.log('🧪 Testing system documents initialization...');
    
    // Get initial count
    const initialStats = await systemDocumentsService.getSystemDocumentsStatistics();
    console.log(`📊 Initial database count: ${initialStats.total} documents`);

    // Run initialization (this should not reprocess existing documents)
    console.log('🔄 Running system documents initialization...');
    const startTime = Date.now();
    
    const result = await systemDocumentsService.initializeSystemDocuments();
    
    const duration = Date.now() - startTime;
    
    console.log('✅ Initialization completed!');
    console.log(`⏱️  Duration: ${duration}ms`);
    console.log(`📈 Results:`);
    console.log(`  • Total files found: ${result.total}`);
    console.log(`  • Processed (new/updated): ${result.processed}`);
    console.log(`  • Skipped (unchanged): ${result.skipped}`);
    console.log(`  • Failed: ${result.failed}`);

    // Get final count
    const finalStats = await systemDocumentsService.getSystemDocumentsStatistics();
    console.log(`📊 Final database count: ${finalStats.total} documents`);

    // Analyze results
    if (result.processed === 0 && result.skipped > 0) {
      console.log('🎉 SUCCESS: No documents were reprocessed! The fix is working.');
    } else if (result.processed > 0) {
      console.log('⚠️  WARNING: Some documents were processed. This might indicate:');
      console.log('   • New documents were added');
      console.log('   • Some documents were modified');
      console.log('   • The fix needs adjustment');
    } else {
      console.log('❓ UNCLEAR: No files were found or processed.');
    }

    // Show processing status
    const processingStatus = systemDocumentsService.getProcessingStatus();
    console.log('\n📋 Processing Status:');
    console.log(`  • Is processing: ${processingStatus.isProcessing}`);
    console.log(`  • Processed files count: ${processingStatus.processedFilesCount}`);

  } catch (error) {
    console.error('❌ Error testing system documents:', error);
    process.exit(1);
  } finally {
    // Close database connection
    await sequelize.close();
  }
}

// Run the test
main().catch(error => {
  console.error('Unexpected error:', error);
  process.exit(1);
});