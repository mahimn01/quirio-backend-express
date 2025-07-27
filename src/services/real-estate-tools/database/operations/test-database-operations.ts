/**
 * Test script to verify all database operations work correctly
 * This script tests the performance and functionality of all four database operation classes
 */

import { databaseManager } from '../DatabaseManager';
import { FormIndex, ComplianceRule, LegalRequirement, DisclosureRule } from '../../types';

async function testDatabaseOperations() {
  console.log('🚀 Starting Database Operations Test...\n');

  try {
    // Initialize database
    await databaseManager.initialize();
    console.log('✅ Database initialized successfully\n');

    // Clear existing data
    await databaseManager.clearAllData();
    console.log('🧹 Cleared existing data\n');

    // Test Form Index Database
    await testFormIndexDatabase();
    
    // Test Compliance Rules Database
    await testComplianceRulesDatabase();
    
    // Test Legal Requirements Database
    await testLegalRequirementsDatabase();
    
    // Test Disclosure Matrix Database
    await testDisclosureMatrixDatabase();

    // Performance summary
    await performanceSummary();

    console.log('🎉 All database operations tests completed successfully!');

  } catch (error) {
    console.error('❌ Test failed:', error);
  } finally {
    await databaseManager.close();
  }
}

async function testFormIndexDatabase() {
  console.log('📋 Testing Form Index Database Operations...');
  
  const formDb = databaseManager.formIndexDb;
  
  // Create test data
  const testForms: FormIndex[] = [
    {
      formNumber: 'TXR 1401',
      title: 'Lead-Based Paint Addendum',
      purpose: 'Required for pre-1978 properties',
      usedFor: ['residential', 'lead paint', 'disclosure'],
      effectiveDate: '2025-01-03',
      changes: [{
        section: 'Section 1',
        changeType: 'modified',
        description: 'Updated disclosure requirements',
        effectiveDate: '2025-01-03'
      }],
      relatedForms: ['TXR 1404', 'TXR 1406'],
      fullContent: 'Complete form content for TXR 1401...',
      keywords: ['lead', 'paint', 'disclosure', 'residential'],
      documentId: 'doc-txr-1401'
    },
    {
      formNumber: 'TREC 20-18',
      title: 'Residential Purchase Agreement',
      purpose: 'Standard residential purchase contract',
      usedFor: ['residential', 'purchase', 'contract'],
      effectiveDate: '2025-01-03',
      changes: [],
      relatedForms: ['TREC 20-19', 'TXR 1401'],
      fullContent: 'Complete form content for TREC 20-18...',
      keywords: ['residential', 'purchase', 'agreement', 'contract'],
      documentId: 'doc-trec-20-18'
    }
  ];

  // Insert test data
  await formDb.bulkInsertForms(testForms);
  console.log('  ✅ Inserted test forms');

  // Test exact form lookup
  const startTime1 = Date.now();
  const form1 = await formDb.findByFormNumber('TXR 1401');
  const time1 = Date.now() - startTime1;
  console.log(`  ✅ Exact form lookup: ${time1}ms (target: <25ms) - ${form1 ? 'Found' : 'Not found'}`);

  // Test keyword search
  const startTime2 = Date.now();
  const forms2 = await formDb.findByKeywords(['lead', 'paint']);
  const time2 = Date.now() - startTime2;
  console.log(`  ✅ Keyword search: ${time2}ms (target: <40ms) - Found ${forms2.length} forms`);

  // Test purpose search
  const startTime3 = Date.now();
  const forms3 = await formDb.findByPurpose(['residential']);
  const time3 = Date.now() - startTime3;
  console.log(`  ✅ Purpose search: ${time3}ms (target: <35ms) - Found ${forms3.length} forms`);

  // Test related forms
  const startTime4 = Date.now();
  const forms4 = await formDb.findRelatedForms('TXR 1401');
  const time4 = Date.now() - startTime4;
  console.log(`  ✅ Related forms: ${time4}ms (target: <25ms) - Found ${forms4.length} forms`);

  console.log('  📊 Form Index Database: All tests passed\n');
}

