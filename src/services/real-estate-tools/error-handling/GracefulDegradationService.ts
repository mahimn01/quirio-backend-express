/**
 * @file GracefulDegradationService.ts
 * Provides graceful degradation capabilities for missing data scenarios
 * Ensures tools continue to function with reduced capability rather than failing completely
 */

import logger from '../../../lib/logger';
import {
  FormIndex,
  ComplianceRule,
  LegalRequirement,
  DisclosureRule,
  TrecFormLookupOutput,
  ComplianceCheckerOutput,
  LegalRequirementOutput,
  PropertyDisclosureOutput
} from '../types';

/**
 * Fallback data structures for when primary data is unavailable
 */
export interface FallbackData {
  commonForms: Partial<FormIndex>[];
  basicComplianceRules: Partial<ComplianceRule>[];
  essentialLegalRequirements: Partial<LegalRequirement>[];
  standardDisclosures: Partial<DisclosureRule>[];
}

/**
 * Service that provides graceful degradation when data is missing or corrupted
 */
export class GracefulDegradationService {
  private fallbackData: FallbackData;
  private degradationMetrics: Map<string, number>;

  constructor() {
    this.degradationMetrics = new Map();
    this.fallbackData = this.initializeFallbackData();
  }

  /**
   * Initialize fallback data with essential real estate information
   */
  private initializeFallbackData(): FallbackData {
    return {
      commonForms: [
        {
          formNumber: 'TXR 1401',
          title: 'Residential Real Estate Listing Agreement Exclusive Right to Sell',
          purpose: 'Exclusive listing agreement for residential properties',
          usedFor: ['residential', 'listing', 'exclusive'],
          keywords: ['listing', 'exclusive', 'residential', 'sell'],
          fullContent: 'Standard residential listing agreement form (fallback data)',
          relatedForms: ['TXR 1402', 'TXR 1403']
        },
        {
          formNumber: 'TXR 1501',
          title: 'One to Four Family Residential Contract (Resale)',
          purpose: 'Standard purchase contract for residential resale properties',
          usedFor: ['residential', 'purchase', 'contract', 'resale'],
          keywords: ['contract', 'purchase', 'residential', 'resale'],
          fullContent: 'Standard residential purchase contract (fallback data)',
          relatedForms: ['TXR 1502', 'TXR 1503']
        },
        {
          formNumber: 'TREC 20-18',
          title: 'Seller\'s Disclosure of Property Condition',
          purpose: 'Required disclosure of property condition by seller',
          usedFor: ['disclosure', 'seller', 'property condition'],
          keywords: ['disclosure', 'seller', 'property', 'condition'],
          fullContent: 'Standard seller disclosure form (fallback data)',
          relatedForms: ['TREC 20-19', 'TREC 20-20']
        }
      ],
      basicComplianceRules: [
        {
          ruleId: 'fair-housing-basic',
          regulation: 'Fair Housing Act',
          scenario: 'all transactions',
          requirements: [
            'Cannot discriminate based on protected classes',
            'Must provide equal housing opportunities',
            'Cannot use discriminatory advertising'
          ],
          deadlines: [
            {
              requirement: 'Fair housing compliance',
              timeframe: 'ongoing',
              consequences: 'Legal penalties and fines'
            }
          ],
          penalties: ['Fines up to $100,000', 'Legal action'],
          source: 'Federal Fair Housing Act (fallback data)',
          jurisdiction: 'federal',
          priority: 1
        },
        {
          ruleId: 'lead-paint-basic',
          regulation: 'EPA Lead Paint Rules',
          scenario: 'pre-1978 properties',
          requirements: [
            'Must provide lead paint disclosure',
            'Must provide EPA pamphlet',
            'Must allow 10-day inspection period'
          ],
          deadlines: [
            {
              requirement: 'Lead paint disclosure',
              timeframe: 'before contract signing',
              consequences: 'Contract voidable, penalties'
            }
          ],
          penalties: ['Fines up to $16,000 per violation'],
          source: 'EPA Lead Paint Disclosure Rules (fallback data)',
          jurisdiction: 'federal',
          priority: 1
        }
      ],
      essentialLegalRequirements: [
        {
          requirementId: 'license-requirement',
          category: 'licensing',
          obligation: 'Must hold valid real estate license to practice',
          applicableScenarios: ['all real estate activities'],
          jurisdiction: 'texas',
          penalties: ['License suspension', 'Fines', 'Criminal charges'],
          complianceSteps: [
            'Obtain real estate license',
            'Complete continuing education',
            'Renew license timely'
          ],
          source: 'Texas Real Estate License Act (fallback data)'
        },
        {
          requirementId: 'disclosure-requirement',
          category: 'disclosure',
          obligation: 'Must disclose all material facts about property',
          applicableScenarios: ['property sales', 'property listings'],
          jurisdiction: 'texas',
          penalties: ['License discipline', 'Civil liability'],
          complianceSteps: [
            'Identify material facts',
            'Provide written disclosure',
            'Update disclosures as needed'
          ],
          source: 'Texas Property Code (fallback data)'
        }
      ],
      standardDisclosures: [
        {
          ruleId: 'lead-paint-disclosure',
          propertyCharacteristic: {
            age: { max: 1978 }
          },
          requiredDisclosures: [
            {
              formNumber: 'EPA Form',
              formTitle: 'Lead-Based Paint Disclosure',
              deadline: 'Before contract signing',
              consequences: 'Contract voidable, penalties up to $16,000'
            }
          ],
          source: 'EPA Lead Paint Rules (fallback data)',
          jurisdiction: 'federal'
        },
        {
          ruleId: 'seller-disclosure',
          propertyCharacteristic: {
            type: ['residential']
          },
          requiredDisclosures: [
            {
              formNumber: 'TREC 20-18',
              formTitle: 'Seller\'s Disclosure of Property Condition',
              deadline: 'Before contract signing',
              consequences: 'Potential liability for non-disclosure'
            }
          ],
          source: 'Texas Property Code (fallback data)',
          jurisdiction: 'texas'
        }
      ]
    };
  }

