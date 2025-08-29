import { 
  PropertyDisclosureInput, 
  PropertyDisclosureOutput, 
  PropertyDisclosureResult,
  DisclosureQuery,
  QueryError,
  PerformanceError
} from '../types';
import { DisclosureQueryProcessor } from '../query-processing/DisclosureQueryProcessor';
import { DisclosureMatrixDatabase } from '../database/operations/DisclosureMatrixDatabase';
import { 
  realEstateToolsErrorHandler, 
  RealEstateToolsErrorHandler,
  RealEstateToolErrorType 
} from '../error-handling/RealEstateToolsErrorHandler';
import { gracefulDegradationService } from '../error-handling/GracefulDegradationService';
import { circuitBreakerService } from '../error-handling/CircuitBreakerService';

/**
 * Property Disclosure Tool
 * 
 * Provides lightning-fast property disclosure analysis with sub-100ms response times.
 * Features:
 * - Property characteristic analysis and disclosure matching
 * - EPA lead paint disclosure integration
 * - Age-based disclosure requirements
 * - Location-specific disclosure rules
 */
export class PropertyDisclosureTool {
  private queryProcessor: DisclosureQueryProcessor;
  private disclosureDatabase: DisclosureMatrixDatabase;
  private performanceTarget = 100; // 100ms target response time

  constructor(
    queryProcessor: DisclosureQueryProcessor,
    disclosureDatabase: DisclosureMatrixDatabase
  ) {
    this.queryProcessor = queryProcessor;
    this.disclosureDatabase = disclosureDatabase;
  }

  /**
   * Main property disclosure analysis method
   */
  async analyzeDisclosures(input: PropertyDisclosureInput): Promise<PropertyDisclosureOutput> {
    const startTime = Date.now();
    
    return circuitBreakerService.executeWithCircuitBreaker(
      'PropertyDisclosureTool',
      async () => {
        try {
          // Validate input - at least one property characteristic must be provided
          if (!this.hasValidInput(input)) {
            throw RealEstateToolsErrorHandler.createQueryError(
              'At least one property characteristic must be provided (age, type, location, or features)',
              'PropertyDisclosureTool',
              ['Provide property age (e.g., built in 1975)', 'Specify property type (residential, commercial)', 'Include location if relevant', 'List special features if any']
            );
          }

          // Coerce and sanitize inputs
          const coercedFeatures: string[] = (() => {
            const f = (input as any).propertyFeatures;
            if (Array.isArray(f)) return f.filter(Boolean).map(String);
            if (typeof f === 'string' && f.trim().length > 0) return [f.trim()];
            return [];
          })();
          const derivedAge: number | undefined = (() => {
            if (typeof input.propertyAge === 'number' && input.propertyAge > 0) return input.propertyAge;
            if (typeof (input as any).propertyYearBuilt === 'number') {
              const y = (input as any).propertyYearBuilt;
              if (y > 1900 && y <= new Date().getFullYear()) return new Date().getFullYear() - y;
            }
            return undefined;
          })();

          // Process the input to create a disclosure query
          const disclosureQuery = this.queryProcessor.processDisclosureQuery(
            derivedAge,
            input.propertyType,
            input.propertyLocation,
            coercedFeatures
          );
          
          // Get applicable disclosure rules with error handling
          let disclosureRules: any[] = [];
          try {
            disclosureRules = await this.getApplicableDisclosures(disclosureQuery);
          } catch (disclosureError) {
            // If disclosure lookup fails, try graceful degradation
            if (gracefulDegradationService.shouldDegrade(false, 1)) {
              const fallbackResult = await gracefulDegradationService.provideFallbackPropertyDisclosure(
                input.propertyAge,
                input.propertyType
              );
              return fallbackResult;
            }
            throw disclosureError;
          }
          
          // Convert to result format with enhanced information
          const disclosures = this.buildDisclosureResults(disclosureRules, input);

          const processingTime = Date.now() - startTime;

          // Check performance target
          if (processingTime > this.performanceTarget) {
            const perfError = RealEstateToolsErrorHandler.createPerformanceError(
              processingTime,
              this.performanceTarget,
              'PropertyDisclosureTool'
            );
            console.warn(perfError.message);
          }

          // If no disclosures found, provide helpful guidance
          if (disclosures.length === 0) {
            throw RealEstateToolsErrorHandler.createNoResultsError(
              `Property characteristics: age=${input.propertyAge}, type=${input.propertyType}`,
              'PropertyDisclosureTool'
            );
          }

          return {
            success: true,
            disclosures,
            processingTime
          };

        } catch (error) {
          const processingTime = Date.now() - startTime;
          
          // Use error handler for comprehensive error handling
          return await realEstateToolsErrorHandler.handleError(
            error instanceof Error ? error : new Error(String(error)),
            'PropertyDisclosureTool',
            input,
            processingTime
          );
        }
      },
      {
        failureThreshold: 4,
        recoveryTimeout: 25000, // 25 seconds for property disclosure
        successThreshold: 2
      }
    );
  }

