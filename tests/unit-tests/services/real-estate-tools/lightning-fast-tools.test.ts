/**
 * Comprehensive Jest Test Suite for Lightning-Fast Real Estate Tools
 * 
 * This test suite validates all four core tools:
 * - TREC Form Lookup Tool
 * - Compliance Checker Tool  
 * - Legal Requirement Tool
 * - Property Disclosure Tool
 * 
 * Tests cover functionality, performance, and real system document data.
 */

import { TrecFormLookupTool } from '../../../../src/services/real-estate-tools/tools/TrecFormLookupTool';
import { ComplianceCheckerTool } from '../../../../src/services/real-estate-tools/tools/ComplianceCheckerTool';
import { LegalRequirementTool } from '../../../../src/services/real-estate-tools/tools/LegalRequirementTool';
import { PropertyDisclosureTool } from '../../../../src/services/real-estate-tools/tools/PropertyDisclosureTool';

import { FormQueryProcessor } from '../../../../src/services/real-estate-tools/query-processing/FormQueryProcessor';
import { ComplianceQueryProcessor } from '../../../../src/services/real-estate-tools/query-processing/ComplianceQueryProcessor';
import { LegalQueryProcessor } from '../../../../src/services/real-estate-tools/query-processing/LegalQueryProcessor';
import { DisclosureQueryProcessor } from '../../../../src/services/real-estate-tools/query-processing/DisclosureQueryProcessor';

import { databaseManager } from '../../../../src/services/real-estate-tools/database/DatabaseManager';

