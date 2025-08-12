import { FormIndexRepository } from '../repositories/FormIndexRepository';
import { databaseManager } from '../DatabaseManager';
import { FormIndex, FormQuery, FormResult } from '../../types';

/**
 * FormIndexDatabase - Optimized database operations for TREC Form Lookup Tool
 * Provides sub-50ms response times for form lookups by number and keywords
 */
export class FormIndexDatabase {
  private repository: FormIndexRepository;
  // Simple in-memory caches
  private allFormsCache: { data: FormIndex[]; ts: number } | null = null;
  private byIdCache = new Map<string, { item: FormIndex; ts: number }>();
  private cacheTTLms = 30_000; // 30s TTL – small to keep data reasonably fresh

  constructor(repository: FormIndexRepository) {
    this.repository = repository;
  }

  /**
   * Find form by exact form number (e.g., "TXR 1401", "TREC 20-18")
   * Target: <25ms response time
   */
  public async findByFormNumber(formNumber: string): Promise<FormIndex | null> {
    const startTime = Date.now();
    const mem = databaseManager.formMemoryIndex;
    if (mem) {
      const r = mem.getByNumber(formNumber);
      if (r) return r;
    }
    const key = formNumber.toUpperCase();
    const cached = this.byIdCache.get(key);
    if (cached && (Date.now() - cached.ts) < this.cacheTTLms) {
      return cached.item;
    }

    // Direct primary key lookup
    const result = await this.repository.findById(key);
    if (result) this.byIdCache.set(key, { item: result, ts: Date.now() });
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 25) {
      console.warn(`FormIndexDatabase.findByFormNumber exceeded target time: ${processingTime}ms`);
    }
    
