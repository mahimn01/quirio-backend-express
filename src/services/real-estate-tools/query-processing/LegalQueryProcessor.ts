import { LegalQuery } from '../types';

/**
 * LegalQueryProcessor - Processes and analyzes legal requirement queries
 * 
 * This processor handles:
 * - Legal category detection (fair housing, seller financing, property management, etc.)
 * - Jurisdiction identification (federal, Texas, local)
 * - Context analysis for legal requirements
 * - Keyword extraction for legal concepts
 * 
 * Requirements: 3.1, 3.4, 5.2
 */
export class LegalQueryProcessor {
  private readonly legalCategories = {
    'fair_housing': [
      'fair housing', 'discrimination', 'protected class', 'equal opportunity',
      'civil rights', 'ada', 'accessibility', 'familial status', 'disability',
      'race', 'color', 'religion', 'sex', 'national origin', 'housing discrimination'
    ],
    'seller_financing': [
      'seller financing', 'owner financing', 'dodd frank', 'safe act',
      'qualified mortgage', 'ability to repay', 'atr', 'owner carry',
      'seller carry', 'installment sale', 'seller note', 'owner note'
    ],
    'property_management': [
      'property management', 'landlord tenant', 'security deposit', 'eviction',
      'rental property', 'tenant rights', 'landlord rights', 'lease termination',
      'habitability', 'maintenance', 'repairs', 'rent collection'
    ],
    'disclosure_requirements': [
      'disclosure', 'seller disclosure', 'property disclosure', 'material fact',
      'latent defect', 'known defect', 'stigmatized property', 'environmental hazard',
      'lead paint', 'asbestos', 'mold', 'flood zone'
    ],
    'contract_law': [
      'contract', 'agreement', 'breach', 'specific performance', 'damages',
      'earnest money', 'option period', 'contingency', 'default', 'termination',
      'amendment', 'addendum', 'consideration'
    ],
    'license_law': [
      'license', 'licensing', 'trec', 'real estate license', 'broker license',
      'agent license', 'continuing education', 'license renewal', 'disciplinary action',
      'canons', 'ethics', 'professional conduct'
    ],
    'agency_law': [
      'agency', 'fiduciary', 'dual agency', 'intermediary', 'subagency',
      'buyer representation', 'seller representation', 'transaction broker',
      'confidentiality', 'loyalty', 'disclosure of agency'
    ],
    'closing_law': [
      'closing', 'settlement', 'title', 'deed', 'escrow', 'title insurance',
      'survey', 'title defect', 'lien', 'encumbrance', 'recording',
      'transfer tax', 'prorations'
    ],
    'zoning_land_use': [
      'zoning', 'land use', 'building code', 'setback', 'variance',
      'conditional use', 'non-conforming use', 'deed restriction',
      'hoa', 'covenant', 'easement'
    ],
    'environmental_law': [
      'environmental', 'hazardous material', 'contamination', 'superfund',
      'underground storage tank', 'wetlands', 'endangered species',
      'environmental assessment', 'phase i', 'phase ii'
    ]
  };

  private readonly jurisdictions = {
    'federal': [
      'federal', 'national', 'interstate', 'fha', 'hud', 'epa', 'osha',
      'ada', 'fair housing act', 'civil rights', 'dodd frank', 'safe act',
      'tila', 'respa', 'cercla', 'rcra'
    ],
    'texas': [
      'texas', 'tx', 'state', 'trec', 'texas real estate commission',
      'texas property code', 'texas occupations code', 'texas business code',
      'texas deceptive trade practices act', 'dtpa', 'texas law'
    ],
    'local': [
      'local', 'city', 'county', 'municipal', 'township', 'ordinance',
      'building code', 'zoning', 'permit', 'inspection', 'local law'
    ]
  };

  private readonly legalConcepts = {
    'obligations': [
      'must', 'shall', 'required', 'mandatory', 'obligation', 'duty',
      'responsibility', 'liable', 'accountable', 'bound'
    ],
    'prohibitions': [
      'cannot', 'shall not', 'prohibited', 'forbidden', 'unlawful',
      'illegal', 'violation', 'breach', 'non-compliance'
    ],
    'penalties': [
      'penalty', 'fine', 'sanction', 'punishment', 'damages', 'liability',
      'suspension', 'revocation', 'disciplinary action', 'enforcement'
    ],
    'deadlines': [
      'deadline', 'time limit', 'within', 'before', 'after', 'days',
      'weeks', 'months', 'immediately', 'promptly', 'timely'
    ],
    'procedures': [
      'procedure', 'process', 'step', 'requirement', 'method', 'protocol',
      'compliance', 'documentation', 'filing', 'notification'
    ]
  };

