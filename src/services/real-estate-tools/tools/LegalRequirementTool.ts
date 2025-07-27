import { 
  LegalRequirementInput, 
  LegalRequirementOutput, 
  LegalRequirementResult,
  LegalQuery,
  QueryError,
  PerformanceError
} from '../types';
import { LegalQueryProcessor } from '../query-processing/LegalQueryProcessor';
import { LegalRequirementsDatabase } from '../database/operations/LegalRequirementsDatabase';
import { 
  realEstateToolsErrorHandler, 
  RealEstateToolsErrorHandler,
  RealEstateToolErrorType 
} from '../error-handling/RealEstateToolsErrorHandler';
import { gracefulDegradationService } from '../error-handling/GracefulDegradationService';
import { circuitBreakerService } from '../error-handling/CircuitBreakerService';

/**
 * Legal Requirement Tool
 * 
 * Provides lightning-fast legal requirement lookup with sub-75ms response times.
 * Features:
 * - Legal obligation lookup and penalty information
 * - Compliance step generation
 * - Category-based filtering
 * - Jurisdiction-specific requirements
 */
export class LegalRequirementTool {
  private queryProcessor: LegalQueryProcessor;
  private legalDatabase: LegalRequirementsDatabase;
  private performanceTarget = 75; // 75ms target response time

  constructor(
    queryProcessor: LegalQueryProcessor,
    legalDatabase: LegalRequirementsDatabase
  ) {
    this.queryProcessor = queryProcessor;
    this.legalDatabase = legalDatabase;
  }

  /**
   * Main legal requirement lookup method
   */
  async lookupRequirements(input: LegalRequirementInput): Promise<LegalRequirementOutput> {
    const startTime = Date.now();
    
    return circuitBreakerService.executeWithCircuitBreaker(
      'LegalRequirementTool',
      async () => {
        try {
          // Validate input
          if (!input.query || input.query.trim().length === 0) {
            throw RealEstateToolsErrorHandler.createQueryError(
              'Query cannot be empty',
              'LegalRequirementTool',
              ['Describe the legal requirement you need', 'Specify a category (e.g., fair housing)', 'Include jurisdiction if relevant']
            );
          }

          // Process the query to understand the legal context
          const processedQuery = this.queryProcessor.processLegalQuery(input.query);
          
          // Get applicable legal requirements with error handling
          let legalRequirements: any[] = [];
          try {
            legalRequirements = await this.getApplicableRequirements(processedQuery);
          } catch (requirementsError) {
            // If requirements lookup fails, try graceful degradation
            if (gracefulDegradationService.shouldDegrade(false, 1)) {
              const fallbackResult = await gracefulDegradationService.provideFallbackLegalRequirement(input.query);
              return fallbackResult;
            }
            throw requirementsError;
          }
          
          // Convert to result format with enhanced information
          const requirements = this.buildLegalRequirementResults(legalRequirements, processedQuery);

          const processingTime = Date.now() - startTime;

          // Check performance target
          if (processingTime > this.performanceTarget) {
            const perfError = RealEstateToolsErrorHandler.createPerformanceError(
              processingTime,
              this.performanceTarget,
              'LegalRequirementTool'
            );
            console.warn(perfError.message);
          }

          // If no requirements found, provide helpful guidance
          if (requirements.length === 0) {
            throw RealEstateToolsErrorHandler.createNoResultsError(input.query, 'LegalRequirementTool');
          }

          return {
            success: true,
            requirements,
            processingTime
          };

        } catch (error) {
          const processingTime = Date.now() - startTime;
          
          // Use error handler for comprehensive error handling
          return await realEstateToolsErrorHandler.handleError(
            error instanceof Error ? error : new Error(String(error)),
            'LegalRequirementTool',
            input,
            processingTime
          );
        }
      },
      {
        failureThreshold: 3,
        recoveryTimeout: 18000, // 18 seconds for legal requirements
        successThreshold: 2
      }
    );
  }

