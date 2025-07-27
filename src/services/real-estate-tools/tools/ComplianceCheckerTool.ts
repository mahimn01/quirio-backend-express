import { 
  ComplianceCheckerInput, 
  ComplianceCheckerOutput, 
  ComplianceRequirement,
  ComplianceDeadline,
  ComplianceQuery,
  QueryError,
  PerformanceError
} from '../types';
import { ComplianceQueryProcessor } from '../query-processing/ComplianceQueryProcessor';
import { ComplianceRulesDatabase } from '../database/operations/ComplianceRulesDatabase';
import { 
  realEstateToolsErrorHandler, 
  RealEstateToolsErrorHandler,
  RealEstateToolErrorType 
} from '../error-handling/RealEstateToolsErrorHandler';
import { gracefulDegradationService } from '../error-handling/GracefulDegradationService';
import { circuitBreakerService } from '../error-handling/CircuitBreakerService';

/**
 * Compliance Checker Tool
 * 
 * Provides lightning-fast compliance checking with sub-100ms response times.
 * Features:
 * - Federal and Texas regulatory requirement checking
 * - Deadline calculation and priority ranking
 * - Transaction scenario analysis
 * - Multi-jurisdiction compliance verification
 */
export class ComplianceCheckerTool {
  private queryProcessor: ComplianceQueryProcessor;
  private complianceDatabase: ComplianceRulesDatabase;
  private performanceTarget = 100; // 100ms target response time

  constructor(
    queryProcessor: ComplianceQueryProcessor,
    complianceDatabase: ComplianceRulesDatabase
  ) {
    this.queryProcessor = queryProcessor;
    this.complianceDatabase = complianceDatabase;
  }

  /**
   * Main compliance checking method
   */
  async checkCompliance(input: ComplianceCheckerInput): Promise<ComplianceCheckerOutput> {
    const startTime = Date.now();
    
    return circuitBreakerService.executeWithCircuitBreaker(
      'ComplianceCheckerTool',
      async () => {
        try {
          // Validate input
          if (!input.scenario || input.scenario.trim().length === 0) {
            throw RealEstateToolsErrorHandler.createQueryError(
              'Scenario description cannot be empty',
              'ComplianceCheckerTool',
              ['Describe the transaction type (e.g., residential sale)', 'Include property details if relevant', 'Specify jurisdiction if known']
            );
          }

          // Process the query to understand the compliance context
          const processedQuery = this.queryProcessor.processComplianceQuery(input.scenario);
          
          // Get applicable compliance rules with error handling
          let complianceRules: any[] = [];
          try {
            complianceRules = await this.getApplicableRules(processedQuery);
          } catch (rulesError) {
            // If rules lookup fails, try graceful degradation
            if (gracefulDegradationService.shouldDegrade(false, 1)) {
              const fallbackResult = await gracefulDegradationService.provideFallbackComplianceCheck(input.scenario);
              return fallbackResult;
            }
            throw rulesError;
          }
          
          // Convert rules to requirements and deadlines
          const requirements = this.buildComplianceRequirements(complianceRules);
          const deadlines = this.buildComplianceDeadlines(complianceRules);
          
          // Generate recommendations
          const recommendations = this.generateRecommendations(complianceRules, processedQuery);

          const processingTime = Date.now() - startTime;

          // Check performance target
          if (processingTime > this.performanceTarget) {
            const perfError = RealEstateToolsErrorHandler.createPerformanceError(
              processingTime,
              this.performanceTarget,
              'ComplianceCheckerTool'
            );
            console.warn(perfError.message);
          }

          // If no requirements found, provide helpful guidance
          if (requirements.length === 0) {
            throw RealEstateToolsErrorHandler.createNoResultsError(input.scenario, 'ComplianceCheckerTool');
          }

          return {
            success: true,
            requirements,
            deadlines,
            recommendations,
            processingTime
          };

        } catch (error) {
          const processingTime = Date.now() - startTime;
          
          // Use error handler for comprehensive error handling
          return await realEstateToolsErrorHandler.handleError(
            error instanceof Error ? error : new Error(String(error)),
            'ComplianceCheckerTool',
            input,
            processingTime
          );
        }
      },
      {
        failureThreshold: 4,
        recoveryTimeout: 20000, // 20 seconds for compliance checking
        successThreshold: 2
      }
    );
  }

