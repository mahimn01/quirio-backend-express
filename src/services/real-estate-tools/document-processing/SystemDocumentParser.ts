import * as fs from 'fs/promises';
import * as path from 'path';
import logger from '../../../lib/logger';
import { FormIndex, ComplianceRule, LegalRequirement, DisclosureRule, SystemDocument, DocumentMetadata } from '../types';
import SystemDocumentModel from '../../../models/systemDocument.model';
import documentProcessingService from '../../ai/rag/documentProcessingService';
import { createHash } from 'crypto';

/**
 * SystemDocumentParser - Processes system documents to extract structured data
 * for lightning-fast real estate tools
 */
export class SystemDocumentParser {
  private readonly documentsDirectory: string;

  constructor() {
    this.documentsDirectory = process.env.SYSTEM_DOCUMENTS_DIR || 
      path.join(process.cwd(), 'assets', 'system-documents');
  }

  /**
   * Process TREC forms from system documents
   * Extracts form numbers, titles, purposes, and content
   */
  async processTrecForms(documents: SystemDocument[]): Promise<FormIndex[]> {
    logger.info(`Processing ${documents.length} documents for TREC forms`);
    const formIndexes: FormIndex[] = [];

    for (const doc of documents) {
      try {
        // Filter for TREC/TXR form documents
        if (this.isTrecFormDocument(doc)) {
          const forms = await this.extractTrecFormsFromDocument(doc);
          formIndexes.push(...forms);
        }
      } catch (error) {
        logger.error(`Error processing TREC forms from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${formIndexes.length} TREC forms from system documents`);
    return formIndexes;
  }

  /**
   * Process compliance rules from regulatory documents
   * Extracts federal and Texas-specific compliance requirements
   */
  async processComplianceRules(documents: SystemDocument[]): Promise<ComplianceRule[]> {
    logger.info(`Processing ${documents.length} documents for compliance rules`);
    const complianceRules: ComplianceRule[] = [];

    for (const doc of documents) {
      try {
        // Filter for regulatory/compliance documents
        if (this.isComplianceDocument(doc)) {
          const rules = await this.extractComplianceRulesFromDocument(doc);
          complianceRules.push(...rules);
        }
      } catch (error) {
        logger.error(`Error processing compliance rules from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${complianceRules.length} compliance rules from system documents`);
    return complianceRules;
  }

  /**
   * Process legal requirements from legal documents
   * Extracts obligations, penalties, and compliance steps
   */
  async processLegalRequirements(documents: SystemDocument[]): Promise<LegalRequirement[]> {
    logger.info(`Processing ${documents.length} documents for legal requirements`);
    const legalRequirements: LegalRequirement[] = [];

    for (const doc of documents) {
      try {
        // Filter for legal documents
        if (this.isLegalDocument(doc)) {
          const requirements = await this.extractLegalRequirementsFromDocument(doc);
          legalRequirements.push(...requirements);
        }
      } catch (error) {
        logger.error(`Error processing legal requirements from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${legalRequirements.length} legal requirements from system documents`);
    return legalRequirements;
  }

  /**
   * Process disclosure rules from property disclosure documents
   * Extracts EPA lead paint rules and property-specific requirements
   */
  async processDisclosureRules(documents: SystemDocument[]): Promise<DisclosureRule[]> {
    logger.info(`Processing ${documents.length} documents for disclosure rules`);
    const disclosureRules: DisclosureRule[] = [];

    for (const doc of documents) {
      try {
        // Filter for disclosure documents
        if (this.isDisclosureDocument(doc)) {
          const rules = await this.extractDisclosureRulesFromDocument(doc);
          disclosureRules.push(...rules);
        }
      } catch (error) {
        logger.error(`Error processing disclosure rules from document ${doc.id}:`, error);
      }
    }

    logger.info(`Extracted ${disclosureRules.length} disclosure rules from system documents`);
    return disclosureRules;
  }

  /**
   * Load system documents from database
   */
  async loadSystemDocuments(): Promise<SystemDocument[]> {
    try {
      // Try to load from Sequelize models first (for production)
      try {
        const systemDocs = await SystemDocumentModel.findAll({
          where: { isSystemDocument: true, status: 'available' }
        });

        const documents: SystemDocument[] = [];

        for (const doc of systemDocs) {
          try {
            const filePath = await this.getDocumentFilePath(doc);
            const content = await this.extractTextFromDocument(filePath);
            
            documents.push({
              id: doc.id,
              filename: doc.title,
              content,
              metadata: this.convertToDocumentMetadata(doc),
              processedAt: doc.createdAt.toISOString()
            });
          } catch (error) {
            logger.warn(`Could not load content for document ${doc.id}:`, error);
          }
        }

        logger.info(`Loaded ${documents.length} system documents from database`);
        return documents;
      } catch (sequelizeError) {
        logger.warn('Sequelize models not available, falling back to file system scan');
        return await this.loadSystemDocumentsFromFileSystem();
      }
    } catch (error) {
      logger.error('Error loading system documents:', error);
      throw error;
    }
  }

  /**
   * Load system documents directly from file system (fallback method)
   */
  async loadSystemDocumentsFromFileSystem(): Promise<SystemDocument[]> {
    try {
      const documents: SystemDocument[] = [];
      
      // Scan the system documents directory
      const documentsDir = this.documentsDirectory;
      
      // Check if directory exists
      try {
        await fs.access(documentsDir);
      } catch (error) {
        logger.warn(`System documents directory not found: ${documentsDir}`);
        return [];
      }

      // Recursively scan for documents
      const files = await this.scanDirectoryForDocuments(documentsDir);
      
      for (const filePath of files) {
        try {
          const content = await this.extractTextFromDocument(filePath);
          const filename = path.basename(filePath);
          
          // Create a mock document structure
          const document: SystemDocument = {
            id: this.generateDocumentId(filePath),
            filename,
            content,
            metadata: this.createDefaultMetadata(filename),
            processedAt: new Date().toISOString()
          };
          
          documents.push(document);
        } catch (error) {
          logger.warn(`Could not process document ${filePath}:`, error);
        }
      }

      logger.info(`Loaded ${documents.length} system documents from file system`);
      return documents;
    } catch (error) {
      logger.error('Error loading system documents from file system:', error);
      return []; // Return empty array instead of throwing
    }
  }

  /**
   * Scan directory for document files
   */
  private async scanDirectoryForDocuments(dirPath: string): Promise<string[]> {
    const files: string[] = [];
    const supportedExtensions = ['.pdf', '.html', '.htm', '.txt', '.md'];
    
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      
      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        
        if (entry.isDirectory()) {
          // Recursively scan subdirectories
          const subFiles = await this.scanDirectoryForDocuments(fullPath);
          files.push(...subFiles);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (supportedExtensions.includes(ext)) {
            files.push(fullPath);
          }
        }
      }
    } catch (error) {
      logger.warn(`Could not scan directory ${dirPath}:`, error);
    }
    
    return files;
  }

  /**
   * Generate a document ID from file path
   */
  private generateDocumentId(filePath: string): string {
    // Create a simple hash-based ID from the file path
  return createHash('md5').update(filePath).digest('hex').substring(0, 16);
  }

  /**
   * Create default metadata for a document
   */
  private createDefaultMetadata(filename: string): DocumentMetadata {
    const lowerFilename = filename.toLowerCase();
    
    // Determine document type based on filename
    let type: 'trec_form' | 'txr_form' | 'regulatory' | 'legal' | 'disclosure' = 'legal';
    
    if (lowerFilename.includes('trec')) {
      type = 'trec_form';
    } else if (lowerFilename.includes('txr')) {
      type = 'txr_form';
    } else if (lowerFilename.includes('regulation') || lowerFilename.includes('compliance')) {
      type = 'regulatory';
    } else if (lowerFilename.includes('disclosure')) {
      type = 'disclosure';
    }
    
    return {
      type,
      category: type,
      jurisdiction: lowerFilename.includes('federal') ? 'federal' : 'texas',
      effectiveDate: lowerFilename.includes('2025') ? '2025-01-03' : undefined,
      version: '1.0',
      tags: this.extractTagsFromFilename(lowerFilename)
    };
  }

  /**
   * Extract tags from filename
   */
  private extractTagsFromFilename(filename: string): string[] {
    const tags = new Set<string>();
    
    const tagPatterns = [
      'trec', 'txr', 'form', 'regulation', 'compliance', 'legal', 'disclosure',
      'residential', 'commercial', 'lead', 'paint', 'epa', 'fair', 'housing',
      'seller', 'financing', 'property', 'management', '2025'
    ];
    
    for (const pattern of tagPatterns) {
      if (filename.includes(pattern)) {
        tags.add(pattern);
      }
    }
    
    return Array.from(tags);
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  /**
   * Check if document contains TREC forms
   */
  private isTrecFormDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    return (
      filename.includes('trec') ||
      filename.includes('txr') ||
      filename.includes('form') ||
      content.includes('trec') ||
      content.includes('txr') ||
      content.includes('form number') ||
      doc.metadata.type === 'trec_form' ||
      doc.metadata.type === 'txr_form'
    );
  }

  /**
   * Check if document contains compliance rules
   */
  private isComplianceDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    return (
      filename.includes('regulation') ||
      filename.includes('compliance') ||
      filename.includes('federal') ||
      filename.includes('nar code') ||
      filename.includes('fair housing') ||
      content.includes('compliance') ||
      content.includes('regulation') ||
      content.includes('requirement') ||
      doc.metadata.type === 'regulatory'
    );
  }

  /**
   * Check if document contains legal requirements
   */
  private isLegalDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    return (
      filename.includes('legal') ||
      filename.includes('law') ||
      filename.includes('statute') ||
      filename.includes('seller financing') ||
      filename.includes('property management') ||
      content.includes('legal') ||
      content.includes('obligation') ||
      content.includes('penalty') ||
      doc.metadata.type === 'legal'
    );
  }

  /**
   * Check if document contains disclosure rules
   */
  private isDisclosureDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    return (
      filename.includes('disclosure') ||
      filename.includes('lead paint') ||
      filename.includes('epa') ||
      filename.includes('property disclosure') ||
      content.includes('disclosure') ||
      content.includes('lead paint') ||
      content.includes('epa') ||
      doc.metadata.type === 'disclosure'
    );
  }

  /**
   * Extract TREC forms from a document
   * 
   * FIXED: Now properly extracts actual form numbers (TXR 1401, TREC 20-18) 
   * instead of generating generic DOC- prefixed IDs
   */
  private async extractTrecFormsFromDocument(doc: SystemDocument): Promise<FormIndex[]> {
    const forms: FormIndex[] = [];
    const content = doc.content;
    const filename = doc.filename;

    // First, try to extract form number from filename (most reliable)
    const filenameFormNumber = this.extractFormNumberFromFilename(filename);
    if (filenameFormNumber) {
      const formIndex = await this.createFormIndex(filenameFormNumber, doc, content);
      if (formIndex) {
        forms.push(formIndex);
        return forms; // Return early if we found it in filename
      }
    }

    // Extract form numbers using regex patterns from content
    const formNumberPatterns = [
      /(?:TREC|TXR)\s*(?:No\.?)?\s*(\d+-\d+)/gi,  // TREC 20-18, TXR 20-18
      /(?:TREC|TXR)\s*(?:No\.?)?\s*(\d{4})/gi,    // TXR 1401, TREC 1401
      /Form\s+(?:TREC|TXR)\s*(\d+-\d+)/gi,        // Form TREC 20-18
      /Form\s+(?:TREC|TXR)\s*(\d{4})/gi,          // Form TXR 1401
      /(?:TREC|TXR)\s+Form\s+(\d+-\d+)/gi,        // TREC Form 20-18
      /(?:TREC|TXR)\s+Form\s+(\d{4})/gi           // TXR Form 1401
    ];

    const foundForms = new Set<string>();

    for (const pattern of formNumberPatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const formNumber = match[1];
        if (!foundForms.has(formNumber)) {
          foundForms.add(formNumber);
          
          const formIndex = await this.createFormIndex(formNumber, doc, content);
          if (formIndex) {
            forms.push(formIndex);
          }
        }
      }
    }

    // If no specific form numbers found but document appears to be a form
    if (forms.length === 0 && this.looksLikeFormDocument(doc)) {
      const genericForm = await this.createGenericFormIndex(doc, content);
      if (genericForm) {
        forms.push(genericForm);
      }
    }

    return forms;
  }

