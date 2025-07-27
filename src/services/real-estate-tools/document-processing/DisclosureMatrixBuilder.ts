import logger from '../../../lib/logger';
import { DisclosureRule, PropertyCharacteristic, RequiredDisclosure, SystemDocument } from '../types';
import SystemDocumentParser from './SystemDocumentParser';

/**
 * DisclosureMatrixBuilder - Builds property disclosure matrix from system documents
 * Parses EPA lead paint rules and property-specific disclosure requirements
 */
export class DisclosureMatrixBuilder {
  private systemDocumentParser: typeof SystemDocumentParser;

  constructor() {
    this.systemDocumentParser = SystemDocumentParser;
  }

  /**
   * Build comprehensive disclosure matrix from system documents
   * Creates property characteristic-based disclosure requirements
   */
  async buildDisclosureMatrix(): Promise<DisclosureRule[]> {
    logger.info('Starting disclosure matrix build process');
    
    try {
      // Load all system documents
      const documents = await this.systemDocumentParser.loadSystemDocuments();
      
      // Filter for disclosure-related documents
      const disclosureDocuments = documents.filter(doc => this.isDisclosureDocument(doc));
      
      logger.info(`Processing ${disclosureDocuments.length} disclosure documents`);
      
      // Extract disclosure rules from each document
      const allRules: DisclosureRule[] = [];
      
      for (const doc of disclosureDocuments) {
        try {
          const rules = await this.extractDisclosureRulesFromDocument(doc);
          allRules.push(...rules);
        } catch (error) {
          logger.error(`Error extracting disclosure rules from document ${doc.id}:`, error);
        }
      }
      
      // Process and enhance rules
      const processedRules = await this.processAndEnhanceRules(allRules);
      
      logger.info(`Disclosure matrix build completed: ${processedRules.length} rules created`);
      return processedRules;
      
    } catch (error) {
      logger.error('Error building disclosure matrix:', error);
      throw error;
    }
  }

