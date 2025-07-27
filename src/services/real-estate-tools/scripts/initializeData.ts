#!/usr/bin/env node

/**
 * Data Initialization Script for Lightning-Fast Real Estate Tools
 * 
 * This script processes all existing system documents and populates the specialized
 * indexes for the four core real estate tools:
 * - TREC Form Lookup Tool
 * - Compliance Checker Tool  
 * - Legal Requirement Tool
 * - Property Disclosure Tool
 * 
 * Requirements: 6.1, 6.2, 6.3, 6.4
 */

import * as path from 'path';
import logger from '../../../lib/logger';
import { databaseManager } from '../database/DatabaseManager';
import SystemDocumentParser from '../document-processing/SystemDocumentParser';
import FormIndexBuilder from '../document-processing/FormIndexBuilder';
import ComplianceRulesExtractor from '../document-processing/ComplianceRulesExtractor';
import LegalRequirementsProcessor from '../document-processing/LegalRequirementsProcessor';
import DisclosureMatrixBuilder from '../document-processing/DisclosureMatrixBuilder';

interface InitializationResult {
  success: boolean;
  totalDocuments: number;
  processedIndexes: {
    formIndexes: number;
    complianceRules: number;
    legalRequirements: number;
    disclosureRules: number;
  };
  validationResults: {
    passed: number;
    failed: number;
    warnings: number;
  };
  processingTime: number;
  errors: string[];
}

interface ValidationResult {
  type: 'form' | 'compliance' | 'legal' | 'disclosure';
  id: string;
  status: 'passed' | 'failed' | 'warning';
  message: string;
}

/**
 * Main data initialization class
 */
class DataInitializer {
  private startTime: number = 0;
  private errors: string[] = [];
  private validationResults: ValidationResult[] = [];