  /**
   * Provide fallback form lookup when primary data is unavailable
   */
  async provideFallbackFormLookup(query: string): Promise<TrecFormLookupOutput> {
    logger.warn('[DEGRADATION] Using fallback form lookup data');
    this.incrementDegradationMetric('form-lookup-fallback');

    const queryLower = query.toLowerCase();
    const normalized = queryLower.replace(/\b(trec|txr|doc)\s*-?\b/g, '').trim();
    const tokens = Array.from(new Set(normalized.split(/[^a-z0-9]+/).filter(Boolean)));
    const matchingForms = this.fallbackData.commonForms.filter(form => {
      const formNum = (form.formNumber || '').toLowerCase();
      const title = (form.title || '').toLowerCase();
      const keywords = (form.keywords || []).map(k => (k || '').toLowerCase());
      // Match any token in form number, title, or keywords
      return tokens.some(tok => formNum.includes(tok) || title.includes(tok) || keywords.some(k => k.includes(tok)));
    });

    const formsMapped = matchingForms.map(form => ({
        formNumber: form.formNumber || 'Unknown',
        title: form.title || 'Unknown Form',
        purpose: form.purpose || 'Purpose not available in fallback data',
        content: form.fullContent || 'Content not available in fallback data',
        usageInstructions: this.generateFallbackUsageInstructions(form),
        relatedForms: form.relatedForms || []
      }));

    if (formsMapped.length === 0) {
      return {
        success: false,
        forms: [],
        processingTime: 5,
        source: 'GracefulDegradationService',
        error: 'No fallback forms matched your query',
        errorType: 'NO_RESULTS',
        suggestions: [
          'Try broader search terms',
          'Remove prefixes like TREC/TXR/DOC',
          'Use webSearch to find the official document'
        ],
      };
    }

    return {
      success: true,
      forms: formsMapped,
      processingTime: 5, // Fast fallback response
      source: 'GracefulDegradationService',
      error: 'Using fallback data due to primary data unavailability'
    };
  }

