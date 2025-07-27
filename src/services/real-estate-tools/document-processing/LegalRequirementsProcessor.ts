import logger from '../../../lib/logger';
import { LegalRequirement, SystemDocument } from '../types';
import SystemDocumentParser from './SystemDocumentParser';

/**
 * LegalRequirementsProcessor - Processes legal documents to extract legal requirements
 * Extracts obligations, penalties, and compliance steps from legal documents
 */
export class LegalRequirementsProcessor {
  private systemDocumentParser: typeof SystemDocumentParser;

  constructor() {
    this.systemDocumentParser = SystemDocumentParser;
  }

  /**
   * Process all legal requirements from system documents
   * Extracts obligations, penalties, and compliance steps
   */
  async processLegalRequirements(): Promise<LegalRequirement[]> {
    logger.info('Starting legal requirements processing');
    
    try {
      // Load all system documents
      const documents = await this.systemDocumentParser.loadSystemDocuments();
      
      // Filter for legal documents
      const legalDocuments = documents.filter(doc => this.isLegalDocument(doc));
      
      logger.info(`Processing ${legalDocuments.length} legal documents`);
      
      // Extract requirements from each document
      const allRequirements: LegalRequirement[] = [];
      
      for (const doc of legalDocuments) {
        try {
          const requirements = await this.extractRequirementsFromDocument(doc);
          allRequirements.push(...requirements);
        } catch (error) {
          logger.error(`Error extracting requirements from document ${doc.id}:`, error);
        }
      }
      
      // Process and enhance requirements
      const processedRequirements = await this.processAndEnhanceRequirements(allRequirements);
      
      logger.info(`Legal requirements processing completed: ${processedRequirements.length} requirements extracted`);
      return processedRequirements;
      
    } catch (error) {
      logger.error('Error processing legal requirements:', error);
      throw error;
    }
  }

