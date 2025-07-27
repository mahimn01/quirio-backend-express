import { ComplianceQuery } from '../types';

/**
 * ComplianceQueryProcessor - Processes and analyzes compliance-related queries
 * 
 * This processor handles:
 * - Transaction type detection (residential sale, commercial lease, etc.)
 * - Jurisdiction identification (federal, Texas, local)
 * - Regulatory scope determination (NAR, Fair Housing, TREC, etc.)
 * - Agent role identification
 * 
 * Requirements: 2.1, 2.5, 5.2
 */
export class ComplianceQueryProcessor {
  private readonly transactionTypes = {
    'residential_sale': [
      'residential sale', 'home sale', 'house sale', 'single family sale',
      'condo sale', 'townhome sale', 'residential purchase', 'home purchase',
      'house purchase', 'buying home', 'selling home'
    ],
    'commercial_sale': [
      'commercial sale', 'business sale', 'office sale', 'retail sale',
      'industrial sale', 'commercial purchase', 'business purchase',
      'commercial property', 'investment property'
    ],
    'residential_lease': [
      'residential lease', 'home rental', 'house rental', 'apartment rental',
      'residential rent', 'tenant', 'landlord', 'rental agreement',
      'lease agreement'
    ],
    'commercial_lease': [
      'commercial lease', 'business lease', 'office lease', 'retail lease',
      'industrial lease', 'commercial rental', 'business rental'
    ],
    'property_management': [
      'property management', 'managing property', 'property manager',
      'rental management', 'tenant management', 'landlord services'
    ],
    'listing': [
      'listing property', 'list home', 'list house', 'mls listing',
      'listing agreement', 'listing contract', 'marketing property'
    ],
    'seller_financing': [
      'seller financing', 'owner financing', 'seller carry', 'owner carry',
      'seller note', 'owner note', 'installment sale'
    ]
  };

  private readonly jurisdictions = {
    'federal': [
      'federal', 'national', 'nar', 'fair housing', 'fha', 'hud',
      'epa', 'lead paint', 'interstate', 'nationwide', 'us', 'united states'
    ],
    'texas': [
      'texas', 'tx', 'trec', 'texas real estate commission', 'state',
      'texas law', 'texas regulation', 'texas rule', 'texas code'
    ],
    'local': [
      'local', 'city', 'county', 'municipal', 'township', 'parish',
      'local ordinance', 'city code', 'county rule'
    ]
  };

  private readonly regulatoryScopes = {
    'nar_code': [
      'nar', 'national association of realtors', 'realtor code',
      'code of ethics', 'realtor ethics', 'professional standards'
    ],
    'fair_housing': [
      'fair housing', 'discrimination', 'protected class', 'equal opportunity',
      'housing discrimination', 'civil rights', 'ada', 'accessibility'
    ],
    'trec_rules': [
      'trec', 'texas real estate commission', 'license law', 'canons',
      'trec rules', 'real estate license', 'agent conduct'
    ],
    'lead_paint': [
      'lead paint', 'lead-based paint', 'epa', 'pre-1978', 'lead disclosure',
      'renovation repair painting', 'rrp', 'lead hazard'
    ],
    'seller_financing': [
      'seller financing', 'dodd frank', 'safe act', 'qualified mortgage',
      'ability to repay', 'owner financing', 'installment sale'
    ],
    'property_management': [
      'property management', 'landlord tenant', 'security deposit',
      'eviction', 'rental property', 'tenant rights'
    ]
  };

  private readonly agentRoles = {
    'listing_agent': [
      'listing agent', 'seller agent', 'seller representative',
      'listing broker', 'seller broker'
    ],
    'buyer_agent': [
      'buyer agent', 'buyer representative', 'buyer broker',
      'purchasing agent'
    ],
    'dual_agent': [
      'dual agent', 'dual representation', 'intermediary',
      'transaction broker'
    ],
    'property_manager': [
      'property manager', 'rental manager', 'leasing agent',
      'property management company'
    ],
    'broker': [
      'broker', 'managing broker', 'supervising broker',
      'responsible broker'
    ]
  };

  /**
   * Process a compliance query and extract structured information
   */
  public processComplianceQuery(scenario: string): ComplianceQuery {
    const normalizedScenario = this.normalizeScenario(scenario);
    
    const transactionType = this.detectTransactionType(normalizedScenario);
    const jurisdiction = this.detectJurisdiction(normalizedScenario);
    const regulatoryScope = this.detectRegulatoryScope(normalizedScenario);
    const agentRole = this.detectAgentRole(normalizedScenario);

    return {
      originalQuery: scenario,
      transactionType,
      jurisdiction,
      regulatoryScope,
      agentRole
    };
  }