    return result;
  }

  /**
   * Find forms by partial form number match
   * Target: <30ms response time
   */
  public async findByPartialFormNumber(partialNumber: string): Promise<FormIndex[]> {
    const startTime = Date.now();
    const mem = databaseManager.formMemoryIndex;
    let results: FormIndex[];
    if (mem) {
      results = mem.partialNumber(partialNumber);
    } else {
      results = await this.repository.search({ formNumber: partialNumber.toUpperCase() });
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`FormIndexDatabase.findByPartialFormNumber exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find forms by keywords with ranking
   * Target: <40ms response time
   */
  public async findByKeywords(keywords: string[]): Promise<FormIndex[]> {
    const startTime = Date.now();
    
    // Normalize keywords
    const normalizedKeywords = keywords.map(k => k.toLowerCase().trim());
    
    const mem = databaseManager.formMemoryIndex;
    let results: FormIndex[];
    if (mem) {
      results = mem.searchByKeywords(normalizedKeywords);
    } else {
      results = await this.repository.findByKeywords(normalizedKeywords);
    }
    
    // Rank results by keyword match count
    const rankedResults = this.rankByKeywordMatches(results, normalizedKeywords);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`FormIndexDatabase.findByKeywords exceeded target time: ${processingTime}ms`);
    }
    
    return rankedResults;
  }

  /**
   * Find forms by purpose/description
   * Target: <35ms response time
   */
  public async findByPurpose(keywords: string[]): Promise<FormIndex[]> {
    const startTime = Date.now();
    const mem = databaseManager.formMemoryIndex;
    let results: FormIndex[];
    if (mem) {
      results = mem.searchPurpose(keywords);
    } else {
      results = await this.repository.search({ purpose: keywords.join(' ').toLowerCase() });
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 35) {
      console.warn(`FormIndexDatabase.findByPurpose exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find forms by usage category
   * Target: <30ms response time
   */
  public async findByUsage(usageCategories: string[]): Promise<FormIndex[]> {
    const startTime = Date.now();
    
    const normalizedUsage = usageCategories.map(u => u.toLowerCase().trim());
    
    const mem = databaseManager.formMemoryIndex;
    let results: FormIndex[];
    if (mem) {
      results = mem.searchUsage(normalizedUsage);
    } else {
      results = await this.repository.search({ usedFor: normalizedUsage });
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`FormIndexDatabase.findByUsage exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find related forms for a given form
   * Target: <25ms response time
   */
  public async findRelatedForms(formNumber: string): Promise<FormIndex[]> {
    const startTime = Date.now();
    const mem = databaseManager.formMemoryIndex;
    let results: FormIndex[];
    if (mem) {
      // simple heuristic: related forms often list in relatedForms array; scan memory (small dataset)
      results = mem.allForms().filter(f => (f.relatedForms || []).includes(formNumber.toUpperCase()));
    } else {
      results = await this.repository.findRelatedForms(formNumber.toUpperCase());
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 25) {
      console.warn(`FormIndexDatabase.findRelatedForms exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Find forms with 2025 changes
   * Target: <30ms response time
   */
  public async findFormsWithChanges(): Promise<FormIndex[]> {
    const startTime = Date.now();
  const mem = databaseManager.formMemoryIndex;
  const allForms = mem ? mem.allForms() : await this.repository.findAll();
    const formsWithChanges = allForms.filter(form => 
      form.changes && form.changes.length > 0
    );
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`FormIndexDatabase.findFormsWithChanges exceeded target time: ${processingTime}ms`);
    }
    
    return formsWithChanges;
  }

  /**
   * Comprehensive form search with intelligent ranking
   * Target: <50ms response time
   */
  public async comprehensiveSearch(query: FormQuery): Promise<FormIndex[]> {
    const startTime = Date.now();
    
    const results: FormIndex[] = [];
    
    // 1. Try exact form number match first (highest priority)
    if (query.formNumbers.length > 0) {
      const exactMatches = await this.repository.findByFormNumbers(
        query.formNumbers.map(fn => fn.toUpperCase())
      );
      results.push(...exactMatches);
    }
    
    // 2. If no exact matches, try partial form number matches
    if (results.length === 0 && query.formNumbers.length > 0) {
      for (const formNumber of query.formNumbers) {
        const partialMatches = await this.findByPartialFormNumber(formNumber);
        results.push(...partialMatches);
      }
    }
    
    // 3. Search by keywords if no form number matches (memory index already ranks quickly)
    if (results.length === 0 && query.keywords.length > 0) {
      const keywordMatches = await this.findByKeywords(query.keywords);
      results.push(...keywordMatches);
    }
    
    // 4. Remove duplicates and rank results
    const uniqueResults = this.removeDuplicates(results);
    const rankedResults = this.rankSearchResults(uniqueResults, query);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 50) {
      console.warn(`FormIndexDatabase.comprehensiveSearch exceeded target time: ${processingTime}ms`);
    }
    
    return rankedResults;
  }

  /**
   * Get all forms for listing purposes
   * Target: <100ms response time
   */
  public async getAllForms(): Promise<FormIndex[]> {
    const startTime = Date.now();
  const mem = databaseManager.formMemoryIndex;
  if (mem) return mem.allForms();
  if (this.allFormsCache && (Date.now() - this.allFormsCache.ts) < this.cacheTTLms) return this.allFormsCache.data;
  const results = await this.repository.findAll();
  this.allFormsCache = { data: results, ts: Date.now() };
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 100) {
      console.warn(`FormIndexDatabase.getAllForms exceeded target time: ${processingTime}ms`);
    }
    
    return results;
  }

  /**
   * Get form statistics for monitoring
   */
  public async getFormStats(): Promise<{
    totalForms: number;
    formsWithChanges: number;
    formsByType: Record<string, number>;
    recentlyUpdated: number;
  }> {
    const totalForms = await this.repository.count();
    const allForms = await this.repository.findAll();
    
    const formsWithChanges = allForms.filter(f => f.changes && f.changes.length > 0).length;
    
    const formsByType: Record<string, number> = {};
    allForms.forEach(form => {
      form.usedFor.forEach(usage => {
        formsByType[usage] = (formsByType[usage] || 0) + 1;
      });
    });
    
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const recentlyUpdated = allForms.filter(f => 
      f.updatedAt && new Date(f.updatedAt) > thirtyDaysAgo
    ).length;
    
    return {
      totalForms,
      formsWithChanges,
      formsByType,
      recentlyUpdated
    };
  }

  /**
   * Find similar form numbers for fuzzy matching
   * Target: <40ms response time
   */
  public async findSimilarFormNumbers(formNumber: string): Promise<FormIndex[]> {
    const startTime = Date.now();
    
    // Extract base number and type for fuzzy matching
    const baseNumber = formNumber.replace(/[^\d]/g, '');
    const formType = formNumber.replace(/[\d\s]/g, '').toUpperCase();
    
  const mem = databaseManager.formMemoryIndex;
  const allForms = mem ? mem.allForms() : await this.repository.findAll();
    const similarForms = allForms.filter(form => {
      const formBaseNumber = form.formNumber.replace(/[^\d]/g, '');
      const formFormType = form.formNumber.replace(/[\d\s]/g, '').toUpperCase();
      
      // Similar if same type and close number, or same number different type
      return (formType === formFormType && Math.abs(parseInt(baseNumber) - parseInt(formBaseNumber)) <= 5) ||
             (baseNumber === formBaseNumber && formType !== formFormType);
    });
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`FormIndexDatabase.findSimilarFormNumbers exceeded target time: ${processingTime}ms`);
    }
    
    return similarForms.slice(0, 5); // Limit to 5 similar forms
  }

  /**
   * Search across all fields for fallback queries
   * Target: <45ms response time
   */
  public async searchAll(query: string): Promise<FormIndex[]> {
    const startTime = Date.now();
    const mem = databaseManager.formMemoryIndex;
    if (mem) {
      const results = mem.fullTextFallback(query).sort((a, b) => this.calculateFullTextScore(b, query) - this.calculateFullTextScore(a, query));
      return results;
    }
    // fallback to original behavior if memory index unavailable
    try {
      const rawDb = (this.repository as any).getRawDb?.() || (this.repository as any).db;
      const rows = await rawDb.all(
        `SELECT fi.* FROM form_index_fts fts JOIN form_index fi ON fi.rowid = fts.rowid WHERE form_index_fts MATCH ?`,
        [query]
      );
      return rows.map((row: any) => (this as any).repository.mapRowToEntity(row));
    } catch {
      const searchTerm = query.toLowerCase();
      const allForms = await this.repository.findAll();
      return allForms.filter(f => this.calculateFullTextScore(f, searchTerm) > 0).sort((a, b) => this.calculateFullTextScore(b, searchTerm) - this.calculateFullTextScore(a, searchTerm));
    }
  }

  /**
   * Bulk operations for data initialization
   */
  public async bulkInsertForms(forms: FormIndex[]): Promise<void> {
    await this.repository.bulkInsert(forms);
  }

  public async clearAllForms(): Promise<void> {
    await this.repository.truncate();
  this.allFormsCache = null;
  this.byIdCache.clear();
  }

  // Private helper methods

  private rankByKeywordMatches(forms: FormIndex[], keywords: string[]): FormIndex[] {
    return forms.sort((a, b) => {
      const aMatches = this.countKeywordMatches(a, keywords);
      const bMatches = this.countKeywordMatches(b, keywords);
      return bMatches - aMatches; // Higher matches first
    });
  }

  private countKeywordMatches(form: FormIndex, keywords: string[]): number {
    let matches = 0;
    const searchText = [
      form.title,
      form.purpose,
      ...form.keywords,
      ...form.usedFor
    ].join(' ').toLowerCase();
    
    keywords.forEach(keyword => {
      if (searchText.includes(keyword.toLowerCase())) {
        matches++;
      }
    });
    
    return matches;
  }

  private removeDuplicates(forms: FormIndex[]): FormIndex[] {
    const seen = new Set<string>();
    return forms.filter(form => {
      if (seen.has(form.formNumber)) {
        return false;
      }
      seen.add(form.formNumber);
      return true;
    });
  }

  /**
   * For external invalidation when bulk data jobs run
   */
  public invalidateCache(): void {
    this.allFormsCache = null;
    this.byIdCache.clear();
  }

  private rankSearchResults(forms: FormIndex[], query: FormQuery): FormIndex[] {
    return forms.sort((a, b) => {
      // Exact form number matches get highest priority
      const aExactMatch = query.formNumbers.some(fn => 
        a.formNumber.toUpperCase() === fn.toUpperCase()
      );
      const bExactMatch = query.formNumbers.some(fn => 
        b.formNumber.toUpperCase() === fn.toUpperCase()
      );
      
      if (aExactMatch && !bExactMatch) return -1;
      if (!aExactMatch && bExactMatch) return 1;
      
      // Then by keyword matches
      const aKeywordMatches = this.countKeywordMatches(a, query.keywords);
      const bKeywordMatches = this.countKeywordMatches(b, query.keywords);
      
      if (aKeywordMatches !== bKeywordMatches) {
        return bKeywordMatches - aKeywordMatches;
      }
      
      // Finally by form number for consistent ordering
      return a.formNumber.localeCompare(b.formNumber);
    });
  }

  private calculateFullTextScore(form: FormIndex, searchTerm: string): number {
    let score = 0;
    
    // Form number match (highest weight)
    if (form.formNumber.toLowerCase().includes(searchTerm)) {
      score += 100;
    }
    
    // Title match (high weight)
    if (form.title.toLowerCase().includes(searchTerm)) {
      score += 50;
    }
    
    // Purpose match (medium weight)
    if (form.purpose.toLowerCase().includes(searchTerm)) {
      score += 30;
    }
    
    // Keywords match (medium weight)
    form.keywords.forEach(keyword => {
      if (keyword.toLowerCase().includes(searchTerm)) {
        score += 20;
      }
    });
    
    // UsedFor match (medium weight)
    form.usedFor.forEach(usage => {
      if (usage.toLowerCase().includes(searchTerm)) {
        score += 15;
      }
    });
    
    // Content match (low weight)
    if (form.fullContent.toLowerCase().includes(searchTerm)) {
      score += 5;
    }
    
    return score;
  }
}