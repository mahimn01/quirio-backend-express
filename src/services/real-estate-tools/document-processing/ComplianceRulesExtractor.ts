import logger from '../../../lib/logger';
import { ComplianceRule, Deadline, SystemDocument } from '../types';
import SystemDocumentParser from './SystemDocumentParser';

/**
 * ComplianceRulesExtractor - Extracts compliance rules from regulatory documents
 * Parses federal and Texas-specific compliance requirements for real estate transactions
 */
export class ComplianceRulesExtractor {
  private systemDocumentParser: typeof SystemDocumentParser;

  constructor() {
    this.systemDocumentParser = SystemDocumentParser;
  }

  /**
   * Extract all compliance rules from system documents
   * Processes federal and Texas-specific regulatory requirements
   */
  async extractComplianceRules(): Promise<ComplianceRule[]> {
    logger.info('Starting compliance rules extraction');
    
    try {
      // Load all system documents
      const documents = await this.systemDocumentParser.loadSystemDocuments();
      
      // Filter for compliance-related documents
      const complianceDocuments = documents.filter(doc => this.isComplianceDocument(doc));
      
      logger.info(`Processing ${complianceDocuments.length} compliance documents`);
      
      // Extract rules from each document
      const allRules: ComplianceRule[] = [];
      
      for (const doc of complianceDocuments) {
        try {
          const rules = await this.extractRulesFromDocument(doc);
          allRules.push(...rules);
        } catch (error) {
          logger.error(`Error extracting rules from document ${doc.id}:`, error);
        }
      }
      
      // Deduplicate and enhance rules
      const deduplicatedRules = this.deduplicateRules(allRules);
      const enhancedRules = await this.enhanceRules(deduplicatedRules);
      
      logger.info(`Compliance rules extraction completed: ${enhancedRules.length} rules extracted`);
      return enhancedRules;
      
    } catch (error) {
      logger.error('Error extracting compliance rules:', error);
      throw error;
    }
  }