  /**
   * Initialize all data from system documents
   */
  async initialize(): Promise<InitializationResult> {
    this.startTime = Date.now();
    logger.info('Starting Lightning-Fast Real Estate Tools data initialization');

    try {
      // Initialize database
      await this.initializeDatabase();

      // Load system documents
      const documents = await this.loadSystemDocuments();
      logger.info(`Loaded ${documents.length} system documents for processing`);

      // Process documents and build indexes
      const processedIndexes = await this.processDocuments(documents);

      // Validate processed data
      const validationResults = await this.validateProcessedData();

      // Calculate processing time
      const processingTime = Date.now() - this.startTime;

      const result: InitializationResult = {
        success: this.errors.length === 0,
        totalDocuments: documents.length,
        processedIndexes,
        validationResults: {
          passed: validationResults.filter(r => r.status === 'passed').length,
          failed: validationResults.filter(r => r.status === 'failed').length,
          warnings: validationResults.filter(r => r.status === 'warning').length
        },
        processingTime,
        errors: this.errors
      };

      // Log final results
      this.logResults(result);

      return result;

    } catch (error) {
      const errorMessage = `Data initialization failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage, error);
      this.errors.push(errorMessage);

      return {
        success: false,
        totalDocuments: 0,
        processedIndexes: {
          formIndexes: 0,
          complianceRules: 0,
          legalRequirements: 0,
          disclosureRules: 0
        },
        validationResults: {
          passed: 0,
          failed: 1,
          warnings: 0
        },
        processingTime: Date.now() - this.startTime,
        errors: this.errors
      };
    }
  }

  /**
   * Initialize database and create tables
   */
  private async initializeDatabase(): Promise<void> {
    try {
      logger.info('Initializing database...');
      await databaseManager.initialize();
      
      // Clear existing data to ensure clean initialization
      logger.info('Clearing existing data...');
      await databaseManager.clearAllData();
      
      logger.info('Database initialized successfully');
    } catch (error) {
      const errorMessage = `Database initialization failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage);
      this.errors.push(errorMessage);
      throw error;
    }
  }

  /**
   * Load system documents from the document parser
   */
  private async loadSystemDocuments() {
    try {
      logger.info('Loading system documents...');
      const documents = await SystemDocumentParser.loadSystemDocuments();
      
      if (documents.length === 0) {
        const warningMessage = 'No system documents found - initialization will proceed with empty indexes';
        logger.warn(warningMessage);
        this.validationResults.push({
          type: 'form',
          id: 'system_documents',
          status: 'warning',
          message: warningMessage
        });
      }

      return documents;
    } catch (error) {
      const errorMessage = `Failed to load system documents: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage);
      this.errors.push(errorMessage);
      throw error;
    }
  }

  /**
   * Process documents and build all indexes
   */
  private async processDocuments(documents: any[]) {
    logger.info('Processing documents and building indexes...');

    const processedIndexes = {
      formIndexes: 0,
      complianceRules: 0,
      legalRequirements: 0,
      disclosureRules: 0
    };

    try {
      // Build form indexes
      logger.info('Building form indexes...');
      const formIndexes = await FormIndexBuilder.buildFormIndex();
      
      // Store form indexes in database
      for (const formIndex of formIndexes) {
        try {
          await databaseManager.formIndexRepo.create(formIndex);
          processedIndexes.formIndexes++;
        } catch (error) {
          const errorMessage = `Failed to store form index ${formIndex.formNumber}: ${error instanceof Error ? error.message : 'Unknown error'}`;
          logger.error(errorMessage);
          this.errors.push(errorMessage);
        }
      }

      logger.info(`Processed ${processedIndexes.formIndexes} form indexes`);

    } catch (error) {
      const errorMessage = `Form index processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage);
      this.errors.push(errorMessage);
    }

    try {
      // Build compliance rules
      logger.info('Extracting compliance rules...');
      const complianceRules = await ComplianceRulesExtractor.extractComplianceRules();
      
      // Store compliance rules in database
      for (const rule of complianceRules) {
        try {
          await databaseManager.complianceRulesRepo.create(rule);
          processedIndexes.complianceRules++;
        } catch (error) {
          const errorMessage = `Failed to store compliance rule ${rule.ruleId}: ${error instanceof Error ? error.message : 'Unknown error'}`;
          logger.error(errorMessage);
          this.errors.push(errorMessage);
        }
      }

      logger.info(`Processed ${processedIndexes.complianceRules} compliance rules`);

    } catch (error) {
      const errorMessage = `Compliance rules processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage);
      this.errors.push(errorMessage);
    }

    try {
      // Build legal requirements
      logger.info('Processing legal requirements...');
      const legalRequirements = await LegalRequirementsProcessor.processLegalRequirements();
      
      // Store legal requirements in database
      for (const requirement of legalRequirements) {
        try {
          await databaseManager.legalRequirementsRepo.create(requirement);
          processedIndexes.legalRequirements++;
        } catch (error) {
          const errorMessage = `Failed to store legal requirement ${requirement.requirementId}: ${error instanceof Error ? error.message : 'Unknown error'}`;
          logger.error(errorMessage);
          this.errors.push(errorMessage);
        }
      }

      logger.info(`Processed ${processedIndexes.legalRequirements} legal requirements`);

    } catch (error) {
      const errorMessage = `Legal requirements processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage);
      this.errors.push(errorMessage);
    }

    try {
      // Build disclosure matrix
      logger.info('Building disclosure matrix...');
      const disclosureRules = await DisclosureMatrixBuilder.buildDisclosureMatrix();
      
      // Store disclosure rules in database
      for (const rule of disclosureRules) {
        try {
          await databaseManager.disclosureRulesRepo.create(rule);
          processedIndexes.disclosureRules++;
        } catch (error) {
          const errorMessage = `Failed to store disclosure rule ${rule.ruleId}: ${error instanceof Error ? error.message : 'Unknown error'}`;
          logger.error(errorMessage);
          this.errors.push(errorMessage);
        }
      }

      logger.info(`Processed ${processedIndexes.disclosureRules} disclosure rules`);

    } catch (error) {
      const errorMessage = `Disclosure rules processing failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage);
      this.errors.push(errorMessage);
    }

    return processedIndexes;
  }

  /**
   * Validate processed data for consistency and completeness
   */
  private async validateProcessedData(): Promise<ValidationResult[]> {
    logger.info('Validating processed data...');
    const validationResults: ValidationResult[] = [];

    try {
      // Validate form indexes
      const formValidation = await this.validateFormIndexes();
      validationResults.push(...formValidation);

      // Validate compliance rules
      const complianceValidation = await this.validateComplianceRules();
      validationResults.push(...complianceValidation);

      // Validate legal requirements
      const legalValidation = await this.validateLegalRequirements();
      validationResults.push(...legalValidation);

      // Validate disclosure rules
      const disclosureValidation = await this.validateDisclosureRules();
      validationResults.push(...disclosureValidation);

      // Cross-validation checks
      const crossValidation = await this.performCrossValidation();
      validationResults.push(...crossValidation);

    } catch (error) {
      const errorMessage = `Data validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error(errorMessage);
      this.errors.push(errorMessage);
      
      validationResults.push({
        type: 'form',
        id: 'validation_error',
        status: 'failed',
        message: errorMessage
      });
    }

    this.validationResults = validationResults;
    return validationResults;
  }

  /**
   * Validate form indexes
   */
  private async validateFormIndexes(): Promise<ValidationResult[]> {
    const results: ValidationResult[] = [];

    try {
      const formCount = await databaseManager.formIndexRepo.count();
      
      if (formCount === 0) {
        results.push({
          type: 'form',
          id: 'form_count',
          status: 'warning',
          message: 'No form indexes found - this may indicate missing TREC/TXR documents'
        });
      } else {
        results.push({
          type: 'form',
          id: 'form_count',
          status: 'passed',
          message: `Successfully processed ${formCount} form indexes`
        });
      }

      // Validate form data integrity
      const forms = await databaseManager.formIndexRepo.findAll();
      
      for (const form of forms) {
        // Check required fields
        if (!form.formNumber || !form.title) {
          results.push({
            type: 'form',
            id: form.formNumber || 'unknown',
            status: 'failed',
            message: 'Form missing required fields (formNumber or title)'
          });
        } else if (!form.keywords || form.keywords.length === 0) {
          results.push({
            type: 'form',
            id: form.formNumber,
            status: 'warning',
            message: 'Form has no keywords - may affect search performance'
          });
        } else {
          results.push({
            type: 'form',
            id: form.formNumber,
            status: 'passed',
            message: 'Form validation passed'
          });
        }
      }

    } catch (error) {
      results.push({
        type: 'form',
        id: 'validation_error',
        status: 'failed',
        message: `Form validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      });
    }

    return results;
  }

  /**
   * Validate compliance rules
   */
  private async validateComplianceRules(): Promise<ValidationResult[]> {
    const results: ValidationResult[] = [];

    try {
      const ruleCount = await databaseManager.complianceRulesRepo.count();
      
      if (ruleCount === 0) {
        results.push({
          type: 'compliance',
          id: 'rule_count',
          status: 'warning',
          message: 'No compliance rules found - this may indicate missing regulatory documents'
        });
      } else {
        results.push({
          type: 'compliance',
          id: 'rule_count',
          status: 'passed',
          message: `Successfully processed ${ruleCount} compliance rules`
        });
      }

      // Validate rule data integrity
      const rules = await databaseManager.complianceRulesRepo.findAll();
      
      for (const rule of rules) {
        // Check required fields
        if (!rule.ruleId || !rule.regulation || !rule.requirements || rule.requirements.length === 0) {
          results.push({
            type: 'compliance',
            id: rule.ruleId || 'unknown',
            status: 'failed',
            message: 'Compliance rule missing required fields'
          });
        } else {
          results.push({
            type: 'compliance',
            id: rule.ruleId,
            status: 'passed',
            message: 'Compliance rule validation passed'
          });
        }
      }

    } catch (error) {
      results.push({
        type: 'compliance',
        id: 'validation_error',
        status: 'failed',
        message: `Compliance validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      });
    }

    return results;
  }

  /**
   * Validate legal requirements
   */
  private async validateLegalRequirements(): Promise<ValidationResult[]> {
    const results: ValidationResult[] = [];

    try {
      const requirementCount = await databaseManager.legalRequirementsRepo.count();
      
      if (requirementCount === 0) {
        results.push({
          type: 'legal',
          id: 'requirement_count',
          status: 'warning',
          message: 'No legal requirements found - this may indicate missing legal documents'
        });
      } else {
        results.push({
          type: 'legal',
          id: 'requirement_count',
          status: 'passed',
          message: `Successfully processed ${requirementCount} legal requirements`
        });
      }

      // Validate requirement data integrity
      const requirements = await databaseManager.legalRequirementsRepo.findAll();
      
      for (const requirement of requirements) {
        // Check required fields
        if (!requirement.requirementId || !requirement.category || !requirement.obligation) {
          results.push({
            type: 'legal',
            id: requirement.requirementId || 'unknown',
            status: 'failed',
            message: 'Legal requirement missing required fields'
          });
        } else {
          results.push({
            type: 'legal',
            id: requirement.requirementId,
            status: 'passed',
            message: 'Legal requirement validation passed'
          });
        }
      }

    } catch (error) {
      results.push({
        type: 'legal',
        id: 'validation_error',
        status: 'failed',
        message: `Legal validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      });
    }

    return results;
  }

  /**
   * Validate disclosure rules
   */
  private async validateDisclosureRules(): Promise<ValidationResult[]> {
    const results: ValidationResult[] = [];

    try {
      const ruleCount = await databaseManager.disclosureRulesRepo.count();
      
      if (ruleCount === 0) {
        results.push({
          type: 'disclosure',
          id: 'rule_count',
          status: 'warning',
          message: 'No disclosure rules found - this may indicate missing disclosure documents'
        });
      } else {
        results.push({
          type: 'disclosure',
          id: 'rule_count',
          status: 'passed',
          message: `Successfully processed ${ruleCount} disclosure rules`
        });
      }

      // Validate rule data integrity
      const rules = await databaseManager.disclosureRulesRepo.findAll();
      
      for (const rule of rules) {
        // Check required fields
        if (!rule.ruleId || !rule.propertyCharacteristic || !rule.requiredDisclosures) {
          results.push({
            type: 'disclosure',
            id: rule.ruleId || 'unknown',
            status: 'failed',
            message: 'Disclosure rule missing required fields'
          });
        } else {
          results.push({
            type: 'disclosure',
            id: rule.ruleId,
            status: 'passed',
            message: 'Disclosure rule validation passed'
          });
        }
      }

    } catch (error) {
      results.push({
        type: 'disclosure',
        id: 'validation_error',
        status: 'failed',
        message: `Disclosure validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      });
    }

    return results;
  }

  /**
   * Perform cross-validation checks between different data types
   */
  private async performCrossValidation(): Promise<ValidationResult[]> {
    const results: ValidationResult[] = [];

    try {
      // Check for orphaned references
      const forms = await databaseManager.formIndexRepo.findAll();
      const complianceRules = await databaseManager.complianceRulesRepo.findAll();
      
      // Validate form references in compliance rules
      for (const rule of complianceRules) {
        if (rule.requirements.some(req => req.includes('TXR') || req.includes('TREC'))) {
          // Extract form references and check if they exist
          const formRefs = this.extractFormReferences(rule.requirements.join(' '));
          for (const formRef of formRefs) {
            const formExists = forms.some(form => form.formNumber === formRef);
            if (!formExists) {
              results.push({
                type: 'compliance',
                id: rule.ruleId,
                status: 'warning',
                message: `References non-existent form: ${formRef}`
              });
            }
          }
        }
      }

      // Check database health
      const healthCheck = await databaseManager.healthCheck();
      if (healthCheck.status === 'healthy') {
        results.push({
          type: 'form',
          id: 'database_health',
          status: 'passed',
          message: 'Database health check passed'
        });
      } else {
        results.push({
          type: 'form',
          id: 'database_health',
          status: 'failed',
          message: `Database health check failed: ${healthCheck.message}`
        });
      }

    } catch (error) {
      results.push({
        type: 'form',
        id: 'cross_validation',
        status: 'failed',
        message: `Cross-validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      });
    }

    return results;
  }

  /**
   * Extract form references from text
   */
  private extractFormReferences(text: string): string[] {
    const formRefs = new Set<string>();
    const patterns = [
      /(?:TREC|TXR)\s*(?:No\.?)?\s*(\d+-\d+)/gi,
      /(?:TREC|TXR)\s*(?:No\.?)?\s*(\d{4})/gi
    ];

    for (const pattern of patterns) {
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const formNumber = match[1];
        const prefix = match[0].toLowerCase().includes('trec') ? 'TREC' : 'TXR';
        formRefs.add(`${prefix} ${formNumber}`);
      }
    }

    return Array.from(formRefs);
  }

  /**
   * Log initialization results
   */
  private logResults(result: InitializationResult): void {
    const duration = (result.processingTime / 1000).toFixed(2);
    
    logger.info('='.repeat(80));
    logger.info('Lightning-Fast Real Estate Tools - Data Initialization Complete');
    logger.info('='.repeat(80));
    logger.info(`Status: ${result.success ? 'SUCCESS' : 'FAILED'}`);
    logger.info(`Processing Time: ${duration} seconds`);
    logger.info(`Total Documents Processed: ${result.totalDocuments}`);
    logger.info('');
    logger.info('Processed Indexes:');
    logger.info(`  - Form Indexes: ${result.processedIndexes.formIndexes}`);
    logger.info(`  - Compliance Rules: ${result.processedIndexes.complianceRules}`);
    logger.info(`  - Legal Requirements: ${result.processedIndexes.legalRequirements}`);
    logger.info(`  - Disclosure Rules: ${result.processedIndexes.disclosureRules}`);
    logger.info('');
    logger.info('Validation Results:');
    logger.info(`  - Passed: ${result.validationResults.passed}`);
    logger.info(`  - Failed: ${result.validationResults.failed}`);
    logger.info(`  - Warnings: ${result.validationResults.warnings}`);
    
    if (result.errors.length > 0) {
      logger.info('');
      logger.info('Errors:');
      result.errors.forEach((error, index) => {
        logger.error(`  ${index + 1}. ${error}`);
      });
    }
    
    logger.info('='.repeat(80));
  }

  /**
   * Clean up resources
   */
  async cleanup(): Promise<void> {
    try {
      await databaseManager.close();
      logger.info('Database connection closed');
    } catch (error) {
      logger.error('Error during cleanup:', error);
    }
  }
}

/**
 * Main execution function
 */
async function main(): Promise<void> {
  const initializer = new DataInitializer();
  
  try {
    const result = await initializer.initialize();
    
    if (result.success) {
      logger.info('Data initialization completed successfully');
      process.exit(0);
    } else {
      logger.error('Data initialization completed with errors');
      process.exit(1);
    }
  } catch (error) {
    logger.error('Data initialization failed:', error);
    process.exit(1);
  } finally {
    await initializer.cleanup();
  }
}

// Export for testing and external use
export { DataInitializer, InitializationResult, ValidationResult };

// Run if called directly
if (require.main === module) {
  main().catch(error => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}