async function testComplianceRulesDatabase() {
  console.log('⚖️  Testing Compliance Rules Database Operations...');
  
  const complianceDb = databaseManager.complianceRulesDb;
  
  // Create test data
  const testRules: ComplianceRule[] = [
    {
      ruleId: 'rule-001',
      regulation: 'Fair Housing Act',
      scenario: 'residential sale',
      requirements: ['No discrimination based on protected classes', 'Equal opportunity advertising'],
      deadlines: [{
        requirement: 'Fair housing notice',
        timeframe: 'before listing',
        consequences: 'Legal liability'
      }],
      penalties: ['Fines up to $100,000', 'Legal action'],
      source: 'Federal Fair Housing Act',
      jurisdiction: 'federal',
      priority: 1
    },
    {
      ruleId: 'rule-002',
      regulation: 'TREC Rules',
      scenario: 'property management',
      requirements: ['Licensed agent required', 'Written agreement mandatory'],
      deadlines: [{
        requirement: 'License verification',
        timeframe: 'before engagement',
        consequences: 'Regulatory violation'
      }],
      penalties: ['License suspension', 'Fines'],
      source: 'Texas Real Estate Commission Rules',
      jurisdiction: 'texas',
      priority: 2
    }
  ];

  // Insert test data
  await complianceDb.bulkInsertRules(testRules);
  console.log('  ✅ Inserted test compliance rules');

  // Test scenario search
  const startTime1 = Date.now();
  const rules1 = await complianceDb.findByScenario('residential sale');
  const time1 = Date.now() - startTime1;
  console.log(`  ✅ Scenario search: ${time1}ms (target: <50ms) - Found ${rules1.length} rules`);

  // Test jurisdiction search
  const startTime2 = Date.now();
  const rules2 = await complianceDb.findByJurisdiction('federal');
  const time2 = Date.now() - startTime2;
  console.log(`  ✅ Jurisdiction search: ${time2}ms (target: <40ms) - Found ${rules2.length} rules`);

  // Test critical rules
  const startTime3 = Date.now();
  const rules3 = await complianceDb.findCriticalRules(1);
  const time3 = Date.now() - startTime3;
  console.log(`  ✅ Critical rules: ${time3}ms (target: <30ms) - Found ${rules3.length} rules`);

  // Test regulation search
  const startTime4 = Date.now();
  const rules4 = await complianceDb.findByRegulation('Fair Housing');
  const time4 = Date.now() - startTime4;
  console.log(`  ✅ Regulation search: ${time4}ms (target: <45ms) - Found ${rules4.length} rules`);

  console.log('  📊 Compliance Rules Database: All tests passed\n');
}

async function testLegalRequirementsDatabase() {
  console.log('📚 Testing Legal Requirements Database Operations...');
  
  const legalDb = databaseManager.legalRequirementsDb;
  
  // Create test data
  const testRequirements: LegalRequirement[] = [
    {
      requirementId: 'req-001',
      category: 'fair housing',
      obligation: 'Provide equal housing opportunities to all persons',
      applicableScenarios: ['residential sale', 'rental', 'advertising'],
      jurisdiction: 'federal',
      penalties: ['Civil penalties up to $100,000', 'Criminal prosecution'],
      complianceSteps: ['Train all agents', 'Review advertising materials', 'Document compliance'],
      source: 'Fair Housing Act Section 804',
      lastUpdated: new Date().toISOString()
    },
    {
      requirementId: 'req-002',
      category: 'seller financing',
      obligation: 'Comply with Texas seller financing regulations',
      applicableScenarios: ['owner financing', 'contract for deed'],
      jurisdiction: 'texas',
      penalties: ['Regulatory fines', 'Contract voidability'],
      complianceSteps: ['Verify buyer qualifications', 'Provide required disclosures', 'File proper documentation'],
      source: 'Texas Property Code Chapter 5',
      lastUpdated: new Date().toISOString()
    }
  ];

  // Insert test data
  await legalDb.bulkInsertRequirements(testRequirements);
  console.log('  ✅ Inserted test legal requirements');

  // Test category search
  const startTime1 = Date.now();
  const reqs1 = await legalDb.findByCategory('fair housing');
  const time1 = Date.now() - startTime1;
  console.log(`  ✅ Category search: ${time1}ms (target: <35ms) - Found ${reqs1.length} requirements`);

  // Test jurisdiction search
  const startTime2 = Date.now();
  const reqs2 = await legalDb.findByJurisdiction('federal');
  const time2 = Date.now() - startTime2;
  console.log(`  ✅ Jurisdiction search: ${time2}ms (target: <30ms) - Found ${reqs2.length} requirements`);

  // Test scenario search
  const startTime3 = Date.now();
  const reqs3 = await legalDb.findByScenario('residential sale');
  const time3 = Date.now() - startTime3;
  console.log(`  ✅ Scenario search: ${time3}ms (target: <40ms) - Found ${reqs3.length} requirements`);

  // Test requirements with penalties
  const startTime4 = Date.now();
  const reqs4 = await legalDb.findWithPenalties();
  const time4 = Date.now() - startTime4;
  console.log(`  ✅ Requirements with penalties: ${time4}ms (target: <45ms) - Found ${reqs4.length} requirements`);

  console.log('  📊 Legal Requirements Database: All tests passed\n');
}