  /**
   * Get applicable legal requirements based on the processed query
   */
  private async getApplicableRequirements(query: LegalQuery): Promise<any[]> {
    const requirements: any[] = [];

    // Search by category if specified
    if (query.category.length > 0) {
      for (const category of query.category) {
        const categoryRequirements = await this.legalDatabase.findByCategory(category);
        requirements.push(...categoryRequirements);
      }
    }

    // Search by jurisdiction if specified
    if (query.jurisdiction.length > 0) {
      for (const jurisdiction of query.jurisdiction) {
        const jurisdictionRequirements = await this.legalDatabase.findByJurisdiction(jurisdiction as any);
        requirements.push(...jurisdictionRequirements);
      }
    }

    // If no category or jurisdiction specified, search by keywords
    if (query.category.length === 0 && query.jurisdiction.length === 0 && query.keywords.length > 0) {
      const keywordRequirements = await this.legalDatabase.findByKeywords(query.keywords);
      requirements.push(...keywordRequirements);
    }

    // If still no results, do a comprehensive search
    if (requirements.length === 0) {
      const comprehensiveResults = await this.legalDatabase.comprehensiveSearch(query);
      requirements.push(...comprehensiveResults);
    }

    // Remove duplicates and sort by relevance
    const uniqueRequirements = this.removeDuplicateRequirements(requirements);
    return this.sortRequirementsByRelevance(uniqueRequirements, query);
  }

  /**
   * Build legal requirement results with enhanced information
   */
  private buildLegalRequirementResults(
    requirements: any[], 
    query: LegalQuery
  ): LegalRequirementResult[] {
    const results: LegalRequirementResult[] = [];

    for (const requirement of requirements) {
      const result: LegalRequirementResult = {
        requirementId: requirement.requirementId,
        category: requirement.category,
        obligation: requirement.obligation,
        jurisdiction: requirement.jurisdiction,
        penalties: requirement.penalties || [],
        complianceSteps: this.enhanceComplianceSteps(requirement.complianceSteps || [], query),
        source: requirement.source
      };

      results.push(result);
    }

    return results;
  }

  /**
   * Enhance compliance steps with context-specific guidance
   */
  private enhanceComplianceSteps(steps: string[], query: LegalQuery): string[] {
    const enhancedSteps = [...steps];

    // Add context-specific steps based on query
    if (query.category.includes('fair_housing')) {
      enhancedSteps.push('Document all interactions to demonstrate compliance with fair housing laws');
      enhancedSteps.push('Ensure all marketing materials comply with fair housing advertising requirements');
    }

    if (query.category.includes('seller_financing')) {
      enhancedSteps.push('Verify borrower\'s ability to repay as required by Dodd-Frank regulations');
      enhancedSteps.push('Ensure proper documentation of all financing terms and conditions');
    }

    if (query.category.includes('property_management')) {
      enhancedSteps.push('Maintain detailed records of all tenant interactions and property conditions');
      enhancedSteps.push('Ensure compliance with local landlord-tenant laws and regulations');
    }

    if (query.jurisdiction.includes('texas')) {
      enhancedSteps.push('Review Texas-specific requirements and ensure TREC compliance');
      enhancedSteps.push('Consider consulting with Texas-licensed legal counsel for complex matters');
    }

    if (query.jurisdiction.includes('federal')) {
      enhancedSteps.push('Ensure compliance with all applicable federal regulations and guidelines');
      enhancedSteps.push('Stay updated on federal regulatory changes that may affect requirements');
    }

    // Add general best practices
    enhancedSteps.push('Maintain comprehensive documentation for audit and compliance purposes');
    enhancedSteps.push('Regularly review and update compliance procedures');

    return enhancedSteps;
  }

  /**
   * Sort requirements by relevance to the query
   */
  private sortRequirementsByRelevance(requirements: any[], query: LegalQuery): any[] {
    return requirements.sort((a, b) => {
      const scoreA = this.calculateRelevanceScore(a, query);
      const scoreB = this.calculateRelevanceScore(b, query);
      return scoreB - scoreA; // Higher scores first
    });
  }