  /**
   * Validate that input has at least one property characteristic
   */
  private hasValidInput(input: PropertyDisclosureInput): boolean {
    return !!(
      input.propertyAge !== undefined ||
      input.propertyType ||
      input.propertyLocation ||
      (input.propertyFeatures && input.propertyFeatures.length > 0)
    );
  }

  /**
   * Get applicable disclosure rules based on property characteristics
   */
  private async getApplicableDisclosures(query: DisclosureQuery): Promise<any[]> {
    const disclosures: any[] = [];

    // Get disclosures by property age (especially important for lead paint)
    if (query.propertyAge !== undefined) {
      const ageDisclosures = await this.disclosureDatabase.findByPropertyAge(query.propertyAge);
      disclosures.push(...ageDisclosures);
    }

    // Get disclosures by property type
    if (query.propertyType.length > 0) {
      for (const type of query.propertyType) {
        const typeDisclosures = await this.disclosureDatabase.findByPropertyType(type);
        disclosures.push(...typeDisclosures);
      }
    }

    // Get disclosures by property location
    if (query.propertyLocation.length > 0) {
      for (const location of query.propertyLocation) {
        const locationDisclosures = await this.disclosureDatabase.findByLocation(location);
        disclosures.push(...locationDisclosures);
      }
    }

    // Get disclosures by property features
    if (query.propertyFeatures.length > 0) {
      for (const feature of query.propertyFeatures) {
        const featureDisclosures = await this.disclosureDatabase.findByPropertyFeature(feature);
        disclosures.push(...featureDisclosures);
      }
    }

    // Remove duplicates and sort by priority
    const uniqueDisclosures = this.removeDuplicateDisclosures(disclosures);
    return this.sortDisclosuresByPriority(uniqueDisclosures, query);
  }

  /**
   * Build disclosure results with enhanced information
   */
  private buildDisclosureResults(
    disclosureRules: any[], 
    input: PropertyDisclosureInput
  ): PropertyDisclosureResult[] {
    const results: PropertyDisclosureResult[] = [];

    for (const rule of disclosureRules) {
      for (const disclosure of rule.requiredDisclosures) {
        const result: PropertyDisclosureResult = {
          formNumber: disclosure.formNumber,
          formTitle: disclosure.formTitle,
          deadline: this.enhanceDeadline(disclosure.deadline, input),
          consequences: disclosure.consequences,
          exemptions: disclosure.exemptions,
          source: rule.source
        };

        results.push(result);
      }
    }

    // Sort by urgency and importance
    return this.sortResultsByUrgency(results);
  }

  /**
   * Enhance deadline information with context-specific details
   */
  private enhanceDeadline(deadline: string, input: PropertyDisclosureInput): string {
    let enhancedDeadline = deadline;

    // Add specific context for lead paint disclosures
    if (input.propertyAge && input.propertyAge < 1978) {
      if (deadline.toLowerCase().includes('lead') || deadline.toLowerCase().includes('paint')) {
        enhancedDeadline += ' (Required for all pre-1978 properties under EPA regulations)';
      }
    }

    // Add context for property type
    if (input.propertyType) {
      if (input.propertyType === 'commercial' && deadline.toLowerCase().includes('commercial')) {
        enhancedDeadline += ' (Commercial property specific requirement)';
      }
      if (input.propertyType === 'residential' && deadline.toLowerCase().includes('residential')) {
        enhancedDeadline += ' (Residential property specific requirement)';
      }
    }

    // Add location-specific context
    if (input.propertyLocation) {
      if (input.propertyLocation.toLowerCase().includes('texas') && deadline.toLowerCase().includes('texas')) {
        enhancedDeadline += ' (Texas state requirement)';
      }
    }

    return enhancedDeadline;
  }