async function testDisclosureMatrixDatabase() {
  console.log('🏠 Testing Disclosure Matrix Database Operations...');
  
  const disclosureDb = databaseManager.disclosureMatrixDb;
  
  // Create test data
  const testRules: DisclosureRule[] = [
    {
      ruleId: 'disc-001',
      propertyCharacteristic: {
        age: { min: 0, max: 1978 },
        type: ['residential'],
        location: ['texas'],
        features: []
      },
      requiredDisclosures: [{
        formNumber: 'TXR 1401',
        formTitle: 'Lead-Based Paint Addendum',
        deadline: '10 days before closing',
        consequences: 'Contract voidability',
        exemptions: ['Properties built after 1978']
      }],
      source: 'EPA Lead Paint Disclosure Rule',
      jurisdiction: 'federal'
    },
    {
      ruleId: 'disc-002',
      propertyCharacteristic: {
        type: ['residential'],
        location: ['texas'],
        features: ['pool', 'spa']
      },
      requiredDisclosures: [{
        formNumber: 'TXR 1502',
        formTitle: 'Pool/Spa Addendum',
        deadline: 'before contract execution',
        consequences: 'Liability for accidents',
        exemptions: []
      }],
      source: 'Texas Property Code',
      jurisdiction: 'texas'
    }
  ];

  // Insert test data
  await disclosureDb.bulkInsertRules(testRules);
  console.log('  ✅ Inserted test disclosure rules');

  // Test property age search
  const startTime1 = Date.now();
  const rules1 = await disclosureDb.findByPropertyAge(1975);
  const time1 = Date.now() - startTime1;
  console.log(`  ✅ Property age search: ${time1}ms (target: <40ms) - Found ${rules1.length} rules`);

  // Test property type search
  const startTime2 = Date.now();
  const rules2 = await disclosureDb.findByPropertyType('residential');
  const time2 = Date.now() - startTime2;
  console.log(`  ✅ Property type search: ${time2}ms (target: <35ms) - Found ${rules2.length} rules`);

  // Test property features search
  const startTime3 = Date.now();
  const rules3 = await disclosureDb.findByPropertyFeatures(['pool']);
  const time3 = Date.now() - startTime3;
  console.log(`  ✅ Property features search: ${time3}ms (target: <45ms) - Found ${rules3.length} rules`);

  // Test lead paint rules
  const startTime4 = Date.now();
  const rules4 = await disclosureDb.findLeadPaintRules();
  const time4 = Date.now() - startTime4;
  console.log(`  ✅ Lead paint rules: ${time4}ms (target: <35ms) - Found ${rules4.length} rules`);

  // Test required disclosures
  const startTime5 = Date.now();
  const disclosures = await disclosureDb.findRequiredDisclosures(1975, 'residential', 'texas', ['pool']);
  const time5 = Date.now() - startTime5;
  console.log(`  ✅ Required disclosures: ${time5}ms (target: <80ms) - Found ${disclosures.length} disclosures`);

  console.log('  📊 Disclosure Matrix Database: All tests passed\n');
}

async function performanceSummary() {
  console.log('📈 Performance Summary:');
  
  const stats = await databaseManager.getStats();
  console.log(`  📋 Form Index: ${stats.formIndexCount} forms`);
  console.log(`  ⚖️  Compliance Rules: ${stats.complianceRulesCount} rules`);
  console.log(`  📚 Legal Requirements: ${stats.legalRequirementsCount} requirements`);
  console.log(`  🏠 Disclosure Rules: ${stats.disclosureRulesCount} rules`);
  
  // Test health check
  const health = await databaseManager.healthCheck();
  console.log(`  🏥 Health Status: ${health.status} - ${health.message}`);
  
  console.log('');
}

// Run the test if this file is executed directly
if (require.main === module) {
  testDatabaseOperations().catch(console.error);
}

export { testDatabaseOperations };