  /**
   * Parse EPA lead paint disclosure rules
   * Extracts lead paint disclosure requirements for pre-1978 properties
   */
  async parseEpaLeadPaintRules(documents: SystemDocument[]): Promise<DisclosureRule[]> {
    logger.info('Parsing EPA lead paint disclosure rules');
    const leadPaintRules: DisclosureRule[] = [];

    for (const doc of documents) {
      try {
        if (this.isLeadPaintDocument(doc)) {
          const rules = await this.extractLeadPaintRulesFromDocument(doc);
          leadPaintRules.push(...rules);
        }
      } catch (error) {
        logger.error(`Error extracting lead paint rules from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${leadPaintRules.length} lead paint disclosure rules`);
    return leadPaintRules;
  }

  /**
   * Parse property-specific disclosure requirements
   * Extracts disclosure rules based on property characteristics
   */
  async parsePropertySpecificRequirements(documents: SystemDocument[]): Promise<DisclosureRule[]> {
    logger.info('Parsing property-specific disclosure requirements');
    const propertyRules: DisclosureRule[] = [];

    for (const doc of documents) {
      try {
        if (this.isPropertyDisclosureDocument(doc)) {
          const rules = await this.extractPropertyDisclosureRulesFromDocument(doc);
          propertyRules.push(...rules);
        }
      } catch (error) {
        logger.error(`Error extracting property disclosure rules from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${propertyRules.length} property-specific disclosure rules`);
    return propertyRules;
  }

  /**
   * Create property characteristic matching rules
   * Builds rules that match property characteristics to disclosure requirements
   */
  createPropertyCharacteristicRules(content: string): DisclosureRule[] {
    const rules: DisclosureRule[] = [];
    
    // Define property characteristic patterns
    const characteristicPatterns = this.getPropertyCharacteristicPatterns();
    
    for (const pattern of characteristicPatterns) {
      const matches = this.extractCharacteristicMatches(content, pattern);
      for (const match of matches) {
        const rule = this.createDisclosureRuleFromCharacteristic(match, content);
        if (rule) {
          rules.push(rule);
        }
      }
    }
    
    return rules;
  }

  /**
   * Build efficient disclosure requirement lookup
   * Creates optimized lookup structure for fast property matching
   */
  async buildDisclosureLookup(rules: DisclosureRule[]): Promise<Map<string, DisclosureRule[]>> {
    logger.info('Building disclosure requirement lookup');
    
    const lookup = new Map<string, DisclosureRule[]>();
    
    // Group rules by property characteristics
    for (const rule of rules) {
      const keys = this.generateLookupKeys(rule.propertyCharacteristic);
      
      for (const key of keys) {
        if (!lookup.has(key)) {
          lookup.set(key, []);
        }
        lookup.get(key)!.push(rule);
      }
    }
    
    logger.info(`Created disclosure lookup with ${lookup.size} keys`);
    return lookup;
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Check if document contains disclosure rules
   */
  private isDisclosureDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    const disclosureIndicators = [
      'disclosure', 'disclose', 'lead paint', 'epa', 'environmental',
      'property disclosure', 'seller disclosure', 'material fact',
      'known defect', 'condition', 'notice'
    ];
    
    return disclosureIndicators.some(indicator => 
      filename.includes(indicator) || content.includes(indicator)
    );
  }

  /**
   * Check if document contains lead paint rules
   */
  private isLeadPaintDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    const leadPaintIndicators = [
      'lead paint', 'lead-based paint', 'epa', 'environmental protection',
      'pre-1978', '1978', 'lead hazard', 'lead disclosure'
    ];
    
    return leadPaintIndicators.some(indicator => 
      filename.includes(indicator) || content.includes(indicator)
    );
  }

  /**
   * Check if document contains property disclosure rules
   */
  private isPropertyDisclosureDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    const propertyIndicators = [
      'property disclosure', 'seller disclosure', 'residential disclosure',
      'commercial disclosure', 'material fact', 'known defect',
      'property condition', 'structural', 'mechanical', 'environmental'
    ];
    
    return propertyIndicators.some(indicator => 
      filename.includes(indicator) || content.includes(indicator)
    );
  }

  /**
   * Extract disclosure rules from a document
   */
  private async extractDisclosureRulesFromDocument(doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    const content = doc.content;
    
    // Extract different types of disclosure rules
    const ruleTypes = [
      { type: 'age_based', extractor: this.extractAgeBasedRules.bind(this) },
      { type: 'type_based', extractor: this.extractTypeBasedRules.bind(this) },
      { type: 'location_based', extractor: this.extractLocationBasedRules.bind(this) },
      { type: 'feature_based', extractor: this.extractFeatureBasedRules.bind(this) }
    ];
    
    for (const { type, extractor } of ruleTypes) {
      try {
        const typeRules = await extractor(content, doc);
        rules.push(...typeRules);
      } catch (error) {
        logger.error(`Error extracting ${type} rules from document ${doc.id}:`, error);
      }
    }
    
    return rules;
  }

  /**
   * Extract lead paint rules from a document
   */
  private async extractLeadPaintRulesFromDocument(doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    const content = doc.content;
    
    // Lead paint disclosure applies to pre-1978 properties
    const leadPaintRule: DisclosureRule = {
      ruleId: `LEAD_PAINT_DISCLOSURE_${Date.now()}`,
      propertyCharacteristic: {
        age: { max: 1978 }
      },
      requiredDisclosures: this.extractLeadPaintDisclosures(content),
      source: doc.id,
      jurisdiction: 'federal',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    
    rules.push(leadPaintRule);
    
    // Extract additional EPA-specific rules
    const epaRules = this.extractEpaSpecificRules(content, doc);
    rules.push(...epaRules);
    
    return rules;
  }

  /**
   * Extract property disclosure rules from a document
   */
  private async extractPropertyDisclosureRulesFromDocument(doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    const content = doc.content;
    
    // Extract property-specific disclosure patterns
    const propertyPatterns = [
      { pattern: /residential.*disclosure/gi, type: ['residential'] },
      { pattern: /commercial.*disclosure/gi, type: ['commercial'] },
      { pattern: /pool.*disclosure/gi, features: ['pool'] },
      { pattern: /well.*disclosure/gi, features: ['well'] },
      { pattern: /septic.*disclosure/gi, features: ['septic'] },
      { pattern: /structural.*disclosure/gi, features: ['structural_issues'] },
      { pattern: /environmental.*disclosure/gi, features: ['environmental_issues'] }
    ];
    
    for (const { pattern, type, features } of propertyPatterns) {
      const matches = content.match(pattern);
      if (matches) {
        for (const match of matches) {
          const characteristic: PropertyCharacteristic = {};
          if (type) characteristic.type = type;
          if (features) characteristic.features = features;
          
          const rule: DisclosureRule = {
            ruleId: `PROPERTY_DISCLOSURE_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            propertyCharacteristic: characteristic,
            requiredDisclosures: this.extractDisclosuresFromMatch(match, content),
            source: doc.id,
            jurisdiction: this.determineJurisdiction(content),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          
          rules.push(rule);
        }
      }
    }
    
    return rules;
  }

  /**
   * Extract age-based disclosure rules
   */
  private async extractAgeBasedRules(content: string, doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    
    // Extract age-based patterns
    const agePatterns = [
      { pattern: /pre-1978/gi, age: { max: 1978 } },
      { pattern: /before\s+1978/gi, age: { max: 1978 } },
      { pattern: /built\s+before\s+(\d{4})/gi, age: null }, // Dynamic extraction
      { pattern: /constructed\s+prior\s+to\s+(\d{4})/gi, age: null }
    ];
    
    for (const { pattern, age } of agePatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        let ageCharacteristic = age;
        
        // Dynamic age extraction
        if (!age && match[1]) {
          ageCharacteristic = { max: parseInt(match[1]) };
        }
        
        if (ageCharacteristic) {
          const rule: DisclosureRule = {
            ruleId: `AGE_BASED_DISCLOSURE_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
            propertyCharacteristic: { age: ageCharacteristic },
            requiredDisclosures: this.extractDisclosuresFromMatch(match[0], content),
            source: doc.id,
            jurisdiction: this.determineJurisdiction(content),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          };
          
          rules.push(rule);
        }
      }
    }
    
    return rules;
  }

  /**
   * Extract type-based disclosure rules
   */
  private async extractTypeBasedRules(content: string, doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    
    // Extract property type patterns
    const typePatterns = [
      { pattern: /residential.*property/gi, type: ['residential'] },
      { pattern: /commercial.*property/gi, type: ['commercial'] },
      { pattern: /single.*family/gi, type: ['residential', 'single_family'] },
      { pattern: /multi.*family/gi, type: ['residential', 'multi_family'] },
      { pattern: /condominium/gi, type: ['residential', 'condominium'] },
      { pattern: /townhouse/gi, type: ['residential', 'townhouse'] }
    ];
    
    for (const { pattern, type } of typePatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const rule: DisclosureRule = {
          ruleId: `TYPE_BASED_DISCLOSURE_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          propertyCharacteristic: { type },
          requiredDisclosures: this.extractDisclosuresFromMatch(match[0], content),
          source: doc.id,
          jurisdiction: this.determineJurisdiction(content),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        rules.push(rule);
      }
    }
    
    return rules;
  }

  /**
   * Extract location-based disclosure rules
   */
  private async extractLocationBasedRules(content: string, doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    
    // Extract location patterns
    const locationPatterns = [
      { pattern: /texas.*property/gi, location: ['texas'] },
      { pattern: /flood.*zone/gi, location: ['flood_zone'] },
      { pattern: /coastal.*area/gi, location: ['coastal'] },
      { pattern: /historic.*district/gi, location: ['historic_district'] },
      { pattern: /hoa.*community/gi, location: ['hoa_community'] }
    ];
    
    for (const { pattern, location } of locationPatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const rule: DisclosureRule = {
          ruleId: `LOCATION_BASED_DISCLOSURE_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          propertyCharacteristic: { location },
          requiredDisclosures: this.extractDisclosuresFromMatch(match[0], content),
          source: doc.id,
          jurisdiction: this.determineJurisdiction(content),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        rules.push(rule);
      }
    }
    
    return rules;
  }

  /**
   * Extract feature-based disclosure rules
   */
  private async extractFeatureBasedRules(content: string, doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    
    // Extract feature patterns
    const featurePatterns = [
      { pattern: /swimming.*pool/gi, features: ['pool'] },
      { pattern: /private.*well/gi, features: ['well'] },
      { pattern: /septic.*system/gi, features: ['septic'] },
      { pattern: /solar.*panels/gi, features: ['solar'] },
      { pattern: /fireplace/gi, features: ['fireplace'] },
      { pattern: /basement/gi, features: ['basement'] },
      { pattern: /garage/gi, features: ['garage'] },
      { pattern: /deck.*patio/gi, features: ['deck_patio'] }
    ];
    
    for (const { pattern, features } of featurePatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const rule: DisclosureRule = {
          ruleId: `FEATURE_BASED_DISCLOSURE_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          propertyCharacteristic: { features },
          requiredDisclosures: this.extractDisclosuresFromMatch(match[0], content),
          source: doc.id,
          jurisdiction: this.determineJurisdiction(content),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        
        rules.push(rule);
      }
    }
    
    return rules;
  }

  /**
   * Extract lead paint disclosures
   */
  private extractLeadPaintDisclosures(content: string): RequiredDisclosure[] {
    const disclosures: RequiredDisclosure[] = [];
    
    // Standard lead paint disclosure
    disclosures.push({
      formNumber: 'EPA Lead Paint Disclosure',
      formTitle: 'Lead-Based Paint Disclosure',
      deadline: 'before contract signing',
      consequences: 'contract voidable, legal liability',
      exemptions: ['properties built after 1978', 'zero bedroom units']
    });
    
    // Extract additional disclosures from content
    const disclosurePatterns = [
      /form\s+([\w\d-]+).*lead/gi,
      /disclosure.*form.*(\w+\d+)/gi
    ];
    
    for (const pattern of disclosurePatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const formNumber = match[1];
        
        disclosures.push({
          formNumber,
          formTitle: `Lead Paint Form ${formNumber}`,
          deadline: 'before closing',
          consequences: 'legal liability',
          exemptions: []
        });
      }
    }
    
    return disclosures;
  }

  /**
   * Extract EPA-specific rules
   */
  private extractEpaSpecificRules(content: string, doc: SystemDocument): DisclosureRule[] {
    const rules: DisclosureRule[] = [];
    
    // EPA 10-day inspection period rule
    if (content.toLowerCase().includes('10 day') && content.toLowerCase().includes('inspection')) {
      const rule: DisclosureRule = {
        ruleId: `EPA_10_DAY_INSPECTION_${Date.now()}`,
        propertyCharacteristic: {
          age: { max: 1978 }
        },
        requiredDisclosures: [{
          formNumber: 'EPA 10-Day Notice',
          formTitle: '10-Day Lead Inspection Period',
          deadline: 'with disclosure',
          consequences: 'buyer right to cancel',
          exemptions: ['waived by buyer in writing']
        }],
        source: doc.id,
        jurisdiction: 'federal',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      rules.push(rule);
    }
    
    return rules;
  }

  /**
   * Extract disclosures from match context
   */
  private extractDisclosuresFromMatch(match: string, fullContent: string): RequiredDisclosure[] {
    const disclosures: RequiredDisclosure[] = [];
    
    // Find surrounding context
    const matchIndex = fullContent.indexOf(match);
    const contextStart = Math.max(0, matchIndex - 500);
    const contextEnd = Math.min(fullContent.length, matchIndex + 500);
    const context = fullContent.substring(contextStart, contextEnd);
    
    // Extract form references
    const formPatterns = [
      /form\s+([\w\d-]+)/gi,
      /TXR\s+(\d+)/gi,
      /TREC\s+([\d-]+)/gi
    ];
    
    for (const pattern of formPatterns) {
      let formMatch;
      while ((formMatch = pattern.exec(context)) !== null) {
        const formNumber = formMatch[1];
        
        disclosures.push({
          formNumber,
          formTitle: this.extractFormTitle(context, formNumber),
          deadline: this.extractDeadline(context),
          consequences: this.extractConsequences(context),
          exemptions: this.extractExemptions(context)
        });
      }
    }
    
    // If no specific forms found, create generic disclosure
    if (disclosures.length === 0) {
      disclosures.push({
        formNumber: 'DISCLOSURE_REQUIRED',
        formTitle: 'Property Disclosure Required',
        deadline: 'before closing',
        consequences: 'legal liability',
        exemptions: []
      });
    }
    
    return disclosures;
  }

  /**
   * Extract form title from context
   */
  private extractFormTitle(context: string, formNumber: string): string {
    const titlePatterns = [
      new RegExp(`${formNumber}[:\\s-]*(.+?)(?:\\n|$)`, 'i'),
      new RegExp(`form\\s+${formNumber}[:\\s-]*(.+?)(?:\\n|$)`, 'i')
    ];
    
    for (const pattern of titlePatterns) {
      const match = pattern.exec(context);
      if (match && match[1].trim().length > 0) {
        return match[1].trim();
      }
    }
    
    return `Form ${formNumber}`;
  }

  /**
   * Extract deadline from context
   */
  private extractDeadline(context: string): string {
    const deadlinePatterns = [
      /before\s+(closing|contract|signing)/gi,
      /within\s+(\d+)\s+(days?|hours?)/gi,
      /by\s+(.+?)(?:\.|$)/gi
    ];
    
    for (const pattern of deadlinePatterns) {
      const match = pattern.exec(context);
      if (match) {
        return match[0];
      }
    }
    
    return 'before closing';
  }

  /**
   * Extract consequences from context
   */
  private extractConsequences(context: string): string {
    const consequencePatterns = [
      /consequences.*?(?=\.|$)/gi,
      /penalty.*?(?=\.|$)/gi,
      /liable.*?(?=\.|$)/gi,
      /violation.*?(?=\.|$)/gi
    ];
    
    for (const pattern of consequencePatterns) {
      const match = pattern.exec(context);
      if (match) {
        return match[0];
      }
    }
    
    return 'legal liability';
  }

  /**
   * Extract exemptions from context
   */
  private extractExemptions(context: string): string[] {
    const exemptions: string[] = [];
    
    const exemptionPatterns = [
      /except.*?(?=\.|$)/gi,
      /exemption.*?(?=\.|$)/gi,
      /does not apply.*?(?=\.|$)/gi,
      /waived.*?(?=\.|$)/gi
    ];
    
    for (const pattern of exemptionPatterns) {
      let match;
      while ((match = pattern.exec(context)) !== null) {
        exemptions.push(match[0]);
      }
    }
    
    return exemptions;
  }

  /**
   * Get property characteristic patterns
   */
  private getPropertyCharacteristicPatterns(): Array<{regex: RegExp, type: string}> {
    return [
      { regex: /age.*(\d{4})/gi, type: 'age' },
      { regex: /(residential|commercial)/gi, type: 'type' },
      { regex: /(texas|california|florida)/gi, type: 'location' },
      { regex: /(pool|well|septic|solar)/gi, type: 'features' }
    ];
  }

  /**
   * Extract characteristic matches
   */
  private extractCharacteristicMatches(content: string, pattern: {regex: RegExp, type: string}): Array<{text: string, type: string}> {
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
   * Create disclosure rule from characteristic
   */
  private createDisclosureRuleFromCharacteristic(match: {text: string, type: string}, content: string): DisclosureRule | null {
    try {
      const characteristic = this.parseCharacteristic(match);
      if (!characteristic) return null;
      
      const rule: DisclosureRule = {
        ruleId: `CHARACTERISTIC_DISCLOSURE_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        propertyCharacteristic: characteristic,
        requiredDisclosures: this.extractDisclosuresFromMatch(match.text, content),
        source: 'extracted',
        jurisdiction: this.determineJurisdiction(content),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      return rule;
    } catch (error) {
      logger.error(`Error creating disclosure rule from characteristic:`, error);
      return null;
    }
  }

  /**
   * Parse characteristic from match
   */
  private parseCharacteristic(match: {text: string, type: string}): PropertyCharacteristic | null {
    const characteristic: PropertyCharacteristic = {};
    
    switch (match.type) {
      case 'age':
        const ageMatch = match.text.match(/(\d{4})/);
        if (ageMatch) {
          characteristic.age = { max: parseInt(ageMatch[1]) };
        }
        break;
        
      case 'type':
        characteristic.type = [match.text.toLowerCase()];
        break;
        
      case 'location':
        characteristic.location = [match.text.toLowerCase()];
        break;
        
      case 'features':
        characteristic.features = [match.text.toLowerCase()];
        break;
    }
    
    return Object.keys(characteristic).length > 0 ? characteristic : null;
  }

  /**
   * Generate lookup keys for property characteristic
   */
  private generateLookupKeys(characteristic: PropertyCharacteristic): string[] {
    const keys: string[] = [];
    
    if (characteristic.age) {
      if (characteristic.age.min) keys.push(`age_min_${characteristic.age.min}`);
      if (characteristic.age.max) keys.push(`age_max_${characteristic.age.max}`);
    }
    
    if (characteristic.type) {
      characteristic.type.forEach(type => keys.push(`type_${type}`));
    }
    
    if (characteristic.location) {
      characteristic.location.forEach(location => keys.push(`location_${location}`));
    }
    
    if (characteristic.features) {
      characteristic.features.forEach(feature => keys.push(`feature_${feature}`));
    }
    
    return keys;
  }

  /**
   * Determine jurisdiction from content
   */
  private determineJurisdiction(content: string): string {
    const contentLower = content.toLowerCase();
    
    if (contentLower.includes('federal') || contentLower.includes('epa') || contentLower.includes('hud')) {
      return 'federal';
    }
    if (contentLower.includes('texas') || contentLower.includes('trec')) {
      return 'texas';
    }
    if (contentLower.includes('local') || contentLower.includes('city') || contentLower.includes('county')) {
      return 'local';
    }
    
    return 'texas'; // Default for real estate
  }

  /**
   * Process and enhance rules with additional metadata
   */
  private async processAndEnhanceRules(rules: DisclosureRule[]): Promise<DisclosureRule[]> {
    logger.info('Processing and enhancing disclosure rules');
    
    // Deduplicate rules
    const deduplicatedRules = this.deduplicateRules(rules);
    
    // Enhance with additional metadata
    const enhancedRules = deduplicatedRules.map(rule => {
      return {
        ...rule,
        // Add any additional enhancements here
      };
    });
    
    return enhancedRules;
  }

  /**
   * Deduplicate rules based on similarity
   */
  private deduplicateRules(rules: DisclosureRule[]): DisclosureRule[] {
    const uniqueRules: DisclosureRule[] = [];
    const seenRules = new Set<string>();
    
    for (const rule of rules) {
      const signature = this.createRuleSignature(rule);
      
      if (!seenRules.has(signature)) {
        seenRules.add(signature);
        uniqueRules.push(rule);
      }
    }
    
    logger.info(`Deduplicated ${rules.length} rules to ${uniqueRules.length} unique rules`);
    return uniqueRules;
  }

  /**
   * Create a signature for rule deduplication
   */
  private createRuleSignature(rule: DisclosureRule): string {
    const charKey = JSON.stringify(rule.propertyCharacteristic);
    const disclosureKey = rule.requiredDisclosures.map(d => d.formNumber).join('_');
    return `${charKey}_${disclosureKey}_${rule.jurisdiction}`;
  }
}

export default new DisclosureMatrixBuilder();