  /**
   * Extract federal compliance requirements
   * Focuses on NAR Code, Fair Housing, and Lead Paint requirements
   */
  async extractFederalRequirements(documents: SystemDocument[]): Promise<ComplianceRule[]> {
    logger.info('Extracting federal compliance requirements');
    const federalRules: ComplianceRule[] = [];

    for (const doc of documents) {
      try {
        if (this.isFederalComplianceDocument(doc)) {
          const rules = await this.extractFederalRulesFromDocument(doc);
          federalRules.push(...rules);
        }
      } catch (error) {
        logger.error(`Error extracting federal rules from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${federalRules.length} federal compliance rules`);
    return federalRules;
  }

  /**
   * Extract Texas-specific compliance requirements
   * Focuses on TREC Rules and Commission regulations
   */
  async extractTexasRequirements(documents: SystemDocument[]): Promise<ComplianceRule[]> {
    logger.info('Extracting Texas compliance requirements');
    const texasRules: ComplianceRule[] = [];

    for (const doc of documents) {
      try {
        if (this.isTexasComplianceDocument(doc)) {
          const rules = await this.extractTexasRulesFromDocument(doc);
          texasRules.push(...rules);
        }
      } catch (error) {
        logger.error(`Error extracting Texas rules from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${texasRules.length} Texas compliance rules`);
    return texasRules;
  }

  /**
   * Parse regulatory requirements from document content
   * Extracts structured compliance information
   */
  parseRegulatoryRequirements(content: string, regulation: string): ComplianceRule[] {
    const rules: ComplianceRule[] = [];
    
    // Define regulation-specific patterns
    const regulationPatterns = this.getRegulatoryPatterns(regulation);
    
    for (const pattern of regulationPatterns) {
      const matches = content.match(pattern.regex);
      if (matches) {
        for (const match of matches) {
          const rule = this.createComplianceRuleFromMatch(match, regulation, pattern.type);
          if (rule) {
            rules.push(rule);
          }
        }
      }
    }
    
    return rules;
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Check if document contains compliance rules
   */
  private isComplianceDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    const complianceIndicators = [
      'regulation', 'compliance', 'requirement', 'rule', 'standard',
      'nar code', 'fair housing', 'trec', 'commission', 'federal',
      'lead paint', 'epa', 'hud', 'licensing', 'ethics'
    ];
    
    return complianceIndicators.some(indicator => 
      filename.includes(indicator) || content.includes(indicator)
    );
  }

  /**
   * Check if document contains federal compliance rules
   */
  private isFederalComplianceDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    const federalIndicators = [
      'federal', 'nar code', 'fair housing', 'lead paint', 'epa', 'hud',
      'national association', 'federal register', 'affirmatively furthering'
    ];
    
    return federalIndicators.some(indicator => 
      filename.includes(indicator) || content.includes(indicator)
    );
  }

  /**
   * Check if document contains Texas-specific compliance rules
   */
  private isTexasComplianceDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    const texasIndicators = [
      'texas', 'trec', 'commission', 'state', 'tx', 'texas real estate',
      'texas association', 'texas property', 'seller financing regulation'
    ];
    
    return texasIndicators.some(indicator => 
      filename.includes(indicator) || content.includes(indicator)
    );
  }

  /**
   * Extract rules from a single document
   */
  private async extractRulesFromDocument(doc: SystemDocument): Promise<ComplianceRule[]> {
    const rules: ComplianceRule[] = [];
    const content = doc.content;
    
    // Identify regulation types in the document
    const regulations = this.identifyRegulations(content);
    
    for (const regulation of regulations) {
      const regulationRules = this.parseRegulatoryRequirements(content, regulation);
      rules.push(...regulationRules);
    }
    
    // If no specific regulations identified, extract general compliance rules
    if (rules.length === 0) {
      const generalRules = await this.extractGeneralComplianceRules(doc);
      rules.push(...generalRules);
    }
    
    return rules;
  }

  /**
   * Extract federal rules from a document
   */
  private async extractFederalRulesFromDocument(doc: SystemDocument): Promise<ComplianceRule[]> {
    const rules: ComplianceRule[] = [];
    const content = doc.content;
    
    // NAR Code rules
    const narRules = this.extractNarCodeRules(content, doc);
    rules.push(...narRules);
    
    // Fair Housing rules
    const fairHousingRules = this.extractFairHousingRules(content, doc);
    rules.push(...fairHousingRules);
    
    // Lead Paint rules
    const leadPaintRules = this.extractLeadPaintRules(content, doc);
    rules.push(...leadPaintRules);
    
    return rules;
  }

  /**
   * Extract Texas rules from a document
   */
  private async extractTexasRulesFromDocument(doc: SystemDocument): Promise<ComplianceRule[]> {
    const rules: ComplianceRule[] = [];
    const content = doc.content;
    
    // TREC Rules
    const trecRules = this.extractTrecRules(content, doc);
    rules.push(...trecRules);
    
    // Commission regulations
    const commissionRules = this.extractCommissionRules(content, doc);
    rules.push(...commissionRules);
    
    // Seller financing regulations
    const sellerFinancingRules = this.extractSellerFinancingRules(content, doc);
    rules.push(...sellerFinancingRules);
    
    return rules;
  }

  /**
   * Identify regulation types in content
   */
  private identifyRegulations(content: string): string[] {
    const regulations = new Set<string>();
    const contentLower = content.toLowerCase();
    
    const regulationMap = {
      'NAR Code': ['nar code', 'national association of realtors', 'realtor code'],
      'Fair Housing': ['fair housing', 'housing discrimination', 'equal housing'],
      'Lead Paint': ['lead paint', 'lead-based paint', 'epa disclosure'],
      'TREC Rules': ['trec', 'texas real estate commission', 'commission rules'],
      'Seller Financing': ['seller financing', 'owner financing', 'installment sale'],
      'Property Management': ['property management', 'landlord', 'tenant', 'rental']
    };
    
    for (const [regulation, indicators] of Object.entries(regulationMap)) {
      if (indicators.some(indicator => contentLower.includes(indicator))) {
        regulations.add(regulation);
      }
    }
    
    return Array.from(regulations);
  }

  /**
   * Get regulatory patterns for specific regulation types
   */
  private getRegulatoryPatterns(regulation: string): Array<{regex: RegExp, type: string}> {
    const patterns: Record<string, Array<{regex: RegExp, type: string}>> = {
      'NAR Code': [
        { regex: /Article\s+\d+[:\.]?\s*(.+?)(?=Article|\n\n|$)/gis, type: 'article' },
        { regex: /Standard\s+of\s+Practice\s+\d+-\d+[:\.]?\s*(.+?)(?=Standard|\n\n|$)/gis, type: 'standard' },
        { regex: /REALTORS®?\s+shall\s+(.+?)(?=\.|$)/gi, type: 'obligation' }
      ],
      'Fair Housing': [
        { regex: /prohibited\s+practices?[:\.]?\s*(.+?)(?=\n\n|$)/gis, type: 'prohibition' },
        { regex: /discrimination\s+based\s+on\s+(.+?)(?=\.|$)/gi, type: 'discrimination' },
        { regex: /reasonable\s+accommodation\s+(.+?)(?=\.|$)/gi, type: 'accommodation' }
      ],
      'Lead Paint': [
        { regex: /disclosure\s+requirements?\s*[:\.]?\s*(.+?)(?=\n\n|$)/gis, type: 'disclosure' },
        { regex: /pre-1978\s+(.+?)(?=\.|$)/gi, type: 'age_requirement' },
        { regex: /EPA\s+requirements?\s*[:\.]?\s*(.+?)(?=\n\n|$)/gis, type: 'epa_requirement' }
      ],
      'TREC Rules': [
        { regex: /Rule\s+\d+[:\.]?\s*(.+?)(?=Rule|\n\n|$)/gis, type: 'rule' },
        { regex: /licensee\s+shall\s+(.+?)(?=\.|$)/gi, type: 'licensee_obligation' },
        { regex: /commission\s+requires?\s+(.+?)(?=\.|$)/gi, type: 'commission_requirement' }
      ],
      'Seller Financing': [
        { regex: /seller\s+financing\s+(.+?)(?=\.|$)/gi, type: 'financing_rule' },
        { regex: /installment\s+sale\s+(.+?)(?=\.|$)/gi, type: 'installment_rule' },
        { regex: /owner\s+financing\s+(.+?)(?=\.|$)/gi, type: 'owner_financing' }
      ]
    };
    
    return patterns[regulation] || [];
  }

  /**
   * Create compliance rule from regex match
   */
  private createComplianceRuleFromMatch(match: string, regulation: string, type: string): ComplianceRule | null {
    try {
      const ruleId = `${regulation.replace(/\s+/g, '_').toUpperCase()}_${type.toUpperCase()}_${Date.now()}`;
      const scenario = this.extractScenario(match);
      const requirements = this.extractRequirements(match);
      const deadlines = this.extractDeadlines(match);
      const penalties = this.extractPenalties(match);
      const jurisdiction = this.determineJurisdiction(regulation);
      const priority = this.determinePriority(regulation, type);

      return {
        ruleId,
        regulation,
        scenario,
        requirements,
        deadlines,
        penalties,
        source: 'extracted',
        jurisdiction,
        priority,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error creating compliance rule from match:`, error);
      return null;
    }
  }

  /**
   * Extract NAR Code rules
   */
  private extractNarCodeRules(content: string, doc: SystemDocument): ComplianceRule[] {
    const rules: ComplianceRule[] = [];
    
    // Extract Article-based rules
    const articlePattern = /Article\s+(\d+)[:\.]?\s*(.+?)(?=Article|\n\n|$)/gis;
    let match;
    
    while ((match = articlePattern.exec(content)) !== null) {
      const articleNumber = match[1];
      const articleContent = match[2];
      
      const rule: ComplianceRule = {
        ruleId: `NAR_ARTICLE_${articleNumber}_${Date.now()}`,
        regulation: 'NAR Code',
        scenario: `Article ${articleNumber} compliance`,
        requirements: this.extractRequirements(articleContent),
        deadlines: this.extractDeadlines(articleContent),
        penalties: this.extractPenalties(articleContent),
        source: doc.id,
        jurisdiction: 'federal',
        priority: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      rules.push(rule);
    }
    
    return rules;
  }

  /**
   * Extract Fair Housing rules
   */
  private extractFairHousingRules(content: string, doc: SystemDocument): ComplianceRule[] {
    const rules: ComplianceRule[] = [];
    
    // Extract prohibited practices
    const prohibitionPattern = /prohibited\s+practices?[:\.]?\s*(.+?)(?=\n\n|$)/gis;
    let match;
    
    while ((match = prohibitionPattern.exec(content)) !== null) {
      const prohibitionContent = match[1];
      
      const rule: ComplianceRule = {
        ruleId: `FAIR_HOUSING_PROHIBITION_${Date.now()}`,
        regulation: 'Fair Housing',
        scenario: 'Housing discrimination prevention',
        requirements: this.extractRequirements(prohibitionContent),
        deadlines: [],
        penalties: this.extractPenalties(prohibitionContent),
        source: doc.id,
        jurisdiction: 'federal',
        priority: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      rules.push(rule);
    }
    
    return rules;
  }

  /**
   * Extract Lead Paint rules
   */
  private extractLeadPaintRules(content: string, doc: SystemDocument): ComplianceRule[] {
    const rules: ComplianceRule[] = [];
    
    // Extract disclosure requirements
    const disclosurePattern = /disclosure\s+requirements?\s*[:\.]?\s*(.+?)(?=\n\n|$)/gis;
    let match;
    
    while ((match = disclosurePattern.exec(content)) !== null) {
      const disclosureContent = match[1];
      
      const rule: ComplianceRule = {
        ruleId: `LEAD_PAINT_DISCLOSURE_${Date.now()}`,
        regulation: 'Lead Paint',
        scenario: 'Pre-1978 property disclosure',
        requirements: this.extractRequirements(disclosureContent),
        deadlines: this.extractDeadlines(disclosureContent),
        penalties: this.extractPenalties(disclosureContent),
        source: doc.id,
        jurisdiction: 'federal',
        priority: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      rules.push(rule);
    }
    
    return rules;
  }

  /**
   * Extract TREC rules
   */
  private extractTrecRules(content: string, doc: SystemDocument): ComplianceRule[] {
    const rules: ComplianceRule[] = [];
    
    // Extract rule-based requirements
    const rulePattern = /Rule\s+(\d+(?:\.\d+)?)[:\.]?\s*(.+?)(?=Rule|\n\n|$)/gis;
    let match;
    
    while ((match = rulePattern.exec(content)) !== null) {
      const ruleNumber = match[1];
      const ruleContent = match[2];
      
      const rule: ComplianceRule = {
        ruleId: `TREC_RULE_${ruleNumber.replace('.', '_')}_${Date.now()}`,
        regulation: 'TREC Rules',
        scenario: `Rule ${ruleNumber} compliance`,
        requirements: this.extractRequirements(ruleContent),
        deadlines: this.extractDeadlines(ruleContent),
        penalties: this.extractPenalties(ruleContent),
        source: doc.id,
        jurisdiction: 'texas',
        priority: 2,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      rules.push(rule);
    }
    
    return rules;
  }

  /**
   * Extract Commission rules
   */
  private extractCommissionRules(content: string, doc: SystemDocument): ComplianceRule[] {
    const rules: ComplianceRule[] = [];
    
    // Extract commission requirements
    const commissionPattern = /commission\s+requires?\s+(.+?)(?=\.|$)/gi;
    let match;
    
    while ((match = commissionPattern.exec(content)) !== null) {
      const requirement = match[1];
      
      const rule: ComplianceRule = {
        ruleId: `COMMISSION_REQUIREMENT_${Date.now()}`,
        regulation: 'TREC Rules',
        scenario: 'Commission requirement',
        requirements: [requirement],
        deadlines: [],
        penalties: [],
        source: doc.id,
        jurisdiction: 'texas',
        priority: 2,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      rules.push(rule);
    }
    
    return rules;
  }

  /**
   * Extract Seller Financing rules
   */
  private extractSellerFinancingRules(content: string, doc: SystemDocument): ComplianceRule[] {
    const rules: ComplianceRule[] = [];
    
    // Extract seller financing requirements
    const financingPattern = /seller\s+financing\s+(.+?)(?=\.|$)/gi;
    let match;
    
    while ((match = financingPattern.exec(content)) !== null) {
      const requirement = match[1];
      
      const rule: ComplianceRule = {
        ruleId: `SELLER_FINANCING_${Date.now()}`,
        regulation: 'Seller Financing',
        scenario: 'Seller financing transaction',
        requirements: [requirement],
        deadlines: this.extractDeadlines(match[0]),
        penalties: this.extractPenalties(content),
        source: doc.id,
        jurisdiction: 'texas',
        priority: 3,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      rules.push(rule);
    }
    
    return rules;
  }

  /**
   * Extract general compliance rules when specific regulations aren't identified
   */
  private async extractGeneralComplianceRules(doc: SystemDocument): Promise<ComplianceRule[]> {
    const rules: ComplianceRule[] = [];
    const content = doc.content;
    
    // Extract general requirement patterns
    const requirementPatterns = [
      /must\s+(.+?)(?=\.|$)/gi,
      /shall\s+(.+?)(?=\.|$)/gi,
      /required\s+to\s+(.+?)(?=\.|$)/gi,
      /obligation\s+to\s+(.+?)(?=\.|$)/gi
    ];
    
    for (const pattern of requirementPatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const requirement = match[1];
        
        const rule: ComplianceRule = {
          ruleId: `GENERAL_COMPLIANCE_${Date.now()}`,
          regulation: 'General Compliance',
          scenario: 'General real estate compliance',
          requirements: [requirement],
          deadlines: [],
          penalties: [],
          source: doc.id,
          jurisdiction: 'both',
          priority: 3,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        rules.push(rule);
      }
    }
    
    return rules;
  }

  /**
   * Extract scenario from rule text
   */
  private extractScenario(ruleText: string): string {
    const scenarioPatterns = [
      /applies\s+to\s+(.+?)(?=\.|$)/i,
      /when\s+(.+?)(?=\.|$)/i,
      /in\s+case\s+of\s+(.+?)(?=\.|$)/i,
      /for\s+(.+?)(?=\.|$)/i
    ];

    for (const pattern of scenarioPatterns) {
      const match = pattern.exec(ruleText);
      if (match) {
        return match[1].trim();
      }
    }

    return 'general compliance';
  }

  /**
   * Extract requirements from rule text
   */
  private extractRequirements(ruleText: string): string[] {
    const requirements: string[] = [];
    
    const requirementPatterns = [
      /must\s+(.+?)(?=\.|$)/gi,
      /shall\s+(.+?)(?=\.|$)/gi,
      /required\s+to\s+(.+?)(?=\.|$)/gi,
      /obligation\s+to\s+(.+?)(?=\.|$)/gi,
      /responsible\s+for\s+(.+?)(?=\.|$)/gi
    ];

    for (const pattern of requirementPatterns) {
      let match;
      while ((match = pattern.exec(ruleText)) !== null) {
        requirements.push(match[1].trim());
      }
    }

    return requirements;
  }

  /**
   * Extract deadlines from rule text
   */
  private extractDeadlines(ruleText: string): Deadline[] {
    const deadlines: Deadline[] = [];
    
    const deadlinePatterns = [
      /within\s+(\d+)\s+(days?|hours?|weeks?)/gi,
      /before\s+(.+?)(?=\.|$)/gi,
      /by\s+(.+?)(?=\.|$)/gi,
      /no\s+later\s+than\s+(.+?)(?=\.|$)/gi
    ];

    for (const pattern of deadlinePatterns) {
      let match;
      while ((match = pattern.exec(ruleText)) !== null) {
        deadlines.push({
          requirement: 'compliance',
          timeframe: match[0],
          consequences: 'non-compliance penalty'
        });
      }
    }

    return deadlines;
  }

  /**
   * Extract penalties from rule text
   */
  private extractPenalties(ruleText: string): string[] {
    const penalties: string[] = [];
    
    const penaltyPatterns = [
      /penalty.*?(?=\.|$)/gi,
      /fine.*?(?=\.|$)/gi,
      /violation.*?(?=\.|$)/gi,
      /consequences.*?(?=\.|$)/gi,
      /disciplinary\s+action.*?(?=\.|$)/gi,
      /suspension.*?(?=\.|$)/gi,
      /revocation.*?(?=\.|$)/gi
    ];

    for (const pattern of penaltyPatterns) {
      let match;
      while ((match = pattern.exec(ruleText)) !== null) {
        penalties.push(match[0].trim());
      }
    }

    return penalties;
  }

  /**
   * Determine jurisdiction based on regulation type
   */
  private determineJurisdiction(regulation: string): 'federal' | 'texas' | 'both' {
    const federalRegulations = ['NAR Code', 'Fair Housing', 'Lead Paint'];
    const texasRegulations = ['TREC Rules', 'Seller Financing', 'Commission'];
    
    if (federalRegulations.includes(regulation)) return 'federal';
    if (texasRegulations.includes(regulation)) return 'texas';
    
    return 'both';
  }

  /**
   * Determine priority based on regulation and type
   */
  private determinePriority(regulation: string, type: string): number {
    const priorityMap: Record<string, number> = {
      'Fair Housing': 1,
      'Lead Paint': 1,
      'NAR Code': 2,
      'TREC Rules': 2,
      'Seller Financing': 3,
      'General Compliance': 3
    };
    
    const basePriority = priorityMap[regulation] || 3;
    
    // Adjust priority based on type
    if (type === 'prohibition' || type === 'disclosure') {
      return Math.max(1, basePriority - 1);
    }
    
    return basePriority;
  }

  /**
   * Deduplicate rules based on content similarity
   */
  private deduplicateRules(rules: ComplianceRule[]): ComplianceRule[] {
    const uniqueRules: ComplianceRule[] = [];
    const seenRules = new Set<string>();
    
    for (const rule of rules) {
      const ruleSignature = this.createRuleSignature(rule);
      
      if (!seenRules.has(ruleSignature)) {
        seenRules.add(ruleSignature);
        uniqueRules.push(rule);
      }
    }
    
    logger.info(`Deduplicated ${rules.length} rules to ${uniqueRules.length} unique rules`);
    return uniqueRules;
  }

  /**
   * Create a signature for rule deduplication
   */
  private createRuleSignature(rule: ComplianceRule): string {
    const key = `${rule.regulation}_${rule.scenario}_${rule.requirements.join('_')}`;
    return key.toLowerCase().replace(/\s+/g, '_');
  }

  /**
   * Enhance rules with additional metadata and relationships
   */
  private async enhanceRules(rules: ComplianceRule[]): Promise<ComplianceRule[]> {
    logger.info('Enhancing compliance rules with additional metadata');
    
    const enhancedRules = rules.map(rule => {
      // Add enhanced metadata
      const enhanced = {
        ...rule,
        // Add any additional enhancements here
      };
      
      return enhanced;
    });
    
    return enhancedRules;
  }
}

export default new ComplianceRulesExtractor();