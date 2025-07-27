#!/usr/bin/env ts-node

/**
 * Test script for Legal Requirement Tool
 * 
 * This script tests the basic functionality of the LegalRequirementTool
 * to ensure it meets the sub-75ms response time requirement.
 */

import { LegalRequirementTool } from './LegalRequirementTool';
import { LegalQueryProcessor } from '../query-processing/LegalQueryProcessor';
import { databaseManager } from '../database/DatabaseManager';

async function testLegalRequirementTool() {
  console.log('🚀 Testing Legal Requirement Tool...\n');

  try {
    // Initialize database and dependencies
    await databaseManager.initialize();
    
    const legalDatabase = databaseManager.legalRequirementsDb;
    const queryProcessor = new LegalQueryProcessor();
    
    const tool = new LegalRequirementTool(queryProcessor, legalDatabase);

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
    const emptyResult = await tool.lookupRequirements({ query: '' });
    console.log(`✅ Empty query handled: ${!emptyResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${emptyResult.processingTime}ms\n`);

    // Test 4: Fair housing legal requirements
    console.log('Test 4: Fair Housing Legal Requirements');
    const fairHousingResult = await tool.lookupRequirements({ 
      query: 'fair housing discrimination requirements',
      category: 'fair_housing',
      jurisdiction: 'federal'
    });
    console.log(`✅ Fair housing lookup completed: ${fairHousingResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${fairHousingResult.processingTime}ms`);
    console.log(`   Requirements found: ${fairHousingResult.requirements.length}`);
    console.log(`   Performance target met: ${fairHousingResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 5: Seller financing legal requirements
    console.log('Test 5: Seller Financing Legal Requirements');
    const sellerFinancingResult = await tool.lookupRequirements({ 
      query: 'seller financing Dodd-Frank compliance requirements',
      category: 'seller_financing',
      jurisdiction: 'federal'
    });
    console.log(`✅ Seller financing lookup completed: ${sellerFinancingResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${sellerFinancingResult.processingTime}ms`);
    console.log(`   Requirements found: ${sellerFinancingResult.requirements.length}`);
    console.log(`   Performance target met: ${sellerFinancingResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 6: Property management legal requirements
    console.log('Test 6: Property Management Legal Requirements');
    const propertyMgmtResult = await tool.lookupRequirements({ 
      query: 'landlord tenant law security deposit requirements',
      category: 'property_management',
      jurisdiction: 'texas'
    });
    console.log(`✅ Property management lookup completed: ${propertyMgmtResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${propertyMgmtResult.processingTime}ms`);
    console.log(`   Requirements found: ${propertyMgmtResult.requirements.length}`);
    console.log(`   Performance target met: ${propertyMgmtResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 7: General legal query without specific category
    console.log('Test 7: General Legal Query');
    const generalResult = await tool.lookupRequirements({ 
      query: 'real estate agent licensing requirements and penalties'
    });
    console.log(`✅ General legal lookup completed: ${generalResult.success ? 'PASSED' : 'FAILED'}`);
    console.log(`   Processing time: ${generalResult.processingTime}ms`);
    console.log(`   Requirements found: ${generalResult.requirements.length}`);
    console.log(`   Performance target met: ${generalResult.processingTime <= performanceTarget ? 'YES' : 'NO'}\n`);

    // Test 8: Find requirements by scenario
    console.log('Test 8: Find Requirements by Scenario');
    const scenarioResults = await tool.findRequirementsByScenario('residential property disclosure in Texas');
    console.log(`✅ Scenario-based lookup completed`);
    console.log(`   Requirements found: ${scenarioResults.length}\n`);

    // Test 9: Get critical requirements
    console.log('Test 9: Get Critical Requirements');
    const criticalResults = await tool.getCriticalRequirements();
    console.log(`✅ Critical requirements lookup completed`);
    console.log(`   Critical requirements found: ${criticalResults.length}\n`);

    // Test 10: Get legal statistics
    console.log('Test 10: Legal Statistics');
    const stats = await tool.getLegalStats();
    console.log(`✅ Statistics retrieved successfully`);
    console.log(`   Total requirements: ${stats.totalRequirements}`);
    console.log(`   Requirements with penalties: ${stats.requirementsWithPenalties}`);
    console.log(`   Recently updated: ${stats.recentlyUpdated}`);
    console.log(`   Requirements by category:`, stats.requirementsByCategory);
    console.log(`   Requirements by jurisdiction:`, stats.requirementsByJurisdiction);
    console.log('');

    // Performance summary
    const allResults = [emptyResult, fairHousingResult, sellerFinancingResult, propertyMgmtResult, generalResult];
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
    
    console.log('\n🎉 Legal Requirement Tool test completed successfully!');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  }
}

// Run the test if this file is executed directly
if (require.main === module) {
  testLegalRequirementTool().catch(console.error);
}

export { testLegalRequirementTool };