import { FormIndexRepository } from '../repositories/FormIndexRepository';
import { databaseManager } from '../DatabaseManager';
import { FormIndex, FormQuery, FormResult } from '../../types';
import { LRUCache } from '../../cache/LRUCache';
import RealEstateMetrics from '../../metrics/RealEstateMetrics';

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
  // New LRU caches for hot query patterns
  private keywordCache = new LRUCache<string, FormIndex[]>({ max: 100, ttlMs: 30_000 });
  private purposeCache = new LRUCache<string, FormIndex[]>({ max: 100, ttlMs: 30_000 });
  private usageCache = new LRUCache<string, FormIndex[]>({ max: 100, ttlMs: 30_000 });
  private comprehensiveCache = new LRUCache<string, FormIndex[]>({ max: 200, ttlMs: 30_000 });

  constructor(repository: FormIndexRepository) {
    this.repository = repository;
  }

  /**
   * Fetch a form by exact number without applying supersession redirect logic.
   * Useful for determining whether a user requested form has been superseded.
   */
  public async getRawFormByNumber(formNumber: string): Promise<FormIndex | null> {
    const key = formNumber.toUpperCase();
    // Direct repository fetch; do not resolve supersession here
    const result = await this.repository.findById(key);
    return result;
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
      if (r) {
        // Resolve superseded forms in-memory when possible
        if (r.supersededBy) {
          const current = mem.getByNumber(r.supersededBy) || null;
          if (current) {
            RealEstateMetrics.increment('form_lookup.by_number.superseded_redirect');
            RealEstateMetrics.recordLatency('form_lookup.by_number', Date.now() - startTime);
            return current;
          }
        }
        RealEstateMetrics.increment('form_lookup.by_number.memory_hit');
        RealEstateMetrics.recordLatency('form_lookup.by_number', Date.now() - startTime);
        return r;
      }
    }
    const key = formNumber.toUpperCase();
    const cached = this.byIdCache.get(key);
    if (cached && (Date.now() - cached.ts) < this.cacheTTLms) {
      RealEstateMetrics.increment('form_lookup.by_number.cache_hit');
      RealEstateMetrics.recordLatency('form_lookup.by_number', Date.now() - startTime);
      return cached.item;
    }

    // Direct primary key lookup
    let result = await this.repository.findById(key);
    // If this exact form is superseded, redirect to current
    if (result && result.supersededBy) {
      const current = await this.repository.findById(result.supersededBy.toUpperCase());
      if (current) {
        RealEstateMetrics.increment('form_lookup.by_number.superseded_redirect');
        this.byIdCache.set(key, { item: current, ts: Date.now() });
        RealEstateMetrics.recordLatency('form_lookup.by_number', Date.now() - startTime);
        return current;
      }
    }
    if (result) this.byIdCache.set(key, { item: result, ts: Date.now() });
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 25) {
      console.warn(`FormIndexDatabase.findByFormNumber exceeded target time: ${processingTime}ms`);
    }
    
  RealEstateMetrics.increment('form_lookup.by_number.db_fallback');
  RealEstateMetrics.recordLatency('form_lookup.by_number', Date.now() - startTime);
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
      results = mem.partialNumber(partialNumber).filter(f => !f.supersededBy);
      RealEstateMetrics.increment('form_lookup.partial.memory_hit');
    } else {
      results = await this.repository.search({ formNumber: partialNumber.toUpperCase() });
      RealEstateMetrics.increment('form_lookup.partial.db_fallback');
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`FormIndexDatabase.findByPartialFormNumber exceeded target time: ${processingTime}ms`);
    }
    
  RealEstateMetrics.recordLatency('form_lookup.partial', Date.now() - startTime);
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
  const cacheKey = normalizedKeywords.sort().join('|');
  const cached = this.keywordCache.get(cacheKey);
  if (cached) { RealEstateMetrics.increment('form_lookup.keywords.cache_hit'); RealEstateMetrics.recordLatency('form_lookup.keywords', Date.now() - startTime); return cached; }
    
    const mem = databaseManager.formMemoryIndex;
    let results: FormIndex[];
    if (mem) {
      results = mem.searchByKeywords(normalizedKeywords).filter(f => !f.supersededBy);
      RealEstateMetrics.increment('form_lookup.keywords.memory_hit');
    } else {
      results = await this.repository.findByKeywords(normalizedKeywords);
      RealEstateMetrics.increment('form_lookup.keywords.db_fallback');
    }
    
    // Rank results by keyword match count
    const rankedResults = this.rankByKeywordMatches(results, normalizedKeywords);
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 40) {
      console.warn(`FormIndexDatabase.findByKeywords exceeded target time: ${processingTime}ms`);
    }
    
  this.keywordCache.set(cacheKey, rankedResults);
  RealEstateMetrics.increment('form_lookup.keywords.miss');
  RealEstateMetrics.recordLatency('form_lookup.keywords', Date.now() - startTime);
  return rankedResults;
  }

  /**
   * Find forms by purpose/description
   * Target: <35ms response time
   */
  public async findByPurpose(keywords: string[]): Promise<FormIndex[]> {
    const startTime = Date.now();
    const mem = databaseManager.formMemoryIndex;
  const cacheKey = keywords.map(k => k.toLowerCase().trim()).sort().join('|');
  const cached = this.purposeCache.get(cacheKey);
  if (cached) { RealEstateMetrics.increment('form_lookup.purpose.cache_hit'); RealEstateMetrics.recordLatency('form_lookup.purpose', Date.now() - startTime); return cached; }
    let results: FormIndex[];
    if (mem) {
      results = mem.searchPurpose(keywords).filter(f => !f.supersededBy);
      RealEstateMetrics.increment('form_lookup.purpose.memory_hit');
    } else {
      results = await this.repository.search({ purpose: keywords.join(' ').toLowerCase() });
      RealEstateMetrics.increment('form_lookup.purpose.db_fallback');
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 35) {
      console.warn(`FormIndexDatabase.findByPurpose exceeded target time: ${processingTime}ms`);
    }
    
  this.purposeCache.set(cacheKey, results);
  RealEstateMetrics.increment('form_lookup.purpose.miss');
  RealEstateMetrics.recordLatency('form_lookup.purpose', Date.now() - startTime);
  return results;
  }

  /**
   * Find forms by usage category
   * Target: <30ms response time
   */
  public async findByUsage(usageCategories: string[]): Promise<FormIndex[]> {
    const startTime = Date.now();
    
    const normalizedUsage = usageCategories.map(u => u.toLowerCase().trim());
  const cacheKey = normalizedUsage.sort().join('|');
  const cached = this.usageCache.get(cacheKey);
  if (cached) { RealEstateMetrics.increment('form_lookup.usage.cache_hit'); RealEstateMetrics.recordLatency('form_lookup.usage', Date.now() - startTime); return cached; }
    
    const mem = databaseManager.formMemoryIndex;
    let results: FormIndex[];
    if (mem) {
      results = mem.searchUsage(normalizedUsage).filter(f => !f.supersededBy);
      RealEstateMetrics.increment('form_lookup.usage.memory_hit');
    } else {
      results = await this.repository.search({ usedFor: normalizedUsage });
      RealEstateMetrics.increment('form_lookup.usage.db_fallback');
    }
    
    const processingTime = Date.now() - startTime;
    if (processingTime > 30) {
      console.warn(`FormIndexDatabase.findByUsage exceeded target time: ${processingTime}ms`);
    }
    
  this.usageCache.set(cacheKey, results);
  RealEstateMetrics.increment('form_lookup.usage.miss');
  RealEstateMetrics.recordLatency('form_lookup.usage', Date.now() - startTime);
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
      results = mem.allForms().filter(f => !f.supersededBy && (f.relatedForms || []).includes(formNumber.toUpperCase()));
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
  const allForms = (mem ? mem.allForms() : await this.repository.findAll()).filter(f => !f.supersededBy);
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
  const cacheKey = JSON.stringify({ f: [...query.formNumbers].sort(), k: [...query.keywords].sort() });
  const cached = this.comprehensiveCache.get(cacheKey);
  if (cached) { RealEstateMetrics.increment('form_lookup.comprehensive.cache_hit'); RealEstateMetrics.recordLatency('form_lookup.comprehensive', Date.now() - startTime); return cached; }
    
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
    
  this.comprehensiveCache.set(cacheKey, rankedResults);
  RealEstateMetrics.increment('form_lookup.comprehensive.miss');
  RealEstateMetrics.recordLatency('form_lookup.comprehensive', Date.now() - startTime);
  return rankedResults;
  }

  /**
   * Get all forms for listing purposes
   * Target: <100ms response time
   */
  public async getAllForms(): Promise<FormIndex[]> {
    const startTime = Date.now();
  const mem = databaseManager.formMemoryIndex;
  if (mem) return mem.allForms().filter(f => !f.supersededBy);
  if (this.allFormsCache && (Date.now() - this.allFormsCache.ts) < this.cacheTTLms) return this.allFormsCache.data;
  const results = (await this.repository.findAll()).filter(f => !f.supersededBy);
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
    const allForms = (await this.repository.findAll()).filter(f => !f.supersededBy);
    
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
  const allForms = (mem ? mem.allForms() : await this.repository.findAll()).filter(f => !f.supersededBy);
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
      const results = mem.fullTextFallback(query)
        .filter(f => !f.supersededBy)
        .sort((a, b) => this.calculateFullTextScore(b, query) - this.calculateFullTextScore(a, query));
      return results;
    }
    // fallback to original behavior if memory index unavailable
    try {
      const rawDb = (this.repository as any).getRawDb?.() || (this.repository as any).db;
      // Tokenize and build permissive OR prefix query for broader recall
      const tokens = query
        .split(/[^\p{L}\p{N}]+/u)
        .map(t => t.trim())
        .filter(Boolean);
      const match = tokens.length > 0
        ? tokens.map(t => `${t.replace(/['"\s]+/g, ' ')}*`).join(' OR ')
        : `${query.replace(/['"\s]+/g, ' ')}*`;
      const rows = await rawDb.all(
        `SELECT fi.*, bm25(form_index_fts, 0.0, 2.0, 1.8, 1.6, 1.0, 0.8) AS rank
         FROM form_index_fts
         JOIN form_index fi ON fi.rowid = form_index_fts.rowid
         WHERE form_index_fts MATCH ? AND (fi.superseded_by IS NULL OR fi.superseded_by = '')
         ORDER BY rank ASC
         LIMIT 50`,
        [match]
      );
      return rows.map((row: any) => (this as any).repository.mapRowToEntity(row));
    } catch {
      const searchTerm = query.toLowerCase();
      const allForms = (await this.repository.findAll()).filter((f: FormIndex) => !f.supersededBy);
      return allForms
        .filter(f => this.calculateFullTextScore(f, searchTerm) > 0)
        .sort((a, b) => this.calculateFullTextScore(b, searchTerm) - this.calculateFullTextScore(a, searchTerm));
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
  this.keywordCache.clear();
  this.purposeCache.clear();
  this.usageCache.clear();
  this.comprehensiveCache.clear();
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