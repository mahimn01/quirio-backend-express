import { 
  TrecFormLookupInput, 
  TrecFormLookupOutput, 
  FormResult, 
  FormQuery,
  QueryError,
  PerformanceError
} from '../types';
import { FormQueryProcessor } from '../query-processing/FormQueryProcessor';
import { FormIndexDatabase } from '../database/operations/FormIndexDatabase';
import { 
  realEstateToolsErrorHandler, 
  RealEstateToolsErrorHandler,
  RealEstateToolErrorType 
} from '../error-handling/RealEstateToolsErrorHandler';
import { gracefulDegradationService } from '../error-handling/GracefulDegradationService';
import { circuitBreakerService } from '../error-handling/CircuitBreakerService';

/**
 * TREC Form Lookup Tool
 * 
 * Provides lightning-fast form lookup with sub-50ms response times.
 * Features:
 * - Exact form number matching
 * - Purpose-based form search
 * - Related form suggestions
 * - 2025 form changes integration
 */
export class TrecFormLookupTool {
  private queryProcessor: FormQueryProcessor;
  private formDatabase: FormIndexDatabase;
  private performanceTarget = 50; // 50ms target response time

  constructor(
    queryProcessor: FormQueryProcessor,
    formDatabase: FormIndexDatabase
  ) {
    this.queryProcessor = queryProcessor;
    this.formDatabase = formDatabase;
  }

  /**
   * Main lookup method for TREC forms
   */
  async lookup(input: TrecFormLookupInput): Promise<TrecFormLookupOutput> {
    const startTime = Date.now();
    
    return circuitBreakerService.executeWithCircuitBreaker(
      'TrecFormLookupTool',
      async () => {
        try {
          // Check for special "list all" queries
          if (input.query && (
            input.query.toLowerCase().trim() === 'list all' ||
            input.query.toLowerCase().trim() === 'all forms' ||
            input.query.toLowerCase().trim() === 'show all forms' ||
            input.query.toLowerCase().trim() === 'list all forms' ||
            input.query.toLowerCase().trim() === 'available forms'
          )) {
            return await this.handleListAllForms(input, startTime);
          }

          // Validate input
          if (!input.query || input.query.trim().length === 0) {
            throw RealEstateToolsErrorHandler.createQueryError(
              'Query cannot be empty',
              'TrecFormLookupTool',
              [
                'Provide a form number (e.g., TXR 1401, TREC 20-18)', 
                'Describe the form purpose (e.g., residential contract, seller disclosure)', 
                'Use keywords related to the form',
                'Use "list all" to see all available TREC forms in the system'
              ]
            );
          }

          // Process the query to understand intent and extract key information
          const processedQuery = this.queryProcessor.processFormQuery(input.query);
          
          // Execute the appropriate search strategy based on query type
          let forms: FormResult[] = [];
          
          try {
            switch (processedQuery.queryType) {
              case 'exact_form':
                forms = await this.handleExactFormSearch(processedQuery, input);
                break;
              case 'purpose_search':
                forms = await this.handlePurposeSearch(processedQuery, input);
                break;
              case 'keyword_search':
                forms = await this.handleKeywordSearch(processedQuery, input);
                break;
              default:
                forms = await this.handleFallbackSearch(processedQuery, input);
            }
          } catch (searchError) {
            // If search fails, try graceful degradation
            if (gracefulDegradationService.shouldDegrade(false, 1)) {
              const fallbackResult = await gracefulDegradationService.provideFallbackFormLookup(input.query);
              return fallbackResult;
            }
            throw searchError;
          }

          const processingTime = Date.now() - startTime;

          // Check performance target and create performance error if exceeded
          if (processingTime > this.performanceTarget) {
            const perfError = RealEstateToolsErrorHandler.createPerformanceError(
              processingTime,
              this.performanceTarget,
              'TrecFormLookupTool'
            );
            console.warn(perfError.message);
          }

          // If no results found, surface structured NO_RESULTS and similar forms
          if (forms.length === 0) {
            const noResultsErr = RealEstateToolsErrorHandler.createNoResultsError(input.query, 'TrecFormLookupTool');
            throw noResultsErr;
          }

          return {
            success: true,
            forms,
            processingTime,
            source: 'TrecFormLookupTool'
          };

        } catch (error) {
          const processingTime = Date.now() - startTime;
          
          // Use error handler for comprehensive error handling
          const handled = await realEstateToolsErrorHandler.handleError(
            error instanceof Error ? error : new Error(String(error)),
            'TrecFormLookupTool',
            input,
            processingTime
          );

          // If recovery produced success but zero forms, normalize to NO_RESULTS with suggestions
          try {
            if (handled && handled.success === true && Array.isArray(handled.forms) && handled.forms.length === 0) {
              return {
                success: false,
                forms: [],
                processingTime,
                source: String(handled.source || 'Recovery'),
                error: handled.error || 'No results found',
                errorType: 'NO_RESULTS',
                suggestions: [
                  'Try broader search terms',
                  'Remove prefixes like TREC/TXR/DOC',
                  'Use webSearch to find the official document',
                ],
                similarForms: await this.suggestSimilarForms(input)
              } as any;
            }
          } catch { /* noop normalize errors */ }

          return handled;
        }
      },
      {
        failureThreshold: 3,
        recoveryTimeout: 15000, // 15 seconds for form lookup
        successThreshold: 2
      }
    );
  }