  /**
   * Sort disclosure results by urgency and importance
   */
  private sortResultsByUrgency(results: PropertyDisclosureResult[]): PropertyDisclosureResult[] {
    return results.sort((a, b) => {
      // Lead paint disclosures get highest priority
      const aIsLeadPaint = a.formTitle.toLowerCase().includes('lead') || 
                          a.formTitle.toLowerCase().includes('paint');
      const bIsLeadPaint = b.formTitle.toLowerCase().includes('lead') || 
                          b.formTitle.toLowerCase().includes('paint');
      
      if (aIsLeadPaint && !bIsLeadPaint) return -1;
      if (!aIsLeadPaint && bIsLeadPaint) return 1;

      // Federal requirements get higher priority than state/local
      const aIsFederal = a.source.toLowerCase().includes('federal') || 
                        a.source.toLowerCase().includes('epa');
      const bIsFederal = b.source.toLowerCase().includes('federal') || 
                        b.source.toLowerCase().includes('epa');
      
      if (aIsFederal && !bIsFederal) return -1;
      if (!aIsFederal && bIsFederal) return 1;

      // Sort by deadline urgency
      const aUrgency = this.getDeadlineUrgency(a.deadline);
      const bUrgency = this.getDeadlineUrgency(b.deadline);
      
      if (aUrgency !== bUrgency) {
        return aUrgency - bUrgency; // Lower urgency score = more urgent
      }

      // Finally sort by form number for consistency
      return a.formNumber.localeCompare(b.formNumber);
    });
  }

  /**
   * Get urgency score for deadline (lower = more urgent)
   */
  private getDeadlineUrgency(deadline: string): number {
    const lower = deadline.toLowerCase();
    
    if (lower.includes('immediate') || lower.includes('before listing')) return 0;
    if (lower.includes('before showing') || lower.includes('before marketing')) return 1;
    if (lower.includes('before contract') || lower.includes('before offer')) return 2;
    if (lower.includes('during option') || lower.includes('option period')) return 3;
    if (lower.includes('before closing') || lower.includes('at closing')) return 4;
    if (lower.includes('after closing')) return 5;
    
    return 10; // Unknown deadlines go last
  }

  /**
   * Sort disclosure rules by priority
   */
  private sortDisclosuresByPriority(rules: any[], query: DisclosureQuery): any[] {
    return rules.sort((a, b) => {
      // EPA/Federal rules get highest priority
      const aIsFederal = a.jurisdiction.toLowerCase().includes('federal');
      const bIsFederal = b.jurisdiction.toLowerCase().includes('federal');
      
      if (aIsFederal && !bIsFederal) return -1;
      if (!aIsFederal && bIsFederal) return 1;

      // Age-based rules (lead paint) get high priority
      const aIsAgeBased = a.propertyCharacteristic.age !== undefined;
      const bIsAgeBased = b.propertyCharacteristic.age !== undefined;
      
      if (aIsAgeBased && !bIsAgeBased) return -1;
      if (!aIsAgeBased && bIsAgeBased) return 1;

      // Sort by rule ID for consistency
      return a.ruleId.localeCompare(b.ruleId);
    });
  }

  /**
   * Remove duplicate disclosure rules
   */
  private removeDuplicateDisclosures(disclosures: any[]): any[] {
    const seen = new Set<string>();
    return disclosures.filter(disclosure => {
      if (seen.has(disclosure.ruleId)) {
        return false;
      }
      seen.add(disclosure.ruleId);
      return true;
    });
  }

  /**
   * Create error response
   */
  private createErrorResponse(
    type: QueryError['type'],
    message: string,
    suggestions: string[],
    processingTime: number
  ): PropertyDisclosureOutput {
    return {
      success: false,
      disclosures: [],
      processingTime,
      error: message
    };
  }

  /**
   * Get performance metrics for monitoring
   */
  getPerformanceTarget(): number {
    return this.performanceTarget;
  }

  /**
   * Health check method
   */
  async healthCheck(): Promise<boolean> {
    try {
      const testResult = await this.analyzeDisclosures({
        propertyAge: 1980,
        propertyType: 'residential'
      });
      return testResult.processingTime < this.performanceTarget * 2; // Allow 2x target for health check
    } catch (error) {
      return false;
    }
  }

  /**
   * Get disclosure statistics
   */
  async getDisclosureStats(): Promise<{
    totalRules: number;
    rulesByJurisdiction: Record<string, number>;
    rulesByPropertyType: Record<string, number>;
    leadPaintRules: number;
    ageBasedRules: number;
  }> {
    try {
      const stats = await this.disclosureDatabase.getDisclosureStats();
      return stats;
    } catch (error) {
      console.error('Error getting disclosure stats:', error);
      return {
        totalRules: 0,
        rulesByJurisdiction: {},
        rulesByPropertyType: {},
        leadPaintRules: 0,
        ageBasedRules: 0
      };
    }
  }

