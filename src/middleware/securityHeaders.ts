/**
 * Comprehensive Security Headers Middleware
 * Implements security best practices for production deployment
 */

import { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import environment from '../config/environment';

/**
 * Content Security Policy configuration
 */
const getCSPConfig = () => {
  const isProduction = environment.NODE_ENV === 'production';
  
  return {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-inline'", // Needed for some frontend frameworks
        "'unsafe-eval'", // Needed for development, remove in production if possible
        "https://cdnjs.cloudflare.com",
        "https://cdn.jsdelivr.net",
        ...(isProduction ? [] : ["'unsafe-eval'", "'unsafe-inline'"]) // More permissive in dev
      ],
      styleSrc: [
        "'self'",
        "'unsafe-inline'", // Needed for styled components and CSS-in-JS
        "https://fonts.googleapis.com",
        "https://cdnjs.cloudflare.com"
      ],
      fontSrc: [
        "'self'",
        "https://fonts.gstatic.com",
        "https://fonts.googleapis.com",
        "data:"
      ],
      imgSrc: [
        "'self'",
        "data:",
        "https:", // Allow HTTPS images
        "blob:" // For uploaded/processed images
      ],
      connectSrc: [
        "'self'",
        "https://api.anthropic.com", // Claude API
        "https://api.tavily.com", // Tavily Search API
        ...(isProduction ? [] : ["ws://localhost:*", "http://localhost:*"]) // Dev websockets
      ],
      mediaSrc: ["'self'", "data:", "blob:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"]
    },
    reportOnly: !isProduction // Only enforce in production
  };
};

/**
 * CORS configuration factory
 */
export const getCORSConfig = () => {
  const isProduction = environment.NODE_ENV === 'production';
  
  // Production domains (replace with your actual domains)
  const productionOrigins = [
    'https://yourdomain.com',
    'https://www.yourdomain.com',
    'https://app.yourdomain.com',
    'https://quirio-git-optimizing-quirio.vercel.app',
    'https://quirio.vercel.app',
    'https://server.quirio.io'  // Backend domain (for admin/testing)
  ];
  
  // Development domains
  const developmentOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:8080',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:8080'
  ];
  
  return {
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow requests with no origin (mobile apps, etc.)
      if (!origin) return callback(null, true);
      
      const allowedOrigins = isProduction ? productionOrigins : [...productionOrigins, ...developmentOrigins];
      
      if (allowedOrigins.indexOf(origin) !== -1) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true, // Allow cookies and credentials
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: [
      'Origin',
      'X-Requested-With',
      'Content-Type',
      'Accept',
      'Authorization',
      'X-CSRF-Token',
      'X-API-Key'
    ],
    exposedHeaders: ['X-CSRF-Token'],
    maxAge: 86400, // 24 hours preflight cache
    optionsSuccessStatus: 200
  };
};

/**
 * Comprehensive helmet configuration
 */
export const getHelmetConfig = () => {
  const isProduction = environment.NODE_ENV === 'production';
  
  return {
    // Content Security Policy - simplified
    contentSecurityPolicy: false, // Disable for now to avoid complex configuration
    
    // Cross Origin Embedder Policy
    crossOriginEmbedderPolicy: false,
    
    // DNS Prefetch Control
    dnsPrefetchControl: { allow: false },
    
    // Frameguard (X-Frame-Options)
    frameguard: { action: 'deny' as const },
    
    // Hide Powered By
    hidePoweredBy: true,
    
    // HTTP Strict Transport Security
    hsts: isProduction ? {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true
    } : false,
    
    // IE No Open
    ieNoOpen: true,
    
    // No Sniff
    noSniff: true,
    
    // Origin Agent Cluster
    originAgentCluster: true,
    
    // Permitted Cross-Domain Policies
    permittedCrossDomainPolicies: false,
    
    // Referrer Policy
    referrerPolicy: false,
    
    // X-XSS-Protection
    xssFilter: true
  };
};

/**
 * Additional security headers middleware
 */
export const additionalSecurityHeaders = (req: Request, res: Response, next: NextFunction): void => {
  const isProduction = environment.NODE_ENV === 'production';
  
  // Additional security headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  
  // Remove potentially revealing headers
  res.removeHeader('X-Powered-By');
  res.removeHeader('Server');
  
  if (isProduction) {
    // Strict Transport Security (HTTPS only)
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    
    // Expect Certificate Transparency
    res.setHeader('Expect-CT', 'max-age=86400, enforce');
  }
  
  // Security-related cache headers for sensitive endpoints
  if (req.path.includes('/v1/users') || req.path.includes('/auth') || req.path.includes('/admin')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
  }
  
  next();
};

/**
 * Rate limiting headers
 */
export const rateLimitHeaders = (req: Request, res: Response, next: NextFunction): void => {
  // Add rate limiting information headers (if using rate limiting)
  const remaining = res.get('X-RateLimit-Remaining');
  const reset = res.get('X-RateLimit-Reset');
  
  if (remaining && reset) {
    res.setHeader('Retry-After', reset);
  }
  
  next();
};

/**
 * Development security warnings
 */
export const developmentSecurityWarnings = (req: Request, res: Response, next: NextFunction): void => {
  if (environment.NODE_ENV !== 'production') {
    // Add warning header for non-production environments
    res.setHeader('X-Development-Warning', 'This is a development/staging environment');
    
    // Log security-sensitive operations in development
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      console.warn(`[DEV SECURITY] ${req.method} ${req.path} from ${req.ip}`);
    }
  }
  
  next();
};

/**
 * API versioning headers
 */
export const apiVersionHeaders = (req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('X-API-Version', '1.0.0');
  res.setHeader('X-Service-Name', 'Quirio-Backend');
  next();
};

/**
 * Request ID header for tracing
 */
export const requestIdHeader = (req: Request, res: Response, next: NextFunction): void => {
  const requestId = req.headers['x-request-id'] || 
                   req.headers['x-correlation-id'] || 
                   `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  req.headers['x-request-id'] = requestId;
  res.setHeader('X-Request-ID', requestId);
  
  next();
};