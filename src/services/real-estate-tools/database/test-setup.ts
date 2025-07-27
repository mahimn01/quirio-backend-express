#!/usr/bin/env ts-node

import { databaseManager } from './DatabaseManager';
import { FormIndex, ComplianceRule, LegalRequirement, DisclosureRule } from '../types';

async function testDatabaseSetup() {
  try {
    console.log('🧪 Testing Real Estate Tools database setup...');
    
    // Initialize the database
    await databaseManager.initialize();
    
    // Test Form Index Repository
    console.log('\n📋 Testing Form Index Repository...');
    const testForm: FormIndex = {
      formNumber: 'TXR 1401',
      title: 'Lead-Based Paint Addendum',
      purpose: 'Required for pre-1978 properties',
      usedFor: ['residential', 'lead paint', 'disclosure'],
      effectiveDate: '2025-01-03',
      changes: [{
        section: 'Section A',
        changeType: 'modified',
        description: 'Updated disclosure language',
        effectiveDate: '2025-01-03'
      }],
      relatedForms: ['TXR 1404', 'TXR 1406'],
      fullContent: 'This is the complete form content...',
      keywords: ['lead', 'paint', 'disclosure', 'residential'],
      documentId: 'doc-123'
    };
    
    const createdForm = await databaseManager.formIndexRepo.create(testForm);
    console.log('✅ Created form:', createdForm.formNumber);
    
    const foundForm = await databaseManager.formIndexRepo.findById('TXR 1401');
    console.log('✅ Found form:', foundForm?.title);
    
    // Test Compliance Rules Repository
    console.log('\n⚖️ Testing Compliance Rules Repository...');
    const testRule: ComplianceRule = {
      ruleId: 'rule-001',
      regulation: 'Fair Housing Act',
      scenario: 'residential sale',
      requirements: ['No discrimination based on protected classes'],
      deadlines: [{
        requirement: 'Fair housing training',
        timeframe: 'annually',
        consequences: 'License suspension'
      }],
      penalties: ['Fine up to $10,000'],
      source: 'HUD Guidelines',
      jurisdiction: 'federal',
      priority: 1
    };
    
    const createdRule = await databaseManager.complianceRulesRepo.create(testRule);
    console.log('✅ Created compliance rule:', createdRule.ruleId);
    
    // Test Legal Requirements Repository
    console.log('\n📜 Testing Legal Requirements Repository...');
    const testLegalReq: LegalRequirement = {
      requirementId: 'legal-001',
      category: 'fair housing',
      obligation: 'Provide equal housing opportunities',
      applicableScenarios: ['residential sale', 'rental'],
      jurisdiction: 'federal',
      penalties: ['Civil penalties', 'License revocation'],
      complianceSteps: ['Complete fair housing training', 'Display fair housing poster'],
      source: 'Fair Housing Act'
    };
    
    const createdLegalReq = await databaseManager.legalRequirementsRepo.create(testLegalReq);
    console.log('✅ Created legal requirement:', createdLegalReq.requirementId);
    
    // Test Disclosure Rules Repository
    console.log('\n🏠 Testing Disclosure Rules Repository...');
    const testDisclosure: DisclosureRule = {
      ruleId: 'disclosure-001',
      propertyCharacteristic: {
        age: { max: 1978 },
        type: ['residential'],
        location: ['Texas']
      },
      requiredDisclosures: [{
        formNumber: 'TXR 1401',
        formTitle: 'Lead-Based Paint Addendum',
        deadline: 'Before contract signing',
        consequences: 'Contract voidable'
      }],
      source: 'EPA Lead Paint Rules',
      jurisdiction: 'federal'
    };
    
    const createdDisclosure = await databaseManager.disclosureRulesRepo.create(testDisclosure);
    console.log('✅ Created disclosure rule:', createdDisclosure.ruleId);
    
    // Test search functionality
    console.log('\n🔍 Testing search functionality...');
    const formSearch = await databaseManager.formIndexRepo.search({ keywords: ['lead'] });
    console.log('✅ Form search results:', formSearch.length);
    
    const complianceSearch = await databaseManager.complianceRulesRepo.search({ jurisdiction: 'federal' });
    console.log('✅ Compliance search results:', complianceSearch.length);
    
    // Get final stats
    const stats = await databaseManager.getStats();
    console.log('\n📊 Final database stats:', stats);
    
    console.log('\n✅ All tests passed! Database setup is working correctly.');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  } finally {
    await databaseManager.close();
  }
}

// Run if called directly
if (require.main === module) {
  testDatabaseSetup();
}

export { testDatabaseSetup };