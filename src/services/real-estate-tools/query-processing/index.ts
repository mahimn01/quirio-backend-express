/**
 * Query Processing Module
 * 
 * This module contains specialized query processors for the lightning-fast
 * real estate tools. Each processor handles a specific type of query and
 * extracts structured information for efficient database lookups.
 */

export { FormQueryProcessor } from './FormQueryProcessor';
export { ComplianceQueryProcessor } from './ComplianceQueryProcessor';
export { LegalQueryProcessor } from './LegalQueryProcessor';
export { DisclosureQueryProcessor } from './DisclosureQueryProcessor';

// Re-export types for convenience
export type {
  FormQuery,
  ComplianceQuery,
  LegalQuery,
  DisclosureQuery
} from '../types';