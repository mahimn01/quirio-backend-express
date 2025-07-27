import logger from '../../../lib/logger';
import { FormIndex, FormChange, SystemDocument } from '../types';
import SystemDocumentParser from './SystemDocumentParser';

/**
 * FormIndexBuilder - Processes TXR forms and TREC changes to build optimized form indexes
 * Extracts form numbers, titles, purposes, and keywords for lightning-fast lookups
 */
export class FormIndexBuilder {
  private systemDocumentParser: typeof SystemDocumentParser;

  constructor() {
    this.systemDocumentParser = SystemDocumentParser;
  }

  /**
   * Build comprehensive form index from system documents
   * Processes TXR forms and TREC changes to create searchable index
   */
  async buildFormIndex(): Promise<FormIndex[]> {
    logger.info('Starting form index build process');
    
    try {
      // Load all system documents
      const documents = await this.systemDocumentParser.loadSystemDocuments();
      
      // Process TREC forms from documents
      const formIndexes = await this.systemDocumentParser.processTrecForms(documents);
      
      // Enhance form indexes with 2025 changes
      const enhancedIndexes = await this.enhanceWithFormChanges(formIndexes, documents);
      
      // Build keyword indexes for fast searching
      const indexesWithKeywords = await this.buildKeywordIndexes(enhancedIndexes);
      
      // Establish form relationships
      const finalIndexes = await this.establishFormRelationships(indexesWithKeywords);
      
      logger.info(`Form index build completed: ${finalIndexes.length} forms indexed`);
      return finalIndexes;
      
    } catch (error) {
      logger.error('Error building form index:', error);
      throw error;
    }
  }

