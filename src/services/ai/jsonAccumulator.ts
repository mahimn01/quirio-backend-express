/**
 * @file jsonAccumulator.ts
 * A simple, robust JSON accumulator for Claude API's partial JSON deltas
 */

import logger from '../../lib/logger';

/**
 * JSON Accumulator class for handling partial JSON deltas from Claude API
 */
export class JsonAccumulator {
  private accumulated: string = '';
  private lastParsedResult: any = null;
  private tag: string; // For logging identification
  
  /**
   * Create a new JSON accumulator
   * @param tag Identifier for logging
   */
  constructor(tag: string = 'unknown') {
    this.tag = tag;
  }
  
  /**
   * Add a new JSON fragment
   * @param fragment The JSON fragment to add
   * @returns The accumulator instance for chaining
   */
  add(fragment: string): JsonAccumulator {
    if (!fragment) return this;
    
    this.accumulated += fragment;
    logger.info(`[${this.tag}] Added fragment (${fragment.length} chars). Total: ${this.accumulated.length} chars`);
    
    // Try to parse after adding
    this.tryParse();
    
    return this;
  }
  
  /**
   * Get the current accumulated JSON string
   */
  getAccumulated(): string {
    return this.accumulated;
  }
  
  /**
   * Get the last successfully parsed result
   */
  getResult(): any {
    return this.lastParsedResult;
  }
  
  /**
   * Reset the accumulator
   */
  reset(): void {
    this.accumulated = '';
    this.lastParsedResult = null;
  }
  
  /**
   * Try to parse the accumulated JSON
   * @returns true if parsing succeeded, false otherwise
   */
  private tryParse(): boolean {
    if (!this.accumulated) return false;
    
    try {
      // First attempt: Try direct JSON parsing
      if (this.accumulated.includes('{') && this.accumulated.includes('}')) {
        try {
          const cleaned = this.cleanJsonString(this.accumulated);
          this.lastParsedResult = JSON.parse(cleaned);
          logger.info(`[${this.tag}] Successfully parsed JSON: ${JSON.stringify(this.lastParsedResult)}`);
          return true;
        } catch (e) {
          // Not valid JSON yet, continue accumulating
          logger.info(`[${this.tag}] JSON parsing not yet complete: ${e instanceof Error ? e.message : 'unknown error'}`);
        }
      }
      
      return false;
    } catch (error) {
      logger.warn(`[${this.tag}] Error in tryParse: ${error instanceof Error ? error.message : 'unknown error'}`);
      return false;
    }
  }
  
  /**
   * Attempt a final parse with more aggressive cleaning
   * @returns The parsed object or null if parsing failed
   */
  finalParse(): any {
    if (!this.accumulated) return null;
    
    try {
      // Try to extract and clean a JSON object
      const cleaned = this.extractAndCleanJson(this.accumulated);
      if (cleaned) {
        try {
          this.lastParsedResult = JSON.parse(cleaned);
          logger.info(`[${this.tag}] Final parse successful: ${JSON.stringify(this.lastParsedResult)}`);
          return this.lastParsedResult;
        } catch (e) {
          logger.warn(`[${this.tag}] Final parse failed: ${e instanceof Error ? e.message : 'unknown error'}`);
        }
      }
      
      // If we already have a result, return it
      if (this.lastParsedResult) {
        return this.lastParsedResult;
      }
      
      // Last resort: try to extract key-value pairs with regex
      return this.extractKeyValuePairs();
    } catch (error) {
      logger.error(`[${this.tag}] Error in finalParse: ${error instanceof Error ? error.message : 'unknown error'}`);
      return this.lastParsedResult || null;
    }
  }
  
  /**
   * Clean a JSON string for parsing
   */
  private cleanJsonString(input: string): string {
    // Basic cleaning for common issues
    return input
      .replace(/\\"/g, '"')       // Replace \" with "
      .replace(/"{/g, '{')        // Replace "{ with {
      .replace(/}"/g, '}')        // Replace }" with }
      .replace(/\\\\/g, '\\')     // Replace \\ with \
      .replace(/,\s*}/g, '}');    // Remove trailing commas
  }
  
  /**
   * Extract a valid JSON object from a string that might contain one
   */
  private extractAndCleanJson(input: string): string | null {
    // Find the outermost JSON object
    const objectStart = input.indexOf('{');
    if (objectStart < 0) return null;
    
    // Find the matching closing brace
    let openBraces = 0;
    let closeBraceIndex = -1;
    
    for (let i = objectStart; i < input.length; i++) {
      if (input[i] === '{') {
        openBraces++;
      } else if (input[i] === '}') {
        openBraces--;
        if (openBraces === 0) {
          closeBraceIndex = i;
          break;
        }
      }
    }
    
    if (closeBraceIndex > objectStart) {
      // Extract and clean the JSON object
      let jsonStr = input.substring(objectStart, closeBraceIndex + 1);
      
      // More aggressive cleaning for difficult cases
      jsonStr = jsonStr
        .replace(/\\"/g, '"')     // Replace \" with "
        .replace(/"{/g, '{')      // Replace "{ with {
        .replace(/}"/g, '}')      // Replace }" with }
        .replace(/\\\\/g, '\\')   // Replace \\ with \
        .replace(/,\s*}/g, '}')   // Remove trailing commas
        .replace(/\n/g, ' ')      // Replace newlines with spaces
        .replace(/[\t\r]/g, ' ')  // Replace tabs and carriage returns with spaces
        .replace(/([{,])\s*([a-zA-Z0-9_]+)\s*:/g, '$1"$2":') // Ensure property names are quoted
        .replace(/:\s*'([^']*)'/g, ':"$1"') // Replace single quotes with double quotes for values
        .replace(/:\s*,/g, ':null,') // Replace empty values with null
        .replace(/}\s*{/g, '},{');  // Fix adjacent objects
      
      return jsonStr;
    }
    
    return null;
  }
  
  /**
   * Extract key-value pairs from JSON-like text using regex
   * Last resort when normal parsing fails
   */
  private extractKeyValuePairs(): any {
    if (!this.accumulated) return null;
    
    const result: Record<string, any> = {};
    
    // Extract string values
    const stringPattern = /"([^"]+)"\s*:\s*"([^"]*)"/g;
    let match;
    while ((match = stringPattern.exec(this.accumulated)) !== null) {
      if (match[1] && match[2] !== undefined) {
        result[match[1]] = match[2];
      }
    }
    
    // Extract numeric values
    const numberPattern = /"([^"]+)"\s*:\s*(-?\d+(?:\.\d*)?)/g;
    while ((match = numberPattern.exec(this.accumulated)) !== null) {
      if (match[1] && match[2] !== undefined) {
        result[match[1]] = match[2].includes('.') ? parseFloat(match[2]) : parseInt(match[2], 10);
      }
    }
    
    // Extract boolean values
    const boolPattern = /"([^"]+)"\s*:\s*(true|false)/g;
    while ((match = boolPattern.exec(this.accumulated)) !== null) {
      if (match[1] && match[2] !== undefined) {
        result[match[1]] = match[2] === 'true';
      }
    }
    
    // Extract null values
    const nullPattern = /"([^"]+)"\s*:\s*null/g;
    while ((match = nullPattern.exec(this.accumulated)) !== null) {
      if (match[1]) {
        result[match[1]] = null;
      }
    }
    
    // If we found anything, return it
    if (Object.keys(result).length > 0) {
      logger.info(`[${this.tag}] Extracted ${Object.keys(result).length} key-value pairs using regex`);
      return result;
    }
    
    return null;
  }
}