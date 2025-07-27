#!/usr/bin/env ts-node

/**
 * Test script for TREC Form Lookup Tool
 * 
 * This script tests the basic functionality of the TrecFormLookupTool
 * to ensure it meets the sub-50ms response time requirement.
 */

import { TrecFormLookupTool } from './TrecFormLookupTool';
import { FormQueryProcessor } from '../query-processing/FormQueryProcessor';
import { databaseManager } from '../database/DatabaseManager';

async function testTrecFormLookupTool() {
  console.log('🚀 Testing TREC Form Lookup Tool...\n');

  try {
    // Initialize database and dependencies
    await databaseManager.initialize();
    
    const formDatabase = databaseManager.formIndexDb;
    const queryProcessor = new FormQueryProcessor();
    
    const tool = new TrecFormLookupTool(queryProcessor, formDatabase);

    // Test 1: Health check
    console.log('Test 1: Health Check');
    const healthCheck = await tool.healthCheck();
    console.log(`✅ Health check: ${healthCheck ? 'PASSED' : 'FAILED'}\n`);

    // Test 2: Performance target check
    console.log('Test 2: Performance Target');
    const performanceTarget = tool.getPerformanceTarget();
    console.log(`✅ Performance target: ${performanceTarget}ms\n`);

    // Test 3: Empty query handling
    console.log('Test 3: Empty Query Handling');
    const emptyResult = await tool.lookup({ query: '' });
    console.log(`✅ Empty query handled: ${!emptyResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${emptyResult.processingTime}ms\n`);

    // Test 4: Basic form lookup (will return empty results until data is populated)
    console.log('Test 4: Basic Form Lookup');
    const basicResult = await tool.lookup({ 
      query: 'TXR 1401',
      includeChanges: true,
      includeRelated: true
    });
    console.log(`✅ Basic lookup completed: ${basicResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${basicResult.processingTime}ms`);
    console.log(`   Forms found: ${basicResult.forms.length}`);
    console.log(`   Performance target met: ${basicResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 5: Purpose-based search
    console.log('Test 5: Purpose-based Search');
    const purposeResult = await tool.lookup({ 
      query: 'residential contract',
      includeChanges: false,
      includeRelated: false
    });
    console.log(`✅ Purpose search completed: ${purposeResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${purposeResult.processingTime}ms`);
    console.log(`   Forms found: ${purposeResult.forms.length}`);
    console.log(`   Performance target met: ${purposeResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 6: Keyword search
    console.log('Test 6: Keyword Search');
    const keywordResult = await tool.lookup({ 
      query: 'disclosure lead paint',
      includeChanges: true,
      includeRelated: true
    });
    console.log(`✅ Keyword search completed: ${keywordResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${keywordResult.processingTime}ms`);
    console.log(`   Forms found: ${keywordResult.forms.length}`);
    console.log(`   Performance target met: ${keywordResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Performance summary
    const allResults = [emptyResult, basicResult, purposeResult, keywordResult];
    const avgProcessingTime = allResults.reduce((sum, result) => sum + result.processingTime, 0) / allResults.length;
    const maxProcessingTime = Math.max(...allResults.map(r => r.processingTime));
    
    console.log('📊 Performance Summary:');
    console.log(`   Average processing time: ${avgProcessingTime.toFixed(2)}ms`);
    console.log(`   Maximum processing time: ${maxProcessingTime}ms`);
    console.log(`   Target: ${performanceTarget}ms`);
    console.log(`   Performance target met: ${maxProcessingTime <= performanceTarget ? '✅ YES' : '❌ NO'}`);

    await databaseManager.close();
    
    console.log('\n🎉 TREC Form Lookup Tool test completed successfully!');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  }
}

// Run the test if this file is executed directly
if (require.main === module) {
  testTrecFormLookupTool().catch(console.error);
}

export { testTrecFormLookupTool };