  /**
   * Extract legal obligations from documents
   * Identifies specific legal obligations and their contexts
   */
  async extractLegalObligations(documents: SystemDocument[]): Promise<LegalRequirement[]> {
    logger.info('Extracting legal obligations');
    const obligations: LegalRequirement[] = [];

    for (const doc of documents) {
      try {
        if (this.containsLegalObligations(doc)) {
          const docObligations = await this.extractObligationsFromDocument(doc);
          obligations.push(...docObligations);
        }
      } catch (error) {
        logger.error(`Error extracting obligations from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${obligations.length} legal obligations`);
    return obligations;
  }

  /**
   * Extract penalties and consequences from legal documents
   * Identifies penalties for non-compliance with legal requirements
   */
  async extractPenalties(documents: SystemDocument[]): Promise<LegalRequirement[]> {
    logger.info('Extracting penalties and consequences');
    const penaltyRequirements: LegalRequirement[] = [];

    for (const doc of documents) {
      try {
        if (this.containsPenalties(doc)) {
          const penalties = await this.extractPenaltiesFromDocument(doc);
          penaltyRequirements.push(...penalties);
        }
      } catch (error) {
        logger.error(`Error extracting penalties from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${penaltyRequirements.length} penalty requirements`);
    return penaltyRequirements;
  }

  /**
   * Extract compliance steps from legal documents
   * Identifies step-by-step compliance procedures
   */
  async extractComplianceSteps(documents: SystemDocument[]): Promise<LegalRequirement[]> {
    logger.info('Extracting compliance steps');
    const complianceRequirements: LegalRequirement[] = [];

    for (const doc of documents) {
      try {
        if (this.containsComplianceSteps(doc)) {
          const steps = await this.extractStepsFromDocument(doc);
          complianceRequirements.push(...steps);
        }
      } catch (error) {
        logger.error(`Error extracting compliance steps from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${complianceRequirements.length} compliance step requirements`);
    return complianceRequirements;
  }

  /**
   * Parse legal document content for structured requirements
   * Extracts structured legal information from document text
   */
  parseLegalDocumentContent(content: string, category: string): LegalRequirement[] {
    const requirements: LegalRequirement[] = [];
    
    // Define category-specific parsing patterns
    const categoryPatterns = this.getCategoryPatterns(category);
    
    for (const pattern of categoryPatterns) {
      const matches = this.extractMatches(content, pattern);
      for (const match of matches) {
        const requirement = this.createLegalRequirementFromMatch(match, category);
        if (requirement) {
          requirements.push(requirement);
        }
      }
    }
    
    return requirements;
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Check if document contains legal requirements
   */
  private isLegalDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    const legalIndicators = [
      'legal', 'law', 'statute', 'regulation', 'requirement', 'obligation',
      'penalty', 'fine', 'violation', 'compliance', 'shall', 'must',
      'seller financing', 'property management', 'fair housing',
      'contract', 'agreement', 'purchase', 'sale', 'lease'
    ];
    
    return legalIndicators.some(indicator => 
      filename.includes(indicator) || content.includes(indicator)
    );
  }

  /**
   * Extract requirements from a single document
   */
  private async extractRequirementsFromDocument(doc: SystemDocument): Promise<LegalRequirement[]> {
    const requirements: LegalRequirement[] = [];
    const content = doc.content;
    
    // Identify legal categories in the document
    const categories = this.identifyLegalCategories(content);
    
    for (const category of categories) {
      const categoryRequirements = this.parseLegalDocumentContent(content, category);
      
      // Set document source for all requirements
      const enhancedRequirements = categoryRequirements.map(req => ({
        ...req,
        source: doc.id
      }));
      
      requirements.push(...enhancedRequirements);
    }
    
    // If no specific categories identified, extract general legal requirements
    if (requirements.length === 0) {
      const generalRequirements = await this.extractGeneralLegalRequirements(doc);
      requirements.push(...generalRequirements);
    }
    
    return requirements;
  }

  /**
   * Check if document contains legal obligations
   */
  private containsLegalObligations(doc: SystemDocument): boolean {
    const content = doc.content.toLowerCase();
    const obligationIndicators = [
      'shall', 'must', 'required to', 'obligation to', 'duty to',
      'responsible for', 'liable for', 'bound to'
    ];
    
    return obligationIndicators.some(indicator => content.includes(indicator));
  }

  /**
   * Check if document contains penalties
   */
  private containsPenalties(doc: SystemDocument): boolean {
    const content = doc.content.toLowerCase();
    const penaltyIndicators = [
      'penalty', 'fine', 'violation', 'punishment', 'sanction',
      'disciplinary action', 'consequences', 'liable for damages'
    ];
    
    return penaltyIndicators.some(indicator => content.includes(indicator));
  }

  /**
   * Check if document contains compliance steps
   */
  private containsComplianceSteps(doc: SystemDocument): boolean {
    const content = doc.content.toLowerCase();
    const stepIndicators = [
      'step', 'procedure', 'process', 'first', 'then', 'next',
      'finally', 'compliance', 'follow', 'complete'
    ];
    
    return stepIndicators.some(indicator => content.includes(indicator));
  }

  /**
   * Extract obligations from a document
   */
  private async extractObligationsFromDocument(doc: SystemDocument): Promise<LegalRequirement[]> {
    const obligations: LegalRequirement[] = [];
    const content = doc.content;
    
    // Extract obligation patterns
    const obligationPatterns = [
      /shall\s+(.+?)(?=\.|$)/gi,
      /must\s+(.+?)(?=\.|$)/gi,
      /required\s+to\s+(.+?)(?=\.|$)/gi,
      /obligation\s+to\s+(.+?)(?=\.|$)/gi,
      /duty\s+to\s+(.+?)(?=\.|$)/gi
    ];
    
    for (const pattern of obligationPatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const obligation = match[1].trim();
        
        const requirement: LegalRequirement = {
          requirementId: `OBLIGATION_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          category: this.determineObligationCategory(obligation),
          obligation,
          applicableScenarios: this.extractApplicableScenarios(match[0]),
          jurisdiction: this.determineJurisdiction(content),
          penalties: [],
          complianceSteps: [],
          source: doc.id,
          lastUpdated: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        obligations.push(requirement);
      }
    }
    
    return obligations;
  }

  /**
   * Extract penalties from a document
   */
  private async extractPenaltiesFromDocument(doc: SystemDocument): Promise<LegalRequirement[]> {
    const penaltyRequirements: LegalRequirement[] = [];
    const content = doc.content;
    
    // Extract penalty patterns
    const penaltyPatterns = [
      /penalty\s+(?:of\s+)?(.+?)(?=\.|$)/gi,
      /fine\s+(?:of\s+)?(.+?)(?=\.|$)/gi,
      /violation\s+(?:of\s+)?(.+?)(?=\.|$)/gi,
      /consequences\s+(?:of\s+)?(.+?)(?=\.|$)/gi
    ];
    
    for (const pattern of penaltyPatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const penaltyDescription = match[1].trim();
        
        const requirement: LegalRequirement = {
          requirementId: `PENALTY_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          category: 'penalty',
          obligation: `Avoid penalty: ${penaltyDescription}`,
          applicableScenarios: this.extractApplicableScenarios(match[0]),
          jurisdiction: this.determineJurisdiction(content),
          penalties: [penaltyDescription],
          complianceSteps: [],
          source: doc.id,
          lastUpdated: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        penaltyRequirements.push(requirement);
      }
    }
    
    return penaltyRequirements;
  }

  /**
   * Extract compliance steps from a document
   */
  private async extractStepsFromDocument(doc: SystemDocument): Promise<LegalRequirement[]> {
    const stepRequirements: LegalRequirement[] = [];
    const content = doc.content;
    
    // Extract step patterns
    const stepPatterns = [
      /step\s+(\d+)[:\.]?\s*(.+?)(?=step\s+\d+|\n\n|$)/gis,
      /(\d+)\.\s+(.+?)(?=\d+\.|$)/gi,
      /first[,\s]+(.+?)(?=second|then|\n\n|$)/gis,
      /then[,\s]+(.+?)(?=then|finally|\n\n|$)/gis,
      /finally[,\s]+(.+?)(?=\n\n|$)/gis
    ];
    
    for (const pattern of stepPatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const stepDescription = match[2] || match[1];
        
        const requirement: LegalRequirement = {
          requirementId: `COMPLIANCE_STEP_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          category: 'compliance',
          obligation: `Complete step: ${stepDescription.trim()}`,
          applicableScenarios: this.extractApplicableScenarios(match[0]),
          jurisdiction: this.determineJurisdiction(content),
          penalties: [],
          complianceSteps: [stepDescription.trim()],
          source: doc.id,
          lastUpdated: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        stepRequirements.push(requirement);
      }
    }
    
    return stepRequirements;
  }

  /**
   * Identify legal categories in content
   */
  private identifyLegalCategories(content: string): string[] {
    const categories = new Set<string>();
    const contentLower = content.toLowerCase();
    
    const categoryMap = {
      'fair housing': ['fair housing', 'housing discrimination', 'equal housing'],
      'seller financing': ['seller financing', 'owner financing', 'installment sale'],
      'property management': ['property management', 'landlord', 'tenant', 'rental'],
      'licensing': ['license', 'licensing', 'real estate license', 'agent license'],
      'disclosure': ['disclosure', 'disclose', 'inform', 'notify'],
      'contract': ['contract', 'agreement', 'purchase', 'sale', 'lease'],
      'ethics': ['ethics', 'ethical', 'professional conduct', 'standards'],
      'fiduciary': ['fiduciary', 'fiduciary duty', 'trust', 'loyalty']
    };
    
    for (const [category, indicators] of Object.entries(categoryMap)) {
      if (indicators.some(indicator => contentLower.includes(indicator))) {
        categories.add(category);
      }
    }
    
    return Array.from(categories);
  }

  /**
   * Get category-specific parsing patterns
   */
  private getCategoryPatterns(category: string): Array<{regex: RegExp, type: string}> {
    const patterns: Record<string, Array<{regex: RegExp, type: string}>> = {
      'fair housing': [
        { regex: /discrimination\s+based\s+on\s+(.+?)(?=\.|$)/gi, type: 'discrimination' },
        { regex: /prohibited\s+practices?\s*[:\.]?\s*(.+?)(?=\n\n|$)/gis, type: 'prohibition' },
        { regex: /reasonable\s+accommodation\s+(.+?)(?=\.|$)/gi, type: 'accommodation' }
      ],
      'seller financing': [
        { regex: /seller\s+financing\s+(.+?)(?=\.|$)/gi, type: 'financing_rule' },
        { regex: /installment\s+sale\s+(.+?)(?=\.|$)/gi, type: 'installment_rule' },
        { regex: /owner\s+financing\s+(.+?)(?=\.|$)/gi, type: 'owner_financing' }
      ],
      'property management': [
        { regex: /landlord\s+(.+?)(?=\.|$)/gi, type: 'landlord_duty' },
        { regex: /tenant\s+(.+?)(?=\.|$)/gi, type: 'tenant_right' },
        { regex: /rental\s+(.+?)(?=\.|$)/gi, type: 'rental_requirement' }
      ],
      'licensing': [
        { regex: /license\s+(.+?)(?=\.|$)/gi, type: 'license_requirement' },
        { regex: /continuing\s+education\s+(.+?)(?=\.|$)/gi, type: 'education_requirement' },
        { regex: /renewal\s+(.+?)(?=\.|$)/gi, type: 'renewal_requirement' }
      ],
      'disclosure': [
        { regex: /must\s+disclose\s+(.+?)(?=\.|$)/gi, type: 'disclosure_requirement' },
        { regex: /material\s+fact\s+(.+?)(?=\.|$)/gi, type: 'material_fact' },
        { regex: /known\s+defect\s+(.+?)(?=\.|$)/gi, type: 'defect_disclosure' }
      ]
    };
    
    return patterns[category] || [];
  }

  /**
   * Extract matches using pattern
   */
  private extractMatches(content: string, pattern: {regex: RegExp, type: string}): Array<{text: string, type: string}> {
    const matches: Array<{text: string, type: string}> = [];
    let match;
    
    while ((match = pattern.regex.exec(content)) !== null) {
      matches.push({
        text: match[0],
        type: pattern.type
      });
    }
    
    return matches;
  }

  /**
   * Create legal requirement from match
   */
  private createLegalRequirementFromMatch(match: {text: string, type: string}, category: string): LegalRequirement | null {
    try {
      const requirementId = `${category.replace(/\s+/g, '_').toUpperCase()}_${match.type.toUpperCase()}_${Date.now()}`;
      const obligation = this.extractObligation(match.text);
      const applicableScenarios = this.extractApplicableScenarios(match.text);
      const jurisdiction = this.determineJurisdiction(match.text);
      const penalties = this.extractPenaltiesFromText(match.text);
      const complianceSteps = this.extractComplianceStepsFromText(match.text);

      return {
        requirementId,
        category,
        obligation,
        applicableScenarios,
        jurisdiction,
        penalties,
        complianceSteps,
        source: 'extracted',
        lastUpdated: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error creating legal requirement from match:`, error);
      return null;
    }
  }

  /**
   * Extract general legal requirements when specific categories aren't identified
   */
  private async extractGeneralLegalRequirements(doc: SystemDocument): Promise<LegalRequirement[]> {
    const requirements: LegalRequirement[] = [];
    const content = doc.content;
    
    // Extract general legal obligation patterns
    const generalPatterns = [
      /must\s+(.+?)(?=\.|$)/gi,
      /shall\s+(.+?)(?=\.|$)/gi,
      /required\s+to\s+(.+?)(?=\.|$)/gi,
      /prohibited\s+from\s+(.+?)(?=\.|$)/gi
    ];
    
    for (const pattern of generalPatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const obligation = match[1].trim();
        
        const requirement: LegalRequirement = {
          requirementId: `GENERAL_LEGAL_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          category: 'general',
          obligation,
          applicableScenarios: this.extractApplicableScenarios(match[0]),
          jurisdiction: this.determineJurisdiction(content),
          penalties: [],
          complianceSteps: [],
          source: doc.id,
          lastUpdated: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        requirements.push(requirement);
      }
    }
    
    return requirements;
  }

  /**
   * Determine obligation category based on content
   */
  private determineObligationCategory(obligation: string): string {
    const obligationLower = obligation.toLowerCase();
    
    const categoryMap = {
      'disclosure': ['disclose', 'inform', 'notify', 'reveal'],
      'fair housing': ['discriminate', 'housing', 'equal', 'protected class'],
      'licensing': ['license', 'continuing education', 'renewal'],
      'fiduciary': ['fiduciary', 'loyalty', 'trust', 'client'],
      'contract': ['contract', 'agreement', 'terms', 'conditions'],
      'property management': ['tenant', 'landlord', 'rental', 'lease']
    };
    
    for (const [category, indicators] of Object.entries(categoryMap)) {
      if (indicators.some(indicator => obligationLower.includes(indicator))) {
        return category;
      }
    }
    
    return 'general';
  }

  /**
   * Extract applicable scenarios from text
   */
  private extractApplicableScenarios(text: string): string[] {
    const scenarios: string[] = [];
    
    const scenarioPatterns = [
      /applies\s+to\s+(.+?)(?=\.|$)/gi,
      /when\s+(.+?)(?=\.|$)/gi,
      /in\s+case\s+of\s+(.+?)(?=\.|$)/gi,
      /for\s+(.+?)(?=\.|$)/gi,
      /during\s+(.+?)(?=\.|$)/gi
    ];

    for (const pattern of scenarioPatterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        scenarios.push(match[1].trim());
      }
    }

    return scenarios.length > 0 ? scenarios : ['general'];
  }

  /**
   * Determine jurisdiction from content
   */
  private determineJurisdiction(content: string): 'federal' | 'texas' | 'local' {
    const contentLower = content.toLowerCase();
    
    const federalIndicators = ['federal', 'national', 'nar', 'epa', 'hud'];
    const texasIndicators = ['texas', 'trec', 'state', 'tx'];
    const localIndicators = ['local', 'city', 'county', 'municipal'];
    
    if (federalIndicators.some(indicator => contentLower.includes(indicator))) {
      return 'federal';
    }
    if (texasIndicators.some(indicator => contentLower.includes(indicator))) {
      return 'texas';
    }
    if (localIndicators.some(indicator => contentLower.includes(indicator))) {
      return 'local';
    }
    
    return 'texas'; // Default to Texas for real estate
  }

  /**
   * Extract obligation from text
   */
  private extractObligation(text: string): string {
    // Remove common prefixes and clean up
    const cleaned = text
      .replace(/^(must|shall|required to|obligation to)\s+/i, '')
      .trim();
    
    return cleaned || text.substring(0, 200);
  }

  /**
   * Extract penalties from text
   */
  private extractPenaltiesFromText(text: string): string[] {
    const penalties: string[] = [];
    
    const penaltyPatterns = [
      /penalty.*?(?=\.|$)/gi,
      /fine.*?(?=\.|$)/gi,
      /violation.*?(?=\.|$)/gi,
      /disciplinary\s+action.*?(?=\.|$)/gi
    ];

    for (const pattern of penaltyPatterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        penalties.push(match[0].trim());
      }
    }

    return penalties;
  }

  /**
   * Extract compliance steps from text
   */
  private extractComplianceStepsFromText(text: string): string[] {
    const steps: string[] = [];
    
    const stepPatterns = [
      /step\s+\d+[:\.]?\s*(.+?)(?=step|\n|$)/gi,
      /first[,\s]+(.+?)(?=second|then|\n|$)/gi,
      /then[,\s]+(.+?)(?=then|finally|\n|$)/gi,
      /finally[,\s]+(.+?)(?=\n|$)/gi
    ];

    for (const pattern of stepPatterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        steps.push(match[1].trim());
      }
    }

    return steps;
  }

  /**
   * Process and enhance requirements with additional metadata
   */
  private async processAndEnhanceRequirements(requirements: LegalRequirement[]): Promise<LegalRequirement[]> {
    logger.info('Processing and enhancing legal requirements');
    
    // Deduplicate requirements
    const deduplicatedRequirements = this.deduplicateRequirements(requirements);
    
    // Enhance with additional metadata
    const enhancedRequirements = deduplicatedRequirements.map(req => {
      return {
        ...req,
        // Add any additional enhancements here
      };
    });
    
    return enhancedRequirements;
  }

  /**
   * Deduplicate requirements based on content similarity
   */
  private deduplicateRequirements(requirements: LegalRequirement[]): LegalRequirement[] {
    const uniqueRequirements: LegalRequirement[] = [];
    const seenRequirements = new Set<string>();
    
    for (const requirement of requirements) {
      const signature = this.createRequirementSignature(requirement);
      
      if (!seenRequirements.has(signature)) {
        seenRequirements.add(signature);
        uniqueRequirements.push(requirement);
      }
    }
    
    logger.info(`Deduplicated ${requirements.length} requirements to ${uniqueRequirements.length} unique requirements`);
    return uniqueRequirements;
  }

  /**
   * Create a signature for requirement deduplication
   */
  private createRequirementSignature(requirement: LegalRequirement): string {
    const key = `${requirement.category}_${requirement.obligation}_${requirement.jurisdiction}`;
    return key.toLowerCase().replace(/\s+/g, '_');
  }
}

export default new LegalRequirementsProcessor();