  /**
   * Extract form number from filename
   */
  private extractFormNumberFromFilename(filename: string): string | null {
    // Handle TXR forms like "TXR 1401.pdf", "TXR1401.pdf"
    const txrMatch = filename.match(/TXR\s*(\d{4})/i);
    if (txrMatch) {
      return txrMatch[1]; // Return just the number part
    }

    // Handle TREC forms like "TREC 20-18.pdf", "20-18 draft.pdf"
    const trecMatch = filename.match(/(?:TREC\s*)?(\d+-\d+)/i);
    if (trecMatch) {
      return trecMatch[1]; // Return just the number part
    }

    // Handle other form patterns
    const formMatch = filename.match(/Form\s*(?:No\.?\s*)?(\d+(?:-\d+)?)/i);
    if (formMatch) {
      return formMatch[1];
    }

    return null;
  }

  /**
   * More flexible form number extraction for edge cases
   */
  private extractFormNumberFlexible(filename: string): string | null {
    // Try to find any 4-digit number that could be a TXR form
    const fourDigitMatch = filename.match(/(\d{4})/);
    if (fourDigitMatch) {
      const number = fourDigitMatch[1];
      // Common TXR form number ranges
      if (number >= '1100' && number <= '1999') {
        return number;
      }
    }

    // Try to find dash-separated numbers for TREC forms
    const dashMatch = filename.match(/(\d{1,2}-\d{1,2})/);
    if (dashMatch) {
      return dashMatch[1];
    }

    // Look for "Form No" patterns
    const formNoMatch = filename.match(/Form\s*No\.?\s*(\d+(?:-\d+)?)/i);
    if (formNoMatch) {
      return formNoMatch[1];
    }

    return null;
  }

