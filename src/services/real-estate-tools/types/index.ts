// Base interfaces and types for Real Estate Tools

// ============================================================================
// Form Index Types
// ============================================================================

export interface FormIndex {
  formNumber: string;           // "TXR 1401", "TREC 20-18"
  title: string;               // "Lead-Based Paint Addendum"
  purpose: string;             // "Required for pre-1978 properties"
  usedFor: string[];           // ["residential", "lead paint", "disclosure"]
  effectiveDate?: string;      // "2025-01-03"
  changes?: FormChange[];      // 2025 updates
  relatedForms: string[];      // ["TXR 1404", "TXR 1406"]
  fullContent: string;         // Complete form text
  keywords: string[];          // Pre-indexed search terms
  documentId: string;          // Reference to source document
  createdAt?: string;
  updatedAt?: string;
  // Optional: points to the current form number that supersedes this form
  supersededBy?: string;
}

export interface FormChange {
  section: string;
  changeType: 'added' | 'modified' | 'removed';
  description: string;
  effectiveDate: string;
}

// ============================================================================
// Compliance Rules Types
// ============================================================================

export interface ComplianceRule {
  ruleId: string;
  regulation: string;          // "NAR Code", "Fair Housing", "TREC Rules"
  scenario: string;            // "residential sale", "property management"
  requirements: string[];      // Specific obligations
  deadlines: Deadline[];       // Time requirements
  penalties: string[];         // Consequences
  source: string;              // Reference to source document
  jurisdiction: 'federal' | 'texas' | 'both';
  priority: number;            // Legal hierarchy
  createdAt?: string;
  updatedAt?: string;
}

export interface Deadline {
  requirement: string;
  timeframe: string;          // "10 days", "before closing"
  consequences: string;
}

// ============================================================================
// Legal Requirements Types
// ============================================================================

export interface LegalRequirement {
  requirementId: string;
  category: string;           // "fair housing", "seller financing", "property management"
  obligation: string;         // Specific legal requirement
  applicableScenarios: string[];
  jurisdiction: 'federal' | 'texas' | 'local';
  penalties: string[];
  complianceSteps: string[];
  source: string;
  lastUpdated?: string;
  createdAt?: string;
  updatedAt?: string;
}

// ============================================================================
// Property Disclosure Types
// ============================================================================