  /**
   * Process specific TXR forms from documents
   * Extracts TXR form numbers, titles, and metadata
   */
  async processTxrForms(documents: SystemDocument[]): Promise<FormIndex[]> {
    logger.info(`Processing TXR forms from ${documents.length} documents`);
    const txrForms: FormIndex[] = [];

    for (const doc of documents) {
      try {
        if (this.isTxrFormDocument(doc)) {
          const forms = await this.extractTxrFormsFromDocument(doc);
          txrForms.push(...forms);
        }
      } catch (error) {
        logger.error(`Error processing TXR forms from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${txrForms.length} TXR forms`);
    return txrForms;
  }

  /**
   * Process TREC form changes from 2025 update documents
   * Extracts change information and maps to existing forms
   */
  async processTrecChanges(documents: SystemDocument[]): Promise<FormChange[]> {
    logger.info(`Processing TREC changes from ${documents.length} documents`);
    const formChanges: FormChange[] = [];

    for (const doc of documents) {
      try {
        if (this.isTrecChangeDocument(doc)) {
          const changes = await this.extractFormChangesFromDocument(doc);
          formChanges.push(...changes);
        }
      } catch (error) {
        logger.error(`Error processing TREC changes from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${formChanges.length} form changes`);
    return formChanges;
  }

  /**
   * Extract form numbers from document content
   * Handles various form number formats (TXR 1401, TREC 20-18, etc.)
   */
  extractFormNumbers(content: string): string[] {
    const formNumbers = new Set<string>();
    
    // Comprehensive form number patterns
    const patterns = [
      // TXR patterns
      /TXR\s*(?:No\.?)?\s*(\d{4})/gi,
      /TXR\s*(?:No\.?)?\s*(\d+-\d+)/gi,
      /TXR\s*Form\s*(\d{4})/gi,
      /TXR\s*Form\s*(\d+-\d+)/gi,
      
      // TREC patterns
      /TREC\s*(?:No\.?)?\s*(\d+-\d+)/gi,
      /TREC\s*Form\s*(\d+-\d+)/gi,
      /TREC\s*(\d+-\d+)/gi,
      
      // Generic form patterns
      /Form\s*(?:No\.?)?\s*TXR\s*(\d{4})/gi,
      /Form\s*(?:No\.?)?\s*TXR\s*(\d+-\d+)/gi,
      /Form\s*(?:No\.?)?\s*TREC\s*(\d+-\d+)/gi,
      
      // Specific numbered patterns
      /(?:TXR|TREC)\s*(?:No\.?)?\s*(\d{1,4})/gi
    ];

    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const formNumber = match[1];
        if (formNumber && this.isValidFormNumber(formNumber)) {
          // Normalize form number format
          const normalized = this.normalizeFormNumber(formNumber, match[0]);
          formNumbers.add(normalized);
        }
      }
    }

    return Array.from(formNumbers);
  }

  /**
   * Extract form titles from document content
   * Looks for titles near form numbers or in standard locations
   */
  extractFormTitles(content: string, formNumbers: string[]): Record<string, string> {
    const titles: Record<string, string> = {};

    for (const formNumber of formNumbers) {
      const title = this.findTitleForForm(content, formNumber);
      if (title) {
        titles[formNumber] = title;
      }
    }

    return titles;
  }

  /**
   * Extract form purposes and usage information
   * Determines what each form is used for based on content analysis
   */
  extractFormPurposes(content: string, formNumbers: string[]): Record<string, string> {
    const purposes: Record<string, string> = {};

    for (const formNumber of formNumbers) {
      const purpose = this.findPurposeForForm(content, formNumber);
      if (purpose) {
        purposes[formNumber] = purpose;
      }
    }

    return purposes;
  }

  /**
   * Build comprehensive keyword indexes for fast searching
   * Creates searchable keywords from form content, titles, and purposes
   */
  async buildKeywordIndexes(formIndexes: FormIndex[]): Promise<FormIndex[]> {
    logger.info(`Building keyword indexes for ${formIndexes.length} forms`);

    const enhancedIndexes = formIndexes.map(form => {
      const keywords = this.generateKeywordsForForm(form);
      const enhancedKeywords = this.enhanceKeywords(keywords, form);
      
      return {
        ...form,
        keywords: enhancedKeywords
      };
    });

    logger.info('Keyword indexes built successfully');
    return enhancedIndexes;
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Check if document contains TXR forms
   */
  private isTxrFormDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    return (
      filename.includes('txr') ||
      content.includes('txr') ||
      filename.includes('texas association of realtors') ||
      content.includes('texas association of realtors')
    );
  }

  /**
   * Check if document contains TREC form changes
   */
  private isTrecChangeDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    return (
      filename.includes('trec form changes') ||
      filename.includes('form changes effective') ||
      filename.includes('2025') ||
      content.includes('form changes') ||
      content.includes('effective january') ||
      content.includes('revised') ||
      content.includes('updated')
    );
  }

  /**
   * Extract TXR forms from a document
   */
  private async extractTxrFormsFromDocument(doc: SystemDocument): Promise<FormIndex[]> {
    const forms: FormIndex[] = [];
    const content = doc.content;
    
    // Extract form numbers
    const formNumbers = this.extractFormNumbers(content);
    
    // Extract titles and purposes
    const titles = this.extractFormTitles(content, formNumbers);
    const purposes = this.extractFormPurposes(content, formNumbers);
    
    // Create form indexes
    for (const formNumber of formNumbers) {
      const formIndex: FormIndex = {
        formNumber,
        title: titles[formNumber] || `Form ${formNumber}`,
        purpose: purposes[formNumber] || 'Real estate form',
        usedFor: this.determineUsedFor(content, titles[formNumber] || ''),
        effectiveDate: this.extractEffectiveDate(content),
        changes: [], // Will be populated later
        relatedForms: this.findRelatedForms(content, formNumber),
        fullContent: this.extractFormContent(content, formNumber),
        keywords: [], // Will be populated later
        documentId: doc.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      forms.push(formIndex);
    }
    
    return forms;
  }

  /**
   * Extract form changes from TREC change documents
   */
  private async extractFormChangesFromDocument(doc: SystemDocument): Promise<FormChange[]> {
    const changes: FormChange[] = [];
    const content = doc.content;
    
    // Extract change patterns
    const changePatterns = [
      {
        pattern: /(?:added|new):\s*(.+?)(?:\n|$)/gi,
        type: 'added' as const
      },
      {
        pattern: /(?:modified|changed|revised):\s*(.+?)(?:\n|$)/gi,
        type: 'modified' as const
      },
      {
        pattern: /(?:removed|deleted):\s*(.+?)(?:\n|$)/gi,
        type: 'removed' as const
      }
    ];

    for (const { pattern, type } of changePatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const change: FormChange = {
          section: this.extractSectionFromChange(match[0]),
          changeType: type,
          description: match[1].trim(),
          effectiveDate: this.extractEffectiveDate(content) || '2025-01-03'
        };
        
        changes.push(change);
      }
    }
    
    return changes;
  }

  /**
   * Enhance form indexes with 2025 changes
   */
  private async enhanceWithFormChanges(formIndexes: FormIndex[], documents: SystemDocument[]): Promise<FormIndex[]> {
    logger.info('Enhancing form indexes with 2025 changes');
    
    // Extract all form changes
    const allChanges = await this.processTrecChanges(documents);
    
    // Map changes to forms
    const enhancedIndexes = formIndexes.map(form => {
      const relevantChanges = this.findChangesForForm(form.formNumber, allChanges, documents);
      
      return {
        ...form,
        changes: relevantChanges
      };
    });
    
    return enhancedIndexes;
  }

  /**
   * Establish relationships between forms
   */
  private async establishFormRelationships(formIndexes: FormIndex[]): Promise<FormIndex[]> {
    logger.info('Establishing form relationships');
    
    const enhancedIndexes = formIndexes.map(form => {
      const relatedForms = this.findRelatedFormsAdvanced(form, formIndexes);
      
      return {
        ...form,
        relatedForms: [...new Set([...form.relatedForms, ...relatedForms])]
      };
    });
    
    return enhancedIndexes;
  }

  /**
   * Validate if a form number is valid
   */
  private isValidFormNumber(formNumber: string): boolean {
    // Check for valid TXR/TREC form number patterns
    const validPatterns = [
      /^\d{4}$/, // TXR 1401
      /^\d+-\d+$/, // TREC 20-18
      /^\d{1,3}$/ // Short form numbers
    ];
    
    return validPatterns.some(pattern => pattern.test(formNumber));
  }

  /**
   * Normalize form number to standard format
   */
  private normalizeFormNumber(formNumber: string, originalMatch: string): string {
    const isTxr = originalMatch.toLowerCase().includes('txr');
    const isTrec = originalMatch.toLowerCase().includes('trec');
    
    if (isTxr) {
      return `TXR ${formNumber}`;
    } else if (isTrec) {
      return `TREC ${formNumber}`;
    } else {
      // Default to TXR for ambiguous cases
      return `TXR ${formNumber}`;
    }
  }

  /**
   * Find title for a specific form
   */
  private findTitleForForm(content: string, formNumber: string): string {
    // Look for title patterns near the form number
    const formPattern = new RegExp(`${formNumber.replace(/[-\s]/g, '[-\\s]*')}`, 'i');
    const formMatch = formPattern.exec(content);
    
    if (formMatch) {
      const startIndex = formMatch.index;
      
      // Look for title in the next few lines
      const afterForm = content.substring(startIndex, startIndex + 500);
      const titlePatterns = [
        /\n\s*(.+?)\n/,
        /:\s*(.+?)(?:\n|$)/,
        /-\s*(.+?)(?:\n|$)/
      ];
      
      for (const pattern of titlePatterns) {
        const match = pattern.exec(afterForm);
        if (match && match[1].trim().length > 0 && match[1].trim().length < 100) {
          return match[1].trim();
        }
      }
    }
    
    return '';
  }

  /**
   * Find purpose for a specific form
   */
  private findPurposeForForm(content: string, formNumber: string): string {
    // Look for purpose patterns near the form number
    const formPattern = new RegExp(`${formNumber.replace(/[-\s]/g, '[-\\s]*')}`, 'i');
    const formMatch = formPattern.exec(content);
    
    if (formMatch) {
      const startIndex = formMatch.index;
      const surroundingText = content.substring(
        Math.max(0, startIndex - 200),
        startIndex + 500
      );
      
      const purposePatterns = [
        /purpose:\s*(.+?)(?:\n\n|\n[A-Z]|$)/i,
        /used for:\s*(.+?)(?:\n\n|\n[A-Z]|$)/i,
        /description:\s*(.+?)(?:\n\n|\n[A-Z]|$)/i,
        /this form is\s*(.+?)(?:\n\n|\n[A-Z]|$)/i
      ];
      
      for (const pattern of purposePatterns) {
        const match = pattern.exec(surroundingText);
        if (match) {
          return match[1].trim();
        }
      }
    }
    
    return '';
  }

  /**
   * Determine what a form is used for based on content
   */
  private determineUsedFor(content: string, title: string): string[] {
    const usedFor = new Set<string>();
    const combinedText = `${title} ${content}`.toLowerCase();

    const usageMap = {
      'residential': ['residential', 'home', 'house', 'single family', 'dwelling'],
      'commercial': ['commercial', 'business', 'office', 'retail', 'industrial'],
      'disclosure': ['disclosure', 'disclose', 'reveal', 'inform', 'notice'],
      'inspection': ['inspection', 'inspect', 'examine', 'review', 'survey'],
      'financing': ['financing', 'loan', 'mortgage', 'credit', 'lender'],
      'closing': ['closing', 'settlement', 'final', 'completion', 'title'],
      'addendum': ['addendum', 'amendment', 'modification', 'change'],
      'contract': ['contract', 'agreement', 'purchase', 'sale', 'lease'],
      'earnest money': ['earnest money', 'deposit', 'escrow'],
      'lead paint': ['lead paint', 'lead-based paint', 'environmental'],
      'property management': ['property management', 'rental', 'tenant', 'landlord']
    };

    for (const [usage, terms] of Object.entries(usageMap)) {
      if (terms.some(term => combinedText.includes(term))) {
        usedFor.add(usage);
      }
    }

    return Array.from(usedFor);
  }

  /**
   * Extract effective date from content
   */
  private extractEffectiveDate(content: string): string | undefined {
    const datePatterns = [
      /effective\s+(?:date\s+)?(?:january|jan)\s+\d+,?\s+2025/i,
      /effective\s+(?:date\s+)?(january|jan)\s+(\d+),?\s+(\d{4})/i,
      /(?:january|jan)\s+\d+,?\s+2025/i,
      /2025-01-\d+/,
      /01\/\d+\/2025/
    ];

    for (const pattern of datePatterns) {
      const match = pattern.exec(content);
      if (match) {
        // Normalize to ISO format
        if (match[0].includes('2025')) {
          return '2025-01-03'; // Default to January 3, 2025
        }
      }
    }

    return undefined;
  }

  /**
   * Find related forms mentioned in content
   */
  private findRelatedForms(content: string, currentFormNumber: string): string[] {
    const relatedForms = new Set<string>();
    
    // Extract all form numbers from content
    const allFormNumbers = this.extractFormNumbers(content);
    
    // Filter out current form and add others as related
    for (const formNumber of allFormNumbers) {
      if (formNumber !== currentFormNumber) {
        relatedForms.add(formNumber);
      }
    }
    
    return Array.from(relatedForms);
  }

  /**
   * Extract form content section
   */
  private extractFormContent(content: string, formNumber: string): string {
    // Try to extract the specific form content
    const formPattern = new RegExp(`${formNumber.replace(/[-\s]/g, '[-\\s]*')}`, 'i');
    const formMatch = formPattern.exec(content);
    
    if (formMatch) {
      const startIndex = formMatch.index;
      // Extract a reasonable section around the form
      const sectionStart = Math.max(0, startIndex - 100);
      const sectionEnd = Math.min(content.length, startIndex + 2000);
      return content.substring(sectionStart, sectionEnd);
    }
    
    return content; // Fallback to full content
  }

  /**
   * Extract section information from change text
   */
  private extractSectionFromChange(changeText: string): string {
    const sectionPatterns = [
      /section\s+(\w+)/i,
      /paragraph\s+(\w+)/i,
      /item\s+(\w+)/i,
      /line\s+(\d+)/i
    ];

    for (const pattern of sectionPatterns) {
      const match = pattern.exec(changeText);
      if (match) {
        return match[1];
      }
    }

    return 'general';
  }

  /**
   * Find changes that apply to a specific form
   */
  private findChangesForForm(formNumber: string, allChanges: FormChange[], documents: SystemDocument[]): FormChange[] {
    const relevantChanges: FormChange[] = [];
    
    // Look for changes that mention this form number
    for (const change of allChanges) {
      if (change.description.includes(formNumber) || 
          change.section.includes(formNumber)) {
        relevantChanges.push(change);
      }
    }
    
    // Also look in document content for form-specific changes
    for (const doc of documents) {
      if (this.isTrecChangeDocument(doc) && doc.content.includes(formNumber)) {
        // Extract additional changes from this document
        const docChanges = this.extractFormSpecificChanges(doc.content, formNumber);
        relevantChanges.push(...docChanges);
      }
    }
    
    return relevantChanges;
  }

  /**
   * Extract form-specific changes from document content
   */
  private extractFormSpecificChanges(content: string, formNumber: string): FormChange[] {
    const changes: FormChange[] = [];
    
    // Find sections that mention the form number
    const formPattern = new RegExp(`${formNumber}[\\s\\S]{0,500}`, 'gi');
    const matches = content.match(formPattern);
    
    if (matches) {
      for (const match of matches) {
        const changePatterns = [
          { pattern: /added[:\s]+(.+?)(?:\n|$)/gi, type: 'added' as const },
          { pattern: /modified[:\s]+(.+?)(?:\n|$)/gi, type: 'modified' as const },
          { pattern: /removed[:\s]+(.+?)(?:\n|$)/gi, type: 'removed' as const }
        ];

        for (const { pattern, type } of changePatterns) {
          let changeMatch;
          while ((changeMatch = pattern.exec(match)) !== null) {
            changes.push({
              section: formNumber,
              changeType: type,
              description: changeMatch[1].trim(),
              effectiveDate: '2025-01-03'
            });
          }
        }
      }
    }
    
    return changes;
  }

  /**
   * Find related forms using advanced analysis
   */
  private findRelatedFormsAdvanced(form: FormIndex, allForms: FormIndex[]): string[] {
    const relatedForms = new Set<string>();
    
    // Find forms with similar purposes
    const similarPurposeForms = allForms.filter(otherForm => 
      otherForm.formNumber !== form.formNumber &&
      this.calculateSimilarity(form.purpose, otherForm.purpose) > 0.3
    );
    
    for (const similarForm of similarPurposeForms) {
      relatedForms.add(similarForm.formNumber);
    }
    
    // Find forms with overlapping usage
    const overlappingUsageForms = allForms.filter(otherForm =>
      otherForm.formNumber !== form.formNumber &&
      form.usedFor.some(usage => otherForm.usedFor.includes(usage))
    );
    
    for (const overlappingForm of overlappingUsageForms) {
      relatedForms.add(overlappingForm.formNumber);
    }
    
    return Array.from(relatedForms);
  }

  /**
   * Calculate text similarity between two strings
   */
  private calculateSimilarity(text1: string, text2: string): number {
    const words1 = text1.toLowerCase().split(/\s+/);
    const words2 = text2.toLowerCase().split(/\s+/);
    
    const commonWords = words1.filter(word => words2.includes(word));
    const totalWords = new Set([...words1, ...words2]).size;
    
    return commonWords.length / totalWords;
  }

  /**
   * Generate keywords for a form
   */
  private generateKeywordsForForm(form: FormIndex): string[] {
    const keywords = new Set<string>();
    
    // Extract keywords from title
    const titleWords = form.title.toLowerCase().split(/\s+/);
    titleWords.forEach(word => {
      if (word.length > 2) {
        keywords.add(word);
      }
    });
    
    // Extract keywords from purpose
    const purposeWords = form.purpose.toLowerCase().split(/\s+/);
    purposeWords.forEach(word => {
      if (word.length > 2) {
        keywords.add(word);
      }
    });
    
    // Add usage keywords
    form.usedFor.forEach(usage => {
      keywords.add(usage);
      // Add individual words from multi-word usage terms
      usage.split(/\s+/).forEach(word => {
        if (word.length > 2) {
          keywords.add(word);
        }
      });
    });
    
    // Add form number variations
    keywords.add(form.formNumber.toLowerCase());
    keywords.add(form.formNumber.replace(/\s+/g, ''));
    
    return Array.from(keywords);
  }

  /**
   * Enhance keywords with synonyms and related terms
   */
  private enhanceKeywords(keywords: string[], form: FormIndex): string[] {
    const enhancedKeywords = new Set(keywords);
    
    // Add real estate synonyms
    const synonymMap: Record<string, string[]> = {
      'purchase': ['buy', 'buying', 'acquisition'],
      'sale': ['sell', 'selling', 'disposition'],
      'residential': ['home', 'house', 'dwelling'],
      'commercial': ['business', 'office', 'retail'],
      'disclosure': ['notice', 'notification', 'inform'],
      'inspection': ['examine', 'review', 'survey'],
      'financing': ['loan', 'mortgage', 'credit'],
      'closing': ['settlement', 'completion', 'final']
    };
    
    for (const keyword of keywords) {
      const synonyms = synonymMap[keyword];
      if (synonyms) {
        synonyms.forEach(synonym => enhancedKeywords.add(synonym));
      }
    }
    
    return Array.from(enhancedKeywords);
  }
}

export default new FormIndexBuilder();