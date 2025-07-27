#!/usr/bin/env node

/**
 * Test script for the "list all forms" functionality in TREC Form Lookup Tool
 */

import { TrecFormLookupTool } from './TrecFormLookupTool';
import { FormQueryProcessor } from '../query-processing/FormQueryProcessor';
import { FormIndexDatabase } from '../database/operations/FormIndexDatabase';
import { FormIndexRepository } from '../database/repositories/FormIndexRepository';
import { DatabaseManager } from '../database/DatabaseManager';

async function testListAllForms() {
  console.log('🧪 Testing TREC Form Lookup Tool - List All Forms Functionality\n');

  try {
    // Initialize database and components
    const dbManager = DatabaseManager.getInstance();
    await dbManager.initialize();
    const db = await dbManager.getDatabase();

    const repository = new FormIndexRepository(db);
    const database = new FormIndexDatabase(repository);
    const queryProcessor = new FormQueryProcessor();
    const tool = new TrecFormLookupTool(queryProcessor, database);

    console.log('✅ Components initialized successfully\n');

    // Test 1: List all forms with "list all"
    console.log('Test 1: Query "list all"');
    const startTime1 = Date.now();
    const result1 = await tool.lookup({
      query: 'list all',
      includeChanges: false,
      includeRelated: false
    });
    const duration1 = Date.now() - startTime1;

    console.log(`⏱️  Processing time: ${duration1}ms`);
    console.log(`✅ Success: ${result1.success}`);
    console.log(`📊 Total forms found: ${result1.totalCount || result1.forms.length}`);
    console.log(`💬 Message: ${result1.message || 'No message'}`);
    
    if (result1.forms.length > 0) {
      console.log('\n📋 First 5 forms:');
      result1.forms.slice(0, 5).forEach((form, index) => {
        console.log(`  ${index + 1}. ${form.formNumber} - ${form.title}`);
        console.log(`     Purpose: ${form.purpose}`);
      });
    }
    console.log('');

    // Test 2: List all forms with "all forms"
    console.log('Test 2: Query "all forms"');
    const startTime2 = Date.now();
    const result2 = await tool.lookup({
      query: 'all forms',
      includeChanges: true,
      includeRelated: true
    });
    const duration2 = Date.now() - startTime2;

    console.log(`⏱️  Processing time: ${duration2}ms`);
    console.log(`✅ Success: ${result2.success}`);
    console.log(`📊 Total forms found: ${result2.totalCount || result2.forms.length}`);
    console.log('');

    // Test 3: List all forms with "available forms"
    console.log('Test 3: Query "available forms"');
    const startTime3 = Date.now();
    const result3 = await tool.lookup({
      query: 'available forms',
      includeChanges: false,
      includeRelated: false
    });
    const duration3 = Date.now() - startTime3;

    console.log(`⏱️  Processing time: ${duration3}ms`);
    console.log(`✅ Success: ${result3.success}`);
    console.log(`📊 Total forms found: ${result3.totalCount || result3.forms.length}`);
    console.log('');

    // Test 4: Regular form lookup (should still work)
    console.log('Test 4: Regular form lookup "TXR 1401"');
    const startTime4 = Date.now();
    const result4 = await tool.lookup({
      query: 'TXR 1401',
      includeChanges: true,
      includeRelated: true
    });
    const duration4 = Date.now() - startTime4;

    console.log(`⏱️  Processing time: ${duration4}ms`);
    console.log(`✅ Success: ${result4.success}`);
    console.log(`📊 Forms found: ${result4.forms.length}`);
    if (result4.forms.length > 0) {
      console.log(`📋 Form: ${result4.forms[0].formNumber} - ${result4.forms[0].title}`);
    }
    console.log('');

    console.log('🎉 All tests completed successfully!');

  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  }
}

// Run the test
if (require.main === module) {
  testListAllForms().catch(console.error);
}

export { testListAllForms };