export interface DisclosureRule {
  ruleId: string;
  propertyCharacteristic: PropertyCharacteristic;
  requiredDisclosures: RequiredDisclosure[];
  source: string;
  jurisdiction: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PropertyCharacteristic {
  age?: { min?: number; max?: number };
  type?: string[];            // "residential", "commercial"
  location?: string[];        // State, county specific
  features?: string[];        // "pool", "well", "septic"
}

export interface RequiredDisclosure {
  formNumber: string;
  formTitle: string;
  deadline: string;
  consequences: string;
  exemptions?: string[];
}

// ============================================================================
// Tool Input/Output Types
// ============================================================================

// TREC Form Lookup Tool
export interface TrecFormLookupInput {
  query: string;              // Form number or description
  includeChanges?: boolean;   // Include 2025 updates
  includeRelated?: boolean;   // Include related forms
}

export interface TrecFormLookupOutput {
  success: boolean;
  forms: FormResult[];
  processingTime: number;
  source: string;
  error?: string;
  errorType?: string;        // Optional machine-readable error type (e.g., NO_RESULTS)
  suggestions?: string[];    // Optional human-readable suggestions on what to try next
  similarForms?: FormResult[]; // Optional list of similar/related forms (including DOC-*)
  totalCount?: number;        // Total number of forms found (useful for "list all")
  message?: string;           // Additional context message
}

export interface FormResult {
  formNumber: string;
  title: string;
  purpose: string;
  content: string;
  changes?: FormChange[];
  relatedForms?: string[];
  usageInstructions: string;
}

// Compliance Checker Tool
export interface ComplianceCheckerInput {
  scenario: string;           // Transaction description
  propertyType?: string;
  jurisdiction?: string;
  agentRole?: string;
}

export interface ComplianceCheckerOutput {
  success: boolean;
  requirements: ComplianceRequirement[];
  deadlines: ComplianceDeadline[];
  recommendations: string[];
  processingTime: number;
  error?: string;
}

export interface ComplianceRequirement {
  regulation: string;
  requirement: string;
  priority: 'critical' | 'important' | 'recommended';
  source: string;
}

export interface ComplianceDeadline {
  requirement: string;
  timeframe: string;
  consequences: string;
  priority: 'critical' | 'important' | 'recommended';
}

// Legal Requirement Tool
export interface LegalRequirementInput {
  query: string;              // Legal requirement query
  category?: string;          // Specific category filter
  jurisdiction?: string;      // Jurisdiction filter
}

export interface LegalRequirementOutput {
  success: boolean;
  requirements: LegalRequirementResult[];
  processingTime: number;
  error?: string;
}

export interface LegalRequirementResult {
  requirementId: string;
  category: string;
  obligation: string;
  jurisdiction: string;
  penalties: string[];
  complianceSteps: string[];
  source: string;
}

// Property Disclosure Tool
export interface PropertyDisclosureInput {
  propertyAge?: number;
  propertyYearBuilt?: number; // optional: derive age if provided
  propertyType?: string;
  propertyLocation?: string;
  propertyFeatures?: string[];
}

export interface PropertyDisclosureOutput {
  success: boolean;
  disclosures: PropertyDisclosureResult[];
  processingTime: number;
  error?: string;
}

export interface PropertyDisclosureResult {
  formNumber: string;
  formTitle: string;
  deadline: string;
  consequences: string;
  exemptions?: string[];
  source: string;
}

// ============================================================================
// Query Processing Types
// ============================================================================

export interface FormQuery {
  originalQuery: string;
  formNumbers: string[];      // Detected form numbers
  keywords: string[];         // Extracted keywords
  queryType: 'exact_form' | 'purpose_search' | 'keyword_search';
  confidence: number;
}

export interface ComplianceQuery {
  originalQuery: string;
  transactionType: string;
  jurisdiction: string[];
  regulatoryScope: string[];
  agentRole?: string;
}

export interface LegalQuery {
  originalQuery: string;
  category: string[];
  jurisdiction: string[];
  keywords: string[];
}

export interface DisclosureQuery {
  propertyAge?: number;
  propertyType: string[];
  propertyLocation: string[];
  propertyFeatures: string[];
}

// ============================================================================
// Error Types
// ============================================================================

export interface QueryError {
  type: 'INVALID_QUERY' | 'AMBIGUOUS_QUERY' | 'NO_RESULTS';
  message: string;
  suggestions: string[];
  processingTime: number;
}

export interface DataError {
  type: 'INDEX_CORRUPTION' | 'MISSING_DOCUMENT' | 'STALE_DATA';
  message: string;
  affectedTools: string[];
  recoveryAction: string;
}

export interface PerformanceError {
  type: 'TIMEOUT' | 'HIGH_LOAD' | 'RESOURCE_EXHAUSTION';
  message: string;
  currentLatency: number;
  targetLatency: number;
  mitigationAction: string;
}

// ============================================================================
// Performance Monitoring Types
// ============================================================================

export interface PerformanceBenchmark {
  tool: string;
  averageLatency: number;
  p95Latency: number;
  p99Latency: number;
  throughput: number;
  errorRate: number;
  timestamp: string;
}

export interface ToolMetrics {
  toolName: string;
  requestCount: number;
  successCount: number;
  errorCount: number;
  averageLatency: number;
  maxLatency: number;
  minLatency: number;
  lastRequestTime: string;
}

// ============================================================================
// Database Repository Types
// ============================================================================

export interface DatabaseRepository<T> {
  create(item: T): Promise<T>;
  findById(id: string): Promise<T | null>;
  findAll(): Promise<T[]>;
  update(id: string, updates: Partial<T>): Promise<T | null>;
  delete(id: string): Promise<boolean>;
  search(query: any): Promise<T[]>;
}

// ============================================================================
// Document Processing Types
// ============================================================================

export interface DocumentProcessor {
  processTrecForms(documents: SystemDocument[]): Promise<FormIndex[]>;
  processComplianceRules(documents: SystemDocument[]): Promise<ComplianceRule[]>;
  processLegalRequirements(documents: SystemDocument[]): Promise<LegalRequirement[]>;
  processDisclosureRules(documents: SystemDocument[]): Promise<DisclosureRule[]>;
}

export interface SystemDocument {
  id: string;
  filename: string;
  content: string;
  metadata: DocumentMetadata;
  processedAt: string;
}

export interface DocumentMetadata {
  type: 'trec_form' | 'txr_form' | 'regulatory' | 'legal' | 'disclosure';
  category: string;
  jurisdiction?: string;
  effectiveDate?: string;
  version?: string;
  tags: string[];
}