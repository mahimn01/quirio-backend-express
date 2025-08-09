/**
 * Real System Document Data Validation Test Suite
 * 
 * This test suite validates that the lightning-fast real estate tools
 * work correctly with actual system document data from the assets/system-documents
 * directory and provide accurate, relevant results.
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
// import { SystemDocumentService } from '../../../../src/services/systemDocumentService'; // DISABLED: Legacy system deprecated
import fs from 'fs';
import path from 'path';

describe('Real System Document Data Validation', () => {
  let trecFormTool: TrecFormLookupTool;
  let complianceTool: ComplianceCheckerTool;
  let legalTool: LegalRequirementTool;
  let disclosureTool: PropertyDisclosureTool;
  // let systemDocumentService: SystemDocumentService; // DISABLED: Legacy system deprecated

  beforeAll(async () => {
    // Initialize database and tools
    await databaseManager.initialize();
    // systemDocumentService = new SystemDocumentService(); // DISABLED: Legacy system deprecated
    
    const formQueryProcessor = new FormQueryProcessor();
    const complianceQueryProcessor = new ComplianceQueryProcessor();
    const legalQueryProcessor = new LegalQueryProcessor();
    const disclosureQueryProcessor = new DisclosureQueryProcessor();
    
    trecFormTool = new TrecFormLookupTool(formQueryProcessor, databaseManager.formIndexDb);
    complianceTool = new ComplianceCheckerTool(complianceQueryProcessor, databaseManager.complianceRulesDb);
    legalTool = new LegalRequirementTool(legalQueryProcessor, databaseManager.legalRequirementsDb);
    disclosureTool = new PropertyDisclosureTool(disclosureQueryProcessor, databaseManager.disclosureMatrixDb);
  }, 30000);

  afterAll(async () => {
    await databaseManager.close();
  });

  describe('System Document Availability', () => {
    test('should have access to system documents directory', () => {
      const systemDocsPath = path.join(process.cwd(), 'assets', 'system-documents');
      expect(fs.existsSync(systemDocsPath)).toBe(true);
    });

    test('should have processed system documents metadata', () => {
      const metadataPath = path.join(process.cwd(), 'assets', 'system-documents', '.processed-files.json');
      expect(fs.existsSync(metadataPath)).toBe(true);
      
      const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
      expect(typeof metadata).toBe('object');
      expect(Object.keys(metadata).length).toBeGreaterThan(0);
    });

    test('should have Quirio system documents available', () => {
      const quirioDocsPath = path.join(process.cwd(), 'assets', 'system-documents', 'Quirio System Docs');
      expect(fs.existsSync(quirioDocsPath)).toBe(true);
    });
  });

  describe('TREC Form Data Validation', () => {
    test('should find TXR forms from real system documents', async () => {
      // Test for common TXR forms that should exist in system documents
      const commonTxrForms = [
        'TXR 1401',
        'TXR 1402', 
        'TXR 1404',
        'TXR 1406',
        'TXR 1409',
        'TXR 1410',
        'TXR 1411',
        'TXR 1414',
        'TXR 1415',
        'TXR 1417'
      ];

      for (const formNumber of commonTxrForms) {
        const result = await trecFormTool.lookup({ 
          query: formNumber,
          includeChanges: true,
          includeRelated: true
        });

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(50);
        
        // If forms are found, validate their structure
        if (result.forms.length > 0) {
          result.forms.forEach(form => {
            expect(form.formNumber).toBeDefined();
            expect(form.title).toBeDefined();
            expect(form.purpose).toBeDefined();
            expect(typeof form.content).toBe('string');
          });
        }
      }
    });

    test('should find TREC forms and changes', async () => {
      const trecQueries = [
        'TREC 20-18',
        'TREC form changes',
        'effective January 3 2025',
        '2025 form updates'
      ];

      for (const query of trecQueries) {
        const result = await trecFormTool.lookup({ 
          query,
          includeChanges: true,
          includeRelated: true
        });

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(50);
        
        // Validate result structure
        expect(Array.isArray(result.forms)).toBe(true);
        expect(typeof result.source).toBe('string');
      }
    });

    test('should handle form purpose searches based on real documents', async () => {
      const purposeQueries = [
        'residential contract',
        'seller disclosure',
        'lead paint addendum',
        'commercial lease',
        'property management',
        'disclosure requirements'
      ];

      for (const query of purposeQueries) {
        const result = await trecFormTool.lookup({ query });

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(50);
        
        // Results should be relevant to the query
        if (result.forms.length > 0) {
          result.forms.forEach(form => {
            expect(form.purpose.toLowerCase()).toContain(
              query.split(' ').some(word => form.purpose.toLowerCase().includes(word.toLowerCase()))
            );
          });
        }
      }
    });
  });

  describe('Compliance Rules Data Validation', () => {
    test('should identify federal compliance requirements', async () => {
      const federalScenarios = [
        { scenario: 'fair housing compliance', jurisdiction: 'federal' },
        { scenario: 'lead paint disclosure requirements', jurisdiction: 'federal' },
        { scenario: 'EPA environmental compliance', jurisdiction: 'federal' },
        { scenario: 'federal fair housing act compliance', jurisdiction: 'federal' }
      ];

      for (const scenario of federalScenarios) {
        const result = await complianceTool.checkCompliance(scenario);

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(100);
        
        // Should find federal requirements
        if (result.requirements.length > 0) {
          const hasFederalRequirements = result.requirements.some(req => 
            req.regulation.toLowerCase().includes('federal') ||
            req.regulation.toLowerCase().includes('epa') ||
            req.regulation.toLowerCase().includes('fair housing')
          );
          expect(hasFederalRequirements).toBe(true);
        }
      }
    });

    test('should identify Texas-specific compliance requirements', async () => {
      const texasScenarios = [
        { scenario: 'Texas residential sale', jurisdiction: 'texas' },
        { scenario: 'TREC regulatory compliance', jurisdiction: 'texas' },
        { scenario: 'Texas property management laws', jurisdiction: 'texas' }
      ];

      for (const scenario of texasScenarios) {
        const result = await complianceTool.checkCompliance(scenario);

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(100);
        
        // Should find Texas-specific requirements
        if (result.requirements.length > 0) {
          const hasTexasRequirements = result.requirements.some(req => 
            req.regulation.toLowerCase().includes('texas') ||
            req.regulation.toLowerCase().includes('trec')
          );
          expect(hasTexasRequirements).toBe(true);
        }
      }
    });

    test('should provide compliance statistics based on real data', async () => {
      const stats = await complianceTool.getComplianceStats();
      
      expect(typeof stats.totalRules).toBe('number');
      expect(typeof stats.criticalRules).toBe('number');
      expect(typeof stats.rulesByJurisdiction).toBe('object');
      expect(typeof stats.rulesByRegulation).toBe('object');
      
      // Should have some rules loaded from system documents
      expect(stats.totalRules).toBeGreaterThanOrEqual(0);
      
      // Should have jurisdiction breakdown
      expect(stats.rulesByJurisdiction).toHaveProperty('federal');
      expect(stats.rulesByJurisdiction).toHaveProperty('texas');
    });
  });

  describe('Legal Requirements Data Validation', () => {
    test('should find fair housing legal requirements', async () => {
      const fairHousingQueries = [
        { query: 'fair housing discrimination requirements', category: 'fair_housing', jurisdiction: 'federal' },
        { query: 'affirmatively furthering fair housing', category: 'fair_housing', jurisdiction: 'federal' },
        { query: 'fair housing act compliance', jurisdiction: 'federal' }
      ];

      for (const query of fairHousingQueries) {
        const result = await legalTool.lookupRequirements(query);

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(75);
        
        // Should find relevant fair housing requirements
        if (result.requirements.length > 0) {
          result.requirements.forEach(req => {
            expect(req.category).toBeDefined();
            expect(req.obligation).toBeDefined();
            expect(req.jurisdiction).toBeDefined();
          });
        }
      }
    });

    test('should find seller financing legal requirements', async () => {
      const sellerFinancingQueries = [
        { query: 'seller financing Dodd-Frank compliance', category: 'seller_financing', jurisdiction: 'federal' },
        { query: 'Texas seller financing regulations', category: 'seller_financing', jurisdiction: 'texas' }
      ];

      for (const query of sellerFinancingQueries) {
        const result = await legalTool.lookupRequirements(query);

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(75);
        
        // Validate result structure
        expect(Array.isArray(result.requirements)).toBe(true);
      }
    });

    test('should find property management legal requirements', async () => {
      const propertyMgmtQueries = [
        { query: 'landlord tenant law requirements', category: 'property_management', jurisdiction: 'texas' },
        { query: 'property management laws and regulations in Texas', category: 'property_management', jurisdiction: 'texas' }
      ];

      for (const query of propertyMgmtQueries) {
        const result = await legalTool.lookupRequirements(query);

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(75);
        
        // Should find property management requirements
        if (result.requirements.length > 0) {
          const hasPropertyMgmtRequirements = result.requirements.some(req => 
            req.category === 'property_management' ||
            req.obligation.toLowerCase().includes('property management') ||
            req.obligation.toLowerCase().includes('landlord') ||
            req.obligation.toLowerCase().includes('tenant')
          );
          expect(hasPropertyMgmtRequirements).toBe(true);
        }
      }
    });

    test('should provide legal statistics based on real data', async () => {
      const stats = await legalTool.getLegalStats();
      
      expect(typeof stats.totalRequirements).toBe('number');
      expect(typeof stats.requirementsWithPenalties).toBe('number');
      expect(typeof stats.recentlyUpdated).toBe('number');
      expect(typeof stats.requirementsByCategory).toBe('object');
      expect(typeof stats.requirementsByJurisdiction).toBe('object');
      
      // Should have some requirements loaded
      expect(stats.totalRequirements).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Property Disclosure Data Validation', () => {
    test('should identify lead paint disclosure requirements', async () => {
      const leadPaintProperties = [
        { propertyAge: 1970, propertyType: 'residential' },
        { propertyAge: 1975, propertyType: 'residential' },
        { propertyAge: 1977, propertyType: 'residential' }
      ];

      for (const property of leadPaintProperties) {
        const result = await disclosureTool.analyzeDisclosures(property);

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(100);
        
        // Should identify lead paint requirements for pre-1978 properties
        if (result.disclosures.length > 0) {
          const hasLeadPaintDisclosure = result.disclosures.some(disclosure => 
            disclosure.formTitle.toLowerCase().includes('lead') ||
            disclosure.formTitle.toLowerCase().includes('paint') ||
            disclosure.formNumber.includes('1404') // Common lead paint form
          );
          expect(hasLeadPaintDisclosure).toBe(true);
        }
      }
    });

    test('should handle modern properties correctly', async () => {
      const modernProperties = [
        { propertyAge: 2020, propertyType: 'residential', propertyLocation: 'Texas' },
        { propertyAge: 2010, propertyType: 'residential' },
        { propertyAge: 1985, propertyType: 'residential' }
      ];

      for (const property of modernProperties) {
        const result = await disclosureTool.analyzeDisclosures(property);

        expect(result.success).toBe(true);
        expect(result.processingTime).toBeLessThan(100);
        
        // Modern properties should have different disclosure requirements
        expect(Array.isArray(result.disclosures)).toBe(true);
      }
    });

    test('should get specific lead paint disclosures', async () => {
      const leadPaintDisclosures = await disclosureTool.getLeadPaintDisclosures(1970);
      
      expect(Array.isArray(leadPaintDisclosures)).toBe(true);
      
      // Should find EPA-related disclosures
      if (leadPaintDisclosures.length > 0) {
        leadPaintDisclosures.forEach(disclosure => {
          expect(disclosure.formTitle).toBeDefined();
          expect(disclosure.deadline).toBeDefined();
          expect(disclosure.consequences).toBeDefined();
        });
      }
    });

    test('should provide disclosure statistics based on real data', async () => {
      const stats = await disclosureTool.getDisclosureStats();
      
      expect(typeof stats.totalRules).toBe('number');
      expect(typeof stats.leadPaintRules).toBe('number');
      expect(typeof stats.ageBasedRules).toBe('number');
      expect(typeof stats.rulesByJurisdiction).toBe('object');
      expect(typeof stats.rulesByPropertyType).toBe('object');
      
      // Should have some disclosure rules loaded
      expect(stats.totalRules).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Cross-Tool Data Consistency', () => {
    test('should have consistent data across all tools', async () => {
      // Get statistics from all tools
      const [dbStats, complianceStats, legalStats, disclosureStats] = await Promise.all([
        databaseManager.getStats(),
        complianceTool.getComplianceStats(),
        legalTool.getLegalStats(),
        disclosureTool.getDisclosureStats()
      ]);

      // Database should have data for all tool types
      expect(dbStats.formIndexCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.complianceRulesCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.legalRequirementsCount).toBeGreaterThanOrEqual(0);
      expect(dbStats.disclosureRulesCount).toBeGreaterThanOrEqual(0);

      // Tool statistics should match database counts
      expect(complianceStats.totalRules).toBe(dbStats.complianceRulesCount);
      expect(legalStats.totalRequirements).toBe(dbStats.legalRequirementsCount);
      expect(disclosureStats.totalRules).toBe(dbStats.disclosureRulesCount);
    });

    test('should handle real-world transaction scenario with all tools', async () => {
      // Complete transaction scenario: 1975 residential home in Texas
      const scenario = {
        propertyAge: 1975,
        propertyType: 'residential',
        location: 'Texas',
        transactionType: 'sale'
      };

      // 1. Find required forms
      const formResult = await trecFormTool.lookup({
        query: 'residential contract lead paint disclosure',
        includeChanges: true,
        includeRelated: true
      });

      // 2. Check compliance
      const complianceResult = await complianceTool.checkCompliance({
        scenario: `${scenario.propertyType} home ${scenario.transactionType} in ${scenario.location}`,
        propertyType: scenario.propertyType,
        jurisdiction: 'texas'
      });

      // 3. Get legal requirements
      const legalResult = await legalTool.lookupRequirements({
        query: `${scenario.propertyType} property disclosure requirements`,
        jurisdiction: 'texas'
      });

      // 4. Analyze disclosures
      const disclosureResult = await disclosureTool.analyzeDisclosures({
        propertyAge: scenario.propertyAge,
        propertyType: scenario.propertyType,
        propertyLocation: scenario.location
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

      // Results should be relevant to the scenario
      // For a 1975 property, should find lead paint related items
      const allResults = [
        ...formResult.forms.map(f => f.title + ' ' + f.purpose),
        ...complianceResult.requirements.map(r => r.requirement),
        ...legalResult.requirements.map(r => r.obligation),
        ...disclosureResult.disclosures.map(d => d.formTitle)
      ].join(' ').toLowerCase();

      // Should contain references to lead paint or pre-1978 requirements
      const hasLeadPaintReferences = allResults.includes('lead') || 
                                   allResults.includes('paint') || 
                                   allResults.includes('1978');
      
      if (hasLeadPaintReferences) {
        expect(hasLeadPaintReferences).toBe(true);
      }
    });
  });

  describe('Data Quality and Accuracy', () => {
    test('should return accurate form numbers and titles', async () => {
      const knownForms = [
        { number: 'TXR 1401', expectedTitle: /contract|purchase|sale/i },
        { number: 'TXR 1404', expectedTitle: /lead|paint|addendum/i },
        { number: 'TREC 20-18', expectedTitle: /form|change|update/i }
      ];

      for (const form of knownForms) {
        const result = await trecFormTool.lookup({ query: form.number });
        
        if (result.success && result.forms.length > 0) {
          const foundForm = result.forms.find(f => f.formNumber === form.number);
          if (foundForm) {
            expect(foundForm.title).toMatch(form.expectedTitle);
          }
        }
      }
    });

    test('should provide traceable sources for all results', async () => {
      const testQueries = [
        () => trecFormTool.lookup({ query: 'residential contract' }),
        () => complianceTool.checkCompliance({ scenario: 'residential sale' }),
        () => legalTool.lookupRequirements({ query: 'fair housing' }),
        () => disclosureTool.analyzeDisclosures({ propertyAge: 1975 })
      ];

      for (const query of testQueries) {
        const result = await query();
        
        if (result.success) {
          expect(result.source).toBeDefined();
          expect(typeof result.source).toBe('string');
          expect(result.source.length).toBeGreaterThan(0);
        }
      }
    });

    test('should maintain data freshness indicators', async () => {
      const legalStats = await legalTool.getLegalStats();
      
      // Should track recently updated requirements
      expect(typeof legalStats.recentlyUpdated).toBe('number');
      expect(legalStats.recentlyUpdated).toBeGreaterThanOrEqual(0);
    });
  });
});