  /**
   * Suggest similar forms including DOC-* when exact lookup fails
   */
  private async suggestSimilarForms(input: TrecFormLookupInput): Promise<FormResult[]> {
    try {
      const q = (input.query || '').toLowerCase().replace(/\b(trec|txr|doc)\s*-?\b/g, '').trim();
      if (!q) return [];
      const keywords = Array.from(new Set(q.split(/[^a-z0-9]+/).filter(Boolean)));
      const candidates = await this.formDatabase.searchAll(q);
      const docPrefixed = await this.formDatabase.searchAll(`DOC ${q}`);
      const all = [...(candidates || []), ...(docPrefixed || [])];
      const unique = new Map<string, any>();
      for (const it of all) {
        if (!it) continue;
        const key = `${it.formNumber}::${it.title}`;
        if (!unique.has(key)) unique.set(key, it);
      }
      const ranked = Array.from(unique.values()).sort((a: any, b: any) => {
        const at = ((a.title || '').toLowerCase());
        const bt = ((b.title || '').toLowerCase());
        const af = ((a.formNumber || '').toLowerCase());
        const bf = ((b.formNumber || '').toLowerCase());
        const scoreA = keywords.reduce((s, tok) => s + (at.includes(tok) ? 3 : 0) + (af.includes(tok) ? 4 : 0), 0);
        const scoreB = keywords.reduce((s, tok) => s + (bt.includes(tok) ? 3 : 0) + (bf.includes(tok) ? 4 : 0), 0);
        return scoreB - scoreA;
      });
      const top = ranked.slice(0, 8);
      const out: FormResult[] = [];
      for (const idx of top) {
        out.push(await this.buildFormResult(idx, { includeChanges: !!input.includeChanges, includeRelated: !!input.includeRelated, query: input.query } as any));
      }
      return out;
    } catch {
      return [];
    }
  }

  /**
   * Handle "list all forms" queries
   */
  private async handleListAllForms(
    input: TrecFormLookupInput,
    startTime: number
  ): Promise<TrecFormLookupOutput> {
    try {
      // Get all forms from the database
      const allForms = await this.formDatabase.getAllForms();
      // Auto-recover: if empty, attempt a background re-initialization once
      if (!allForms || allForms.length === 0) {
  // no-op: ensure* not exported here; will fallback to DataInitializer below
        try {
          const { DataInitializer } = await import('../scripts/initializeData');
          const init = new DataInitializer();
          await init.initialize();
          const postInit = await this.formDatabase.getAllForms();
          if (postInit && postInit.length > 0) {
            // Replace allForms for this response path
            (allForms as any) = postInit;
          }
        } catch (e) {
          console.warn('Auto-initialization of form index failed (non-fatal for list-all):', e);
        }
      }
      
      // Sort forms by form number for consistent ordering
      const sortedForms = allForms.sort((a, b) => a.formNumber.localeCompare(b.formNumber));
      
      // Convert to FormResult objects with minimal content for listing
      const formResults: FormResult[] = [];
      
      for (const formIndex of sortedForms) {
        const formResult: FormResult = {
          formNumber: formIndex.formNumber,
          title: formIndex.title,
          purpose: formIndex.purpose,
          content: '', // Don't include full content in list view
          usageInstructions: `Purpose: ${formIndex.purpose}\nUsed for: ${formIndex.usedFor.join(', ')}`
        };

        // Include changes if requested
        if (input.includeChanges && formIndex.changes) {
          formResult.changes = formIndex.changes;
        }

        // Include related forms if requested
        if (input.includeRelated && formIndex.relatedForms) {
          formResult.relatedForms = formIndex.relatedForms;
        }

        formResults.push(formResult);
      }

      const processingTime = Date.now() - startTime;

      return {
        success: true,
        forms: formResults,
        processingTime,
        source: 'TrecFormLookupTool',
        totalCount: formResults.length,
        message: `Found ${formResults.length} TREC forms available in the system. Use specific form numbers or keywords to get detailed form content.`
      };

    } catch (error) {
      const processingTime = Date.now() - startTime;
      
      return await realEstateToolsErrorHandler.handleError(
        error instanceof Error ? error : new Error(String(error)),
        'TrecFormLookupTool',
        input,
        processingTime
      );
    }
  }