  /**
   * Provide fallback compliance checking when primary data is unavailable
   */
  async provideFallbackComplianceCheck(scenario: string): Promise<ComplianceCheckerOutput> {
    logger.warn('[DEGRADATION] Using fallback compliance check data');
    this.incrementDegradationMetric('compliance-check-fallback');

    const scenarioLower = scenario.toLowerCase();
    const applicableRules = this.fallbackData.basicComplianceRules.filter(rule => {
      if (!rule.scenario) return false;
      return rule.scenario === 'all transactions' || 
             scenarioLower.includes(rule.scenario);
    });

    const requirements = applicableRules.flatMap(rule => 
      (rule.requirements || []).map(req => ({
        regulation: rule.regulation || 'Unknown Regulation',
        requirement: req,
        priority: 'critical' as const,
        source: rule.source || 'Fallback data'
      }))
    );

    const deadlines = applicableRules.flatMap(rule => 
      (rule.deadlines || []).map(deadline => ({
        requirement: deadline.requirement,
        timeframe: deadline.timeframe,
        consequences: deadline.consequences,
        priority: 'critical' as const
      }))
    );

    return {
      success: true,
      requirements,
      deadlines,
      recommendations: [
        'Using basic compliance rules due to data unavailability',
        'Consult with legal counsel for complete compliance requirements',
        'Verify current regulations as fallback data may not be current'
      ],
      processingTime: 5,
      error: 'Using fallback data due to primary data unavailability'
    };
  }

  /**
   * Provide fallback legal requirement lookup when primary data is unavailable
   */
  async provideFallbackLegalRequirement(query: string): Promise<LegalRequirementOutput> {
    logger.warn('[DEGRADATION] Using fallback legal requirement data');
    this.incrementDegradationMetric('legal-requirement-fallback');

    const queryLower = query.toLowerCase();
    const matchingRequirements = this.fallbackData.essentialLegalRequirements.filter(req => {
      if (!req.category || !req.obligation) return false;
      
      return req.category.toLowerCase().includes(queryLower) ||
             req.obligation.toLowerCase().includes(queryLower) ||
             (req.applicableScenarios || []).some(scenario => 
               scenario.toLowerCase().includes(queryLower)
             );
    });

    return {
      success: true,
      requirements: matchingRequirements.map(req => ({
        requirementId: req.requirementId || 'unknown',
        category: req.category || 'general',
        obligation: req.obligation || 'Obligation not available in fallback data',
        jurisdiction: req.jurisdiction || 'unknown',
        penalties: req.penalties || ['Penalties not available in fallback data'],
        complianceSteps: req.complianceSteps || ['Steps not available in fallback data'],
        source: req.source || 'Fallback data'
      })),
      processingTime: 5,
      error: 'Using fallback data due to primary data unavailability'
    };
  }

  /**
   * Provide fallback property disclosure lookup when primary data is unavailable
   */
  async provideFallbackPropertyDisclosure(
    propertyAge?: number,
    propertyType?: string
  ): Promise<PropertyDisclosureOutput> {
    logger.warn('[DEGRADATION] Using fallback property disclosure data');
    this.incrementDegradationMetric('property-disclosure-fallback');

    const applicableDisclosures = this.fallbackData.standardDisclosures.filter(rule => {
      if (!rule.propertyCharacteristic) return false;
      
      // Check age requirement
      if (propertyAge && rule.propertyCharacteristic.age) {
        const ageReq = rule.propertyCharacteristic.age;
        if (ageReq.max && propertyAge > ageReq.max) return false;
        if (ageReq.min && propertyAge < ageReq.min) return false;
      }
      
      // Check property type
      if (propertyType && rule.propertyCharacteristic.type) {
        return rule.propertyCharacteristic.type.includes(propertyType.toLowerCase());
      }
      
      return true;
    });

    const disclosures = applicableDisclosures.flatMap(rule => 
      rule.requiredDisclosures || []
    );

    return {
      success: true,
      disclosures: disclosures.map(disclosure => ({
        formNumber: disclosure.formNumber,
        formTitle: disclosure.formTitle,
        deadline: disclosure.deadline,
        consequences: disclosure.consequences,
        exemptions: disclosure.exemptions,
        source: 'Fallback data'
      })),
      processingTime: 5,
      error: 'Using fallback data due to primary data unavailability'
    };
  }

