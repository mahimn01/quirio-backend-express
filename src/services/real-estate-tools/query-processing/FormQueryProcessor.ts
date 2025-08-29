import { FormQuery } from '../types';

/**
 * FormQueryProcessor - Processes and analyzes form-related queries
 * 
 * This processor handles:
 * - Form number detection (TXR 1401, TREC 20-18, etc.)
 * - Keyword extraction for purpose-based searches
 * - Query type classification
 * - Confidence scoring
 * 
 * Requirements: 1.1, 1.2, 1.4
 */
export class FormQueryProcessor {
  private readonly formNumberPatterns = [
    // TXR patterns
    /\bTXR\s*[-\s]?\s*(\d{4})\b/gi,
    /\bTXR\s*[-\s]?\s*(\d{3})\b/gi,
    
    // TREC patterns
    /\bTREC\s*[-\s]?\s*(\d{1,2}[-\s]?\d{1,2})\b/gi,
    /\bTREC\s*[-\s]?\s*(\d{1,3})\b/gi,

    // DOC patterns (internal document or generic doc references)
    /\bDOC\s*[-\s]?\s*(\d{1,4}(?:[-\s]?\d{1,2})?)\b/gi,
    
    // Standalone number patterns (when context suggests forms)
    /\b(\d{4})\b/g, // 4-digit numbers like 1401
    /\b(\d{1,2}[-\s]?\d{1,2})\b/g // TREC style like 20-18
  ];

  private readonly formKeywords = {
    // Contract related
    'contract': ['purchase', 'sale', 'agreement', 'residential', 'commercial'],
    'addendum': ['addendum', 'amendment', 'modification', 'additional'],
    'disclosure': ['disclosure', 'notice', 'information', 'seller', 'property'],
    'financing': ['financing', 'loan', 'mortgage', 'seller financing'],
    'inspection': ['inspection', 'repair', 'property condition', 'defects'],
    'lead': ['lead', 'paint', 'lead-based', 'pre-1978', 'epa'],
    'earnest': ['earnest', 'money', 'deposit', 'escrow'],
    'closing': ['closing', 'settlement', 'title', 'deed'],
    'listing': ['listing', 'mls', 'broker', 'agent'],
    'lease': ['lease', 'rental', 'tenant', 'landlord']
  };

  private readonly synonyms = {
    'purchase': ['buy', 'buying', 'acquisition'],
    'sale': ['sell', 'selling', 'disposition'],
    'residential': ['home', 'house', 'single family', 'condo', 'townhome'],
    'commercial': ['business', 'office', 'retail', 'industrial'],
    'disclosure': ['notice', 'notification', 'statement'],
    'addendum': ['amendment', 'modification', 'supplement'],
    'inspection': ['survey', 'examination', 'review'],
    'financing': ['loan', 'mortgage', 'credit']
  };

  /**
   * Process a form query and extract structured information
   */
  public processFormQuery(query: string): FormQuery {
    const startTime = Date.now();
    
    const normalizedQuery = this.normalizeQuery(query);
    const formNumbers = this.extractFormNumbers(normalizedQuery);
    const keywords = this.extractKeywords(normalizedQuery);
    const queryType = this.determineQueryType(formNumbers, keywords, normalizedQuery);
    const confidence = this.calculateConfidence(formNumbers, keywords, queryType);

    return {
      originalQuery: query,
      formNumbers,
      keywords,
      queryType,
      confidence
    };
  }

