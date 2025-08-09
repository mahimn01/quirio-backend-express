/**
 * Comprehensive Input Validation and Sanitization Middleware
 * Provides protection against various injection attacks and validates data types
 */

import { Request, Response, NextFunction } from 'express';
// import { body, param, query, validationResult, ValidationChain } from 'express-validator';
import validator from 'validator';
import logger from '../lib/logger';

// Security constants
const MAX_STRING_LENGTH = 10000;
const MAX_TEXT_LENGTH = 50000;
const MAX_ARRAY_LENGTH = 100;
const MAX_OBJECT_DEPTH = 10;

/**
 * Common validation patterns
 */
export const ValidationPatterns = {
  UUID: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  EMAIL: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  PHONE: /^\+?[\d\s\-()]{10,20}$/,
  PASSWORD: /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/,
  ALPHANUMERIC: /^[a-zA-Z0-9]+$/,
  SAFE_TEXT: /^[a-zA-Z0-9\s\-_.,!?'"]+$/,
  URL: /^https?:\/\/(www\.)?[-a-zA-Z0-9@:%._+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_+.~#?&//=]*)$/
};

/**
 * Sanitization functions
 */
export const Sanitizer = {
  /**
   * Sanitize string input to prevent XSS and injection attacks
   */
  sanitizeString(input: any, options: {
    maxLength?: number;
    allowHTML?: boolean;
    trim?: boolean;
  } = {}): string {
    if (typeof input !== 'string') {
      return '';
    }

    let sanitized = input;
    
    // Trim whitespace if enabled (default: true)
    if (options.trim !== false) {
      sanitized = sanitized.trim();
    }

    // Remove or escape HTML if not allowed
    if (!options.allowHTML) {
      sanitized = validator.escape(sanitized);
    }

    // Remove null bytes and control characters
    // eslint-disable-next-line no-control-regex
    sanitized = sanitized.replace(/\0/g, '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

    // Limit length
    const maxLength = options.maxLength || MAX_STRING_LENGTH;
    if (sanitized.length > maxLength) {
      logger.warn(`String truncated from ${sanitized.length} to ${maxLength} characters`);
      sanitized = sanitized.substring(0, maxLength);
    }

    return sanitized;
  },

  /**
   * Sanitize email address
   */
  sanitizeEmail(input: any): string {
    if (typeof input !== 'string') {
      return '';
    }
    
    const sanitized = input.trim().toLowerCase();
    return validator.isEmail(sanitized) ? sanitized : '';
  },

  /**
   * Sanitize URL
   */
  sanitizeUrl(input: any): string {
    if (typeof input !== 'string') {
      return '';
    }
    
    const sanitized = input.trim();
    return validator.isURL(sanitized, { 
      protocols: ['http', 'https'],
      require_protocol: true
    }) ? sanitized : '';
  },

  /**
   * Sanitize numeric input
   */
  sanitizeNumber(input: any, options: {
    min?: number;
    max?: number;
    integer?: boolean;
  } = {}): number | null {
    const num = Number(input);
    
    if (isNaN(num) || !isFinite(num)) {
      return null;
    }

    let sanitized = num;

    // Convert to integer if required
    if (options.integer) {
      sanitized = Math.floor(sanitized);
    }

    // Apply min/max constraints
    if (typeof options.min === 'number') {
      sanitized = Math.max(sanitized, options.min);
    }
    if (typeof options.max === 'number') {
      sanitized = Math.min(sanitized, options.max);
    }

    return sanitized;
  },

  /**
   * Sanitize array input
   */
  sanitizeArray(input: any, options: {
    maxLength?: number;
    itemValidator?: (item: any) => any;
  } = {}): any[] {
    if (!Array.isArray(input)) {
      return [];
    }

    let sanitized = input.slice(0, options.maxLength || MAX_ARRAY_LENGTH);

    if (options.itemValidator) {
      sanitized = sanitized.map(options.itemValidator).filter(item => item !== undefined && item !== null);
    }

    return sanitized;
  },

  /**
   * Sanitize object recursively
   */
  sanitizeObject(input: any, maxDepth = MAX_OBJECT_DEPTH): any {
    if (maxDepth <= 0) {
      logger.warn('Max object depth reached during sanitization');
      return null;
    }

    if (input === null || input === undefined) {
      return input;
    }

    if (typeof input === 'string') {
      return this.sanitizeString(input);
    }

    if (typeof input === 'number') {
      return this.sanitizeNumber(input);
    }

    if (typeof input === 'boolean') {
      return input;
    }

    if (Array.isArray(input)) {
      return this.sanitizeArray(input, {
        itemValidator: (item) => this.sanitizeObject(item, maxDepth - 1)
      });
    }

    if (typeof input === 'object') {
      const sanitized: any = {};
      const keys = Object.keys(input).slice(0, 100); // Limit object keys
      
      for (const key of keys) {
        const sanitizedKey = this.sanitizeString(key, { maxLength: 100 });
        if (sanitizedKey) {
          sanitized[sanitizedKey] = this.sanitizeObject(input[key], maxDepth - 1);
        }
      }
      
      return sanitized;
    }

    return null;
  }
}

/**
 * Simple validation function
 */
interface ValidationError {
  field: string;
  message: string;
  value: any;
}

/**
 * Validation middleware factory
 */
export const ValidationMiddleware = {
  /**
   * Create validation middleware for user registration
   */
  validateUserRegistration() {
    return (req: Request, res: Response, next: NextFunction) => {
      const errors: ValidationError[] = [];
      const { firstName, lastName, email, password, phone } = req.body;

      if (!firstName || typeof firstName !== 'string' || firstName.trim().length < 1) {
        errors.push({ field: 'firstName', message: 'First name is required', value: firstName });
      }

      if (!lastName || typeof lastName !== 'string' || lastName.trim().length < 1) {
        errors.push({ field: 'lastName', message: 'Last name is required', value: lastName });
      }

      if (!email || !validator.isEmail(email)) {
        errors.push({ field: 'email', message: 'Valid email is required', value: email });
      }

      if (!password || typeof password !== 'string' || password.length < 8) {
        errors.push({ field: 'password', message: 'Password must be at least 8 characters', value: '***' });
      }

      if (phone && !ValidationPatterns.PHONE.test(phone)) {
        errors.push({ field: 'phone', message: 'Invalid phone number format', value: phone });
      }

      if (errors.length > 0) {
        return res.status(400).json({ error: 'Validation failed', details: errors });
      }

      next();
    };
  },

  /**
   * Create validation middleware for user login
   */
  validateUserLogin() {
    return (req: Request, res: Response, next: NextFunction) => {
      const errors: ValidationError[] = [];
      const { email, password } = req.body;

      if (!email || !validator.isEmail(email)) {
        errors.push({ field: 'email', message: 'Valid email is required', value: email });
      }

      if (!password || typeof password !== 'string' || password.length < 1) {
        errors.push({ field: 'password', message: 'Password is required', value: '***' });
      }

      if (errors.length > 0) {
        return res.status(400).json({ error: 'Validation failed', details: errors });
      }

      next();
    };
  },

  /**
   * Create validation middleware for chat messages
   */
  validateChatMessage() {
    return (req: Request, res: Response, next: NextFunction) => {
      const errors: ValidationError[] = [];
      const { text, attachments } = req.body;

      if (!text || typeof text !== 'string' || text.trim().length < 1) {
        errors.push({ field: 'text', message: 'Message text is required', value: text });
      }

      if (text && text.length > MAX_TEXT_LENGTH) {
        errors.push({ field: 'text', message: `Message too long (max ${MAX_TEXT_LENGTH} characters)`, value: text?.substring(0, 100) + '...' });
      }

      if (attachments && (!Array.isArray(attachments) || attachments.length > 10)) {
        errors.push({ field: 'attachments', message: 'Attachments must be an array with max 10 items', value: attachments });
      }

      if (errors.length > 0) {
        // Enhanced logging for debugging post-cancellation validation issues
        logger.warn('Chat message validation failed:', {
          requestId: req.headers['x-request-id'] || 'unknown',
          errors,
          body: {
            textType: typeof req.body.text,
            textLength: req.body.text?.length,
            attachmentsType: typeof req.body.attachments,
            attachmentsLength: Array.isArray(req.body.attachments) ? req.body.attachments.length : 'not-array'
          }
        });
        return res.status(400).json({ error: 'Validation failed', details: errors });
      }

      next();
    };
  },

  /**
   * Create validation middleware for client data
   */
  validateClientData() {
    return (req: Request, res: Response, next: NextFunction) => {
      const errors: ValidationError[] = [];
      const { name, email, phone, address, budget } = req.body;

      if (!name || typeof name !== 'string' || name.trim().length < 1) {
        errors.push({ field: 'name', message: 'Client name is required', value: name });
      }

      if (email && !validator.isEmail(email)) {
        errors.push({ field: 'email', message: 'Invalid email format', value: email });
      }

      if (phone && !ValidationPatterns.PHONE.test(phone)) {
        errors.push({ field: 'phone', message: 'Invalid phone number format', value: phone });
      }

      if (address && typeof address === 'string' && address.length > 500) {
        errors.push({ field: 'address', message: 'Address too long (max 500 characters)', value: address?.substring(0, 100) + '...' });
      }

      if (budget && (typeof budget !== 'number' || isNaN(budget))) {
        errors.push({ field: 'budget', message: 'Budget must be a valid number', value: budget });
      }

      if (errors.length > 0) {
        return res.status(400).json({ error: 'Validation failed', details: errors });
      }

      next();
    };
  },

  /**
   * Create validation middleware for property data
   */
  validatePropertyData() {
    return (req: Request, res: Response, next: NextFunction) => {
      const errors: ValidationError[] = [];
      const { address, price, bedrooms, bathrooms, squareFootage } = req.body;

      if (!address || typeof address !== 'string' || address.trim().length < 1) {
        errors.push({ field: 'address', message: 'Property address is required', value: address });
      }

      if (price && (typeof price !== 'number' || isNaN(price))) {
        errors.push({ field: 'price', message: 'Price must be a valid number', value: price });
      }

      if (bedrooms && (!Number.isInteger(bedrooms) || bedrooms < 0 || bedrooms > 50)) {
        errors.push({ field: 'bedrooms', message: 'Bedrooms must be integer between 0 and 50', value: bedrooms });
      }

      if (bathrooms && (typeof bathrooms !== 'number' || isNaN(bathrooms) || bathrooms < 0 || bathrooms > 50)) {
        errors.push({ field: 'bathrooms', message: 'Bathrooms must be number between 0 and 50', value: bathrooms });
      }

      if (squareFootage && (!Number.isInteger(squareFootage) || squareFootage < 1 || squareFootage > 1000000)) {
        errors.push({ field: 'squareFootage', message: 'Square footage must be integer between 1 and 1,000,000', value: squareFootage });
      }

      if (errors.length > 0) {
        return res.status(400).json({ error: 'Validation failed', details: errors });
      }

      next();
    };
  },

  /**
   * Validate UUID parameters
   */
  validateUuidParam(paramName: string) {
    return (req: Request, res: Response, next: NextFunction) => {
      const paramValue = req.params[paramName];
      
      if (!paramValue || !ValidationPatterns.UUID.test(paramValue)) {
        return res.status(400).json({ 
          error: 'Validation failed', 
          details: [{ field: paramName, message: `${paramName} must be a valid UUID`, value: paramValue }]
        });
      }

      next();
    };
  },

  /**
   * Validate pagination parameters
   */
  validatePagination() {
    return (req: Request, res: Response, next: NextFunction) => {
      const errors: ValidationError[] = [];
      const page = parseInt(req.query.page as string);
      const limit = parseInt(req.query.limit as string);

      if (req.query.page && (isNaN(page) || page < 1 || page > 1000)) {
        errors.push({ field: 'page', message: 'Page must be integer between 1 and 1000', value: req.query.page });
      }

      if (req.query.limit && (isNaN(limit) || limit < 1 || limit > 100)) {
        errors.push({ field: 'limit', message: 'Limit must be integer between 1 and 100', value: req.query.limit });
      }

      if (errors.length > 0) {
        return res.status(400).json({ error: 'Validation failed', details: errors });
      }

      next();
    };
  }
}

/**
 * Middleware to handle validation errors (no-op since validation is handled inline)
 */
export const handleValidationErrors = (req: Request, res: Response, next: NextFunction): void => {
  // No-op - validation errors are handled directly in ValidationMiddleware methods
  next();
};

/**
 * Comprehensive sanitization middleware
 */
export const sanitizeRequest = (req: Request, res: Response, next: NextFunction): void => {
  try {
    // Sanitize body
    if (req.body && typeof req.body === 'object') {
      req.body = Sanitizer.sanitizeObject(req.body);
    }

    // Sanitize query parameters
    if (req.query && typeof req.query === 'object') {
      const sanitizedQuery: any = {};
      for (const [key, value] of Object.entries(req.query)) {
        const sanitizedKey = Sanitizer.sanitizeString(key, { maxLength: 100 });
        if (sanitizedKey) {
          if (typeof value === 'string') {
            sanitizedQuery[sanitizedKey] = Sanitizer.sanitizeString(value);
          } else if (Array.isArray(value)) {
            sanitizedQuery[sanitizedKey] = Sanitizer.sanitizeArray(value, {
              itemValidator: (item) => typeof item === 'string' ? Sanitizer.sanitizeString(item) : item
            });
          } else {
            sanitizedQuery[sanitizedKey] = value;
          }
        }
      }
      req.query = sanitizedQuery;
    }

    // Sanitize params
    if (req.params && typeof req.params === 'object') {
      const sanitizedParams: any = {};
      for (const [key, value] of Object.entries(req.params)) {
        const sanitizedKey = Sanitizer.sanitizeString(key, { maxLength: 100 });
        if (sanitizedKey && typeof value === 'string') {
          sanitizedParams[sanitizedKey] = Sanitizer.sanitizeString(value);
        }
      }
      req.params = sanitizedParams;
    }

    next();
  } catch (error) {
    logger.error('Error during request sanitization:', error);
    res.status(500).json({ error: 'Internal server error during input processing' });
  }
};

/**
 * SQL injection prevention middleware
 */
export const preventSqlInjection = (req: Request, res: Response, next: NextFunction): void => {
  // Skip SQL injection checks for legitimate user registration/authentication endpoints
  const exemptPaths = [
    '/api/users/register',
    '/api/v1/users/register', 
    '/users/register',
    '/v1/users/register',
    '/api/users/login',
    '/api/v1/users/login',
    '/users/login', 
    '/v1/users/login',
    '/api/users/password-login',
    '/api/v1/users/password-login',
    '/users/password-login',
    '/v1/users/password-login'
  ];

  if (exemptPaths.some(path => req.path.endsWith(path))) {
    // For user auth endpoints, only check for the most dangerous patterns
    const criticalPatterns = [
      /(';.*drop\s+table|';.*delete\s+from)/i,
      /(\bor\b\s+\b1\s*=\s*1\b)/i,
      /(<script|javascript:|vbscript:|onload=|onerror=|onclick=)/i
    ];
    
    const checkCriticalOnly = (obj: any): boolean => {
      if (typeof obj === 'string') {
        return criticalPatterns.some(pattern => pattern.test(obj));
      }
      if (Array.isArray(obj)) {
        return obj.some(item => checkCriticalOnly(item));
      }
      if (obj && typeof obj === 'object') {
        return Object.values(obj).some(value => checkCriticalOnly(value));
      }
      return false;
    };

    if (checkCriticalOnly(req.body) || checkCriticalOnly(req.query) || checkCriticalOnly(req.params)) {
      logger.warn('Critical SQL injection attempt detected on auth endpoint', {
        url: req.url,
        method: req.method,
        ip: req.ip,
        userAgent: req.get('User-Agent')
      });
      res.status(400).json({ error: 'Invalid input detected' });
      return;
    }
    
    next();
    return;
  }

  const sqlPatterns = [
    // Only match SQL keywords when they appear with dangerous context
    /(\b(ALTER|CREATE|DELETE|DROP|EXEC(UTE)?|INSERT|MERGE|SELECT|UPDATE|UNION|TRUNCATE)\s+(TABLE|INTO|FROM|WHERE|DATABASE)\b)/i,
    /(INFORMATION_SCHEMA|SYSOBJECTS|SYSCOLUMNS)/i,
    // SQL termination and comment patterns
    /(';|;--|--\s|\/\*|\*\/)/,
    // Dangerous script patterns in form data
    /(<script|javascript:|vbscript:|onload=|onerror=|onclick=)/i,
    // Classic SQL injection patterns
    /('\s*(or|and|union)\s+.*\s*(select|insert|update|delete|drop))/i,
    /(\bor\b\s+\b1\s*=\s*1\b)/i,
    // SQL injection with quotes
    /('\s*;\s*(select|insert|update|delete|drop|union))/i,
    // Hex encoding attempts
    /(0x[0-9a-f]+)/i
  ];

  const checkForSqlInjection = (obj: any, path = ''): boolean => {
    if (typeof obj === 'string') {
      return sqlPatterns.some(pattern => pattern.test(obj));
    }
    
    if (Array.isArray(obj)) {
      return obj.some((item, index) => checkForSqlInjection(item, `${path}[${index}]`));
    }
    
    if (obj && typeof obj === 'object') {
      return Object.entries(obj).some(([key, value]) => 
        checkForSqlInjection(value, path ? `${path}.${key}` : key)
      );
    }
    
    return false;
  };

  if (checkForSqlInjection(req.body) || checkForSqlInjection(req.query) || checkForSqlInjection(req.params)) {
    logger.warn('Potential SQL injection attempt detected', {
      url: req.url,
      method: req.method,
      ip: req.ip,
      userAgent: req.get('User-Agent')
    });

    res.status(400).json({ error: 'Invalid input detected' });
    return;
  }

  next();
};

/**
 * Rate limiting by IP and user
 */
export const createRateLimitingValidation = (windowMs: number, maxRequests: number) => {
  const requests = new Map<string, { count: number; resetTime: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const identifier = req.ip || 'unknown';
    const now = Date.now();
    
    const userRequests = requests.get(identifier);
    
    if (!userRequests || now > userRequests.resetTime) {
      requests.set(identifier, { count: 1, resetTime: now + windowMs });
      next();
      return;
    }
    
    if (userRequests.count >= maxRequests) {
      logger.warn('Rate limit exceeded', {
        ip: identifier,
        url: req.url,
        method: req.method
      });
      
      res.status(429).json({ 
        error: 'Too many requests',
        retryAfter: Math.ceil((userRequests.resetTime - now) / 1000)
      });
      return;
    }
    
    userRequests.count++;
    next();
  };
};