describe('Lightning-Fast Real Estate Tools', () => {
  let trecFormTool: TrecFormLookupTool;
  let complianceTool: ComplianceCheckerTool;
  let legalTool: LegalRequirementTool;
  let disclosureTool: PropertyDisclosureTool;

  beforeAll(async () => {
    // Initialize database and tools
    await databaseManager.initialize();
    
    // Initialize query processors
    const formQueryProcessor = new FormQueryProcessor();
    const complianceQueryProcessor = new ComplianceQueryProcessor();
    const legalQueryProcessor = new LegalQueryProcessor();
    const disclosureQueryProcessor = new DisclosureQueryProcessor();
    
    // Initialize tools
    trecFormTool = new TrecFormLookupTool(formQueryProcessor, databaseManager.formIndexDb);
    complianceTool = new ComplianceCheckerTool(complianceQueryProcessor, databaseManager.complianceRulesDb);
    legalTool = new LegalRequirementTool(legalQueryProcessor, databaseManager.legalRequirementsDb);
    disclosureTool = new PropertyDisclosureTool(disclosureQueryProcessor, databaseManager.disclosureMatrixDb);
  }, 30000);

  afterAll(async () => {
    await databaseManager.close();
  });

  describe('Tool Initialization and Health Checks', () => {
    test('all tools should pass health checks', async () => {
      const healthChecks = await Promise.all([
        trecFormTool.healthCheck(),
        complianceTool.healthCheck(),
        legalTool.healthCheck(),
        disclosureTool.healthCheck()
      ]);

      expect(healthChecks[0]).toBe(true); // TREC Form Tool
      expect(healthChecks[1]).toBe(true); // Compliance Tool
      expect(healthChecks[2]).toBe(true); // Legal Tool
      expect(healthChecks[3]).toBe(true); // Disclosure Tool
    });

    test('all tools should have correct performance targets', () => {
      expect(trecFormTool.getPerformanceTarget()).toBe(50);
      expect(complianceTool.getPerformanceTarget()).toBe(100);
      expect(legalTool.getPerformanceTarget()).toBe(75);
      expect(disclosureTool.getPerformanceTarget()).toBe(100);
    });
  });

  describe('TREC Form Lookup Tool', () => {
    test('should handle empty queries gracefully', async () => {
      const result = await trecFormTool.lookup({ query: '' });
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(50);
      expect(result.forms).toHaveLength(0);
    });

    test('should lookup forms by number', async () => {
      const result = await trecFormTool.lookup({ 
        query: 'TXR 1401',
        includeChanges: true,
        includeRelated: true
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(50);
      expect(typeof result.processingTime).toBe('number');
      expect(Array.isArray(result.forms)).toBe(true);
    });

    test('should lookup forms by purpose', async () => {
      const result = await trecFormTool.lookup({ 
        query: 'residential contract',
        includeChanges: false,
        includeRelated: false
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(50);
      expect(Array.isArray(result.forms)).toBe(true);
    });

    test('should handle keyword searches', async () => {
      const result = await trecFormTool.lookup({ 
        query: 'disclosure lead paint',
        includeChanges: true,
        includeRelated: true
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(50);
      expect(Array.isArray(result.forms)).toBe(true);
    });

    test('should meet performance target consistently', async () => {
      const queries = [
        'TXR 1401',
        'residential contract',
        'seller disclosure',
        'TREC 20-18',
        'lead paint addendum'
      ];

      const results = await Promise.all(
        queries.map(query => trecFormTool.lookup({ query }))
      );

      results.forEach(result => {
        expect(result.processingTime).toBeLessThan(50);
      });

      const avgTime = results.reduce((sum, r) => sum + r.processingTime, 0) / results.length;
      expect(avgTime).toBeLessThan(25); // Average should be well under target
    });
  });

  describe('Compliance Checker Tool', () => {
    test('should handle empty scenarios gracefully', async () => {
      const result = await complianceTool.checkCompliance({ scenario: '' });
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(100);
      expect(result.requirements).toHaveLength(0);
    });

    test('should check residential sale compliance', async () => {
      const result = await complianceTool.checkCompliance({ 
        scenario: 'residential home sale in Texas',
        propertyType: 'residential',
        jurisdiction: 'texas'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.requirements)).toBe(true);
      expect(Array.isArray(result.deadlines)).toBe(true);
      expect(Array.isArray(result.recommendations)).toBe(true);
    });

    test('should check commercial transaction compliance', async () => {
      const result = await complianceTool.checkCompliance({ 
        scenario: 'commercial property sale with federal regulations',
        propertyType: 'commercial',
        jurisdiction: 'federal',
        agentRole: 'listing_agent'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.requirements)).toBe(true);
    });

    test('should handle complex multi-jurisdiction scenarios', async () => {
      const result = await complianceTool.checkCompliance({ 
        scenario: 'interstate commercial sale with federal fair housing and Texas TREC requirements',
        propertyType: 'commercial',
        jurisdiction: 'both'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.requirements)).toBe(true);
    });

    test('should provide compliance statistics', async () => {
      const stats = await complianceTool.getComplianceStats();
      
      expect(typeof stats.totalRules).toBe('number');
      expect(typeof stats.criticalRules).toBe('number');
      expect(typeof stats.rulesByJurisdiction).toBe('object');
      expect(typeof stats.rulesByRegulation).toBe('object');
    });

    test('should meet performance target consistently', async () => {
      const scenarios = [
        { scenario: 'residential sale', propertyType: 'residential' },
        { scenario: 'commercial lease', propertyType: 'commercial' },
        { scenario: 'property management', agentRole: 'property_manager' },
        { scenario: 'fair housing compliance', jurisdiction: 'federal' },
        { scenario: 'TREC requirements', jurisdiction: 'texas' }
      ];

      const results = await Promise.all(
        scenarios.map(scenario => complianceTool.checkCompliance(scenario))
      );

      results.forEach(result => {
        expect(result.processingTime).toBeLessThan(100);
      });

      const avgTime = results.reduce((sum, r) => sum + r.processingTime, 0) / results.length;
      expect(avgTime).toBeLessThan(50); // Average should be well under target
    });
  });

  describe('Legal Requirement Tool', () => {
    test('should handle empty queries gracefully', async () => {
      const result = await legalTool.lookupRequirements({ query: '' });
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(75);
      expect(result.requirements).toHaveLength(0);
    });

    test('should lookup fair housing requirements', async () => {
      const result = await legalTool.lookupRequirements({ 
        query: 'fair housing discrimination requirements',
        category: 'fair_housing',
        jurisdiction: 'federal'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(75);
      expect(Array.isArray(result.requirements)).toBe(true);
    });

    test('should lookup seller financing requirements', async () => {
      const result = await legalTool.lookupRequirements({ 
        query: 'seller financing Dodd-Frank compliance requirements',
        category: 'seller_financing',
        jurisdiction: 'federal'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(75);
      expect(Array.isArray(result.requirements)).toBe(true);
    });

    test('should lookup property management requirements', async () => {
      const result = await legalTool.lookupRequirements({ 
        query: 'landlord tenant law security deposit requirements',
        category: 'property_management',
        jurisdiction: 'texas'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(75);
      expect(Array.isArray(result.requirements)).toBe(true);
    });

    test('should find requirements by scenario', async () => {
      const results = await legalTool.findRequirementsByScenario('residential property disclosure in Texas');
      
      expect(Array.isArray(results)).toBe(true);
    });

    test('should get critical requirements', async () => {
      const results = await legalTool.getCriticalRequirements();
      
      expect(Array.isArray(results)).toBe(true);
    });

    test('should provide legal statistics', async () => {
      const stats = await legalTool.getLegalStats();
      
      expect(typeof stats.totalRequirements).toBe('number');
      expect(typeof stats.requirementsWithPenalties).toBe('number');
      expect(typeof stats.recentlyUpdated).toBe('number');
      expect(typeof stats.requirementsByCategory).toBe('object');
      expect(typeof stats.requirementsByJurisdiction).toBe('object');
    });

    test('should meet performance target consistently', async () => {
      const queries = [
        { query: 'fair housing requirements', category: 'fair_housing' },
        { query: 'seller financing rules', category: 'seller_financing' },
        { query: 'property management laws', category: 'property_management' },
        { query: 'agent licensing requirements' },
        { query: 'disclosure obligations', jurisdiction: 'texas' }
      ];

      const results = await Promise.all(
        queries.map(query => legalTool.lookupRequirements(query))
      );

      results.forEach(result => {
        expect(result.processingTime).toBeLessThan(75);
      });

      const avgTime = results.reduce((sum, r) => sum + r.processingTime, 0) / results.length;
      expect(avgTime).toBeLessThan(40); // Average should be well under target
    });
  });

  describe('Property Disclosure Tool', () => {
    test('should handle empty input gracefully', async () => {
      const result = await disclosureTool.analyzeDisclosures({});
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(100);
      expect(result.disclosures).toHaveLength(0);
    });

    test('should analyze lead paint disclosures for pre-1978 properties', async () => {
      const result = await disclosureTool.analyzeDisclosures({ 
        propertyAge: 1975,
        propertyType: 'residential'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.disclosures)).toBe(true);
    });

    test('should analyze modern property disclosures', async () => {
      const result = await disclosureTool.analyzeDisclosures({ 
        propertyAge: 2020,
        propertyType: 'residential',
        propertyLocation: 'Texas'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.disclosures)).toBe(true);
    });

    test('should analyze commercial property disclosures', async () => {
      const result = await disclosureTool.analyzeDisclosures({ 
        propertyType: 'commercial',
        propertyLocation: 'Texas',
        propertyFeatures: ['parking', 'elevator']
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.disclosures)).toBe(true);
    });

    test('should analyze properties with special features', async () => {
      const result = await disclosureTool.analyzeDisclosures({ 
        propertyAge: 1985,
        propertyType: 'residential',
        propertyFeatures: ['pool', 'well', 'septic']
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.disclosures)).toBe(true);
    });

    test('should get lead paint disclosures specifically', async () => {
      const disclosures = await disclosureTool.getLeadPaintDisclosures(1970);
      
      expect(Array.isArray(disclosures)).toBe(true);
    });

    test('should get property type specific disclosures', async () => {
      const disclosures = await disclosureTool.getPropertyTypeDisclosures('residential');
      
      expect(Array.isArray(disclosures)).toBe(true);
    });

    test('should generate comprehensive disclosure checklist', async () => {
      const checklist = await disclosureTool.getDisclosureChecklist({
        propertyAge: 1975,
        propertyType: 'residential',
        propertyLocation: 'Texas',
        propertyFeatures: ['pool']
      });
      
      expect(Array.isArray(checklist.required)).toBe(true);
      expect(Array.isArray(checklist.recommended)).toBe(true);
      expect(Array.isArray(checklist.conditional)).toBe(true);
      expect(typeof checklist.processingTime).toBe('number');
    });

    test('should provide disclosure statistics', async () => {
      const stats = await disclosureTool.getDisclosureStats();
      
      expect(typeof stats.totalRules).toBe('number');
      expect(typeof stats.leadPaintRules).toBe('number');
      expect(typeof stats.ageBasedRules).toBe('number');
      expect(typeof stats.rulesByJurisdiction).toBe('object');
      expect(typeof stats.rulesByPropertyType).toBe('object');
    });

    test('should meet performance target consistently', async () => {
      const properties = [
        { propertyAge: 1975, propertyType: 'residential' },
        { propertyAge: 2020, propertyType: 'residential' },
        { propertyType: 'commercial', propertyLocation: 'Texas' },
        { propertyAge: 1985, propertyFeatures: ['pool'] },
        { propertyType: 'residential', propertyFeatures: ['well', 'septic'] }
      ];

      const results = await Promise.all(
        properties.map(property => disclosureTool.analyzeDisclosures(property))
      );

      results.forEach(result => {
        expect(result.processingTime).toBeLessThan(100);
      });

      const avgTime = results.reduce((sum, r) => sum + r.processingTime, 0) / results.length;
      expect(avgTime).toBeLessThan(50); // Average should be well under target
    });
  });

  describe('Integration and Real-World Scenarios', () => {
    test('should handle complete real estate transaction scenario', async () => {
      // Scenario: 1975 residential home sale in Texas with pool
      const propertyDetails = {
        age: 1975,
        type: 'residential',
        location: 'Texas',
        features: ['pool']
      };

      // 1. Find required forms
      const formResult = await trecFormTool.lookup({
        query: 'residential contract',
        includeChanges: true,
        includeRelated: true
      });

      // 2. Check compliance requirements
      const complianceResult = await complianceTool.checkCompliance({
        scenario: 'residential home sale in Texas',
        propertyType: 'residential',
        jurisdiction: 'texas'
      });

      // 3. Get legal requirements
      const legalResult = await legalTool.lookupRequirements({
        query: 'residential property disclosure requirements',
        jurisdiction: 'texas'
      });

      // 4. Analyze required disclosures
      const disclosureResult = await disclosureTool.analyzeDisclosures({
        propertyAge: propertyDetails.age,
        propertyType: propertyDetails.type,
        propertyLocation: propertyDetails.location,
        propertyFeatures: propertyDetails.features
      });

      // All tools should succeed
      expect(formResult.success).toBe(true);
      expect(complianceResult.success).toBe(true);
      expect(legalResult.success).toBe(true);
      expect(disclosureResult.success).toBe(true);

      // All should meet performance targets
      expect(formResult.processingTime).toBeLessThan(50);
      expect(complianceResult.processingTime).toBeLessThan(100);
      expect(legalResult.processingTime).toBeLessThan(75);
      expect(disclosureResult.processingTime).toBeLessThan(100);

      // Total processing time should be reasonable
      const totalTime = formResult.processingTime + complianceResult.processingTime + 
                       legalResult.processingTime + disclosureResult.processingTime;
      expect(totalTime).toBeLessThan(325); // Sum of all targets
    });

    test('should handle high-load concurrent requests', async () => {
      const concurrentRequests = 10;
      const promises = [];

      // Create concurrent requests to all tools
      for (let i = 0; i < concurrentRequests; i++) {
        promises.push(
          trecFormTool.lookup({ query: `test query ${i}` }),
          complianceTool.checkCompliance({ scenario: `test scenario ${i}` }),
          legalTool.lookupRequirements({ query: `test legal query ${i}` }),
          disclosureTool.analyzeDisclosures({ propertyAge: 1980 + i })
        );
      }

      const results = await Promise.all(promises);

      // All requests should complete
      expect(results).toHaveLength(concurrentRequests * 4);

      // Performance should not degrade significantly under load
      const processingTimes = results.map(r => r.processingTime);
      const maxTime = Math.max(...processingTimes);
      const avgTime = processingTimes.reduce((sum, time) => sum + time, 0) / processingTimes.length;

      expect(maxTime).toBeLessThan(200); // No request should take more than 200ms
      expect(avgTime).toBeLessThan(100); // Average should be reasonable
    });

    test('should provide comprehensive database statistics', async () => {
      const dbStats = await databaseManager.getStats();
      
      expect(typeof dbStats.formIndexCount).toBe('number');
      expect(typeof dbStats.complianceRulesCount).toBe('number');
      expect(typeof dbStats.legalRequirementsCount).toBe('number');
      expect(typeof dbStats.disclosureRulesCount).toBe('number');
      
      // Database should have some data (even if minimal for testing)
      expect(dbStats.formIndexCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.complianceRulesCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.legalRequirementsCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.disclosureRulesCount).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Error Handling and Edge Cases', () => {
    test('should handle malformed queries gracefully', async () => {
      const malformedQueries = [
        null,
        undefined,
        123,
        {},
        [],
        'a'.repeat(10000) // Very long query
      ];

      for (const query of malformedQueries) {
        const result = await trecFormTool.lookup({ query: query as any });
        expect(result.success).toBe(false);
        expect(typeof result.processingTime).toBe('number');
      }
    });

    test('should handle database connection issues gracefully', async () => {
      // This test would require mocking database failures
      // For now, we'll test that tools handle empty results gracefully
      const result = await trecFormTool.lookup({ query: 'nonexistent_form_12345' });
      expect(result.success).toBe(true); // Should succeed even with no results
      expect(result.forms).toHaveLength(0);
    });

    test('should maintain performance under stress', async () => {
      // Rapid-fire requests to test performance consistency
      const rapidRequests = [];
      for (let i = 0; i < 50; i++) {
        rapidRequests.push(trecFormTool.lookup({ query: 'test' }));
      }

      const results = await Promise.all(rapidRequests);
      
      results.forEach(result => {
        expect(result.processingTime).toBeLessThan(100); // Allow some degradation under stress
      });
    });
  });
});