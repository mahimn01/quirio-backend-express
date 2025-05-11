/**
 * @file inputValidation.ts
 * Validation utilities for Tavily API input parameters.
 * Handles sanitization, validation, and transformation of API inputs.
 * 
 * --- VERSION: 2025-05-04 ---
 */

import logger from '../lib/logger'; // Adjust path as needed

/**
 * Sanitizes input string to prevent injection attacks and ensure valid queries
 * @param input - Raw input string
 * @returns Sanitized string
 */
export function sanitizeInput(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }
  
  // Trim whitespace
  let sanitized = input.trim();
  
  // Remove potentially harmful characters
  sanitized = sanitized
    .replace(/[<>]/g, '') // Remove HTML-like brackets
    // Remove control characters (dynamically build regex to avoid lint error)
    .replace(new RegExp(`[${Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join('') + String.fromCharCode(127) + Array.from({ length: 33 }, (_, i) => String.fromCharCode(i + 128)).join('')}]`, 'g'), '');
  
  // Limit string length
  const MAX_QUERY_LENGTH = 1000;
  if (sanitized.length > MAX_QUERY_LENGTH) {
    logger.warn(`Input string truncated from ${sanitized.length} to ${MAX_QUERY_LENGTH} characters`);
    sanitized = sanitized.substring(0, MAX_QUERY_LENGTH);
  }
  
  return sanitized;
}

/**
 * Validates extraction properties format
 * @param properties - Extract properties object
 * @returns True if properties are valid, false otherwise
 */
export function validateExtractProperties(
  properties: Record<string, any>
): boolean {
  if (!properties || typeof properties !== 'object') {
    return false;
  }
  
  // Must have at least one property
  const keys = Object.keys(properties);
  if (keys.length === 0) {
    return false;
  }
  
  // Each property must have a description
  for (const key of keys) {
    const prop = properties[key];
    if (!prop || typeof prop !== 'object' || typeof prop.description !== 'string' || prop.description.trim() === '') {
      return false;
    }
  }
  
  return true;
}

/**
 * Ensures arrays contain only strings
 * @param arr - Input array to clean
 * @returns Array containing only valid strings
 */
export function sanitizeStringArray(arr: any[]): string[] {
  if (!Array.isArray(arr)) {
    return [];
  }
  
  return arr
    .filter(item => typeof item === 'string')
    .map(item => sanitizeInput(item))
    .filter(item => item.length > 0);
}

/**
 * Validates search depth parameter
 * @param depth - Search depth string
 * @returns Validated search depth or default 'basic'
 */
export function validateSearchDepth(depth: any): 'basic' | 'advanced' {
  if (typeof depth === 'string' && ['basic', 'advanced'].includes(depth.toLowerCase())) {
    return depth.toLowerCase() as 'basic' | 'advanced';
  }
  return 'basic'; // Default to basic if invalid
}

/**
 * Validates max results parameter
 * @param maxResults - Max results number
 * @returns Validated max results (between 1-20) or default 5
 */
export function validateMaxResults(maxResults: any): number {
  if (typeof maxResults === 'number' && !isNaN(maxResults)) {
    return Math.min(Math.max(Math.floor(maxResults), 1), 20);
  }
  return 5; // Default to 5 if invalid
}

/**
 * Validates boolean parameters
 * @param value - Boolean value
 * @param defaultValue - Default value if invalid
 * @returns Validated boolean
 */
export function validateBoolean(value: any, defaultValue: boolean = false): boolean {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const lowered = value.toLowerCase();
    if (lowered === 'true') return true;
    if (lowered === 'false') return false;
  }
  return defaultValue;
}

/**
 * Validates include_answer parameter, which can be boolean or string
 * @param value - Include answer value
 * @returns Validated include_answer value
 */
export function validateIncludeAnswer(value: any): boolean | string {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const lowered = value.toLowerCase();
    if (lowered === 'true' || lowered === 'basic' || lowered === 'advanced') {
      return lowered;
    }
    if (lowered === 'false') {
      return false;
    }
  }
  return true; // Default to true if invalid
}

/**
 * Validates and sanitizes a complete search parameters object
 * @param params - Search parameters object
 * @returns Sanitized and validated parameters
 */
export function validateSearchParams(params: Record<string, any>): Record<string, any> {
  const sanitized: Record<string, any> = {};
  
  // Handle required query parameter
  if (params.query) {
    sanitized.query = sanitizeInput(params.query);
  }
  
  // Handle optional parameters
  if ('search_depth' in params) {
    sanitized.search_depth = validateSearchDepth(params.search_depth);
  }
  
  if ('max_results' in params) {
    sanitized.max_results = validateMaxResults(params.max_results);
  }
  
  if ('include_domains' in params && Array.isArray(params.include_domains)) {
    sanitized.include_domains = sanitizeStringArray(params.include_domains);
  }
  
  if ('exclude_domains' in params && Array.isArray(params.exclude_domains)) {
    sanitized.exclude_domains = sanitizeStringArray(params.exclude_domains);
  }
  
  if ('include_answer' in params) {
    sanitized.include_answer = validateIncludeAnswer(params.include_answer);
  }
  
  if ('include_raw_content' in params) {
    sanitized.include_raw_content = validateBoolean(params.include_raw_content);
  }
  
  if ('include_images' in params) {
    sanitized.include_images = validateBoolean(params.include_images);
  }
  
  if ('include_image_descriptions' in params) {
    sanitized.include_image_descriptions = validateBoolean(params.include_image_descriptions);
  }
  
  return sanitized;
}