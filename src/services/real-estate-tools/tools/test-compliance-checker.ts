#!/usr/bin/env ts-node

/**
 * Test script for Compliance Checker Tool
 * 
 * This script tests the basic functionality of the ComplianceCheckerTool
 * to ensure it meets the sub-100ms response time requirement.
 */

import { ComplianceCheckerTool } from './ComplianceCheckerTool';
import { ComplianceQueryProcessor } from '../query-processing/ComplianceQueryProcessor';
import { databaseManager } from '../database/DatabaseManager';

async function testComplianceCheckerTool() {
  console.log('🚀 Testing Compliance Checker Tool...\n');

  try {
    // Initialize database and dependencies
    await databaseManager.initialize();
    
    const complianceDatabase = databaseManager.complianceRulesDb;
    const queryProcessor = new ComplianceQueryProcessor();
    
    const tool = new ComplianceCheckerTool(queryProcessor, complianceDatabase);

    // Test 1: Health check
    console.log('Test 1: Health Check');
    const healthCheck = await tool.healthCheck();
    console.log(`✅ Health check: ${healthCheck ? 'PASSED' : 'FAILED'}\n`);

    // Test 2: Performance target check
    console.log('Test 2: Performance Target');
    const performanceTarget = tool.getPerformanceTarget();
    console.log(`✅ Performance target: ${performanceTarget}ms\n`);

    // Test 3: Empty scenario handling
    console.log('Test 3: Empty Scenario Handling');
    const emptyResult = await tool.checkCompliance({ scenario: '' });
    console.log(`✅ Empty scenario handled: ${!emptyResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${emptyResult.processingTime}ms\n`);

    // Test 4: Residential sale compliance check
    console.log('Test 4: Residential Sale Compliance Check');
    const residentialResult = await tool.checkCompliance({ 
      scenario: 'residential home sale in Texas',
      propertyType: 'residential',
      jurisdiction: 'texas'
    });
    console.log(`✅ Residential sale check completed: ${residentialResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${residentialResult.processingTime}ms`);
    console.log(`   Requirements found: ${residentialResult.requirements.length}`);
    console.log(`   Deadlines found: ${residentialResult.deadlines.length}`);
    console.log(`   Recommendations: ${residentialResult.recommendations.length}`);
    console.log(`   Performance target met: ${residentialResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 5: Commercial transaction compliance check
    console.log('Test 5: Commercial Transaction Compliance Check');
    const commercialResult = await tool.checkCompliance({ 
      scenario: 'commercial property sale with federal regulations',
      propertyType: 'commercial',
      jurisdiction: 'federal',
      agentRole: 'listing_agent'
    });
    console.log(`✅ Commercial transaction check completed: ${commercialResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${commercialResult.processingTime}ms`);
    console.log(`   Requirements found: ${commercialResult.requirements.length}`);
    console.log(`   Deadlines found: ${commercialResult.deadlines.length}`);
    console.log(`   Recommendations: ${commercialResult.recommendations.length}`);
    console.log(`   Performance target met: ${commercialResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 6: Property management compliance check
    console.log('Test 6: Property Management Compliance Check');
    const propertyMgmtResult = await tool.checkCompliance({ 
      scenario: 'property management and tenant relations',
      propertyType: 'residential',
      agentRole: 'property_manager'
    });
    console.log(`✅ Property management check completed: ${propertyMgmtResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${propertyMgmtResult.processingTime}ms`);
    console.log(`   Requirements found: ${propertyMgmtResult.requirements.length}`);
    console.log(`   Deadlines found: ${propertyMgmtResult.deadlines.length}`);
    console.log(`   Recommendations: ${propertyMgmtResult.recommendations.length}`);
    console.log(`   Performance target met: ${propertyMgmtResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 7: Complex scenario with multiple jurisdictions
    console.log('Test 7: Complex Multi-Jurisdiction Scenario');
    const complexResult = await tool.checkCompliance({ 
      scenario: 'interstate commercial sale with federal fair housing and Texas TREC requirements',
      propertyType: 'commercial',
      jurisdiction: 'both'
    });
    console.log(`✅ Complex scenario check completed: ${complexResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${complexResult.processingTime}ms`);
    console.log(`   Requirements found: ${complexResult.requirements.length}`);
    console.log(`   Deadlines found: ${complexResult.deadlines.length}`);
    console.log(`   Recommendations: ${complexResult.recommendations.length}`);
    console.log(`   Performance target met: ${complexResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 8: Get compliance statistics
    console.log('Test 8: Compliance Statistics');
    const stats = await tool.getComplianceStats();
    console.log(`✅ Statistics retrieved successfully`);
    console.log(`   Total rules: ${stats.totalRules}`);
    console.log(`   Critical rules: ${stats.criticalRules}`);
    console.log(`   Rules by jurisdiction:`, stats.rulesByJurisdiction);
    console.log(`   Rules by regulation:`, stats.rulesByRegulation);
    console.log('');

    // Performance summary
    const allResults = [emptyResult, residentialResult, commercialResult, propertyMgmtResult, complexResult];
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
    
    console.log('\n🎉 Compliance Checker Tool test completed successfully!');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  }
}

// Run the test if this file is executed directly
if (require.main === module) {
  testComplianceCheckerTool().catch(console.error);
}

export { testComplianceCheckerTool };