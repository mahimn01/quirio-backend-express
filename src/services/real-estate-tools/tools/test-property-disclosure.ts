#!/usr/bin/env ts-node

/**
 * Test script for Property Disclosure Tool
 * 
 * This script tests the basic functionality of the PropertyDisclosureTool
 * to ensure it meets the sub-100ms response time requirement.
 */

import { PropertyDisclosureTool } from './PropertyDisclosureTool';
import { DisclosureQueryProcessor } from '../query-processing/DisclosureQueryProcessor';
import { databaseManager } from '../database/DatabaseManager';

async function testPropertyDisclosureTool() {
  console.log('🚀 Testing Property Disclosure Tool...\n');

  try {
    // Initialize database and dependencies
    await databaseManager.initialize();
    
    const disclosureDatabase = databaseManager.disclosureMatrixDb;
    const queryProcessor = new DisclosureQueryProcessor();
    
    const tool = new PropertyDisclosureTool(queryProcessor, disclosureDatabase);

    // Test 1: Health check
    console.log('Test 1: Health Check');
    const healthCheck = await tool.healthCheck();
    console.log(`✅ Health check: ${healthCheck ? 'PASSED' : 'FAILED'}\n`);

    // Test 2: Performance target check
    console.log('Test 2: Performance Target');
    const performanceTarget = tool.getPerformanceTarget();
    console.log(`✅ Performance target: ${performanceTarget}ms\n`);

    // Test 3: Empty input handling
    console.log('Test 3: Empty Input Handling');
    const emptyResult = await tool.analyzeDisclosures({});
    console.log(`✅ Empty input handled: ${!emptyResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${emptyResult.processingTime}ms\n`);

    // Test 4: Lead paint disclosure (pre-1978 property)
    console.log('Test 4: Lead Paint Disclosure (Pre-1978 Property)');
    const leadPaintResult = await tool.analyzeDisclosures({ 
      propertyAge: 1975,
      propertyType: 'residential'
    });
    console.log(`✅ Lead paint analysis completed: ${leadPaintResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${leadPaintResult.processingTime}ms`);
    console.log(`   Disclosures found: ${leadPaintResult.disclosures.length}`);
    console.log(`   Performance target met: ${leadPaintResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 5: Modern property (post-1978)
    console.log('Test 5: Modern Property (Post-1978)');
    const modernResult = await tool.analyzeDisclosures({ 
      propertyAge: 2020,
      propertyType: 'residential',
      propertyLocation: 'Texas'
    });
    console.log(`✅ Modern property analysis completed: ${modernResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${modernResult.processingTime}ms`);
    console.log(`   Disclosures found: ${modernResult.disclosures.length}`);
    console.log(`   Performance target met: ${modernResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 6: Commercial property disclosures
    console.log('Test 6: Commercial Property Disclosures');
    const commercialResult = await tool.analyzeDisclosures({ 
      propertyType: 'commercial',
      propertyLocation: 'Texas',
      propertyFeatures: ['parking', 'elevator']
    });
    console.log(`✅ Commercial property analysis completed: ${commercialResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${commercialResult.processingTime}ms`);
    console.log(`   Disclosures found: ${commercialResult.disclosures.length}`);
    console.log(`   Performance target met: ${commercialResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 7: Property with special features
    console.log('Test 7: Property with Special Features');
    const featuresResult = await tool.analyzeDisclosures({ 
      propertyAge: 1985,
      propertyType: 'residential',
      propertyFeatures: ['pool', 'well', 'septic']
    });
    console.log(`✅ Special features analysis completed: ${featuresResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${featuresResult.processingTime}ms`);
    console.log(`   Disclosures found: ${featuresResult.disclosures.length}`);
    console.log(`   Performance target met: ${featuresResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 8: Get lead paint disclosures specifically
    console.log('Test 8: Lead Paint Disclosures Specifically');
    const leadPaintDisclosures = await tool.getLeadPaintDisclosures(1970);
    console.log(`✅ Lead paint disclosures retrieved`);
    console.log(`   Lead paint disclosures found: ${leadPaintDisclosures.length}\n`);

    // Test 9: Get property type specific disclosures
    console.log('Test 9: Property Type Specific Disclosures');
    const typeDisclosures = await tool.getPropertyTypeDisclosures('residential');
    console.log(`✅ Property type disclosures retrieved`);
    console.log(`   Type-specific disclosures found: ${typeDisclosures.length}\n`);

    // Test 10: Get comprehensive disclosure checklist
    console.log('Test 10: Comprehensive Disclosure Checklist');
    const checklist = await tool.getDisclosureChecklist({
      propertyAge: 1975,
      propertyType: 'residential',
      propertyLocation: 'Texas',
      propertyFeatures: ['pool']
    });
    console.log(`✅ Disclosure checklist generated`);
    console.log(`   Required disclosures: ${checklist.required.length}`);
    console.log(`   Recommended disclosures: ${checklist.recommended.length}`);
    console.log(`   Conditional disclosures: ${checklist.conditional.length}`);
    console.log(`   Processing time: ${checklist.processingTime}ms\n`);

    // Test 11: Get disclosure statistics
    console.log('Test 11: Disclosure Statistics');
    const stats = await tool.getDisclosureStats();
    console.log(`✅ Statistics retrieved successfully`);
    console.log(`   Total rules: ${stats.totalRules}`);
    console.log(`   Lead paint rules: ${stats.leadPaintRules}`);
    console.log(`   Age-based rules: ${stats.ageBasedRules}`);
    console.log(`   Rules by jurisdiction:`, stats.rulesByJurisdiction);
    console.log(`   Rules by property type:`, stats.rulesByPropertyType);
    console.log('');

    // Performance summary
    const allResults = [emptyResult, leadPaintResult, modernResult, commercialResult, featuresResult];
    const successfulResults = allResults.filter(r => r.success);
    const avgProcessingTime = successfulResults.reduce((sum, result) => sum + result.processingTime, 0) / successfulResults.length;
    const maxProcessingTime = Math.max(...allResults.map(r => r.processingTime));
    
    console.log('📊 Performance Summary:');
    console.log(`   Average processing time: ${avgProcessingTime.toFixed(2)}ms`);
    console.log(`   Maximum processing time: ${maxProcessingTime}ms`);
    console.log(`   Target: ${performanceTarget}ms`);
    console.log(`   Performance target met: ${maxProcessingTime <= performanceTarget ? '✅ YES' : '❌ NO'}`);
    console.log(`   Success rate: ${successfulResults.length}/${allResults.length} (${(successfulResults.length/allResults.length*100).toFixed(1)}%)`);

    await databaseManager.close();
    
    console.log('\n🎉 Property Disclosure Tool test completed successfully!');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  }
}

// Run the test if this file is executed directly
if (require.main === module) {
  testPropertyDisclosureTool().catch(console.error);
}

export { testPropertyDisclosureTool };