  private readonly contextIndicators = {
    'transactional': [
      'transaction', 'sale', 'purchase', 'closing', 'contract', 'agreement',
      'deal', 'negotiation', 'offer', 'acceptance'
    ],
    'regulatory': [
      'regulation', 'rule', 'law', 'statute', 'code', 'ordinance',
      'compliance', 'violation', 'enforcement', 'authority'
    ],
    'litigation': [
      'lawsuit', 'litigation', 'court', 'judge', 'attorney', 'legal action',
      'dispute', 'claim', 'damages', 'settlement'
    ],
    'advisory': [
      'advice', 'guidance', 'recommendation', 'best practice', 'should',
      'consider', 'suggest', 'recommend'
    ]
  };

  /**
   * Process a legal query and extract structured information
   */
  public processLegalQuery(query: string): LegalQuery {
    const normalizedQuery = this.normalizeQuery(query);
    
    const category = this.detectLegalCategories(normalizedQuery);
    const jurisdiction = this.detectJurisdiction(normalizedQuery);
    const keywords = this.extractLegalKeywords(normalizedQuery);

    return {
      originalQuery: query,
      category,
      jurisdiction,
      keywords
    };
  }

  /**
   * Normalize query for better processing
   */
  private normalizeQuery(query: string): string {
    return query
      .toLowerCase()
      .trim()
      // Normalize legal abbreviations
      .replace(/\bfha\b/g, 'fair housing act')
      .replace(/\bhud\b/g, 'housing urban development')
      .replace(/\bada\b/g, 'americans with disabilities act')
      .replace(/\bdtpa\b/g, 'deceptive trade practices act')
      .replace(/\btrec\b/g, 'texas real estate commission')
      .replace(/\btx\b/g, 'texas')
      // Normalize common legal terms
      .replace(/\bshall\b/g, 'must')
      .replace(/\bliable\b/g, 'responsible')
      .replace(/\bviolation\b/g, 'breach')
      // Remove extra whitespace
      .replace(/\s+/g, ' ');
  }

  /**
   * Detect legal categories from query
   */
  private detectLegalCategories(query: string): string[] {
    const detectedCategories: string[] = [];

    for (const [category, keywords] of Object.entries(this.legalCategories)) {
      const matchCount = keywords.filter(keyword => query.includes(keyword)).length;
      if (matchCount > 0) {
        detectedCategories.push(category);
      }
    }

    // If no specific categories detected, try to infer from context
    if (detectedCategories.length === 0) {
      detectedCategories.push(...this.inferCategoriesFromContext(query));
    }

    return detectedCategories;
  }

  /**
   * Infer categories from query context
   */
  private inferCategoriesFromContext(query: string): string[] {
    const inferred: string[] = [];

    // Check for transaction-related context
    if (query.includes('sale') || query.includes('purchase') || query.includes('contract')) {
      inferred.push('contract_law');
    }

    // Check for agent/broker context
    if (query.includes('agent') || query.includes('broker') || query.includes('license')) {
      inferred.push('license_law', 'agency_law');
    }

    // Check for property-related context
    if (query.includes('property') || query.includes('real estate')) {
      inferred.push('disclosure_requirements');
    }

    // Check for rental context
    if (query.includes('rent') || query.includes('lease') || query.includes('tenant')) {
      inferred.push('property_management');
    }

    return inferred;
  }

  /**
   * Detect applicable jurisdictions from query
   */
  private detectJurisdiction(query: string): string[] {
    const detectedJurisdictions: string[] = [];

    for (const [jurisdiction, keywords] of Object.entries(this.jurisdictions)) {
      const hasMatch = keywords.some(keyword => query.includes(keyword));
      if (hasMatch) {
        detectedJurisdictions.push(jurisdiction);
      }
    }

    // Default to Texas if no jurisdiction specified (since this is a Texas-focused system)
    if (detectedJurisdictions.length === 0) {
      detectedJurisdictions.push('texas');
    }

    return detectedJurisdictions;
  }