  /**
   * Normalize scenario text for better processing
   */
  private normalizeScenario(scenario: string): string {
    return scenario
      .toLowerCase()
      .trim()
      // Normalize common abbreviations
      .replace(/\btx\b/g, 'texas')
      .replace(/\bres\b/g, 'residential')
      .replace(/\bcomm\b/g, 'commercial')
      .replace(/\bsf\b/g, 'single family')
      .replace(/\bmf\b/g, 'multi family')
      .replace(/\bpm\b/g, 'property management')
      // Remove extra whitespace
      .replace(/\s+/g, ' ');
  }

  /**
   * Detect transaction type from scenario
   */
  private detectTransactionType(scenario: string): string {
    let bestMatch = 'general';
    let maxMatches = 0;

    for (const [type, keywords] of Object.entries(this.transactionTypes)) {
      const matches = keywords.filter(keyword => scenario.includes(keyword)).length;
      if (matches > maxMatches) {
        maxMatches = matches;
        bestMatch = type;
      }
    }

    // If no specific match, try to infer from context
    if (bestMatch === 'general') {
      if (scenario.includes('sale') || scenario.includes('purchase') || scenario.includes('buy')) {
        if (scenario.includes('commercial') || scenario.includes('business')) {
          bestMatch = 'commercial_sale';
        } else {
          bestMatch = 'residential_sale';
        }
      } else if (scenario.includes('lease') || scenario.includes('rent')) {
        if (scenario.includes('commercial') || scenario.includes('business')) {
          bestMatch = 'commercial_lease';
        } else {
          bestMatch = 'residential_lease';
        }
      }
    }

    return bestMatch;
  }

  /**
   * Detect applicable jurisdictions from scenario
   */
  private detectJurisdiction(scenario: string): string[] {
    const detectedJurisdictions: string[] = [];

    for (const [jurisdiction, keywords] of Object.entries(this.jurisdictions)) {
      const hasMatch = keywords.some(keyword => scenario.includes(keyword));
      if (hasMatch) {
        detectedJurisdictions.push(jurisdiction);
      }
    }

    // Default to both federal and texas if none specified
    if (detectedJurisdictions.length === 0) {
      detectedJurisdictions.push('federal', 'texas');
    }

    return detectedJurisdictions;
  }

  /**
   * Detect regulatory scope from scenario
   */
  private detectRegulatoryScope(scenario: string): string[] {
    const detectedScopes: string[] = [];

    for (const [scope, keywords] of Object.entries(this.regulatoryScopes)) {
      const hasMatch = keywords.some(keyword => scenario.includes(keyword));
      if (hasMatch) {
        detectedScopes.push(scope);
      }
    }

    // Add default scopes based on transaction type
    const transactionType = this.detectTransactionType(scenario);
    const defaultScopes = this.getDefaultScopesForTransaction(transactionType);
    
    for (const scope of defaultScopes) {
      if (!detectedScopes.includes(scope)) {
        detectedScopes.push(scope);
      }
    }

    return detectedScopes;
  }

  /**
   * Get default regulatory scopes for a transaction type
   */
  private getDefaultScopesForTransaction(transactionType: string): string[] {
    const defaults: Record<string, string[]> = {
      'residential_sale': ['nar_code', 'fair_housing', 'trec_rules'],
      'commercial_sale': ['nar_code', 'fair_housing', 'trec_rules'],
      'residential_lease': ['fair_housing', 'property_management'],
      'commercial_lease': ['fair_housing', 'property_management'],
      'property_management': ['fair_housing', 'property_management'],
      'listing': ['nar_code', 'trec_rules'],
      'seller_financing': ['seller_financing', 'trec_rules']
    };

    return defaults[transactionType] || ['nar_code', 'trec_rules'];
  }

  /**
   * Detect agent role from scenario
   */
  private detectAgentRole(scenario: string): string | undefined {
    for (const [role, keywords] of Object.entries(this.agentRoles)) {
      const hasMatch = keywords.some(keyword => scenario.includes(keyword));
      if (hasMatch) {
        return role;
      }
    }

    return undefined;
  }