  /**
   * Handle exact form number searches (e.g., "TXR 1401", "TREC 20-18")
   */
  private async handleExactFormSearch(
    query: FormQuery, 
    input: TrecFormLookupInput
  ): Promise<FormResult[]> {
    const results: FormResult[] = [];

    // Search for each detected form number
    for (const formNumber of query.formNumbers) {
      // Check if the requested exact form is superseded
      const rawRequested = await this.formDatabase.getRawFormByNumber(formNumber);
      const formIndex = await this.formDatabase.findByFormNumber(formNumber);
      
      if (formIndex) {
        const formResult = await this.buildFormResult(formIndex, input);
        // If redirected due to supersession, prepend a clear note
        if (rawRequested && rawRequested.supersededBy && rawRequested.supersededBy.toUpperCase() === formIndex.formNumber.toUpperCase()) {
          const note = `Redirected: ${rawRequested.formNumber} is superseded by ${formIndex.formNumber}. Showing the current form.`;
          formResult.usageInstructions = `${note}\n${formResult.usageInstructions}`;
        }
        results.push(formResult);
      }
    }

    // If no exact matches found, try fuzzy matching
    if (results.length === 0 && query.formNumbers.length > 0) {
      const fuzzyResults = await this.formDatabase.findSimilarFormNumbers(query.formNumbers[0]);
      for (const formIndex of fuzzyResults) {
        const formResult = await this.buildFormResult(formIndex, input);
        results.push(formResult);
      }
    }

    return results;
  }

  /**
   * Handle purpose-based searches (e.g., "residential contract", "seller disclosure")
   */
  private async handlePurposeSearch(
    query: FormQuery, 
    input: TrecFormLookupInput
  ): Promise<FormResult[]> {
    const results: FormResult[] = [];

    // Search by purpose and usedFor fields
    const formIndexes = await this.formDatabase.findByPurpose(query.keywords);
    
    // Sort by relevance (exact purpose matches first)
    const sortedForms = this.sortByRelevance(formIndexes, query.keywords);
    
    // Convert to FormResult objects
    for (const formIndex of sortedForms.slice(0, 10)) { // Limit to top 10 results
      const formResult = await this.buildFormResult(formIndex, input);
      results.push(formResult);
    }

    return results;
  }

  /**
   * Handle keyword-based searches
   */
  private async handleKeywordSearch(
    query: FormQuery, 
    input: TrecFormLookupInput
  ): Promise<FormResult[]> {
    const results: FormResult[] = [];

    // Search by keywords
    const formIndexes = await this.formDatabase.findByKeywords(query.keywords);
    
    // Sort by relevance
    const sortedForms = this.sortByRelevance(formIndexes, query.keywords);
    
    // Convert to FormResult objects
    for (const formIndex of sortedForms.slice(0, 10)) { // Limit to top 10 results
      const formResult = await this.buildFormResult(formIndex, input);
      results.push(formResult);
    }

    return results;
  }