  /**
   * Get applicable compliance rules based on the processed query
   */
  private async getApplicableRules(query: ComplianceQuery): Promise<any[]> {
    const rules: any[] = [];

    // Get rules by transaction type
    if (query.transactionType) {
      const transactionRules = await this.complianceDatabase.findByScenario(query.transactionType);
      rules.push(...transactionRules);
    }

    // Get rules by jurisdiction
    for (const jurisdiction of query.jurisdiction) {
      const jurisdictionRules = await this.complianceDatabase.findByJurisdiction(jurisdiction as any);
      rules.push(...jurisdictionRules);
    }

    // Get rules by regulatory scope
    for (const scope of query.regulatoryScope) {
      const scopeRules = await this.complianceDatabase.findByRegulation(scope);
      rules.push(...scopeRules);
    }

    // Remove duplicates and sort by priority
    const uniqueRules = this.removeDuplicateRules(rules);
    return this.sortRulesByPriority(uniqueRules);
  }

  /**
   * Build compliance requirements from rules
   */
  private buildComplianceRequirements(rules: any[]): ComplianceRequirement[] {
    const requirements: ComplianceRequirement[] = [];

    for (const rule of rules) {
      for (const requirement of rule.requirements) {
        requirements.push({
          regulation: rule.regulation,
          requirement: requirement,
          priority: this.determinePriority(rule),
          source: rule.source
        });
      }
    }

    // Sort by priority
    return requirements.sort((a, b) => {
      const priorityOrder = { 'critical': 0, 'important': 1, 'recommended': 2 };
      return priorityOrder[a.priority] - priorityOrder[b.priority];
    });
  }

  /**
   * Build compliance deadlines from rules
   */
  private buildComplianceDeadlines(rules: any[]): ComplianceDeadline[] {
    const deadlines: ComplianceDeadline[] = [];

    for (const rule of rules) {
      for (const deadline of rule.deadlines || []) {
        deadlines.push({
          requirement: deadline.requirement,
          timeframe: deadline.timeframe,
          consequences: deadline.consequences,
          priority: this.determinePriority(rule)
        });
      }
    }

    // Sort by priority and then by urgency
    return deadlines.sort((a, b) => {
      const priorityOrder = { 'critical': 0, 'important': 1, 'recommended': 2 };
      const priorityDiff = priorityOrder[a.priority] - priorityOrder[b.priority];
      
      if (priorityDiff !== 0) return priorityDiff;
      
      // Sort by urgency (shorter timeframes first)
      return this.compareTimeframes(a.timeframe, b.timeframe);
    });
  }

  /**
   * Generate compliance recommendations
   */
  private generateRecommendations(rules: any[], query: ComplianceQuery): string[] {
    const recommendations: string[] = [];

    // Federal vs State compliance recommendations
    const federalRules = rules.filter(r => r.jurisdiction === 'federal' || r.jurisdiction === 'both');
    const stateRules = rules.filter(r => r.jurisdiction === 'texas' || r.jurisdiction === 'both');

    if (federalRules.length > 0 && stateRules.length > 0) {
      recommendations.push('Ensure compliance with both federal and Texas state regulations as they may have overlapping requirements.');
    }

    // Transaction-specific recommendations
    if (query.transactionType.includes('residential')) {
      recommendations.push('For residential transactions, pay special attention to disclosure requirements and fair housing compliance.');
    }

    if (query.transactionType.includes('commercial')) {
      recommendations.push('Commercial transactions may have additional regulatory requirements beyond residential rules.');
    }

    // High-priority rule recommendations
    const criticalRules = rules.filter(r => r.priority <= 2); // Priority 1-2 are critical
    if (criticalRules.length > 0) {
      recommendations.push(`${criticalRules.length} critical compliance requirements identified. Review these first.`);
    }

    // Deadline-based recommendations
    const urgentDeadlines = rules.filter(r => 
      r.deadlines && r.deadlines.some((d: any) => this.isUrgentDeadline(d.timeframe))
    );
    
    if (urgentDeadlines.length > 0) {
      recommendations.push('Some requirements have urgent deadlines. Create a compliance timeline to ensure all deadlines are met.');
    }

    // General best practices
    recommendations.push('Document all compliance steps taken for audit trail purposes.');
    recommendations.push('Consider consulting with legal counsel for complex compliance scenarios.');

    return recommendations;
  }

