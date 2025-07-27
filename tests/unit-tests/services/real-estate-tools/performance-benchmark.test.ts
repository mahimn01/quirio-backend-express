/**
 * Performance Benchmark Test Suite for Lightning-Fast Real Estate Tools
 * 
 * This test suite specifically validates that all tools meet their performance targets:
 * - TREC Form Lookup: 50ms
 * - Compliance Checker: 100ms  
 * - Legal Requirements: 75ms
 * - Property Disclosure: 100ms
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

interface PerformanceMetrics {
  tool: string;
  target: number;
  measurements: number[];
  average: number;
  p95: number;
  p99: number;
  max: number;
  targetMet: boolean;
}

describe('Performance Benchmark Tests', () => {
  let trecFormTool: TrecFormLookupTool;
  let complianceTool: ComplianceCheckerTool;
  let legalTool: LegalRequirementTool;
  let disclosureTool: PropertyDisclosureTool;

  beforeAll(async () => {
    await databaseManager.initialize();
    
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

  function calculatePercentile(values: number[], percentile: number): number {
    const sorted = values.slice().sort((a, b) => a - b);
    const index = Math.ceil((percentile / 100) * sorted.length) - 1;
    return sorted[Math.max(0, index)];
  }

  function analyzePerformance(tool: string, target: number, measurements: number[]): PerformanceMetrics {
    const average = measurements.reduce((sum, val) => sum + val, 0) / measurements.length;
    const p95 = calculatePercentile(measurements, 95);
    const p99 = calculatePercentile(measurements, 99);
    const max = Math.max(...measurements);
    const targetMet = p95 <= target; // Use p95 for target validation

    return {
      tool,
      target,
      measurements,
      average,
      p95,
      p99,
      max,
      targetMet
    };
  }

  describe('TREC Form Lookup Tool Performance', () => {
    test('should meet 50ms target under various query types', async () => {
      const queries = [
        'TXR 1401',
        'TXR 1402', 
        'TREC 20-18',
        'residential contract',
        'seller disclosure',
        'lead paint addendum',
        'commercial lease',
        'property management',
        'disclosure requirements',
        'contract amendment'
      ];

      const measurements: number[] = [];

      // Run each query multiple times for statistical significance
      for (const query of queries) {
        for (let i = 0; i < 5; i++) {
          const result = await trecFormTool.lookup({ query });
          measurements.push(result.processingTime);
        }
      }

      const metrics = analyzePerformance('TREC Form Lookup', 50, measurements);

      console.log(`\n📊 TREC Form Lookup Performance Metrics:`);
      console.log(`   Target: ${metrics.target}ms`);
      console.log(`   Average: ${metrics.average.toFixed(2)}ms`);
      console.log(`   P95: ${metrics.p95}ms`);
      console.log(`   P99: ${metrics.p99}ms`);
      console.log(`   Max: ${metrics.max}ms`);
      console.log(`   Target Met: ${metrics.targetMet ? '✅' : '❌'}`);

      expect(metrics.targetMet).toBe(true);
      expect(metrics.p95).toBeLessThanOrEqual(50);
      expect(metrics.average).toBeLessThan(25); // Average should be well under target
    });

    test('should maintain performance under concurrent load', async () => {
      const concurrentRequests = 20;
      const promises = [];

      for (let i = 0; i < concurrentRequests; i++) {
        promises.push(trecFormTool.lookup({ query: `test query ${i}` }));
      }

      const results = await Promise.all(promises);
      const measurements = results.map(r => r.processingTime);
      const metrics = analyzePerformance('TREC Form Lookup (Concurrent)', 50, measurements);

      console.log(`\n📊 TREC Form Lookup Concurrent Performance:`);
      console.log(`   Concurrent Requests: ${concurrentRequests}`);
      console.log(`   P95: ${metrics.p95}ms`);
      console.log(`   Target Met: ${metrics.targetMet ? '✅' : '❌'}`);

      expect(metrics.targetMet).toBe(true);
    });
  });

  describe('Compliance Checker Tool Performance', () => {
    test('should meet 100ms target under various scenarios', async () => {
      const scenarios = [
        { scenario: 'residential home sale in Texas', propertyType: 'residential' },
        { scenario: 'commercial property lease', propertyType: 'commercial' },
        { scenario: 'property management compliance', agentRole: 'property_manager' },
        { scenario: 'fair housing requirements', jurisdiction: 'federal' },
        { scenario: 'TREC regulatory compliance', jurisdiction: 'texas' },
        { scenario: 'interstate commercial transaction', jurisdiction: 'both' },
        { scenario: 'seller financing compliance', propertyType: 'residential' },
        { scenario: 'lead paint disclosure requirements', propertyType: 'residential' },
        { scenario: 'commercial lease with federal oversight', propertyType: 'commercial' },
        { scenario: 'multi-family property management', agentRole: 'property_manager' }
      ];

      const measurements: number[] = [];

      for (const scenario of scenarios) {
        for (let i = 0; i < 3; i++) {
          const result = await complianceTool.checkCompliance(scenario);
          measurements.push(result.processingTime);
        }
      }

      const metrics = analyzePerformance('Compliance Checker', 100, measurements);

      console.log(`\n📊 Compliance Checker Performance Metrics:`);
      console.log(`   Target: ${metrics.target}ms`);
      console.log(`   Average: ${metrics.average.toFixed(2)}ms`);
      console.log(`   P95: ${metrics.p95}ms`);
      console.log(`   P99: ${metrics.p99}ms`);
      console.log(`   Max: ${metrics.max}ms`);
      console.log(`   Target Met: ${metrics.targetMet ? '✅' : '❌'}`);

      expect(metrics.targetMet).toBe(true);
      expect(metrics.p95).toBeLessThanOrEqual(100);
      expect(metrics.average).toBeLessThan(50);
    });
  });

  describe('Legal Requirement Tool Performance', () => {
    test('should meet 75ms target under various legal queries', async () => {
      const queries = [
        { query: 'fair housing discrimination requirements', category: 'fair_housing' },
        { query: 'seller financing Dodd-Frank compliance', category: 'seller_financing' },
        { query: 'landlord tenant law requirements', category: 'property_management' },
        { query: 'real estate agent licensing requirements' },
        { query: 'property disclosure obligations', jurisdiction: 'texas' },
        { query: 'federal fair housing compliance', jurisdiction: 'federal' },
        { query: 'Texas TREC regulatory requirements', jurisdiction: 'texas' },
        { query: 'commercial property legal obligations' },
        { query: 'residential sale legal requirements' },
        { query: 'property management legal compliance' }
      ];

      const measurements: number[] = [];

      for (const query of queries) {
        for (let i = 0; i < 3; i++) {
          const result = await legalTool.lookupRequirements(query);
          measurements.push(result.processingTime);
        }
      }

      const metrics = analyzePerformance('Legal Requirements', 75, measurements);

      console.log(`\n📊 Legal Requirements Performance Metrics:`);
      console.log(`   Target: ${metrics.target}ms`);
      console.log(`   Average: ${metrics.average.toFixed(2)}ms`);
      console.log(`   P95: ${metrics.p95}ms`);
      console.log(`   P99: ${metrics.p99}ms`);
      console.log(`   Max: ${metrics.max}ms`);
      console.log(`   Target Met: ${metrics.targetMet ? '✅' : '❌'}`);

      expect(metrics.targetMet).toBe(true);
      expect(metrics.p95).toBeLessThanOrEqual(75);
      expect(metrics.average).toBeLessThan(40);
    });
  });

  describe('Property Disclosure Tool Performance', () => {
    test('should meet 100ms target under various property types', async () => {
      const properties = [
        { propertyAge: 1975, propertyType: 'residential' },
        { propertyAge: 2020, propertyType: 'residential', propertyLocation: 'Texas' },
        { propertyType: 'commercial', propertyLocation: 'Texas' },
        { propertyAge: 1985, propertyFeatures: ['pool'] },
        { propertyType: 'residential', propertyFeatures: ['well', 'septic'] },
        { propertyAge: 1970, propertyType: 'residential', propertyFeatures: ['pool', 'well'] },
        { propertyType: 'commercial', propertyFeatures: ['parking', 'elevator'] },
        { propertyAge: 1960, propertyType: 'residential', propertyLocation: 'Texas' },
        { propertyAge: 2010, propertyType: 'residential', propertyFeatures: ['pool'] },
        { propertyType: 'commercial', propertyLocation: 'Texas', propertyFeatures: ['parking'] }
      ];

      const measurements: number[] = [];

      for (const property of properties) {
        for (let i = 0; i < 3; i++) {
          const result = await disclosureTool.analyzeDisclosures(property);
          measurements.push(result.processingTime);
        }
      }

      const metrics = analyzePerformance('Property Disclosure', 100, measurements);

      console.log(`\n📊 Property Disclosure Performance Metrics:`);
      console.log(`   Target: ${metrics.target}ms`);
      console.log(`   Average: ${metrics.average.toFixed(2)}ms`);
      console.log(`   P95: ${metrics.p95}ms`);
      console.log(`   P99: ${metrics.p99}ms`);
      console.log(`   Max: ${metrics.max}ms`);
      console.log(`   Target Met: ${metrics.targetMet ? '✅' : '❌'}`);

      expect(metrics.targetMet).toBe(true);
      expect(metrics.p95).toBeLessThanOrEqual(100);
      expect(metrics.average).toBeLessThan(50);
    });
  });

  describe('Overall System Performance', () => {
    test('should meet all performance targets in realistic workflow', async () => {
      // Simulate a complete real estate transaction workflow
      const workflows = [
        {
          name: 'Residential Sale Workflow',
          steps: [
            () => trecFormTool.lookup({ query: 'residential contract' }),
            () => complianceTool.checkCompliance({ scenario: 'residential sale', propertyType: 'residential' }),
            () => legalTool.lookupRequirements({ query: 'residential disclosure requirements' }),
            () => disclosureTool.analyzeDisclosures({ propertyAge: 1975, propertyType: 'residential' })
          ]
        },
        {
          name: 'Commercial Lease Workflow',
          steps: [
            () => trecFormTool.lookup({ query: 'commercial lease' }),
            () => complianceTool.checkCompliance({ scenario: 'commercial lease', propertyType: 'commercial' }),
            () => legalTool.lookupRequirements({ query: 'commercial property requirements' }),
            () => disclosureTool.analyzeDisclosures({ propertyType: 'commercial' })
          ]
        }
      ];

      for (const workflow of workflows) {
        console.log(`\n🔄 Testing ${workflow.name}:`);
        
        const workflowStart = Date.now();
        const results = await Promise.all(workflow.steps.map(step => step()));
        const workflowTime = Date.now() - workflowStart;

        console.log(`   Total workflow time: ${workflowTime}ms`);
        console.log(`   Individual step times: ${results.map(r => r.processingTime).join('ms, ')}ms`);

        // Each step should meet its individual target
        expect(results[0].processingTime).toBeLessThanOrEqual(50);  // TREC Form
        expect(results[1].processingTime).toBeLessThanOrEqual(100); // Compliance
        expect(results[2].processingTime).toBeLessThanOrEqual(75);  // Legal
        expect(results[3].processingTime).toBeLessThanOrEqual(100); // Disclosure

        // Total workflow should be reasonable
        expect(workflowTime).toBeLessThan(500); // Allow for some overhead
      }
    });

    test('should maintain performance under sustained load', async () => {
      const sustainedLoadDuration = 5000; // 5 seconds
      const requestInterval = 100; // Request every 100ms
      const measurements: number[] = [];

      const startTime = Date.now();
      
      while (Date.now() - startTime < sustainedLoadDuration) {
        const result = await trecFormTool.lookup({ query: 'test query' });
        measurements.push(result.processingTime);
        
        // Wait for next interval
        await new Promise(resolve => setTimeout(resolve, requestInterval));
      }

      const metrics = analyzePerformance('Sustained Load', 50, measurements);

      console.log(`\n📊 Sustained Load Performance (${sustainedLoadDuration}ms):`);
      console.log(`   Requests: ${measurements.length}`);
      console.log(`   Average: ${metrics.average.toFixed(2)}ms`);
      console.log(`   P95: ${metrics.p95}ms`);
      console.log(`   Performance degradation: ${metrics.p95 > 50 ? 'YES' : 'NO'}`);

      // Performance should not degrade significantly under sustained load
      expect(metrics.p95).toBeLessThan(100); // Allow some degradation but not excessive
    });

    test('should provide comprehensive performance summary', async () => {
      // Run a sample of each tool type
      const sampleResults = await Promise.all([
        trecFormTool.lookup({ query: 'sample form' }),
        complianceTool.checkCompliance({ scenario: 'sample scenario' }),
        legalTool.lookupRequirements({ query: 'sample legal query' }),
        disclosureTool.analyzeDisclosures({ propertyAge: 1980 })
      ]);

      const performanceSummary = {
        trecForm: { time: sampleResults[0].processingTime, target: 50 },
        compliance: { time: sampleResults[1].processingTime, target: 100 },
        legal: { time: sampleResults[2].processingTime, target: 75 },
        disclosure: { time: sampleResults[3].processingTime, target: 100 }
      };

      console.log(`\n📈 Performance Summary:`);
      Object.entries(performanceSummary).forEach(([tool, metrics]) => {
        const targetMet = metrics.time <= metrics.target;
        console.log(`   ${tool}: ${metrics.time}ms (target: ${metrics.target}ms) ${targetMet ? '✅' : '❌'}`);
      });

      const totalTime = Object.values(performanceSummary).reduce((sum, m) => sum + m.time, 0);
      const totalTarget = Object.values(performanceSummary).reduce((sum, m) => sum + m.target, 0);
      
      console.log(`   Total: ${totalTime}ms (target: ${totalTarget}ms) ${totalTime <= totalTarget ? '✅' : '❌'}`);

      // All tools should meet their individual targets
      Object.values(performanceSummary).forEach(metrics => {
        expect(metrics.time).toBeLessThanOrEqual(metrics.target);
      });
    });
  });
});