  /**
   * Get lead paint disclosure requirements specifically
   */
  async getLeadPaintDisclosures(propertyAge: number): Promise<PropertyDisclosureResult[]> {
    const startTime = Date.now();
    
    try {
      if (propertyAge >= 1978) {
        return []; // No lead paint disclosure required for post-1978 properties
      }

      const leadPaintRules = await this.disclosureDatabase.findLeadPaintDisclosures();
      const dummyInput: PropertyDisclosureInput = { propertyAge };
      const results = this.buildDisclosureResults(leadPaintRules, dummyInput);
      
      const processingTime = Date.now() - startTime;
      
      if (processingTime > this.performanceTarget) {
        console.warn(`PropertyDisclosureTool.getLeadPaintDisclosures exceeded target latency: ${processingTime}ms`);
      }
      
      return results;
    } catch (error) {
      console.error('Error getting lead paint disclosures:', error);
      return [];
    }
  }

  /**
   * Get property type specific disclosures
   */
  async getPropertyTypeDisclosures(propertyType: string): Promise<PropertyDisclosureResult[]> {
    const startTime = Date.now();
    
    try {
      const typeRules = await this.disclosureDatabase.findByPropertyType(propertyType);
      const dummyInput: PropertyDisclosureInput = { propertyType };
      const results = this.buildDisclosureResults(typeRules, dummyInput);
      
      const processingTime = Date.now() - startTime;
      
      if (processingTime > this.performanceTarget) {
        console.warn(`PropertyDisclosureTool.getPropertyTypeDisclosures exceeded target latency: ${processingTime}ms`);
      }
      
      return results;
    } catch (error) {
      console.error('Error getting property type disclosures:', error);
      return [];
    }
  }

  /**
   * Get comprehensive disclosure checklist for a property
   */
  async getDisclosureChecklist(input: PropertyDisclosureInput): Promise<{
    required: PropertyDisclosureResult[];
    recommended: PropertyDisclosureResult[];
    conditional: PropertyDisclosureResult[];
    processingTime: number;
  }> {
    const startTime = Date.now();
    
    try {
      const allDisclosures = await this.analyzeDisclosures(input);
      
      if (!allDisclosures.success) {
        return {
          required: [],
          recommended: [],
          conditional: [],
          processingTime: allDisclosures.processingTime
        };
      }

      // Categorize disclosures
      const required: PropertyDisclosureResult[] = [];
      const recommended: PropertyDisclosureResult[] = [];
      const conditional: PropertyDisclosureResult[] = [];

      for (const disclosure of allDisclosures.disclosures) {
        if (this.isRequiredDisclosure(disclosure)) {
          required.push(disclosure);
        } else if (this.isConditionalDisclosure(disclosure)) {
          conditional.push(disclosure);
        } else {
          recommended.push(disclosure);
        }
      }

      const processingTime = Date.now() - startTime;
      
      return {
        required,
        recommended,
        conditional,
        processingTime
      };
    } catch (error) {
      console.error('Error getting disclosure checklist:', error);
      return {
        required: [],
        recommended: [],
        conditional: [],
        processingTime: Date.now() - startTime
      };
    }
  }

  /**
   * Check if a disclosure is required (mandatory)
   */
  private isRequiredDisclosure(disclosure: PropertyDisclosureResult): boolean {
    const title = disclosure.formTitle.toLowerCase();
    const consequences = disclosure.consequences.toLowerCase();
    
    // Lead paint disclosures are always required for pre-1978 properties
    if (title.includes('lead') || title.includes('paint')) {
      return true;
    }

    // Federal requirements are typically mandatory
    if (disclosure.source.toLowerCase().includes('federal') || 
        disclosure.source.toLowerCase().includes('epa')) {
      return true;
    }

    // Check consequences for mandatory language
    if (consequences.includes('required') || 
        consequences.includes('mandatory') || 
        consequences.includes('must')) {
      return true;
    }

    return false;
  }

  /**
   * Check if a disclosure is conditional
   */
  private isConditionalDisclosure(disclosure: PropertyDisclosureResult): boolean {
    const title = disclosure.formTitle.toLowerCase();
    const consequences = disclosure.consequences.toLowerCase();
    
    // Check for conditional language
    if (consequences.includes('if applicable') || 
        consequences.includes('when present') || 
        consequences.includes('if known') ||
        title.includes('conditional')) {
      return true;
    }

    // Check for exemptions (indicates conditional nature)
    if (disclosure.exemptions && disclosure.exemptions.length > 0) {
      return true;
    }

    return false;
  }
}