  /**
   * Analyze scenario complexity to determine processing priority
   */
  public analyzeScenarioComplexity(scenario: string): {
    complexity: 'simple' | 'moderate' | 'complex';
    factors: string[];
    estimatedProcessingTime: number;
  } {
    const factors: string[] = [];
    let complexityScore = 0;

    const normalizedScenario = this.normalizeScenario(scenario);

    // Check for multiple transaction types
    const transactionMatches = Object.keys(this.transactionTypes).filter(type =>
      this.transactionTypes[type as keyof typeof this.transactionTypes]
        .some(keyword => normalizedScenario.includes(keyword))
    );
    
    if (transactionMatches.length > 1) {
      complexityScore += 2;
      factors.push('Multiple transaction types detected');
    }

    // Check for multiple jurisdictions
    const jurisdictionMatches = Object.keys(this.jurisdictions).filter(jurisdiction =>
      this.jurisdictions[jurisdiction as keyof typeof this.jurisdictions]
        .some(keyword => normalizedScenario.includes(keyword))
    );
    
    if (jurisdictionMatches.length > 1) {
      complexityScore += 1;
      factors.push('Multiple jurisdictions involved');
    }

    // Check for complex regulatory areas
    const complexRegulations = ['seller_financing', 'lead_paint', 'fair_housing'];
    const hasComplexRegulations = complexRegulations.some(reg =>
      this.regulatoryScopes[reg as keyof typeof this.regulatoryScopes]
        .some(keyword => normalizedScenario.includes(keyword))
    );
    
    if (hasComplexRegulations) {
      complexityScore += 2;
      factors.push('Complex regulatory requirements detected');
    }

    // Check for dual agency or intermediary situations
    if (normalizedScenario.includes('dual') || normalizedScenario.includes('intermediary')) {
      complexityScore += 1;
      factors.push('Dual agency or intermediary situation');
    }

    // Determine complexity level
    let complexity: 'simple' | 'moderate' | 'complex';
    let estimatedProcessingTime: number;

    if (complexityScore <= 1) {
      complexity = 'simple';
      estimatedProcessingTime = 50; // ms
    } else if (complexityScore <= 3) {
      complexity = 'moderate';
      estimatedProcessingTime = 75; // ms
    } else {
      complexity = 'complex';
      estimatedProcessingTime = 100; // ms
    }

    return {
      complexity,
      factors,
      estimatedProcessingTime
    };
  }

  /**
   * Extract key entities from scenario for better matching
   */
  public extractEntities(scenario: string): {
    propertyTypes: string[];
    locations: string[];
    timeframes: string[];
    amounts: string[];
  } {
    const normalizedScenario = this.normalizeScenario(scenario);

    // Property types
    const propertyTypes: string[] = [];
    const propertyPatterns = [
      'single family', 'multi family', 'condo', 'townhome', 'apartment',
      'commercial', 'office', 'retail', 'industrial', 'warehouse',
      'land', 'vacant lot', 'farm', 'ranch'
    ];
    
    for (const type of propertyPatterns) {
      if (normalizedScenario.includes(type)) {
        propertyTypes.push(type);
      }
    }

    // Locations (basic extraction)
    const locations: string[] = [];
    const locationPatterns = [
      /\b(texas|tx)\b/g,
      /\b([a-z]+\s+county)\b/g,
      /\b(city\s+of\s+[a-z]+)\b/g
    ];
    
    for (const pattern of locationPatterns) {
      const matches = normalizedScenario.matchAll(pattern);
      for (const match of matches) {
        locations.push(match[1] || match[0]);
      }
    }

    // Timeframes
    const timeframes: string[] = [];
    const timePatterns = [
      /\b(\d+\s+days?)\b/g,
      /\b(\d+\s+weeks?)\b/g,
      /\b(\d+\s+months?)\b/g,
      /\b(before\s+closing)\b/g,
      /\b(at\s+closing)\b/g,
      /\b(after\s+closing)\b/g
    ];
    
    for (const pattern of timePatterns) {
      const matches = normalizedScenario.matchAll(pattern);
      for (const match of matches) {
        timeframes.push(match[1] || match[0]);
      }
    }

    // Amounts (dollar amounts, percentages)
    const amounts: string[] = [];
    const amountPatterns = [
      /\$[\d,]+(?:\.\d{2})?/g,
      /\b\d+(?:\.\d+)?%/g,
      /\b\d+(?:\.\d+)?\s*percent/g
    ];
    
    for (const pattern of amountPatterns) {
      const matches = normalizedScenario.matchAll(pattern);
      for (const match of matches) {
        amounts.push(match[0]);
      }
    }

    return {
      propertyTypes,
      locations,
      timeframes,
      amounts
    };
  }
}