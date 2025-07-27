import { LegalRequirementsRepository } from '../repositories/LegalRequirementsRepository';
import { LegalRequirement, LegalQuery } from '../../types';

/**
 * LegalRequirementsDatabase - Optimized database operations for Legal Requirement Tool
 * Provides sub-75ms response times for category-based legal requirement lookups
 */
export class LegalRequirementsDatabase {
  private repository: LegalRequirementsRepository;

  constructor(repository: LegalRequirementsRepository) {
    this.repository = repository;
  }

  /**
   * Find legal requirements by category
   * Target: <35ms response time
   */
  public async findByCategory(category: string): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByCategory(category.toLowerCase());
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 35) {
      console.warn(`LegalRequirementsDatabase.findByCategory exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find legal requirements by jurisdiction
   * Target: <30ms response time
   */
  public async findByJurisdiction(jurisdiction: 'federal' | 'texas' | 'local'): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByJurisdiction(jurisdiction);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`LegalRequirementsDatabase.findByJurisdiction exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find legal requirements by applicable scenario
   * Target: <40ms response time
   */
  public async findByScenario(scenario: string): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByScenario(scenario.toLowerCase());
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`LegalRequirementsDatabase.findByScenario exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find requirements with penalties
   * Target: <45ms response time
   */
  public async findWithPenalties(): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findWithPenalties();
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 45) {
      console.warn(`LegalRequirementsDatabase.findWithPenalties exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find recently updated requirements
   * Target: <50ms response time
   */
  public async findRecentlyUpdated(days: number = 30): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findRecentlyUpdated(days);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 50) {
      console.warn(`LegalRequirementsDatabase.findRecentlyUpdated exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Comprehensive legal requirements search
   * Target: <70ms response time
   */
  public async comprehensiveSearch(query: LegalQuery): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    let results: LegalRequirement[] = [];
    
    // 1. Search by categories if specified
    if (query.category.length > 0) {
      const categoryResults: LegalRequirement[] = [];
      for (const category of query.category) {
        const cResults = await this.findByCategory(category);
        categoryResults.push(...cResults);
      }
      results.push(...categoryResults);
    }
    
    // 2. Filter by jurisdiction if specified
    if (query.jurisdiction.length > 0) {
      const jurisdictionResults: LegalRequirement[] = [];
      for (const jurisdiction of query.jurisdiction) {
        const jResults = await this.findByJurisdiction(jurisdiction as 'federal' | 'texas' | 'local');
        jurisdictionResults.push(...jResults);
      }
      
      if (results.length > 0) {
        // Intersect with existing results
        results = results.filter(req => 
          jurisdictionResults.some(jr => jr.requirementId === req.requirementId)
        );
      } else {
        results = jurisdictionResults;
      }
    }
    
    // 3. Filter by keywords if specified
    if (query.keywords.length > 0) {
      const keywordResults = await this.findByKeywords(query.keywords);
      
      if (results.length > 0) {
        // Intersect with existing results
        results = results.filter(req => 
          keywordResults.some(kr => kr.requirementId === req.requirementId)
        );
      } else {
        results = keywordResults;
      }
    }
    
    // 4. If no specific filters, search by original query text
    if (results.length === 0 && query.originalQuery) {
      results = await this.findByKeywords([query.originalQuery]);
    }
    
    // 5. Remove duplicates and sort
    const uniqueResults = this.removeDuplicates(results);
    const sortedResults = this.sortByRelevance(uniqueResults, query);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 70) {
      console.warn(`LegalRequirementsDatabase.comprehensiveSearch exceeded target time: ${processingTime}ms`);
    }
    
    return sortedResults;
  }

  /**
   * Find requirements by keywords
   * Target: <55ms response time
   */
  public async findByKeywords(keywords: string[]): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const normalizedKeywords = keywords.map(k => k.toLowerCase().trim());
    
    // Use the repository's search method with keyword parameter
    const results: LegalRequirement[] = [];
    for (const keyword of normalizedKeywords) {
      const keywordResults = await this.repository.search({ keyword });
      results.push(...keywordResults);
    }
    
    // Rank by keyword matches
    const rankedResults = this.rankByKeywordMatches(results, normalizedKeywords);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 55) {
      console.warn(`LegalRequirementsDatabase.findByKeywords exceeded target time: ${processingTime}ms`);
    }
    
    return rankedResults;
  }

  /**
   * Find requirements for specific property management scenarios
   * Target: <60ms response time
   */
  public async findPropertyManagementRequirements(): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.findByCategory('property management');
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 60) {
      console.warn(`LegalRequirementsDatabase.findPropertyManagementRequirements exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find fair housing requirements
   * Target: <50ms response time
   */
  public async findFairHousingRequirements(): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.findByCategory('fair housing');
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 50) {
      console.warn(`LegalRequirementsDatabase.findFairHousingRequirements exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find seller financing requirements
   * Target: <45ms response time
   */
  public async findSellerFinancingRequirements(): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.findByCategory('seller financing');
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 45) {
      console.warn(`LegalRequirementsDatabase.findSellerFinancingRequirements exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find requirements by category and jurisdiction combination
   * Target: <65ms response time
   */
  public async findByCategoryAndJurisdiction(
    category: string, 
    jurisdiction: 'federal' | 'texas' | 'local'
  ): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const results = await this.repository.search({
      category: category.toLowerCase(),
      jurisdiction
    });
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 65) {
      console.warn(`LegalRequirementsDatabase.findByCategoryAndJurisdiction exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Get legal requirements statistics for monitoring
   */
  public async getLegalStats(): Promise<{
    totalRequirements: number;
    requirementsByCategory: Record<string, number>;
    requirementsByJurisdiction: Record<string, number>;
    requirementsWithPenalties: number;
    recentlyUpdated: number;
  }> {
    const totalRequirements = await this.repository.count();
    const allRequirements = await this.repository.findAll();
    
    const requirementsByCategory: Record<string, number> = {};
    const requirementsByJurisdiction: Record<string, number> = {};
    
    allRequirements.forEach(req => {
      requirementsByCategory[req.category] = (requirementsByCategory[req.category] || 0) + 1;
      requirementsByJurisdiction[req.jurisdiction] = (requirementsByJurisdiction[req.jurisdiction] || 0) + 1;
    });
    
    const requirementsWithPenalties = allRequirements.filter(r => 
      r.penalties && r.penalties.length > 0
    ).length;
    
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const recentlyUpdated = allRequirements.filter(r => 
      r.lastUpdated && new Date(r.lastUpdated) > thirtyDaysAgo
    ).length;
    
    return {
      totalRequirements,
      requirementsByCategory,
      requirementsByJurisdiction,
      requirementsWithPenalties,
      recentlyUpdated
    };
  }

  /**
   * Find requirements with compliance steps
   * Target: <40ms response time
   */
  public async findWithComplianceSteps(): Promise<LegalRequirement[]> {
    const startTime = Date.now();
    
    const allRequirements = await this.repository.findAll();
    const requirementsWithSteps = allRequirements.filter(req => 
      req.complianceSteps && req.complianceSteps.length > 0
    );
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`LegalRequirementsDatabase.findWithComplianceSteps exceeded target time: ${processingTime}ms`);
    }
    
    return requirementsWithSteps;
  }

  /**
   * Bulk operations for data initialization
   */
  public async bulkInsertRequirements(requirements: LegalRequirement[]): Promise<void> {
    await this.repository.bulkInsert(requirements);
  }

  public async clearAllRequirements(): Promise<void> {
    await this.repository.truncate();
  }

  // Private helper methods

  private removeDuplicates(requirements: LegalRequirement[]): LegalRequirement[] {
    const seen = new Set<string>();
    return requirements.filter(req => {
      if (seen.has(req.requirementId)) {
        return false;
      }
      seen.add(req.requirementId);
      return true;
    });
  }

  private rankByKeywordMatches(requirements: LegalRequirement[], keywords: string[]): LegalRequirement[] {
    return requirements.sort((a, b) => {
      const aMatches = this.countKeywordMatches(a, keywords);
      const bMatches = this.countKeywordMatches(b, keywords);
      return bMatches - aMatches; // Higher matches first
    });
  }

  private countKeywordMatches(requirement: LegalRequirement, keywords: string[]): number {
    let matches = 0;
    const searchText = [
      requirement.category,
      requirement.obligation,
      ...requirement.applicableScenarios,
      ...requirement.penalties,
      ...requirement.complianceSteps
    ].join(' ').toLowerCase();
    
    keywords.forEach(keyword => {
      if (searchText.includes(keyword.toLowerCase())) {
        matches++;
      }
    });
    
    return matches;
  }

  private sortByRelevance(requirements: LegalRequirement[], query: LegalQuery): LegalRequirement[] {
    return requirements.sort((a, b) => {
      // First by keyword matches if keywords provided
      if (query.keywords.length > 0) {
        const aMatches = this.countKeywordMatches(a, query.keywords);
        const bMatches = this.countKeywordMatches(b, query.keywords);
        
        if (aMatches !== bMatches) {
          return bMatches - aMatches;
        }
      }
      
      // Then by category match if categories provided
      if (query.category.length > 0) {
        const aCategoryMatch = query.category.some(cat => 
          a.category.toLowerCase().includes(cat.toLowerCase())
        );
        const bCategoryMatch = query.category.some(cat => 
          b.category.toLowerCase().includes(cat.toLowerCase())
        );
        
        if (aCategoryMatch && !bCategoryMatch) return -1;
        if (!aCategoryMatch && bCategoryMatch) return 1;
      }
      
      // Finally by category and requirement ID for consistent ordering
      if (a.category !== b.category) {
        return a.category.localeCompare(b.category);
      }
      
      return a.requirementId.localeCompare(b.requirementId);
    });
  }
}