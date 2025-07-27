/**
 * Basic Functionality Test Suite for Lightning-Fast Real Estate Tools
 * 
 * This test suite validates basic functionality and performance targets
 * for all four core tools without requiring extensive data setup.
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

describe('Basic Functionality Tests', () => {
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

  describe('Tool Initialization', () => {
    test('all tools should be properly initialized', () => {
      expect(trecFormTool).toBeDefined();
      expect(complianceTool).toBeDefined();
      expect(legalTool).toBeDefined();
      expect(disclosureTool).toBeDefined();
    });

    test('all tools should have correct performance targets', () => {
      expect(trecFormTool.getPerformanceTarget()).toBe(50);
      expect(complianceTool.getPerformanceTarget()).toBe(100);
      expect(legalTool.getPerformanceTarget()).toBe(75);
      expect(disclosureTool.getPerformanceTarget()).toBe(100);
    });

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
  });

  describe('TREC Form Lookup Tool', () => {
    test('should handle empty queries gracefully', async () => {
      const result = await trecFormTool.lookup({ query: '' });
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(50);
      expect(result.forms).toHaveLength(0);
      expect(result.error).toBeDefined();
    });

    test('should process valid queries within performance target', async () => {
      const result = await trecFormTool.lookup({ 
        query: 'TXR 1401',
        includeChanges: true,
        includeRelated: true
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(50);
      expect(Array.isArray(result.forms)).toBe(true);
      expect(typeof result.source).toBe('string');
    });

    test('should handle purpose-based searches', async () => {
      const result = await trecFormTool.lookup({ 
        query: 'residential contract'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(50);
      expect(Array.isArray(result.forms)).toBe(true);
    });
  });

  describe('Compliance Checker Tool', () => {
    test('should handle empty scenarios gracefully', async () => {
      const result = await complianceTool.checkCompliance({ scenario: '' });
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(100);
      expect(result.requirements).toHaveLength(0);
      expect(result.error).toBeDefined();
    });

    test('should process valid scenarios within performance target', async () => {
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

    test('should provide compliance statistics', async () => {
      const stats = await complianceTool.getComplianceStats();
      
      expect(typeof stats.totalRules).toBe('number');
      expect(typeof stats.criticalRules).toBe('number');
      expect(typeof stats.rulesByJurisdiction).toBe('object');
      expect(typeof stats.rulesByRegulation).toBe('object');
    });
  });

  describe('Legal Requirement Tool', () => {
    test('should handle empty queries gracefully', async () => {
      const result = await legalTool.lookupRequirements({ query: '' });
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(75);
      expect(result.requirements).toHaveLength(0);
      expect(result.error).toBeDefined();
    });

    test('should process valid queries within performance target', async () => {
      const result = await legalTool.lookupRequirements({ 
        query: 'fair housing discrimination requirements',
        category: 'fair_housing',
        jurisdiction: 'federal'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(75);
      expect(Array.isArray(result.requirements)).toBe(true);
    });

    test('should find requirements by scenario', async () => {
      const results = await legalTool.findRequirementsByScenario('residential property disclosure');
      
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
  });

  describe('Property Disclosure Tool', () => {
    test('should handle empty input gracefully', async () => {
      const result = await disclosureTool.analyzeDisclosures({});
      
      expect(result.success).toBe(false);
      expect(result.processingTime).toBeLessThan(100);
      expect(result.disclosures).toHaveLength(0);
      expect(result.error).toBeDefined();
    });

    test('should process valid input within performance target', async () => {
      const result = await disclosureTool.analyzeDisclosures({ 
        propertyAge: 1975,
        propertyType: 'residential'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.disclosures)).toBe(true);
    });

    test('should handle modern properties', async () => {
      const result = await disclosureTool.analyzeDisclosures({ 
        propertyAge: 2020,
        propertyType: 'residential',
        propertyLocation: 'Texas'
      });
      
      expect(result.success).toBe(true);
      expect(result.processingTime).toBeLessThan(100);
      expect(Array.isArray(result.disclosures)).toBe(true);
    });

    test('should get lead paint disclosures', async () => {
      const disclosures = await disclosureTool.getLeadPaintDisclosures(1970);
      
      expect(Array.isArray(disclosures)).toBe(true);
    });

    test('should get property type disclosures', async () => {
      const disclosures = await disclosureTool.getPropertyTypeDisclosures('residential');
      
      expect(Array.isArray(disclosures)).toBe(true);
    });

    test('should generate disclosure checklist', async () => {
      const checklist = await disclosureTool.getDisclosureChecklist({
        propertyAge: 1975,
        propertyType: 'residential'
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
  });

  describe('Performance Validation', () => {
    test('should meet all performance targets under normal load', async () => {
      const testQueries = [
        () => trecFormTool.lookup({ query: 'test form' }),
        () => complianceTool.checkCompliance({ scenario: 'test scenario' }),
        () => legalTool.lookupRequirements({ query: 'test legal query' }),
        () => disclosureTool.analyzeDisclosures({ propertyAge: 1980 })
      ];

      const results = await Promise.all(testQueries.map(query => query()));

      // Check individual performance targets
      expect(results[0].processingTime).toBeLessThan(50);  // TREC Form
      expect(results[1].processingTime).toBeLessThan(100); // Compliance
      expect(results[2].processingTime).toBeLessThan(75);  // Legal
      expect(results[3].processingTime).toBeLessThan(100); // Disclosure

      // Check overall performance
      const totalTime = results.reduce((sum, r) => sum + r.processingTime, 0);
      expect(totalTime).toBeLessThan(325); // Sum of all targets
    });

    test('should maintain performance under concurrent requests', async () => {
      const concurrentRequests = 10;
      const promises = [];

      for (let i = 0; i < concurrentRequests; i++) {
        promises.push(trecFormTool.lookup({ query: `test ${i}` }));
      }

      const results = await Promise.all(promises);

      results.forEach(result => {
        expect(result.processingTime).toBeLessThan(100); // Allow some degradation
      });

      const avgTime = results.reduce((sum, r) => sum + r.processingTime, 0) / results.length;
      expect(avgTime).toBeLessThan(75); // Average should be reasonable
    });
  });

  describe('Database Integration', () => {
    test('should provide database statistics', async () => {
      const dbStats = await databaseManager.getStats();
      
      expect(typeof dbStats.formIndexCount).toBe('number');
      expect(typeof dbStats.complianceRulesCount).toBe('number');
      expect(typeof dbStats.legalRequirementsCount).toBe('number');
      expect(typeof dbStats.disclosureRulesCount).toBe('number');
      
      // Counts should be non-negative
      expect(dbStats.formIndexCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.complianceRulesCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.legalRequirementsCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.disclosureRulesCount).toBeGreaterThanOrEqual(0);
    });

    test('should handle database connection gracefully', async () => {
      // Test that tools can handle empty database results
      const result = await trecFormTool.lookup({ query: 'nonexistent_form_xyz123' });
      
      expect(result.success).toBe(true); // Should succeed even with no results
      expect(result.forms).toHaveLength(0);
      expect(result.processingTime).toBeLessThan(50);
    });
  });

  describe('Error Handling', () => {
    test('should handle malformed inputs gracefully', async () => {
      // Test with various malformed inputs
      const malformedInputs = [
        null,
        undefined,
        123,
        {},
        []
      ];

      for (const input of malformedInputs) {
        const result = await trecFormTool.lookup({ query: input as any });
        expect(result.success).toBe(false);
        expect(typeof result.processingTime).toBe('number');
        expect(result.error).toBeDefined();
      }
    });

    test('should provide helpful error messages', async () => {
      const result = await trecFormTool.lookup({ query: '' });
      
      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
      expect(typeof result.error).toBe('string');
      if (result.error) {
        expect(result.error.length).toBeGreaterThan(0);
      }
    });

    test('should maintain performance even with errors', async () => {
      const errorQueries = ['', null, undefined, 123, {}];
      
      for (const query of errorQueries) {
        const result = await trecFormTool.lookup({ query: query as any });
        expect(result.processingTime).toBeLessThan(50);
      }
    });
  });

  describe('Integration Workflow', () => {
    test('should handle complete real estate workflow', async () => {
      // Simulate a complete workflow for a 1975 residential property
      const propertyDetails = {
        age: 1975,
        type: 'residential',
        location: 'Texas'
      };

      // Step 1: Find required forms
      const formResult = await trecFormTool.lookup({
        query: 'residential contract',
        includeChanges: true
      });

      // Step 2: Check compliance
      const complianceResult = await complianceTool.checkCompliance({
        scenario: `${propertyDetails.type} home sale in ${propertyDetails.location}`,
        propertyType: propertyDetails.type,
        jurisdiction: 'texas'
      });

      // Step 3: Get legal requirements
      const legalResult = await legalTool.lookupRequirements({
        query: 'residential property disclosure requirements'
      });

      // Step 4: Analyze disclosures
      const disclosureResult = await disclosureTool.analyzeDisclosures({
        propertyAge: propertyDetails.age,
        propertyType: propertyDetails.type,
        propertyLocation: propertyDetails.location
      });

      // All steps should succeed
      expect(formResult.success).toBe(true);
      expect(complianceResult.success).toBe(true);
      expect(legalResult.success).toBe(true);
      expect(disclosureResult.success).toBe(true);

      // All should meet performance targets
      expect(formResult.processingTime).toBeLessThan(50);
      expect(complianceResult.processingTime).toBeLessThan(100);
      expect(legalResult.processingTime).toBeLessThan(75);
      expect(disclosureResult.processingTime).toBeLessThan(100);

      // Total workflow time should be reasonable
      const totalTime = formResult.processingTime + complianceResult.processingTime + 
                       legalResult.processingTime + disclosureResult.processingTime;
      expect(totalTime).toBeLessThan(325);
    });
  });
});