  /**
   * Extract legal keywords from query
   */
  private extractLegalKeywords(query: string): string[] {
    const keywords = new Set<string>();
    const words = query.split(/\s+/);

    // Extract legal concept keywords
    for (const [concept, conceptKeywords] of Object.entries(this.legalConcepts)) {
      for (const keyword of conceptKeywords) {
        if (query.includes(keyword)) {
          keywords.add(keyword);
          keywords.add(concept); // Add concept category
        }
      }
    }

    // Extract category-specific keywords
    for (const categoryKeywords of Object.values(this.legalCategories)) {
      for (const keyword of categoryKeywords) {
        if (query.includes(keyword)) {
          keywords.add(keyword);
        }
      }
    }

    // Extract legal phrases
    this.extractLegalPhrases(query, keywords);

    // Extract important single words
    for (const word of words) {
      if (this.isImportantLegalWord(word)) {
        keywords.add(word);
      }
    }

    return Array.from(keywords);
  }

  /**
   * Extract common legal phrases
   */
  private extractLegalPhrases(query: string, keywords: Set<string>): void {
    const legalPhrases = [
      'fair housing act',
      'americans with disabilities act',
      'deceptive trade practices act',
      'texas real estate commission',
      'material fact',
      'latent defect',
      'specific performance',
      'earnest money',
      'option period',
      'dual agency',
      'fiduciary duty',
      'continuing education',
      'disciplinary action',
      'title insurance',
      'environmental assessment',
      'deed restriction',
      'conditional use',
      'non-conforming use',
      'underground storage tank'
    ];

    for (const phrase of legalPhrases) {
      if (query.includes(phrase)) {
        keywords.add(phrase);
        // Also add individual significant words
        phrase.split(/\s+/).forEach(word => {
          if (word.length > 3 && !['the', 'and', 'with', 'act'].includes(word)) {
            keywords.add(word);
          }
        });
      }
    }
  }

  /**
   * Check if a word is legally significant
   */
  private isImportantLegalWord(word: string): boolean {
    const importantWords = [
      'contract', 'agreement', 'disclosure', 'liability', 'damages',
      'breach', 'default', 'termination', 'penalty', 'violation',
      'compliance', 'regulation', 'statute', 'ordinance', 'license',
      'fiduciary', 'agency', 'representation', 'confidentiality',
      'discrimination', 'harassment', 'accessibility', 'disability',
      'financing', 'mortgage', 'qualified', 'ability', 'repay',
      'property', 'management', 'tenant', 'landlord', 'eviction',
      'security', 'deposit', 'habitability', 'maintenance'
    ];

    return importantWords.includes(word) && word.length > 3;
  }

  /**
   * Analyze query context to determine the type of legal inquiry
   */
  public analyzeQueryContext(query: string): {
    contextType: 'transactional' | 'regulatory' | 'litigation' | 'advisory' | 'general';
    confidence: number;
    indicators: string[];
  } {
    const normalizedQuery = this.normalizeQuery(query);
    const contextScores: Record<string, number> = {};
    const foundIndicators: Record<string, string[]> = {};

    // Score each context type
    for (const [contextType, indicators] of Object.entries(this.contextIndicators)) {
      let score = 0;
      const found: string[] = [];

      for (const indicator of indicators) {
        if (normalizedQuery.includes(indicator)) {
          score += 1;
          found.push(indicator);
        }
      }

      contextScores[contextType] = score;
      foundIndicators[contextType] = found;
    }

    // Find the highest scoring context
    const maxScore = Math.max(...Object.values(contextScores));
    const bestContext = Object.keys(contextScores).find(
      context => contextScores[context] === maxScore
    ) || 'general';

    // Calculate confidence based on score and query length
    const queryWords = normalizedQuery.split(/\s+/).length;
    const confidence = maxScore > 0 ? Math.min(maxScore / queryWords * 2, 1.0) : 0.3;

    return {
      contextType: bestContext as any,
      confidence,
      indicators: foundIndicators[bestContext] || []
    };
  }

