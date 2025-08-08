import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import environment from '../config/environment';
import logger from '../lib/logger';

interface CSRFTokenPayload {
  token: string;
  timestamp: number;
}

/**
 * Modern CSRF protection using double submit cookie pattern
 * This is a secure alternative to the deprecated csurf package
 */
class CSRFProtection {
  private secret: string;
  private tokenExpiry: number = 3600000; // 1 hour in milliseconds

  constructor() {
    this.secret = environment.JWT_SECRET || crypto.randomBytes(32).toString('hex');
  }

  /**
   * Generates a secure CSRF token
   */
  generateToken(): string {
    const token = crypto.randomBytes(32).toString('hex');
    const payload: CSRFTokenPayload = {
      token,
      timestamp: Date.now()
    };

    return jwt.sign(payload, this.secret, { 
      expiresIn: '1h',
      algorithm: 'HS256'
    });
  }

  /**
   * Validates a CSRF token
   */
  validateToken(token: string, cookieToken: string): boolean {
    try {
      // Verify both tokens exist
      if (!token || !cookieToken) {
        return false;
      }

      // Tokens must match (double submit cookie pattern)
      if (token !== cookieToken) {
        return false;
      }

      // Verify JWT signature and expiration
      const decoded = jwt.verify(token, this.secret) as CSRFTokenPayload;
      
      // Additional timestamp check (defense in depth)
      const now = Date.now();
      if (now - decoded.timestamp > this.tokenExpiry) {
        return false;
      }

      return true;
    } catch (error) {
      logger.warn('CSRF token validation failed:', error);
      return false;
    }
  }

  /**
   * Middleware to provide CSRF token endpoint
   */
  tokenEndpoint() {
    return (req: Request, res: Response): void => {
      try {
        const token = this.generateToken();
        
        // Set secure cookie
        res.cookie('csrf-token', token, {
          httpOnly: false, // Must be accessible to JavaScript for header inclusion
          secure: environment.NODE_ENV === 'production', // HTTPS only in production
          sameSite: environment.NODE_ENV === 'production' ? 'strict' : 'lax', // Lax for development cross-port requests
          maxAge: this.tokenExpiry,
          path: '/'
        });

        res.json({ 
          csrfToken: token,
          expiresIn: this.tokenExpiry
        });
        
        logger.info('CSRF token generated and sent');
      } catch (error) {
        logger.error('Error generating CSRF token:', error);
        res.status(500).json({ error: 'Failed to generate CSRF token' });
      }
    };
  }

  /**
   * Middleware to validate CSRF tokens on state-changing requests
   */
  validateMiddleware() {
    return (req: Request, res: Response, next: NextFunction): void => {
      try {
        // Skip validation for safe methods
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
          return next();
        }

        // Skip validation for WebSocket requests
        if (req.headers.upgrade === 'websocket') {
          return next();
        }

        // Get token from header (preferred) or body
        const headerToken = req.headers['x-csrf-token'] as string || 
                           req.headers['csrf-token'] as string;
        const bodyToken = req.body?.csrfToken;
        const requestToken = headerToken || bodyToken;

        // Get token from cookie
        const cookieToken = req.cookies?.['csrf-token'];

        // Validate tokens
        if (!this.validateToken(requestToken, cookieToken)) {
          logger.warn('CSRF validation failed', {
            method: req.method,
            url: req.url,
            ip: req.ip,
            userAgent: req.get('User-Agent'),
            hasHeaderToken: !!headerToken,
            hasBodyToken: !!bodyToken,
            hasCookieToken: !!cookieToken
          });

          res.status(403).json({ 
            error: 'Invalid or missing CSRF token',
            code: 'CSRF_TOKEN_INVALID'
          });
          return;
        }

        logger.debug('CSRF validation passed', {
          method: req.method,
          url: req.url
        });

        next();
      } catch (error) {
        logger.error('CSRF middleware error:', error);
        res.status(500).json({ error: 'CSRF validation error' });
      }
    };
  }

  /**
   * Middleware to exclude specific routes from CSRF protection
   */
  skipCSRF(routes: string[] = []): (req: Request, res: Response, next: NextFunction) => void {
    return (req: Request, res: Response, next: NextFunction): void => {
      logger.info('=== CSRF MIDDLEWARE CHECK ===');
      logger.info(`Method: ${req.method}, Path: ${req.path}, URL: ${req.url}`);
      logger.info('Skip routes:', routes);
      
      const shouldSkip = routes.some(route => {
        if (route.includes('*')) {
          const pattern = route.replace(/\*/g, '.*');
          const regex = new RegExp(`^${pattern}$`);
          const matches = regex.test(req.path);
          logger.info(`Pattern "${pattern}" matches "${req.path}": ${matches}`);
          return matches;
        }
        const exactMatch = req.path === route;
        const prefixMatch = req.path.startsWith(route + '/');
        logger.info(`Route "${route}" - exact match: ${exactMatch}, prefix match: ${prefixMatch}`);
        return exactMatch || prefixMatch;
      });

      logger.info(`Should skip CSRF for ${req.path}: ${shouldSkip}`);

      if (shouldSkip) {
        logger.info('CSRF protection skipped for route:', req.path);
        return next();
      }

      logger.info('CSRF protection will be applied for route:', req.path);
      return this.validateMiddleware()(req, res, next);
    };
  }
}

// Create singleton instance
const csrfProtection = new CSRFProtection();

// Export middleware functions
export const csrfToken = csrfProtection.tokenEndpoint();
export const csrfProtect = csrfProtection.validateMiddleware();
export const csrfSkip = (routes: string[]) => csrfProtection.skipCSRF(routes);

export default csrfProtection;