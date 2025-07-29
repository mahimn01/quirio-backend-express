#!/usr/bin/env node

/**
 * Simple script to fix form numbers in the existing database
 * Updates DOC- prefixed form numbers to proper TXR/TREC format
 * WITHOUT reprocessing system documents
 */

const sqlite3 = require('sqlite3').verbose();
const path = require('path');

/**
 * Extract proper form number from title
 */
function extractFormNumberFromTitle(title) {
  // Try to extract from title first
  const titlePatterns = [
    /\(TXR[-\s]*(\d{4})\)/i,    // "(TXR-1401)" or "(TXR 1401)"
    /\(TAR[-\s]*(\d{4})\)/i,    // "(TAR-1415)" - TAR forms are also TXR
    /\(T;R[-\s]*(\d{4})\)/i,    // "(T;R-1408)" - typo for TXR
    /\(TREC[-\s]*(\d+-\d+)\)/i, // "(TREC-20-18)" or "(TREC 20-18)"
    /TXR\s*(\d{4})/i,           // "TXR 1401"
    /TAR\s*(\d{4})/i,           // "TAR 1415" - TAR forms are also TXR
    /TREC\s*(\d+-\d+)/i,       // "TREC 20-18"
    /Form\s*(?:No\.?\s*)?TXR\s*(\d{4})/i,  // "Form TXR 1401"
    /Form\s*(?:No\.?\s*)?TAR\s*(\d{4})/i,  // "Form TAR 1415"
    /Form\s*(?:No\.?\s*)?TREC\s*(\d+-\d+)/i, // "Form TREC 20-18"
    /Form\s*(?:No\.?\s*)?(\d{4})/i,         // "Form 1401"
    /Form\s*(?:No\.?\s*)?(\d+-\d+)/i        // "Form 20-18"
  ];

  for (const pattern of titlePatterns) {
    const match = title.match(pattern);
    if (match) {
      const number = match[1];
      
      // Determine if it's TXR or TREC based on context
      const isTxr = title.toLowerCase().includes('txr') || 
                   title.toLowerCase().includes('tar') || // TAR forms are TXR forms
                   /^\d{4}$/.test(number); // 4-digit numbers are typically TXR
      
      const prefix = isTxr ? 'TXR' : 'TREC';
      return `${prefix} ${number}`;
    }
  }

  return null;
}

/**
 * Fix form numbers in the database
 */
async function fixFormNumbers() {
  console.log('🔧 Fixing form numbers in database...\n');

  // Database path - matches the real estate tools database location
  const dbPath = path.join(process.cwd(), 'data', 'real-estate-tools.db');
  
  // Check if database file exists
  const fs = require('fs');
  if (!fs.existsSync(dbPath)) {
    console.error('❌ Database file not found:', dbPath);
    console.log('\n💡 The real estate tools database needs to be initialized first.');
    console.log('   Run the data initialization script to create the database:');
    console.log('   npx ts-node src/services/real-estate-tools/scripts/initializeData.ts');
    throw new Error('Database file not found');
  }
  
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        console.error('❌ Error opening database:', err.message);
        reject(err);
        return;
      }
      console.log('📁 Connected to database:', dbPath);
    });

    // Get all forms
    db.all('SELECT form_number, title FROM form_index', [], (err, rows) => {
      if (err) {
        console.error('❌ Error reading forms:', err.message);
        db.close();
        reject(err);
        return;
      }

      console.log(`Found ${rows.length} forms in database`);

      const updates = [];
      let fixedCount = 0;
      let skippedCount = 0;

      // Process each form
      for (const row of rows) {
        // Skip if already has proper form number
        if (row.form_number.startsWith('TXR ') || row.form_number.startsWith('TREC ')) {
          skippedCount++;
          continue;
        }

        // Try to extract proper form number
        const newFormNumber = extractFormNumberFromTitle(row.title);
        
        if (newFormNumber) {
          updates.push({
            oldFormNumber: row.form_number,
            newFormNumber,
            title: row.title
          });
          fixedCount++;
        } else {
          console.log(`⚠️  Could not extract form number for: ${row.form_number} - "${row.title}"`);
        }
      }

      console.log(`\n📊 Summary:`);
      console.log(`  - Forms to fix: ${fixedCount}`);
      console.log(`  - Already correct: ${skippedCount}`);
      console.log(`  - Total forms: ${rows.length}\n`);

      if (updates.length === 0) {
        console.log('✅ No form numbers need fixing!');
        db.close();
        resolve();
        return;
      }

      // Show what will be updated
      console.log('🔄 Form number updates:');
      updates.forEach(update => {
        console.log(`  ${update.oldFormNumber} → ${update.newFormNumber} (${update.title})`);
      });

      console.log('\n💾 Applying updates to database...');

      // Apply updates
      let completed = 0;
      let errors = 0;

      updates.forEach(update => {
        db.run(
          'UPDATE form_index SET form_number = ? WHERE form_number = ?',
          [update.newFormNumber, update.oldFormNumber],
          function(err) {
            if (err) {
              console.error(`❌ Failed to update ${update.oldFormNumber}:`, err.message);
              errors++;
            } else {
              console.log(`✅ Updated: ${update.oldFormNumber} → ${update.newFormNumber}`);
            }
            
            completed++;
            if (completed === updates.length) {
              console.log(`\n🎉 Successfully fixed ${updates.length - errors} form numbers!`);
              if (errors > 0) {
                console.log(`⚠️  ${errors} updates failed`);
              }
              console.log('Form numbers should now display correctly in the AI responses.');
              
              db.close((err) => {
                if (err) {
                  console.error('Error closing database:', err.message);
                  reject(err);
                } else {
                  resolve();
                }
              });
            }
          }
        );
      });
    });
  });
}

// Run the fix
if (require.main === module) {
  fixFormNumbers()
    .then(() => {
      console.log('\n✅ Form number fix completed successfully!');
      process.exit(0);
    })
    .catch(error => {
      console.error('\n❌ Form number fix failed:', error);
      process.exit(1);
    });
}

module.exports = { fixFormNumbers };