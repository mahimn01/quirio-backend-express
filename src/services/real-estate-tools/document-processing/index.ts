/**
 * Document Processing Pipeline - Lightning-Fast Real Estate Tools
 * 
 * This module provides document processing capabilities for transforming
 * system documents into optimized lookup structures for real estate tools.
 */

export { SystemDocumentParser } from './SystemDocumentParser';
export { FormIndexBuilder } from './FormIndexBuilder';
export { ComplianceRulesExtractor } from './ComplianceRulesExtractor';
export { LegalRequirementsProcessor } from './LegalRequirementsProcessor';
export { DisclosureMatrixBuilder } from './DisclosureMatrixBuilder';

// Default exports for convenience
import SystemDocumentParser from './SystemDocumentParser';
import FormIndexBuilder from './FormIndexBuilder';
import ComplianceRulesExtractor from './ComplianceRulesExtractor';
import LegalRequirementsProcessor from './LegalRequirementsProcessor';
import DisclosureMatrixBuilder from './DisclosureMatrixBuilder';

export default {
  SystemDocumentParser,
  FormIndexBuilder,
  ComplianceRulesExtractor,
  LegalRequirementsProcessor,
  DisclosureMatrixBuilder
};