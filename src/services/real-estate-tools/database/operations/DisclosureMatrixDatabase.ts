import { DisclosureRulesRepository } from '../repositories/DisclosureRulesRepository';
import { DisclosureRule, DisclosureQuery, PropertyCharacteristic, RequiredDisclosure } from '../../types';

/**
 * DisclosureMatrixDatabase - Optimized database operations for Property Disclosure Tool
 * Provides sub-100ms response times for property characteristic-based disclosure lookups
 */
export class DisclosureMatrixDatabase {
  private repository: DisclosureRulesRepository;

  constructor(repository: DisclosureRulesRepository) {
    this.repository = repository;
  }

  /**
   * Find disclosure rules by property age
   * Target: <40ms response time
   */
  public async findByPropertyAge(age: number): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByPropertyAge(age);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`DisclosureMatrixDatabase.findByPropertyAge exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find disclosure rules by property type
   * Target: <35ms response time
   */
  public async findByPropertyType(propertyType: string): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByPropertyType(propertyType.toLowerCase());
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 35) {
      console.warn(`DisclosureMatrixDatabase.findByPropertyType exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find disclosure rules by property location
   * Target: <40ms response time
   */
  public async findByPropertyLocation(location: string): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByPropertyLocation(location.toLowerCase());
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`DisclosureMatrixDatabase.findByPropertyLocation exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Alias for findByPropertyLocation for consistency with PropertyDisclosureTool
   */
  public async findByLocation(location: string): Promise<DisclosureRule[]> {
    return this.findByPropertyLocation(location);
  }

  /**
   * Find disclosure rules by single property feature
   * Target: <35ms response time
   */
  public async findByPropertyFeature(feature: string): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.findByPropertyFeatures([feature]);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 35) {
      console.warn(`DisclosureMatrixDatabase.findByPropertyFeature exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Alias for findLeadPaintRules for consistency with PropertyDisclosureTool
   */
  public async findLeadPaintDisclosures(): Promise<DisclosureRule[]> {
    return this.findLeadPaintRules();
  }

