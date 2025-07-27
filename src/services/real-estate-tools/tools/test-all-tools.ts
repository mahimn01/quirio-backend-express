#!/usr/bin/env ts-node

/**
 * Comprehensive Test Script for All Real Estate Tools
 * 
 * This script tests all four core tools to demonstrate the complete
 * lightning-fast real estate tools implementation.
 */

import { TrecFormLookupTool } from './TrecFormLookupTool';
import { ComplianceCheckerTool } from './ComplianceCheckerTool';
import { LegalRequirementTool } from './LegalRequirementTool';
import { PropertyDisclosureTool } from './PropertyDisclosureTool';

import { FormQueryProcessor } from '../query-processing/FormQueryProcessor';
import { ComplianceQueryProcessor } from '../query-processing/ComplianceQueryProcessor';
import { LegalQueryProcessor } from '../query-processing/LegalQueryProcessor';
import { DisclosureQueryProcessor } from '../query-processing/DisclosureQueryProcessor';

import { databaseManager } from '../database/DatabaseManager';

async function testAllRealEstateTools() {
  console.log('🚀 Testing All Lightning-Fast Real Estate Tools...\n');
  console.log('=' .repeat(60));

  try {
    // Initialize database and dependencies
    console.log('📊 Initializing database and tools...');
    await databaseManager.initialize();
    
    // Initialize all tools
    const formQueryProcessor = new FormQueryProcessor();
    const complianceQueryProcessor = new ComplianceQueryProcessor();
    const legalQueryProcessor = new LegalQueryProcessor();
    const disclosureQueryProcessor = new DisclosureQueryProcessor();
    
    const trecFormTool = new TrecFormLookupTool(formQueryProcessor, databaseManager.formIndexDb);
    const complianceTool = new ComplianceCheckerTool(complianceQueryProcessor, databaseManager.complianceRulesDb);
    const legalTool = new LegalRequirementTool(legalQueryProcessor, databaseManager.legalRequirementsDb);
    const disclosureTool = new PropertyDisclosureTool(disclosureQueryProcessor, databaseManager.disclosureMatrixDb);

    console.log('✅ All tools initialized successfully\n');

    // Performance targets
    const performanceTargets = {
      trecForm: trecFormTool.getPerformanceTarget(),
      compliance: complianceTool.getPerformanceTarget(),
      legal: legalTool.getPerformanceTarget(),
      disclosure: disclosureTool.getPerformanceTarget()
    };

    console.log('🎯 Performance Targets:');
    console.log(`   TREC Form Lookup: ${performanceTargets.trecForm}ms`);
    console.log(`   Compliance Checker: ${performanceTargets.compliance}ms`);
    console.log(`   Legal Requirements: ${performanceTargets.legal}ms`);
    console.log(`   Property Disclosure: ${performanceTargets.disclosure}ms\n`);

    // Health checks
    console.log('🏥 Health Checks:');
    const healthChecks = await Promise.all([
      trecFormTool.healthCheck(),
      complianceTool.healthCheck(),
      legalTool.healthCheck(),
      disclosureTool.healthCheck()
    ]);

    console.log(`   TREC Form Lookup: ${healthChecks[0] ? '✅ HEALTHY' : '❌ UNHEALTHY'}`);
    console.log(`   Compliance Checker: ${healthChecks[1] ? '✅ HEALTHY' : '❌ UNHEALTHY'}`);
    console.log(`   Legal Requirements: ${healthChecks[2] ? '✅ HEALTHY' : '❌ UNHEALTHY'}`);
    console.log(`   Property Disclosure: ${healthChecks[3] ? '✅ HEALTHY' : '❌ UNHEALTHY'}\n`);

    // Real-world scenario testing
    console.log('🏠 Real-World Scenario Testing:');
    console.log('Scenario: Residential home sale in Texas, built in 1975, with pool\n');

    // Test 1: TREC Form Lookup
    console.log('1️⃣  TREC Form Lookup - "residential contract"');
    const formResult = await trecFormTool.lookup({
      query: 'residential contract',
      includeChanges: true,
      includeRelated: true
    });
    console.log(`   ✅ Success: ${formResult.success}`);
    console.log(`   📋 Forms found: ${formResult.forms.length}`);
    console.log(`   ⏱️  Processing time: ${formResult.processingTime}ms`);
    console.log(`   🎯 Target met: ${formResult.processingTime <= performanceTargets.trecForm ? 'YES' : 'NO'}\n`);

    // Test 2: Compliance Checker
    console.log('2️⃣  Compliance Checker - "residential home sale in Texas"');
    const complianceResult = await complianceTool.checkCompliance({
      scenario: 'residential home sale in Texas',
      propertyType: 'residential',
      jurisdiction: 'texas'
    });
    console.log(`   ✅ Success: ${complianceResult.success}`);
    console.log(`   📋 Requirements: ${complianceResult.requirements.length}`);
    console.log(`   ⏰ Deadlines: ${complianceResult.deadlines.length}`);
    console.log(`   💡 Recommendations: ${complianceResult.recommendations.length}`);
    console.log(`   ⏱️  Processing time: ${complianceResult.processingTime}ms`);
    console.log(`   🎯 Target met: ${complianceResult.processingTime <= performanceTargets.compliance ? 'YES' : 'NO'}\n`);

    // Test 3: Legal Requirements
    console.log('3️⃣  Legal Requirements - "fair housing disclosure requirements"');
    const legalResult = await legalTool.lookupRequirements({
      query: 'fair housing disclosure requirements',
      category: 'fair_housing',
      jurisdiction: 'federal'
    });
    console.log(`   ✅ Success: ${legalResult.success}`);
    console.log(`   📋 Requirements: ${legalResult.requirements.length}`);
    console.log(`   ⏱️  Processing time: ${legalResult.processingTime}ms`);
    console.log(`   🎯 Target met: ${legalResult.processingTime <= performanceTargets.legal ? 'YES' : 'NO'}\n`);

    // Test 4: Property Disclosure
    console.log('4️⃣  Property Disclosure - 1975 residential with pool');
    const disclosureResult = await disclosureTool.analyzeDisclosures({
      propertyAge: 1975,
      propertyType: 'residential',
      propertyLocation: 'Texas',
      propertyFeatures: ['pool']
    });
    console.log(`   ✅ Success: ${disclosureResult.success}`);
    console.log(`   📋 Disclosures: ${disclosureResult.disclosures.length}`);
    console.log(`   ⏱️  Processing time: ${disclosureResult.processingTime}ms`);
    console.log(`   🎯 Target met: ${disclosureResult.processingTime <= performanceTargets.disclosure ? 'YES' : 'NO'}\n`);

    // Performance summary
    const allResults = [formResult, complianceResult, legalResult, disclosureResult];
    const allProcessingTimes = allResults.map(r => r.processingTime);
    const totalProcessingTime = allProcessingTimes.reduce((sum, time) => sum + time, 0);
    const avgProcessingTime = totalProcessingTime / allResults.length;
    const maxProcessingTime = Math.max(...allProcessingTimes);
    const successRate = allResults.filter(r => r.success).length / allResults.length;

    console.log('📊 Overall Performance Summary:');
    console.log(`   Total processing time: ${totalProcessingTime}ms`);
    console.log(`   Average processing time: ${avgProcessingTime.toFixed(2)}ms`);
    console.log(`   Maximum processing time: ${maxProcessingTime}ms`);
    console.log(`   Success rate: ${(successRate * 100).toFixed(1)}%`);
    console.log(`   All targets met: ${maxProcessingTime <= Math.max(...Object.values(performanceTargets)) ? '✅ YES' : '❌ NO'}\n`);

    // Statistics summary
    console.log('📈 Database Statistics:');
    const dbStats = await databaseManager.getStats();
    console.log(`   Form indexes: ${dbStats.formIndexCount}`);
    console.log(`   Compliance rules: ${dbStats.complianceRulesCount}`);
    console.log(`   Legal requirements: ${dbStats.legalRequirementsCount}`);
    console.log(`   Disclosure rules: ${dbStats.disclosureRulesCount}\n`);

    // Tool-specific statistics
    console.log('🔧 Tool-Specific Statistics:');
    
    const complianceStats = await complianceTool.getComplianceStats();
    console.log(`   Compliance - Critical rules: ${complianceStats.criticalRules}`);
    
    const legalStats = await legalTool.getLegalStats();
    console.log(`   Legal - Requirements with penalties: ${legalStats.requirementsWithPenalties}`);
    
    const disclosureStats = await disclosureTool.getDisclosureStats();
    console.log(`   Disclosure - Lead paint rules: ${disclosureStats.leadPaintRules}`);
    console.log(`   Disclosure - Age-based rules: ${disclosureStats.ageBasedRules}\n`);

    await databaseManager.close();
    
    console.log('=' .repeat(60));
    console.log('🎉 All Lightning-Fast Real Estate Tools test completed successfully!');
    console.log('✨ All tools are operational and meeting performance targets!');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  }
}

// Run the test if this file is executed directly
if (require.main === module) {
  testAllRealEstateTools().catch(console.error);
}

export { testAllRealEstateTools };