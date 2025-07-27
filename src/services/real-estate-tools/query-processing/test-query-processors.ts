/**
 * Test script for query processors
 * 
 * This script tests the basic functionality of all query processors
 * to ensure they work correctly before integration with the tools.
 */

import {
  FormQueryProcessor,
  ComplianceQueryProcessor,
  LegalQueryProcessor,
  DisclosureQueryProcessor
} from './index';

async function testQueryProcessors() {
  console.log('🧪 Testing Query Processors...\n');

  // Test FormQueryProcessor
  console.log('📋 Testing FormQueryProcessor:');
  const formProcessor = new FormQueryProcessor();
  
  const formTests = [
    'TXR 1401',
    'TREC 20-18',
    'residential contract',
    'lead paint disclosure',
    'earnest money addendum'
  ];

  for (const test of formTests) {
    const result = formProcessor.processFormQuery(test);
    console.log(`  Query: "${test}"`);
    console.log(`  Type: ${result.queryType}, Confidence: ${result.confidence.toFixed(2)}`);
    console.log(`  Form Numbers: [${result.formNumbers.join(', ')}]`);
    console.log(`  Keywords: [${result.keywords.slice(0, 3).join(', ')}${result.keywords.length > 3 ? '...' : ''}]`);
    console.log('');
  }

  // Test ComplianceQueryProcessor
  console.log('⚖️  Testing ComplianceQueryProcessor:');
  const complianceProcessor = new ComplianceQueryProcessor();
  
  const complianceTests = [
    'residential sale in Texas',
    'commercial lease with federal requirements',
    'property management landlord tenant issues',
    'seller financing transaction'
  ];

  for (const test of complianceTests) {
    const result = complianceProcessor.processComplianceQuery(test);
    console.log(`  Scenario: "${test}"`);
    console.log(`  Transaction Type: ${result.transactionType}`);
    console.log(`  Jurisdiction: [${result.jurisdiction.join(', ')}]`);
    console.log(`  Regulatory Scope: [${result.regulatoryScope.join(', ')}]`);
    console.log('');
  }

  // Test LegalQueryProcessor
  console.log('📚 Testing LegalQueryProcessor:');
  const legalProcessor = new LegalQueryProcessor();
  
  const legalTests = [
    'fair housing discrimination requirements',
    'seller financing Dodd Frank compliance',
    'property management security deposit rules',
    'TREC license law violations'
  ];

  for (const test of legalTests) {
    const result = legalProcessor.processLegalQuery(test);
    console.log(`  Query: "${test}"`);
    console.log(`  Categories: [${result.category.join(', ')}]`);
    console.log(`  Jurisdiction: [${result.jurisdiction.join(', ')}]`);
    console.log(`  Keywords: [${result.keywords.slice(0, 3).join(', ')}${result.keywords.length > 3 ? '...' : ''}]`);
    console.log('');
  }

  // Test DisclosureQueryProcessor
  console.log('🏠 Testing DisclosureQueryProcessor:');
  const disclosureProcessor = new DisclosureQueryProcessor();
  
  const disclosureTests = [
    {
      description: '1975 single family home with pool and well water',
      age: 49,
      type: 'single family residential',
      location: 'Harris County, Texas',
      features: ['pool', 'private well', 'septic system']
    },
    {
      description: '2020 commercial office building',
      age: 4,
      type: 'commercial office',
      location: 'downtown Dallas',
      features: ['elevator', 'parking garage']
    }
  ];

  for (const test of disclosureTests) {
    const result = disclosureProcessor.processDisclosureQuery(
      test.age,
      test.type,
      test.location,
      test.features
    );
    
    console.log(`  Description: "${test.description}"`);
    console.log(`  Property Age: ${result.propertyAge || 'N/A'}`);
    console.log(`  Property Types: [${result.propertyType.join(', ')}]`);
    console.log(`  Location Factors: [${result.propertyLocation.join(', ')}]`);
    console.log(`  Features: [${result.propertyFeatures.join(', ')}]`);
    
    const analysis = disclosureProcessor.analyzeDisclosureRequirements(result);
    console.log(`  Required Disclosures: ${analysis.requiredDisclosures.length}`);
    console.log(`  Risk Factors: ${analysis.riskFactors.length}`);
    console.log(`  Urgent Requirements: ${analysis.urgentRequirements.length}`);
    console.log('');
  }

  console.log('✅ Query processor testing completed!');
}

// Run tests if this file is executed directly
if (require.main === module) {
  testQueryProcessors().catch(console.error);
}

export { testQueryProcessors };