  /**
   * Find disclosure rules by property features
   * Target: <45ms response time
   */
  public async findByPropertyFeatures(features: string[]): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const normalizedFeatures = Array.isArray(features) ? features.map(f => String(f).toLowerCase().trim()) : [];
    const results = await this.repository.findByPropertyFeatures(normalizedFeatures);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 45) {
      console.warn(`DisclosureMatrixDatabase.findByPropertyFeatures exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find disclosure rules by jurisdiction
   * Target: <30ms response time
   */
  public async findByJurisdiction(jurisdiction: string): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findByJurisdiction(jurisdiction);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`DisclosureMatrixDatabase.findByJurisdiction exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find lead paint disclosure rules (pre-1978 properties)
   * Target: <35ms response time
   */
  public async findLeadPaintRules(): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.repository.findLeadPaintRules();
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 35) {
      console.warn(`DisclosureMatrixDatabase.findLeadPaintRules exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Comprehensive disclosure search based on property characteristics
   * Target: <90ms response time
   */
  public async comprehensiveSearch(query: DisclosureQuery): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    let results: DisclosureRule[] = [];
    
    // 1. Search by property age if specified
    if (query.propertyAge !== undefined) {
      const ageResults = await this.findByPropertyAge(query.propertyAge);
      results.push(...ageResults);
    }
    
    // 2. Search by property type if specified
    if (query.propertyType.length > 0) {
      const typeResults: DisclosureRule[] = [];
      for (const type of query.propertyType) {
        const tResults = await this.findByPropertyType(type);
        typeResults.push(...tResults);
      }
      
      if (results.length > 0) {
        // Intersect with existing results
        results = results.filter(rule => 
          typeResults.some(tr => tr.ruleId === rule.ruleId)
        );
      } else {
        results = typeResults;
      }
    }
    
    // 3. Search by property location if specified
    if (query.propertyLocation.length > 0) {
      const locationResults: DisclosureRule[] = [];
      for (const location of query.propertyLocation) {
        const lResults = await this.findByPropertyLocation(location);
        locationResults.push(...lResults);
      }
      
      if (results.length > 0) {
        // Intersect with existing results
        results = results.filter(rule => 
          locationResults.some(lr => lr.ruleId === rule.ruleId)
        );
      } else {
        results = locationResults;
      }
    }
    
    // 4. Search by property features if specified
    if (query.propertyFeatures.length > 0) {
      const featureResults = await this.findByPropertyFeatures(query.propertyFeatures);
      
      if (results.length > 0) {
        // Union with existing results (features are additive)
        const existingIds = new Set(results.map(r => r.ruleId));
        const newFeatureResults = featureResults.filter(fr => !existingIds.has(fr.ruleId));
        results.push(...newFeatureResults);
      } else {
        results = featureResults;
      }
    }
    
    // 5. If no specific criteria, return general rules
    if (results.length === 0) {
      results = await this.repository.findAll();
    }
    
    // 6. Remove duplicates and sort by relevance
    const uniqueResults = this.removeDuplicates(results);
    const sortedResults = this.sortByRelevance(uniqueResults, query);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 90) {
      console.warn(`DisclosureMatrixDatabase.comprehensiveSearch exceeded target time: ${processingTime}ms`);
    }
    
    return sortedResults;
  }

  /**
   * Find all required disclosures for a specific property
   * Target: <80ms response time
   */
  public async findRequiredDisclosures(
    propertyAge?: number,
    propertyType?: string,
    propertyLocation?: string,
    propertyFeatures?: string[]
  ): Promise<RequiredDisclosure[]> {
    const startTime = Date.now();
    
    const query: DisclosureQuery = {
      propertyAge,
      propertyType: propertyType ? [propertyType] : [],
      propertyLocation: propertyLocation ? [propertyLocation] : [],
      propertyFeatures: propertyFeatures || []
    };
    
    const rules = await this.comprehensiveSearch(query);
    
    // Extract all required disclosures from matching rules
    const allDisclosures: RequiredDisclosure[] = [];
    rules.forEach(rule => {
      allDisclosures.push(...rule.requiredDisclosures);
    });
    
    // Remove duplicate disclosures
    const uniqueDisclosures = this.removeDuplicateDisclosures(allDisclosures);
    
    // Sort by deadline urgency
    const sortedDisclosures = this.sortDisclosuresByUrgency(uniqueDisclosures);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 80) {
      console.warn(`DisclosureMatrixDatabase.findRequiredDisclosures exceeded target time: ${processingTime}ms`);
    }
    
    return sortedDisclosures;
  }

  /**
   * Check if lead paint disclosure is required
   * Target: <25ms response time
   */
  public async isLeadPaintDisclosureRequired(propertyAge: number): Promise<boolean> {
    const startTime = Date.now();
    
    // Lead paint disclosure required for properties built before 1978
    const isRequired = propertyAge < 1978;
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 25) {
      console.warn(`DisclosureMatrixDatabase.isLeadPaintDisclosureRequired exceeded target time: ${processingTime}ms`);
    }
    
    return isRequired;
  }

  /**
   * Find EPA-specific disclosure requirements
   * Target: <50ms response time
   */
  public async findEPADisclosureRequirements(): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const allRules = await this.repository.findAll();
    const epaRules = allRules.filter(rule => 
      rule.source.toLowerCase().includes('epa') ||
      rule.jurisdiction.toLowerCase().includes('federal') ||
      rule.requiredDisclosures.some(disclosure => 
        disclosure.formTitle.toLowerCase().includes('lead') ||
        disclosure.formTitle.toLowerCase().includes('epa')
      )
    );
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 50) {
      console.warn(`DisclosureMatrixDatabase.findEPADisclosureRequirements exceeded target time: ${processingTime}ms`);
    }
    
    return epaRules;
  }

  /**
   * Find disclosure rules for commercial properties
   * Target: <45ms response time
   */
  public async findCommercialDisclosureRules(): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.findByPropertyType('commercial');
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 45) {
      console.warn(`DisclosureMatrixDatabase.findCommercialDisclosureRules exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find disclosure rules for residential properties
   * Target: <45ms response time
   */
  public async findResidentialDisclosureRules(): Promise<DisclosureRule[]> {
    const startTime = Date.now();
    
    const results = await this.findByPropertyType('residential');
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 45) {
      console.warn(`DisclosureMatrixDatabase.findResidentialDisclosureRules exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Get disclosure statistics for monitoring
   */
  public async getDisclosureStats(): Promise<{
    totalRules: number;
    rulesByJurisdiction: Record<string, number>;
    rulesByPropertyType: Record<string, number>;
    leadPaintRules: number;
    ageBasedRules: number;
  }> {
    const totalRules = await this.repository.count();
    const allRules = await this.repository.findAll();
    
    const rulesByPropertyType: Record<string, number> = {};
    const rulesByJurisdiction: Record<string, number> = {};
    
    allRules.forEach(rule => {
      rule.propertyCharacteristic.type?.forEach(type => {
        rulesByPropertyType[type] = (rulesByPropertyType[type] || 0) + 1;
      });
      rulesByJurisdiction[rule.jurisdiction] = (rulesByJurisdiction[rule.jurisdiction] || 0) + 1;
    });
    
    const leadPaintRules = (await this.findLeadPaintRules()).length;
    const ageBasedRules = allRules.filter(rule => 
      rule.propertyCharacteristic.age !== undefined
    ).length;
    
    return {
      totalRules,
      rulesByJurisdiction,
      rulesByPropertyType,
      leadPaintRules,
      ageBasedRules
    };
  }

  /**
   * Bulk operations for data initialization
   */
  public async bulkInsertRules(rules: DisclosureRule[]): Promise<void> {
    await this.repository.bulkInsert(rules);
  }

  public async clearAllRules(): Promise<void> {
    await this.repository.truncate();
  }

  // Private helper methods

  private removeDuplicates(rules: DisclosureRule[]): DisclosureRule[] {
    const seen = new Set<string>();
    return rules.filter(rule => {
      if (seen.has(rule.ruleId)) {
        return false;
      }
      seen.add(rule.ruleId);
      return true;
    });
  }

  private removeDuplicateDisclosures(disclosures: RequiredDisclosure[]): RequiredDisclosure[] {
    const seen = new Set<string>();
    return disclosures.filter(disclosure => {
      const key = `${disclosure.formNumber}-${disclosure.formTitle}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  private sortByRelevance(rules: DisclosureRule[], query: DisclosureQuery): DisclosureRule[] {
    return rules.sort((a, b) => {
      // Prioritize rules that match more criteria
      let aScore = 0;
      let bScore = 0;
      
      // Age match scoring
      if (query.propertyAge !== undefined) {
        if (this.matchesAge(a.propertyCharacteristic, query.propertyAge)) aScore += 3;
        if (this.matchesAge(b.propertyCharacteristic, query.propertyAge)) bScore += 3;
      }
      
      // Type match scoring
      if (query.propertyType.length > 0) {
        const aTypeMatches = this.countTypeMatches(a.propertyCharacteristic, query.propertyType);
        const bTypeMatches = this.countTypeMatches(b.propertyCharacteristic, query.propertyType);
        aScore += aTypeMatches * 2;
        bScore += bTypeMatches * 2;
      }
      
      // Location match scoring
      if (query.propertyLocation.length > 0) {
        const aLocationMatches = this.countLocationMatches(a.propertyCharacteristic, query.propertyLocation);
        const bLocationMatches = this.countLocationMatches(b.propertyCharacteristic, query.propertyLocation);
        aScore += aLocationMatches * 2;
        bScore += bLocationMatches * 2;
      }
      
      // Feature match scoring
      if (query.propertyFeatures.length > 0) {
        const aFeatureMatches = this.countFeatureMatches(a.propertyCharacteristic, query.propertyFeatures);
        const bFeatureMatches = this.countFeatureMatches(b.propertyCharacteristic, query.propertyFeatures);
        aScore += aFeatureMatches;
        bScore += bFeatureMatches;
      }
      
      if (aScore !== bScore) {
        return bScore - aScore; // Higher score first
      }
      
      // Fallback to rule ID for consistent ordering
      return a.ruleId.localeCompare(b.ruleId);
    });
  }

  private sortDisclosuresByUrgency(disclosures: RequiredDisclosure[]): RequiredDisclosure[] {
    return disclosures.sort((a, b) => {
      // Priority order: immediate > days > weeks > months > before closing > no deadline
      const urgencyOrder = ['immediate', 'day', 'week', 'month', 'closing', 'none'];
      
      const aUrgency = urgencyOrder.findIndex(u => a.deadline.toLowerCase().includes(u));
      const bUrgency = urgencyOrder.findIndex(u => b.deadline.toLowerCase().includes(u));
      
      if (aUrgency === -1) return 1;
      if (bUrgency === -1) return -1;
      
      if (aUrgency !== bUrgency) {
        return aUrgency - bUrgency;
      }
      
      // Fallback to form number for consistent ordering
      return a.formNumber.localeCompare(b.formNumber);
    });
  }

  private matchesAge(characteristic: PropertyCharacteristic, age: number): boolean {
    if (!characteristic.age) return true; // No age restriction means it applies to all ages
    
    const { min, max } = characteristic.age;
    if (min !== undefined && age < min) return false;
    if (max !== undefined && age > max) return false;
    
    return true;
  }

  private countTypeMatches(characteristic: PropertyCharacteristic, types: string[]): number {
    if (!characteristic.type) return 0;
    
    return types.filter(type => 
      characteristic.type!.some(charType => 
        charType.toLowerCase().includes(type.toLowerCase())
      )
    ).length;
  }

  private countLocationMatches(characteristic: PropertyCharacteristic, locations: string[]): number {
    if (!characteristic.location) return 0;
    
    return locations.filter(location => 
      characteristic.location!.some(charLocation => 
        charLocation.toLowerCase().includes(location.toLowerCase())
      )
    ).length;
  }

  private countFeatureMatches(characteristic: PropertyCharacteristic, features: string[]): number {
    if (!characteristic.features) return 0;
    
    return features.filter(feature => 
      characteristic.features!.some(charFeature => 
        charFeature.toLowerCase().includes(feature.toLowerCase())
      )
    ).length;
  }
}