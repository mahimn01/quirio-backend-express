#!/usr/bin/env node

/**
 * Simple script to fix form numbers in the existing database
 * Updates DOC- prefixed form numbers to proper TXR/TREC format
 * WITHOUT reprocessing system documents
 */

import logger from '../../lib/logger';
import { databaseManager } from './database/DatabaseManager';

interface FormUpdate {
  oldFormNumber: string;
  newFormNumber: string;
  title: string;
}

/**
 * Extract proper form number from title or filename
 */
function extractFormNumberFromTitle(title: string, oldFormNumber: string): string | null {
  // Try to extract from title first
  const titlePatterns = [
    /TXR\s*(\d{4})/i,           // "TXR 1401"
    /TREC\s*(\d+-\d+)/i,       // "TREC 20-18"
    /Form\s*(?:No\.?\s*)?TXR\s*(\d{4})/i,  // "Form TXR 1401"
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
async function fixFormNumbers(): Promise<void> {
  console.log('🔧 Fixing form numbers in database...\n');

  try {
    // Initialize database
    await databaseManager.initialize();

    // Get all forms from database
    const forms = await databaseManager.formIndexRepo.findAll();
    console.log(`Found ${forms.length} forms in database`);

    const updates: FormUpdate[] = [];
    let fixedCount = 0;
    let skippedCount = 0;

    // Process each form
    for (const form of forms) {
      // Skip if already has proper form number
      if (form.formNumber.startsWith('TXR ') || form.formNumber.startsWith('TREC ')) {
        skippedCount++;
        continue;
      }

      // Try to extract proper form number
      const newFormNumber = extractFormNumberFromTitle(form.title, form.formNumber);
      
      if (newFormNumber) {
        updates.push({
          oldFormNumber: form.formNumber,
          newFormNumber,
          title: form.title
        });
        fixedCount++;
      } else {
        console.log(`⚠️  Could not extract form number for: ${form.formNumber} - "${form.title}"`);
      }
    }

    console.log(`\n📊 Summary:`);
    console.log(`  - Forms to fix: ${fixedCount}`);
    console.log(`  - Already correct: ${skippedCount}`);
    console.log(`  - Total forms: ${forms.length}\n`);

    if (updates.length === 0) {
      console.log('✅ No form numbers need fixing!');
      return;
    }

    // Show what will be updated
    console.log('🔄 Form number updates:');
    updates.forEach(update => {
      console.log(`  ${update.oldFormNumber} → ${update.newFormNumber} (${update.title})`);
    });

    console.log('\n💾 Applying updates to database...');

    // Apply updates using direct SQL since we need to update the primary key
    for (const update of updates) {
      try {
        const db = databaseManager.getDatabase();
        await (await db).run(
          'UPDATE form_index SET form_number = ? WHERE form_number = ?',
          [update.newFormNumber, update.oldFormNumber]
        );
        console.log(`✅ Updated: ${update.oldFormNumber} → ${update.newFormNumber}`);
      } catch (error) {
        console.error(`❌ Failed to update ${update.oldFormNumber}:`, error);
      }
    }

    console.log(`\n🎉 Successfully fixed ${updates.length} form numbers!`);
    console.log('Form numbers should now display correctly in the AI responses.');

  } catch (error) {
    console.error('❌ Error fixing form numbers:', error);
    throw error;
  } finally {
    await databaseManager.close();
  }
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

export { fixFormNumbers };