  /**
   * Normalize query for better processing
   */
  private normalizeQuery(query: string): string {
    // Normalize unicode dashes to hyphen
    const unified = query
      .replace(/[\u2010-\u2015]/g, '-')
      .replace(/[\u00A0]/g, ' ');

    // Lowercase and trim
    let q = unified.toLowerCase().trim();

    // Strip dotted/variant prefixes: t.r.e.c -> trec, t.x.r -> txr, t.a.r -> tar
    q = q
      .replace(/\bt\.?r\.?e\.?c\b/g, 'trec')
      .replace(/\bt\.?x\.?r\b/g, 'txr')
      .replace(/\bt\.?a\.?r\b/g, 'tar');

    // Map legacy TAR -> TXR
    q = q.replace(/\btar\b/g, 'txr');

    // Normalize common abbreviations
    q = q
      .replace(/\btx\b/g, 'texas')
      .replace(/\bres\b/g, 'residential')
      .replace(/\bcomm\b/g, 'commercial')
      .replace(/\bdiscl\b/g, 'disclosure');

    // Normalize TREC number variants like "trec 20 18" -> "trec 20-18"
    q = q.replace(/\btrec\s+(\d{1,2})\s+(\d{1,2})\b/g, 'trec $1-$2');

    // Collapse multiple spaces
    q = q.replace(/\s+/g, ' ');

    return q;
  }

  /**
   * Extract form numbers from the query
   */
  private extractFormNumbers(query: string): string[] {
    const formNumbers = new Set<string>();
    
    // Process each pattern
    for (const pattern of this.formNumberPatterns) {
      const matches = query.matchAll(pattern);
      for (const match of matches) {
        if (match[0].toLowerCase().includes('txr')) {
          // TXR form
          const number = match[1];
          formNumbers.add(`TXR ${number}`);
        } else if (match[0].toLowerCase().includes('trec')) {
          // TREC form
          const number = match[1];
          formNumbers.add(`TREC ${number}`);
        } else if (match[0].toLowerCase().includes('doc')) {
          // DOC internal/document prefix
          const number = match[1];
          formNumbers.add(`DOC ${number}`);
        } else {
          // Standalone number - need context to determine type
          const number = match[1];
          const context = this.getNumberContext(query, match.index || 0);
          
          if (context.includes('txr') || context.includes('tar') || this.isLikelyTXRNumber(number)) {
            formNumbers.add(`TXR ${number}`);
          } else if (context.includes('trec') || this.isLikelyTRECNumber(number)) {
            formNumbers.add(`TREC ${number}`);
          } else if (context.includes('doc')) {
            formNumbers.add(`DOC ${number}`);
          }
        }
      }
    }

    return Array.from(formNumbers);
  }

  /**
   * Get context around a number to help determine form type
   */
  private getNumberContext(query: string, position: number): string {
    const start = Math.max(0, position - 20);
    const end = Math.min(query.length, position + 20);
    return query.substring(start, end);
  }

  /**
   * Determine if a number is likely a TXR form number
   */
  private isLikelyTXRNumber(number: string): boolean {
    // TXR forms are typically 4-digit numbers starting with 1, 2, or 9
    const num = parseInt(number);
    return number.length === 4 && (
      (num >= 1400 && num <= 1999) || // Common TXR range
      (num >= 2000 && num <= 2999) || // Another TXR range
      (num >= 9000 && num <= 9999)    // Special TXR range
    );
  }

  /**
   * Determine if a number is likely a TREC form number
   */
  private isLikelyTRECNumber(number: string): boolean {
    // TREC forms often have patterns like 20-18, or single/double digits
    return number.includes('-') || (parseInt(number) >= 1 && parseInt(number) <= 99);
  }

  /**
   * Extract keywords from the query
   */
  private extractKeywords(query: string): string[] {
    const keywords = new Set<string>();
    const words = query.split(/\s+/);
    
    // Direct keyword matching
    for (const [category, categoryKeywords] of Object.entries(this.formKeywords)) {
      for (const keyword of categoryKeywords) {
        if (query.includes(keyword)) {
          keywords.add(keyword);
          keywords.add(category); // Add category as well
        }
      }
    }

    // Synonym expansion
    for (const word of words) {
      for (const [baseWord, synonymList] of Object.entries(this.synonyms)) {
        if (synonymList.includes(word)) {
          keywords.add(baseWord);
          keywords.add(word);
        }
      }
    }

    // Multi-word phrase detection
    this.extractPhrases(query, keywords);

    return Array.from(keywords);
  }