  /**
   * Create a FormIndex from extracted form information
   */
  private async createFormIndex(formNumber: string, doc: SystemDocument, content: string): Promise<FormIndex | null> {
    try {
      const title = this.extractFormTitle(content, formNumber);
      const purpose = this.extractFormPurpose(content);
      const keywords = this.extractKeywords(content);
      const usedFor = this.extractUsedFor(content, title);
      const relatedForms = this.extractRelatedForms(content, formNumber);

      // Determine if this is a TXR or TREC form based on filename and content
      const isTxrForm = doc.filename.toLowerCase().includes('txr') || 
                       content.toLowerCase().includes('txr') ||
                       /^\d{4}$/.test(formNumber); // 4-digit numbers are typically TXR
      
      const formPrefix = isTxrForm ? 'TXR' : 'TREC';
      const fullFormNumber = `${formPrefix} ${formNumber}`;

      return {
        formNumber: fullFormNumber,
        title: title || `${formPrefix} Form ${formNumber}`,
        purpose: purpose || 'Real estate form',
        usedFor,
        effectiveDate: doc.metadata.effectiveDate,
        changes: [], // Will be populated by FormIndexBuilder
        relatedForms,
        fullContent: content,
        keywords,
        documentId: doc.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error creating form index for ${formNumber}:`, error);
      return null;
    }
  }

  /**
   * Create a generic form index for documents that appear to be forms but don't have clear form numbers
   */
  private async createGenericFormIndex(doc: SystemDocument, content: string): Promise<FormIndex | null> {
    try {
      // Try one more time to extract form number from filename with more flexible patterns
      const flexibleFormNumber = this.extractFormNumberFlexible(doc.filename);
      if (flexibleFormNumber) {
        return this.createFormIndex(flexibleFormNumber, doc, content);
      }

      const title = this.extractFormTitle(content) || doc.filename;
      const purpose = this.extractFormPurpose(content);
      const keywords = this.extractKeywords(content);
      const usedFor = this.extractUsedFor(content, title);

      // Only create generic DOC- forms as last resort
      const formNumber = `DOC-${doc.id.substring(0, 8)}`;

      return {
        formNumber,
        title,
        purpose: purpose || 'Real estate document',
        usedFor,
        effectiveDate: doc.metadata.effectiveDate,
        changes: [],
        relatedForms: [],
        fullContent: content,
        keywords,
        documentId: doc.id,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error creating generic form index:`, error);
      return null;
    }
  }