  /**
   * Fallback search when query type is unclear
   */
  private async handleFallbackSearch(
    query: FormQuery, 
    input: TrecFormLookupInput
  ): Promise<FormResult[]> {
    const results: FormResult[] = [];

    // Try a broad search across all fields
    const formIndexes = await this.formDatabase.searchAll(query.originalQuery);
    
    // Sort by relevance
    const sortedForms = this.sortByRelevance(formIndexes, [query.originalQuery]);
    
    // Convert to FormResult objects
    for (const formIndex of sortedForms.slice(0, 5)) { // Limit to top 5 results for fallback
      const formResult = await this.buildFormResult(formIndex, input);
      results.push(formResult);
    }

    return results;
  }

  /**
   * Build a FormResult from a FormIndex
   */
  private async buildFormResult(
    formIndex: any, 
    input: TrecFormLookupInput
  ): Promise<FormResult> {
    const result: FormResult = {
      formNumber: formIndex.formNumber,
      title: formIndex.title,
      purpose: formIndex.purpose,
      content: formIndex.fullContent,
      usageInstructions: this.generateUsageInstructions(formIndex)
    };

    // Include changes if requested
    if (input.includeChanges && formIndex.changes) {
      result.changes = formIndex.changes;
    }

    // Include related forms if requested
    if (input.includeRelated && formIndex.relatedForms) {
      result.relatedForms = formIndex.relatedForms;
    }

    return result;
  }

  /**
   * Generate usage instructions for a form
   */
  private generateUsageInstructions(formIndex: any): string {
    const instructions: string[] = [];

    // Add purpose-based instructions
    instructions.push(`Purpose: ${formIndex.purpose}`);

    // Add usage context
    if (formIndex.usedFor && formIndex.usedFor.length > 0) {
      instructions.push(`Used for: ${formIndex.usedFor.join(', ')}`);
    }

    // Add effective date information
    if (formIndex.effectiveDate) {
      instructions.push(`Effective Date: ${formIndex.effectiveDate}`);
    }

    // Add change information if available
    if (formIndex.changes && formIndex.changes.length > 0) {
      instructions.push(`Recent Changes: ${formIndex.changes.length} updates as of 2025`);
    }

    return instructions.join('\n');
  }

  /**
   * Sort forms by relevance to search terms
   */
  private sortByRelevance(forms: any[], searchTerms: string[]): any[] {
    return forms.sort((a, b) => {
      const scoreA = this.calculateRelevanceScore(a, searchTerms);
      const scoreB = this.calculateRelevanceScore(b, searchTerms);
      return scoreB - scoreA; // Higher scores first
    });
  }

  /**
   * Calculate relevance score for a form based on search terms
   */
  private calculateRelevanceScore(form: any, searchTerms: string[]): number {
    let score = 0;
    const searchText = searchTerms.join(' ').toLowerCase();

    // Exact title match gets highest score
    if (form.title.toLowerCase().includes(searchText)) {
      score += 100;
    }

    // Purpose match gets high score
    if (form.purpose.toLowerCase().includes(searchText)) {
      score += 50;
    }

    // UsedFor matches get medium score
    if (form.usedFor) {
      for (const usage of form.usedFor) {
        if (usage.toLowerCase().includes(searchText)) {
          score += 25;
        }
      }
    }

    // Keyword matches get lower score
    if (form.keywords) {
      for (const keyword of form.keywords) {
        if (keyword.toLowerCase().includes(searchText)) {
          score += 10;
        }
      }
    }

    // Form number partial match
    if (form.formNumber.toLowerCase().includes(searchText)) {
      score += 75;
    }

    return score;
  }

  /**
   * Create error response
   */
  private createErrorResponse(
    type: QueryError['type'],
    message: string,
    suggestions: string[],
    processingTime: number
  ): TrecFormLookupOutput {
    return {
      success: false,
      forms: [],
      processingTime,
      source: 'TrecFormLookupTool',
      error: message
    };
  }

  /**
   * Get performance metrics for monitoring
   */
  getPerformanceTarget(): number {
    return this.performanceTarget;
  }

  /**
   * Health check method
   */
  async healthCheck(): Promise<boolean> {
    try {
      const testResult = await this.lookup({
        query: 'test',
        includeChanges: false,
        includeRelated: false
      });
      return testResult.processingTime < this.performanceTarget * 2; // Allow 2x target for health check
    } catch (error) {
      return false;
    }
  }
}