  /**
   * Calculate relevance score for a requirement based on query
   */
  private calculateRelevanceScore(requirement: any, query: LegalQuery): number {
    let score = 0;

    // Category match gets highest score
    if (query.category.includes(requirement.category)) {
      score += 100;
    }

    // Jurisdiction match gets high score
    if (query.jurisdiction.includes(requirement.jurisdiction)) {
      score += 75;
    }

    // Keyword matches in obligation text
    const obligationText = requirement.obligation.toLowerCase();
    query.keywords.forEach(keyword => {
      if (obligationText.includes(keyword.toLowerCase())) {
        score += 25;
      }
    });

    // Keyword matches in compliance steps
    requirement.complianceSteps?.forEach((step: string) => {
      query.keywords.forEach(keyword => {
        if (step.toLowerCase().includes(keyword.toLowerCase())) {
          score += 10;
        }
      });
    });

    // Penalty presence indicates importance
    if (requirement.penalties && requirement.penalties.length > 0) {
      score += 50;
    }

    // Recent updates get slight boost
    if (requirement.lastUpdated) {
      const lastUpdate = new Date(requirement.lastUpdated);
      const sixMonthsAgo = new Date();
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
      
      if (lastUpdate > sixMonthsAgo) {
        score += 15;
      }
    }

    return score;
  }

  /**
   * Remove duplicate requirements based on requirement ID
   */
  private removeDuplicateRequirements(requirements: any[]): any[] {
    const seen = new Set<string>();
    return requirements.filter(requirement => {
      if (seen.has(requirement.requirementId)) {
        return false;
      }
      seen.add(requirement.requirementId);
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
  ): LegalRequirementOutput {
    return {
      success: false,
      requirements: [],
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
      const testResult = await this.lookupRequirements({
        query: 'test legal requirement',
        category: 'general'
      });
      return testResult.processingTime < this.performanceTarget * 2; // Allow 2x target for health check
    } catch (error) {
      return false;
    }
  }

  /**
   * Get legal requirement statistics
   */
  async getLegalStats(): Promise<{
    totalRequirements: number;
    requirementsByCategory: Record<string, number>;
    requirementsByJurisdiction: Record<string, number>;
    requirementsWithPenalties: number;
    recentlyUpdated: number;
  }> {
    try {
      const stats = await this.legalDatabase.getLegalStats();
      return stats;
    } catch (error) {
      console.error('Error getting legal stats:', error);
      return {
        totalRequirements: 0,
        requirementsByCategory: {},
        requirementsByJurisdiction: {},
        requirementsWithPenalties: 0,
        recentlyUpdated: 0
      };
    }
  }

  /**
   * Find requirements by specific scenario
   */
  async findRequirementsByScenario(scenario: string): Promise<LegalRequirementResult[]> {
    const startTime = Date.now();
    
    try {
      const processedQuery = this.queryProcessor.processLegalQuery(scenario);
      const requirements = await this.getApplicableRequirements(processedQuery);
      const results = this.buildLegalRequirementResults(requirements, processedQuery);
      
      const processingTime = Date.now() - startTime;
      
      if (processingTime > this.performanceTarget) {
        console.warn(`LegalRequirementTool.findRequirementsByScenario exceeded target latency: ${processingTime}ms`);
      }
      
      return results;
    } catch (error) {
      console.error('Error finding requirements by scenario:', error);
      return [];
    }
  }

  /**
   * Get critical legal requirements (those with penalties)
   */
  async getCriticalRequirements(): Promise<LegalRequirementResult[]> {
    const startTime = Date.now();
    
    try {
      const criticalRequirements = await this.legalDatabase.findWithPenalties();
      const dummyQuery: LegalQuery = {
        originalQuery: 'critical requirements',
        category: [],
        jurisdiction: [],
        keywords: ['critical', 'penalty']
      };
      
      const results = this.buildLegalRequirementResults(criticalRequirements, dummyQuery);
      
      const processingTime = Date.now() - startTime;
      
      if (processingTime > this.performanceTarget) {
        console.warn(`LegalRequirementTool.getCriticalRequirements exceeded target latency: ${processingTime}ms`);
      }
      
      return results;
    } catch (error) {
      console.error('Error getting critical requirements:', error);
      return [];
    }
  }
}