  /**
   * Extract legal entities and references from query
   */
  public extractLegalEntities(query: string): {
    statutes: string[];
    regulations: string[];
    cases: string[];
    agencies: string[];
    timeframes: string[];
  } {
    const normalizedQuery = this.normalizeQuery(query);

    // Extract statute references
    const statutes: string[] = [];
    const statutePatterns = [
      /texas\s+property\s+code/g,
      /texas\s+occupations\s+code/g,
      /texas\s+business\s+code/g,
      /fair\s+housing\s+act/g,
      /americans\s+with\s+disabilities\s+act/g,
      /deceptive\s+trade\s+practices\s+act/g
    ];

    for (const pattern of statutePatterns) {
      const matches = normalizedQuery.matchAll(pattern);
      for (const match of matches) {
        statutes.push(match[0]);
      }
    }

    // Extract regulation references
    const regulations: string[] = [];
    const regulationPatterns = [
      /trec\s+rule\s+\d+/g,
      /\d+\s+cfr\s+\d+/g,
      /section\s+\d+/g
    ];

    for (const pattern of regulationPatterns) {
      const matches = normalizedQuery.matchAll(pattern);
      for (const match of matches) {
        regulations.push(match[0]);
      }
    }

    // Extract case references (basic pattern)
    const cases: string[] = [];
    const casePattern = /\b[A-Z][a-z]+\s+v\.?\s+[A-Z][a-z]+\b/g;
    const caseMatches = normalizedQuery.matchAll(casePattern);
    for (const match of caseMatches) {
      cases.push(match[0]);
    }

    // Extract agency references
    const agencies: string[] = [];
    const agencyKeywords = [
      'trec', 'texas real estate commission', 'hud', 'epa', 'fha',
      'housing urban development', 'environmental protection agency'
    ];

    for (const agency of agencyKeywords) {
      if (normalizedQuery.includes(agency)) {
        agencies.push(agency);
      }
    }

    // Extract timeframes
    const timeframes: string[] = [];
    const timePatterns = [
      /\b\d+\s+days?\b/g,
      /\b\d+\s+weeks?\b/g,
      /\b\d+\s+months?\b/g,
      /\b\d+\s+years?\b/g,
      /\bwithin\s+\d+\s+\w+/g,
      /\bbefore\s+\w+/g,
      /\bafter\s+\w+/g
    ];

    for (const pattern of timePatterns) {
      const matches = normalizedQuery.matchAll(pattern);
      for (const match of matches) {
        timeframes.push(match[0]);
      }
    }

    return {
      statutes,
      regulations,
      cases,
      agencies,
      timeframes
    };
  }

  /**
   * Suggest related legal topics based on the query
   */
  public suggestRelatedTopics(query: string): string[] {
    const processedQuery = this.processLegalQuery(query);
    const suggestions = new Set<string>();

    // Add related categories
    for (const category of processedQuery.category) {
      const relatedCategories = this.getRelatedCategories(category);
      relatedCategories.forEach(related => suggestions.add(related));
    }

    // Add jurisdiction-specific suggestions
    for (const jurisdiction of processedQuery.jurisdiction) {
      const jurisdictionSuggestions = this.getJurisdictionSpecificTopics(jurisdiction);
      jurisdictionSuggestions.forEach(suggestion => suggestions.add(suggestion));
    }

    return Array.from(suggestions).slice(0, 10); // Limit to top 10 suggestions
  }

  /**
   * Get related legal categories
   */
  private getRelatedCategories(category: string): string[] {
    const relationships: Record<string, string[]> = {
      'fair_housing': ['agency_law', 'disclosure_requirements'],
      'seller_financing': ['contract_law', 'disclosure_requirements'],
      'property_management': ['fair_housing', 'contract_law'],
      'disclosure_requirements': ['contract_law', 'agency_law'],
      'contract_law': ['agency_law', 'closing_law'],
      'license_law': ['agency_law', 'fair_housing'],
      'agency_law': ['license_law', 'contract_law'],
      'closing_law': ['contract_law', 'disclosure_requirements'],
      'zoning_land_use': ['environmental_law', 'disclosure_requirements'],
      'environmental_law': ['disclosure_requirements', 'zoning_land_use']
    };

    return relationships[category] || [];
  }

  /**
   * Get jurisdiction-specific legal topics
   */
  private getJurisdictionSpecificTopics(jurisdiction: string): string[] {
    const topics: Record<string, string[]> = {
      'federal': [
        'Fair Housing Act compliance',
        'ADA requirements',
        'EPA regulations',
        'Dodd-Frank Act'
      ],
      'texas': [
        'TREC Rules and Regulations',
        'Texas Property Code',
        'DTPA compliance',
        'Texas Occupations Code'
      ],
      'local': [
        'Zoning ordinances',
        'Building codes',
        'Local disclosure requirements',
        'Municipal regulations'
      ]
    };

    return topics[jurisdiction] || [];
  }
}