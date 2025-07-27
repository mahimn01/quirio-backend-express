import { ComplianceRulesRepository } from '../repositories/ComplianceRulesRepository';
import { ComplianceRule, ComplianceQuery, Deadline } from '../../types';

/**
 * ComplianceRulesDatabase - Optimized database operations for Compliance Checker Tool
 * Provides sub-100ms response times for scenario-based compliance rule lookups
 */
export class ComplianceRulesDatabase {
  private repository: ComplianceRulesRepository;

  constructor(repository: ComplianceRulesRepository) {
    this.repository = repository;
  }

  /**
   * Find compliance rules by scenario
   * Target: <50ms response time
   */
  public async findByScenario(scenario: string): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByScenario(scenario.toLowerCase());
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 50) {
      console.warn(`ComplianceRulesDatabase.findByScenario exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find compliance rules by jurisdiction with priority ordering
   * Target: <40ms response time
   */
  public async findByJurisdiction(jurisdiction: 'federal' | 'texas' | 'both'): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByJurisdiction(jurisdiction);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`ComplianceRulesDatabase.findByJurisdiction exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find compliance rules by regulation type
   * Target: <45ms response time
   */
  public async findByRegulation(regulation: string): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByRegulation(regulation);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 45) {
      console.warn(`ComplianceRulesDatabase.findByRegulation exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find critical compliance rules (high priority)
   * Target: <30ms response time
   */
  public async findCriticalRules(maxPriority: number = 1): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findCriticalRules(maxPriority);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`ComplianceRulesDatabase.findCriticalRules exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Comprehensive compliance search with intelligent filtering
   * Target: <80ms response time
   */
  public async comprehensiveSearch(query: ComplianceQuery): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    let results: ComplianceRule[] = [];
    
    // 1. Search by transaction type/scenario
    if (query.transactionType) {
      const scenarioResults = await this.findByScenario(query.transactionType);
      results.push(...scenarioResults);
    }
    
    // 2. Filter by jurisdiction if specified
    if (query.jurisdiction.length > 0) {
      const jurisdictionResults: ComplianceRule[] = [];
      for (const jurisdiction of query.jurisdiction) {
        const jResults = await this.findByJurisdiction(jurisdiction as 'federal' | 'texas' | 'both');
        jurisdictionResults.push(...jResults);
      }
      
      if (results.length > 0) {
        // Intersect with existing results
        results = results.filter(rule => 
          jurisdictionResults.some(jr => jr.ruleId === rule.ruleId)
        );
      } else {
        results = jurisdictionResults;
      }
    }
    
    // 3. Filter by regulatory scope if specified
    if (query.regulatoryScope.length > 0) {
      const regulationResults: ComplianceRule[] = [];
      for (const regulation of query.regulatoryScope) {
        const rResults = await this.findByRegulation(regulation);
        regulationResults.push(...rResults);
      }
      
      if (results.length > 0) {
        // Intersect with existing results
        results = results.filter(rule => 
          regulationResults.some(rr => rr.ruleId === rule.ruleId)
        );
      } else {
        results = regulationResults;
      }
    }
    
    // 4. Remove duplicates and sort by priority
    const uniqueResults = this.removeDuplicates(results);
    const sortedResults = this.sortByPriority(uniqueResults);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 80) {
      console.warn(`ComplianceRulesDatabase.comprehensiveSearch exceeded target time: ${processingTime}ms`);
    }
    
    return sortedResults;
  }

  /**
   * Find rules with specific deadlines
   * Target: <60ms response time
   */
  public async findRulesWithDeadlines(): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    const allRules = await this.repository.findAll();
    const rulesWithDeadlines = allRules.filter(rule => 
      rule.deadlines && rule.deadlines.length > 0
    );
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 60) {
      console.warn(`ComplianceRulesDatabase.findRulesWithDeadlines exceeded target time: ${processingTime}ms`);
    }
    
    return rulesWithDeadlines;
  }

  /**
   * Find rules by transaction type and property type combination
   * Target: <70ms response time
   */
  public async findByTransactionAndPropertyType(
    transactionType: string, 
    propertyType?: string
  ): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    // Search for rules that match the transaction type
    let results = await this.findByScenario(transactionType);
    
    // If property type is specified, filter further
    if (propertyType) {
      results = results.filter(rule => 
        rule.scenario.toLowerCase().includes(propertyType.toLowerCase()) ||
        rule.requirements.some(req => 
          req.toLowerCase().includes(propertyType.toLowerCase())
        )
      );
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 70) {
      console.warn(`ComplianceRulesDatabase.findByTransactionAndPropertyType exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Get compliance statistics for monitoring
   */
  public async getComplianceStats(): Promise<{
    totalRules: number;
    rulesByJurisdiction: Record<string, number>;
    rulesByRegulation: Record<string, number>;
    rulesWithDeadlines: number;
    criticalRules: number;
  }> {
    const totalRules = await this.repository.count();
    const allRules = await this.repository.findAll();
    
    const rulesByJurisdiction: Record<string, number> = {};
    const rulesByRegulation: Record<string, number> = {};
    
    allRules.forEach(rule => {
      rulesByJurisdiction[rule.jurisdiction] = (rulesByJurisdiction[rule.jurisdiction] || 0) + 1;
      rulesByRegulation[rule.regulation] = (rulesByRegulation[rule.regulation] || 0) + 1;
    });
    
    const rulesWithDeadlines = allRules.filter(r => r.deadlines && r.deadlines.length > 0).length;
    const criticalRules = allRules.filter(r => r.priority <= 1).length;
    
    return {
      totalRules,
      rulesByJurisdiction,
      rulesByRegulation,
      rulesWithDeadlines,
      criticalRules
    };
  }

  /**
   * Find rules that apply to specific agent roles
   * Target: <55ms response time
   */
  public async findByAgentRole(agentRole: string): Promise<ComplianceRule[]> {
    const startTime = Date.now();
    
    const allRules = await this.repository.findAll();
    const roleSpecificRules = allRules.filter(rule => 
      rule.scenario.toLowerCase().includes(agentRole.toLowerCase()) ||
      rule.requirements.some(req => 
        req.toLowerCase().includes(agentRole.toLowerCase())
      )
    );
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 55) {
      console.warn(`ComplianceRulesDatabase.findByAgentRole exceeded target time: ${processingTime}ms`);
    }
    
    return this.sortByPriority(roleSpecificRules);
  }

  /**
   * Get upcoming deadlines for a scenario
   * Target: <45ms response time
   */
  public async getUpcomingDeadlines(scenario: string): Promise<Deadline[]> {
    const startTime = Date.now();
    
    const rules = await this.findByScenario(scenario);
    const allDeadlines: Deadline[] = [];
    
    rules.forEach(rule => {
      if (rule.deadlines) {
        allDeadlines.push(...rule.deadlines);
      }
    });
    
    // Sort deadlines by urgency (this is a simplified sort - in practice you'd parse timeframes)
    const sortedDeadlines = allDeadlines.sort((a, b) => {
      // Priority: immediate > days > weeks > months > before closing
      const urgencyOrder = ['immediate', 'day', 'week', 'month', 'closing'];
      const aUrgency = urgencyOrder.findIndex(u => a.timeframe.toLowerCase().includes(u));
      const bUrgency = urgencyOrder.findIndex(u => b.timeframe.toLowerCase().includes(u));
      
      if (aUrgency === -1) return 1;
      if (bUrgency === -1) return -1;
      return aUrgency - bUrgency;
    });
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 45) {
      console.warn(`ComplianceRulesDatabase.getUpcomingDeadlines exceeded target time: ${processingTime}ms`);
    }
    
    return sortedDeadlines;
  }

  /**
   * Bulk operations for data initialization
   */
  public async bulkInsertRules(rules: ComplianceRule[]): Promise<void> {
    await this.repository.bulkInsert(rules);
  }

  public async clearAllRules(): Promise<void> {
    await this.repository.truncate();
  }

  // Private helper methods

  private removeDuplicates(rules: ComplianceRule[]): ComplianceRule[] {
    const seen = new Set<string>();
    return rules.filter(rule => {
      if (seen.has(rule.ruleId)) {
        return false;
      }
      seen.add(rule.ruleId);
      return true;
    });
  }

  private sortByPriority(rules: ComplianceRule[]): ComplianceRule[] {
    return rules.sort((a, b) => {
      // Sort by priority first (lower number = higher priority)
      if (a.priority !== b.priority) {
        return a.priority - b.priority;
      }
      
      // Then by regulation for consistent ordering
      return a.regulation.localeCompare(b.regulation);
    });
  }
}