  /**
   * Extract compliance rules from a document
   */
  private async extractComplianceRulesFromDocument(doc: SystemDocument): Promise<ComplianceRule[]> {
    const rules: ComplianceRule[] = [];
    const content = doc.content;

    // Extract different types of compliance rules
    const rulePatterns = [
      { pattern: /NAR Code.*?(?=\n\n|\n[A-Z]|$)/gis, regulation: 'NAR Code' },
      { pattern: /Fair Housing.*?(?=\n\n|\n[A-Z]|$)/gis, regulation: 'Fair Housing' },
      { pattern: /TREC Rules.*?(?=\n\n|\n[A-Z]|$)/gis, regulation: 'TREC Rules' },
      { pattern: /Lead Paint.*?(?=\n\n|\n[A-Z]|$)/gis, regulation: 'Lead Paint' }
    ];

    for (const { pattern, regulation } of rulePatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const ruleText = match[0];
        const rule = await this.createComplianceRule(regulation, ruleText, doc);
        if (rule) {
          rules.push(rule);
        }
      }
    }

    return rules;
  }

  /**
   * Create a compliance rule from extracted text
   */
  private async createComplianceRule(regulation: string, ruleText: string, doc: SystemDocument): Promise<ComplianceRule | null> {
    try {
      const ruleId = `${regulation.replace(/\s+/g, '_').toUpperCase()}_${Date.now()}`;
      const scenario = this.extractScenario(ruleText);
      const requirements = this.extractRequirements(ruleText);
      const deadlines = this.extractDeadlines(ruleText);
      const penalties = this.extractPenalties(ruleText);
      const jurisdiction = this.determineComplianceJurisdiction(regulation, ruleText);
      const priority = this.determinePriority(regulation);

      return {
        ruleId,
        regulation,
        scenario,
        requirements,
        deadlines,
        penalties,
        source: doc.id,
        jurisdiction,
        priority,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error creating compliance rule:`, error);
      return null;
    }
  }

  /**
   * Extract legal requirements from a document
   */
  private async extractLegalRequirementsFromDocument(doc: SystemDocument): Promise<LegalRequirement[]> {
    const requirements: LegalRequirement[] = [];
    const content = doc.content;

    // Extract legal requirements by category
    const categories = [
      'fair housing',
      'seller financing',
      'property management',
      'licensing',
      'disclosure'
    ];

    for (const category of categories) {
      const categoryRequirements = this.extractRequirementsByCategory(content, category);
      for (const reqText of categoryRequirements) {
        const requirement = await this.createLegalRequirement(category, reqText, doc);
        if (requirement) {
          requirements.push(requirement);
        }
      }
    }

    return requirements;
  }

  /**
   * Create a legal requirement from extracted text
   */
  private async createLegalRequirement(category: string, reqText: string, doc: SystemDocument): Promise<LegalRequirement | null> {
    try {
      const requirementId = `${category.replace(/\s+/g, '_').toUpperCase()}_${Date.now()}`;
      const obligation = this.extractObligation(reqText);
      const applicableScenarios = this.extractApplicableScenarios(reqText);
      const jurisdiction = this.determineLegalJurisdiction('', reqText);
      const penalties = this.extractPenalties(reqText);
      const complianceSteps = this.extractComplianceSteps(reqText);

      return {
        requirementId,
        category,
        obligation,
        applicableScenarios,
        jurisdiction,
        penalties,
        complianceSteps,
        source: doc.id,
        lastUpdated: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error creating legal requirement:`, error);
      return null;
    }
  }

  /**
   * Extract disclosure rules from a document
   */
  private async extractDisclosureRulesFromDocument(doc: SystemDocument): Promise<DisclosureRule[]> {
    const rules: DisclosureRule[] = [];
    const content = doc.content;

    // Extract disclosure rules based on property characteristics
    const disclosurePatterns = [
      { pattern: /lead.*paint.*disclosure/gi, characteristic: { age: { max: 1978 } } },
      { pattern: /residential.*disclosure/gi, characteristic: { type: ['residential'] } },
      { pattern: /commercial.*disclosure/gi, characteristic: { type: ['commercial'] } },
      { pattern: /pool.*disclosure/gi, characteristic: { features: ['pool'] } },
      { pattern: /well.*disclosure/gi, characteristic: { features: ['well'] } },
      { pattern: /septic.*disclosure/gi, characteristic: { features: ['septic'] } }
    ];

    for (const { pattern, characteristic } of disclosurePatterns) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const ruleText = this.extractSurroundingText(content, match.index, 500);
        const rule = await this.createDisclosureRule(characteristic, ruleText, doc);
        if (rule) {
          rules.push(rule);
        }
      }
    }

    return rules;
  }

  /**
   * Create a disclosure rule from extracted information
   */
  private async createDisclosureRule(characteristic: any, ruleText: string, doc: SystemDocument): Promise<DisclosureRule | null> {
    try {
      const ruleId = `DISCLOSURE_${Date.now()}`;
      const requiredDisclosures = this.extractRequiredDisclosures(ruleText);
      const jurisdiction = this.determineLegalJurisdiction('', ruleText);

      return {
        ruleId,
        propertyCharacteristic: characteristic,
        requiredDisclosures,
        source: doc.id,
        jurisdiction,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      logger.error(`Error creating disclosure rule:`, error);
      return null;
    }
  }

  // ============================================================================
  // Text Extraction Helper Methods
  // ============================================================================

  private extractFormTitle(content: string, formNumber?: string): string {
    // Try to find title near form number
    if (formNumber) {
      const formPattern = new RegExp(`(?:TREC|TXR).*?${formNumber}.*?\\n(.+?)\\n`, 'i');
      const match = formPattern.exec(content);
      if (match) {
        return match[1].trim();
      }
    }

    // Look for common title patterns
    const titlePatterns = [
      /^(.+?)(?:\n|$)/m,
      /TITLE:\s*(.+?)(?:\n|$)/i,
      /FORM TITLE:\s*(.+?)(?:\n|$)/i
    ];

    for (const pattern of titlePatterns) {
      const match = pattern.exec(content);
      if (match && match[1].trim().length > 0) {
        return match[1].trim();
      }
    }

    return '';
  }

  private extractFormPurpose(content: string): string {
    const purposePatterns = [
      /PURPOSE:\s*(.+?)(?:\n\n|\n[A-Z]|$)/is,
      /USED FOR:\s*(.+?)(?:\n\n|\n[A-Z]|$)/is,
      /DESCRIPTION:\s*(.+?)(?:\n\n|\n[A-Z]|$)/is
    ];

    for (const pattern of purposePatterns) {
      const match = pattern.exec(content);
      if (match) {
        return match[1].trim();
      }
    }

    return '';
  }

  private extractKeywords(content: string): string[] {
    const keywords = new Set<string>();
    
    // Extract common real estate terms
    const realEstateTerms = [
      'residential', 'commercial', 'property', 'sale', 'purchase', 'lease',
      'disclosure', 'inspection', 'financing', 'closing', 'title', 'deed',
      'contract', 'agreement', 'addendum', 'amendment', 'earnest money',
      'lead paint', 'environmental', 'survey', 'appraisal', 'insurance'
    ];

    const contentLower = content.toLowerCase();
    for (const term of realEstateTerms) {
      if (contentLower.includes(term)) {
        keywords.add(term);
      }
    }

    return Array.from(keywords);
  }

  private extractUsedFor(content: string, title: string): string[] {
    const usedFor = new Set<string>();
    const combinedText = `${title} ${content}`.toLowerCase();

    // Determine usage based on content
    const usageMap = {
      'residential': ['residential', 'home', 'house', 'single family'],
      'commercial': ['commercial', 'business', 'office', 'retail'],
      'disclosure': ['disclosure', 'disclose', 'reveal', 'inform'],
      'inspection': ['inspection', 'inspect', 'examine', 'review'],
      'financing': ['financing', 'loan', 'mortgage', 'credit'],
      'closing': ['closing', 'settlement', 'final', 'completion']
    };

    for (const [usage, terms] of Object.entries(usageMap)) {
      if (terms.some(term => combinedText.includes(term))) {
        usedFor.add(usage);
      }
    }

    return Array.from(usedFor);
  }

  private extractRelatedForms(content: string, currentFormNumber: string): string[] {
    const relatedForms = new Set<string>();
    
    // Find other form references in the content
    const formPattern = /(?:TREC|TXR)\s*(?:No\.)?\s*(\d+-\d+)/gi;
    let match;
    
    while ((match = formPattern.exec(content)) !== null) {
      const formNumber = match[1];
      if (formNumber !== currentFormNumber) {
        relatedForms.add(`TREC ${formNumber}`);
      }
    }

    return Array.from(relatedForms);
  }

  private looksLikeFormDocument(doc: SystemDocument): boolean {
    const filename = doc.filename.toLowerCase();
    const content = doc.content.toLowerCase();
    
    return (
      filename.includes('form') ||
      filename.includes('agreement') ||
      filename.includes('contract') ||
      content.includes('signature') ||
      content.includes('date:') ||
      content.includes('buyer:') ||
      content.includes('seller:')
    );
  }

  private extractScenario(ruleText: string): string {
    // Extract scenario from rule text
    const scenarioPatterns = [
      /applies to\s+(.+?)(?:\.|$)/i,
      /when\s+(.+?)(?:\.|$)/i,
      /for\s+(.+?)(?:\.|$)/i
    ];

    for (const pattern of scenarioPatterns) {
      const match = pattern.exec(ruleText);
      if (match) {
        return match[1].trim();
      }
    }

    return 'general';
  }

  private extractRequirements(ruleText: string): string[] {
    const requirements: string[] = [];
    
    // Split by common requirement indicators
    const reqPatterns = [
      /must\s+(.+?)(?:\.|$)/gi,
      /shall\s+(.+?)(?:\.|$)/gi,
      /required to\s+(.+?)(?:\.|$)/gi,
      /obligation to\s+(.+?)(?:\.|$)/gi
    ];

    for (const pattern of reqPatterns) {
      let match;
      while ((match = pattern.exec(ruleText)) !== null) {
        requirements.push(match[1].trim());
      }
    }

    return requirements;
  }

  private extractDeadlines(ruleText: string): any[] {
    const deadlines: any[] = [];
    
    // Extract deadline patterns
    const deadlinePatterns = [
      /within\s+(\d+)\s+(days?|hours?|weeks?)/gi,
      /before\s+(.+?)(?:\.|$)/gi,
      /by\s+(.+?)(?:\.|$)/gi
    ];

    for (const pattern of deadlinePatterns) {
      let match;
      while ((match = pattern.exec(ruleText)) !== null) {
        deadlines.push({
          requirement: 'compliance',
          timeframe: match[0],
          consequences: 'non-compliance'
        });
      }
    }

    return deadlines;
  }

  private extractPenalties(ruleText: string): string[] {
    const penalties: string[] = [];
    
    // Extract penalty patterns
    const penaltyPatterns = [
      /penalty.*?(?:\.|$)/gi,
      /fine.*?(?:\.|$)/gi,
      /violation.*?(?:\.|$)/gi,
      /consequences.*?(?:\.|$)/gi
    ];

    for (const pattern of penaltyPatterns) {
      let match;
      while ((match = pattern.exec(ruleText)) !== null) {
        penalties.push(match[0].trim());
      }
    }

    return penalties;
  }

  private determineComplianceJurisdiction(regulation: string, ruleText: string): 'federal' | 'texas' | 'both' {
    const federalIndicators = ['federal', 'national', 'nar', 'epa', 'hud'];
    const texasIndicators = ['texas', 'trec', 'state', 'tx'];
    
    const textLower = `${regulation} ${ruleText}`.toLowerCase();
    
    const hasFederal = federalIndicators.some(indicator => textLower.includes(indicator));
    const hasTexas = texasIndicators.some(indicator => textLower.includes(indicator));
    
    if (hasFederal && hasTexas) return 'both';
    if (hasFederal) return 'federal';
    if (hasTexas) return 'texas';
    
    return 'both'; // Default to both if unclear
  }

  private determineLegalJurisdiction(regulation: string, ruleText: string): 'federal' | 'texas' | 'local' {
    const federalIndicators = ['federal', 'national', 'nar', 'epa', 'hud'];
    const texasIndicators = ['texas', 'trec', 'state', 'tx'];
    const localIndicators = ['local', 'county', 'city', 'municipal'];
    
    const textLower = `${regulation} ${ruleText}`.toLowerCase();
    
    const hasFederal = federalIndicators.some(indicator => textLower.includes(indicator));
    const hasTexas = texasIndicators.some(indicator => textLower.includes(indicator));
    const hasLocal = localIndicators.some(indicator => textLower.includes(indicator));
    
    if (hasLocal) return 'local';
    if (hasFederal) return 'federal';
    if (hasTexas) return 'texas';
    
    return 'texas'; // Default to texas for real estate context
  }

  private determinePriority(regulation: string): number {
    const priorityMap: Record<string, number> = {
      'Fair Housing': 1,
      'Lead Paint': 1,
      'NAR Code': 2,
      'TREC Rules': 2
    };
    
    return priorityMap[regulation] || 3;
  }

  private extractRequirementsByCategory(content: string, category: string): string[] {
    const requirements: string[] = [];
    
    // Create category-specific patterns
    const categoryPattern = new RegExp(`${category}.*?(?=\\n\\n|\\n[A-Z]|$)`, 'gis');
    const matches = content.match(categoryPattern);
    
    if (matches) {
      requirements.push(...matches);
    }
    
    return requirements;
  }

  private extractObligation(reqText: string): string {
    // Extract the main obligation from requirement text
    const obligationPatterns = [
      /must\s+(.+?)(?:\.|$)/i,
      /shall\s+(.+?)(?:\.|$)/i,
      /required to\s+(.+?)(?:\.|$)/i
    ];

    for (const pattern of obligationPatterns) {
      const match = pattern.exec(reqText);
      if (match) {
        return match[1].trim();
      }
    }

    return reqText.substring(0, 200); // Fallback to first 200 chars
  }

  private extractApplicableScenarios(reqText: string): string[] {
    const scenarios: string[] = [];
    
    // Extract scenario patterns
    const scenarioPatterns = [
      /applies to\s+(.+?)(?:\.|$)/gi,
      /when\s+(.+?)(?:\.|$)/gi,
      /in case of\s+(.+?)(?:\.|$)/gi
    ];

    for (const pattern of scenarioPatterns) {
      let match;
      while ((match = pattern.exec(reqText)) !== null) {
        scenarios.push(match[1].trim());
      }
    }

    return scenarios.length > 0 ? scenarios : ['general'];
  }

  private extractComplianceSteps(reqText: string): string[] {
    const steps: string[] = [];
    
    // Extract step patterns
    const stepPatterns = [
  /step\s+\d+[:.]?\s*(.+?)(?:\n|$)/gi,
      /\d+\.\s+(.+?)(?:\n|$)/gi,
      /first[,\s]+(.+?)(?:\n|$)/gi,
      /then[,\s]+(.+?)(?:\n|$)/gi,
      /finally[,\s]+(.+?)(?:\n|$)/gi
    ];

    for (const pattern of stepPatterns) {
      let match;
      while ((match = pattern.exec(reqText)) !== null) {
        steps.push(match[1].trim());
      }
    }

    return steps;
  }

  private extractRequiredDisclosures(ruleText: string): any[] {
    const disclosures: any[] = [];
    
    // Extract disclosure requirements
    const disclosurePatterns = [
      /form\s+([\w\d-]+)/gi,
      /disclosure\s+(.+?)(?:\.|$)/gi,
      /must disclose\s+(.+?)(?:\.|$)/gi
    ];

    for (const pattern of disclosurePatterns) {
      let match;
      while ((match = pattern.exec(ruleText)) !== null) {
        disclosures.push({
          formNumber: match[1] || 'DISCLOSURE',
          formTitle: match[0],
          deadline: 'before closing',
          consequences: 'legal liability',
          exemptions: []
        });
      }
    }

    return disclosures;
  }

  private extractSurroundingText(content: string, index: number, length: number): string {
    const start = Math.max(0, index - length / 2);
    const end = Math.min(content.length, index + length / 2);
    return content.substring(start, end);
  }

  /**
   * Get the actual file path for a system document
   */
  private async getDocumentFilePath(document: any): Promise<string> {
    try {
      if (document.isSystemDocument) {
        const { enterpriseCloudSystemDocumentService } = await import('../../../services/enterpriseCloudSystemDocumentService');
        const ref: string = document.fileReference || document.metadata?.contentHash || '';
        // Prefer content-hash resolution first
        const contentHash = (document.metadata?.contentHash as string) || ref;
        if (contentHash) {
          const local = await enterpriseCloudSystemDocumentService.downloadDocumentByContentHash(contentHash);
          if (local) return local;
        }
        // Fallback to filename-based resolution via enterprise service
        const filename = document.title || document.filename || ref;
        const localByName = await enterpriseCloudSystemDocumentService.downloadDocumentByFilename(path.basename(filename));
        if (localByName) return localByName;
        throw new Error('UNRESOLVED_SYSTEM_DOC_PATH');
      }

      // Handle uploaded (non-system) documents via local uploads directory
      const uploadDir = path.join(process.cwd(), 'uploads');
      return path.join(uploadDir, document.fileReference);
    } catch (e) {
      logger.warn('Failed to resolve document path in SystemDocumentParser', e);
      throw e;
    }
  }

  /**
   * Extract text content from document file
   */
  private async extractTextFromDocument(filePath: string): Promise<string> {
    try {
      const fileExtension = path.extname(filePath).toLowerCase();
      
      if (fileExtension === '.pdf') {
        return await documentProcessingService.extractTextFromPdfWithLlamaParse(filePath);
      } else if (fileExtension === '.html' || fileExtension === '.htm') {
        const html = await fs.readFile(filePath, 'utf-8');
        return documentProcessingService.extractTextFromHtmlString(html);
      } else {
        return await fs.readFile(filePath, 'utf-8');
      }
    } catch (error) {
      logger.error(`Error extracting text from ${filePath}:`, error);
      return '';
    }
  }

  /**
   * Convert system document model to our document metadata format
   */
  private convertToDocumentMetadata(doc: any): DocumentMetadata {
    return {
      type: this.mapDocumentType(doc.documentType),
      category: doc.documentType,
      jurisdiction: this.extractJurisdictionFromMetadata(doc),
      effectiveDate: doc.metadata?.effectiveDate,
      version: doc.metadata?.version,
      tags: doc.metadata?.tags || []
    };
  }

  private mapDocumentType(docType: string): 'trec_form' | 'txr_form' | 'regulatory' | 'legal' | 'disclosure' {
    const typeMap: Record<string, 'trec_form' | 'txr_form' | 'regulatory' | 'legal' | 'disclosure'> = {
      'form': 'trec_form',
      'regulatory': 'regulatory',
      'legal': 'legal',
      'compliance': 'regulatory',
      'contract': 'legal',
      'financing': 'legal',
      'transaction': 'legal'
    };

    return typeMap[docType] || 'legal';
  }

  private extractJurisdictionFromMetadata(doc: any): string | undefined {
    if (doc.title?.toLowerCase().includes('texas') || doc.title?.toLowerCase().includes('trec')) {
      return 'texas';
    }
    if (doc.title?.toLowerCase().includes('federal') || doc.title?.toLowerCase().includes('nar')) {
      return 'federal';
    }
    return undefined;
  }
}

export default new SystemDocumentParser();