  /**
   * Extract common multi-word phrases
   */
  private extractPhrases(query: string, keywords: Set<string>): void {
    const phrases = [
      'lead based paint',
      'lead-based paint',
      'seller financing',
      'earnest money',
      'property condition',
      'residential contract',
      'commercial contract',
      'purchase agreement',
      'listing agreement',
      'lease agreement',
      'property disclosure',
      'inspection addendum',
      'financing addendum'
    ];

    for (const phrase of phrases) {
      if (query.includes(phrase)) {
        keywords.add(phrase);
        // Also add individual words
        phrase.split(/\s+|-/).forEach(word => {
          if (word.length > 2) keywords.add(word);
        });
      }
    }
  }

  /**
   * Determine the type of query based on extracted information
   */
  private determineQueryType(
    formNumbers: string[], 
    keywords: string[], 
    query: string
  ): 'exact_form' | 'purpose_search' | 'keyword_search' {
    
    // If we found specific form numbers, it's likely an exact form search
    if (formNumbers.length > 0) {
      return 'exact_form';
    }

    // If we have purpose-related keywords, it's a purpose search
    const purposeKeywords = ['contract', 'addendum', 'disclosure', 'agreement'];
    const hasPurposeKeywords = keywords.some(keyword => 
      purposeKeywords.some(purpose => keyword.includes(purpose))
    );

    if (hasPurposeKeywords) {
      return 'purpose_search';
    }

    // Otherwise, it's a general keyword search
    return 'keyword_search';
  }

  /**
   * Calculate confidence score for the query processing
   */
  private calculateConfidence(
    formNumbers: string[], 
    keywords: string[], 
    queryType: string
  ): number {
    let confidence = 0.5; // Base confidence

    // Boost confidence for exact form numbers
    if (formNumbers.length > 0) {
      confidence += 0.3;
      
      // Extra boost for well-formed numbers
      const wellFormedNumbers = formNumbers.filter(num => 
        /^(TXR|TREC)\s+\d/.test(num)
      );
      confidence += wellFormedNumbers.length * 0.1;
    }

    // Boost confidence for recognized keywords
    if (keywords.length > 0) {
      confidence += Math.min(keywords.length * 0.05, 0.2);
    }

    // Adjust based on query type
    switch (queryType) {
      case 'exact_form':
        confidence += 0.2;
        break;
      case 'purpose_search':
        confidence += 0.1;
        break;
      case 'keyword_search':
        // No additional boost
        break;
    }

    // Cap at 1.0
    return Math.min(confidence, 1.0);
  }

  /**
   * Validate a form number format
   */
  public validateFormNumber(formNumber: string): boolean {
    const txrPattern = /^TXR\s+\d{3,4}$/i;
    const trecPattern = /^TREC\s+\d{1,2}(-\d{1,2})?$/i;
    
    return txrPattern.test(formNumber) || trecPattern.test(formNumber);
  }

  /**
   * Suggest corrections for malformed form numbers
   */
  public suggestFormNumberCorrections(input: string): string[] {
    const suggestions: string[] = [];
    const normalized = input.toUpperCase().replace(/\s+/g, ' ').trim();
    
    // Try to fix common TXR patterns
    const txrMatch = normalized.match(/TXR.*?(\d{3,4})/);
    if (txrMatch) {
      suggestions.push(`TXR ${txrMatch[1]}`);
    }
    
    // Try to fix common TREC patterns
    const trecMatch = normalized.match(/TREC.*?(\d{1,2}[-\s]?\d{1,2}|\d{1,3})/);
    if (trecMatch) {
      const number = trecMatch[1].replace(/\s+/g, '-');
      suggestions.push(`TREC ${number}`);
    }
    
    return suggestions;
  }
}