  /**
   * Check if degradation is needed based on data availability
   */
  shouldDegrade(dataAvailable: boolean, errorCount: number, maxErrors: number = 3): boolean {
    return !dataAvailable || errorCount >= maxErrors;
  }

  /**
   * Generate usage instructions for fallback forms
   */
  private generateFallbackUsageInstructions(form: Partial<FormIndex>): string {
    const instructions = [
      `Form: ${form.formNumber || 'Unknown'}`,
      `Purpose: ${form.purpose || 'Purpose not available'}`,
      'Note: This is fallback data - verify current form requirements',
      'Consult with legal counsel for complete form usage guidelines'
    ];

    if (form.usedFor && form.usedFor.length > 0) {
      instructions.push(`Used for: ${form.usedFor.join(', ')}`);
    }

    return instructions.join('\n');
  }

  /**
   * Increment degradation metrics for monitoring
   */
  private incrementDegradationMetric(metric: string): void {
    const current = this.degradationMetrics.get(metric) || 0;
    this.degradationMetrics.set(metric, current + 1);
  }

  /**
   * Get degradation metrics for monitoring
   */
  getDegradationMetrics(): Record<string, number> {
    return Object.fromEntries(this.degradationMetrics);
  }

  /**
   * Clear degradation metrics
   */
  clearDegradationMetrics(): void {
    this.degradationMetrics.clear();
  }

  /**
   * Check system health and recommend degradation if needed
   */
  async checkSystemHealth(): Promise<{
    healthy: boolean;
    recommendDegradation: boolean;
    issues: string[];
    recommendations: string[];
  }> {
    const issues: string[] = [];
    const recommendations: string[] = [];
    
    // Check degradation usage
    const totalDegradations = Array.from(this.degradationMetrics.values())
      .reduce((sum, count) => sum + count, 0);
    
    if (totalDegradations > 10) {
      issues.push(`High degradation usage: ${totalDegradations} fallback responses`);
      recommendations.push('Check primary data sources and system health');
    }

    // Check specific tool degradations
    const formDegradations = this.degradationMetrics.get('form-lookup-fallback') || 0;
    if (formDegradations > 5) {
      issues.push('Form lookup frequently using fallback data');
      recommendations.push('Rebuild form index database');
    }

    const complianceDegradations = this.degradationMetrics.get('compliance-check-fallback') || 0;
    if (complianceDegradations > 5) {
      issues.push('Compliance checker frequently using fallback data');
      recommendations.push('Update compliance rules database');
    }

    return {
      healthy: issues.length === 0,
      recommendDegradation: totalDegradations > 20,
      issues,
      recommendations
    };
  }

  /**
   * Update fallback data with new information
   */
  updateFallbackData(updates: Partial<FallbackData>): void {
    if (updates.commonForms) {
      this.fallbackData.commonForms = [...this.fallbackData.commonForms, ...updates.commonForms];
    }
    if (updates.basicComplianceRules) {
      this.fallbackData.basicComplianceRules = [...this.fallbackData.basicComplianceRules, ...updates.basicComplianceRules];
    }
    if (updates.essentialLegalRequirements) {
      this.fallbackData.essentialLegalRequirements = [...this.fallbackData.essentialLegalRequirements, ...updates.essentialLegalRequirements];
    }
    if (updates.standardDisclosures) {
      this.fallbackData.standardDisclosures = [...this.fallbackData.standardDisclosures, ...updates.standardDisclosures];
    }
    
    logger.info('[DEGRADATION] Fallback data updated');
  }

  /**
   * Reset fallback data to defaults
   */
  resetFallbackData(): void {
    this.fallbackData = this.initializeFallbackData();
    logger.info('[DEGRADATION] Fallback data reset to defaults');
  }
}

// Export singleton instance
export const gracefulDegradationService = new GracefulDegradationService();