  /**
   * Determine priority level for a rule
   */
  private determinePriority(rule: any): 'critical' | 'important' | 'recommended' {
    // Rules with penalties are critical
    if (rule.penalties && rule.penalties.length > 0) {
      return 'critical';
    }

    // Federal regulations and TREC rules are important
    if (rule.regulation.includes('Federal') || rule.regulation.includes('TREC')) {
      return 'important';
    }

    // High priority number means critical
    if (rule.priority <= 2) {
      return 'critical';
    }

    if (rule.priority <= 5) {
      return 'important';
    }

    return 'recommended';
  }

  /**
   * Compare timeframes for sorting deadlines
   */
  private compareTimeframes(timeframe1: string, timeframe2: string): number {
    const urgencyScore = (timeframe: string): number => {
      const lower = timeframe.toLowerCase();
      
      if (lower.includes('immediate') || lower.includes('now')) return 0;
      if (lower.includes('day') && lower.includes('1')) return 1;
      if (lower.includes('day') && lower.includes('3')) return 3;
      if (lower.includes('day') && lower.includes('5')) return 5;
      if (lower.includes('day') && lower.includes('10')) return 10;
      if (lower.includes('week')) return 7;
      if (lower.includes('month')) return 30;
      if (lower.includes('closing')) return 15; // Assume average closing timeline
      
      return 999; // Unknown timeframes go last
    };

    return urgencyScore(timeframe1) - urgencyScore(timeframe2);
  }

  /**
   * Check if a deadline is urgent (within 5 days)
   */
  private isUrgentDeadline(timeframe: string): boolean {
    const lower = timeframe.toLowerCase();
    return lower.includes('immediate') || 
           lower.includes('now') ||
           (lower.includes('day') && (lower.includes('1') || lower.includes('2') || lower.includes('3')));
  }

  /**
   * Remove duplicate rules based on rule ID
   */
  private removeDuplicateRules(rules: any[]): any[] {
    const seen = new Set<string>();
    return rules.filter(rule => {
      if (seen.has(rule.ruleId)) {
        return false;
      }
      seen.add(rule.ruleId);
      return true;
    });
  }

  /**
   * Sort rules by priority (lower number = higher priority)
   */
  private sortRulesByPriority(rules: any[]): any[] {
    return rules.sort((a, b) => a.priority - b.priority);
  }

  /**
   * Create error response
   */
  private createErrorResponse(
    type: QueryError['type'],
    message: string,
    suggestions: string[],
    processingTime: number
  ): ComplianceCheckerOutput {
    return {
      success: false,
      requirements: [],
      deadlines: [],
      recommendations: suggestions,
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
      const testResult = await this.checkCompliance({
        scenario: 'test residential sale',
        propertyType: 'residential',
        jurisdiction: 'texas'
      });
      return testResult.processingTime < this.performanceTarget * 2; // Allow 2x target for health check
    } catch (error) {
      return false;
    }
  }

  /**
   * Get compliance statistics
   */
  async getComplianceStats(): Promise<{
    totalRules: number;
    rulesByJurisdiction: Record<string, number>;
    rulesByRegulation: Record<string, number>;
    criticalRules: number;
  }> {
    try {
      const stats = await this.complianceDatabase.getComplianceStats();
      return stats;
    } catch (error) {
      console.error('Error getting compliance stats:', error);
      return {
        totalRules: 0,
        rulesByJurisdiction: {},
        rulesByRegulation: {},
        criticalRules: 0
      };
    }
  }
}