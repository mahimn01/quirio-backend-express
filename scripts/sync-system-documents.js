#!/usr/bin/env node

/**
 * Script to sync the processed files JSON with the database
 * This fixes the issue where system documents are reprocessed on every restart
 */

const path = require('path');
const fs = require('fs').promises;

// Ensure we're running from the project root
process.chdir(path.join(__dirname, '..'));

// Set up environment
require('dotenv').config();

// Initialize database connection
const db = require('../dist/models/index').default;
const sequelize = db.sequelize;
const SystemDocument = db.SystemDocument;

async function main() {
  try {
    // Initialize database connection
    await sequelize.authenticate();
    console.log('✅ Database connection established successfully.');

    // Get all system documents from database
    console.log('📊 Fetching system documents from database...');
    const dbDocuments = await SystemDocument.findAll({
      where: { isSystemDocument: true }
    });

    console.log(`Found ${dbDocuments.length} system documents in database`);

    // Prepare JSON records
    const jsonRecords = [];
    let syncedCount = 0;
    let skippedCount = 0;

    for (const doc of dbDocuments) {
      if (doc.metadata.checksum && doc.metadata.sourceFile) {
        // Create a relative path based on the source file
        let relativePath = doc.fileReference;
        
        // If fileReference doesn't look like a relative path, try to construct one
        if (path.isAbsolute(relativePath) || !relativePath.includes('/')) {
          relativePath = doc.metadata.sourceFile;
        }

        jsonRecords.push({
          filePath: relativePath,
          checksum: doc.metadata.checksum,
          processedAt: doc.createdDate.toISOString(),
          documentId: doc.documentId,
          systemDocumentId: doc.id,
          status: 'success'
        });

        syncedCount++;
      } else {
        console.log(`⚠️  Skipping document ${doc.documentId} - missing checksum or sourceFile`);
        skippedCount++;
      }
    }

    // Write to JSON file
    const documentsDirectory = process.env.SYSTEM_DOCUMENTS_DIR || 
      path.join(process.cwd(), 'assets', 'system-documents');
    const processedRecordsFile = path.join(documentsDirectory, '.processed-files.json');

    console.log(`💾 Writing ${jsonRecords.length} records to ${processedRecordsFile}...`);
    
    await fs.writeFile(
      processedRecordsFile,
      JSON.stringify(jsonRecords, null, 2),
      'utf-8'
    );

    console.log('✅ Sync completed successfully!');
    console.log(`📈 Statistics:`);
    console.log(`  • Total database records: ${dbDocuments.length}`);
    console.log(`  • Synced to JSON: ${syncedCount}`);
    console.log(`  • Skipped (missing data): ${skippedCount}`);
    console.log(`  • JSON file updated: ${processedRecordsFile}`);

    console.log('\n🎉 System documents should no longer reprocess on restart!');

  } catch (error) {
    console.error('❌ Error syncing system documents:', error);
    process.exit(1);
  } finally {
    // Close database connection
    await sequelize.close();
  }
}

// Run the sync
main().catch(error => {
  console.error('Unexpected error:', error);
  process.exit(1);
});