/**
 * SSL/TLS Configuration for Database and API Connections
 * Provides comprehensive SSL/TLS settings for production security
 */

import fs from 'fs';
import path from 'path';
import https from 'https';
import environment from './environment';
import logger from '../lib/logger';

export interface SSLConfig {
  enabled: boolean;
  rejectUnauthorized: boolean;
  ca?: string | Buffer;
  cert?: string | Buffer;
  key?: string | Buffer;
  ciphers?: string;
  minVersion?: string;
  maxVersion?: string;
}

export interface DatabaseSSLConfig extends SSLConfig {
  require: boolean;
  serverName?: string;
}

export interface APISSLConfig extends SSLConfig {
  checkServerIdentity?: boolean;
  secureProtocol?: string;
}

/**
 * SSL Certificate Management
 */
export class SSLCertificateManager {
  private static instance: SSLCertificateManager;
  private certificates = new Map<string, Buffer>();
  private caBundle?: Buffer;

  private constructor() {
    this.loadCertificates();
  }

  static getInstance(): SSLCertificateManager {
    if (!SSLCertificateManager.instance) {
      SSLCertificateManager.instance = new SSLCertificateManager();
    }
    return SSLCertificateManager.instance;
  }

  /**
   * Load SSL certificates from environment variables or files
   */
  private loadCertificates(): void {
    try {
      // Load CA bundle
      if (process.env.SSL_CA_BUNDLE_PATH) {
        const caPath = process.env.SSL_CA_BUNDLE_PATH;
        if (fs.existsSync(caPath)) {
          this.caBundle = fs.readFileSync(caPath);
          logger.info('SSL CA bundle loaded successfully');
        }
      } else if (process.env.SSL_CA_BUNDLE) {
        this.caBundle = Buffer.from(process.env.SSL_CA_BUNDLE, 'base64');
        logger.info('SSL CA bundle loaded from environment');
      }

      // Load client certificates
      if (process.env.SSL_CLIENT_CERT_PATH && process.env.SSL_CLIENT_KEY_PATH) {
        const certPath = process.env.SSL_CLIENT_CERT_PATH;
        const keyPath = process.env.SSL_CLIENT_KEY_PATH;
        
        if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
          this.certificates.set('client-cert', fs.readFileSync(certPath));
          this.certificates.set('client-key', fs.readFileSync(keyPath));
          logger.info('Client SSL certificates loaded successfully');
        }
      }

      // Load server certificates for HTTPS
      if (process.env.HTTPS_CERT_PATH && process.env.HTTPS_KEY_PATH) {
        const certPath = process.env.HTTPS_CERT_PATH;
        const keyPath = process.env.HTTPS_KEY_PATH;
        
        if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
          this.certificates.set('server-cert', fs.readFileSync(certPath));
          this.certificates.set('server-key', fs.readFileSync(keyPath));
          logger.info('Server SSL certificates loaded successfully');
        }
      }

    } catch (error) {
      logger.error('Error loading SSL certificates:', error);
    }
  }

  /**
   * Get CA bundle
   */
  getCABundle(): Buffer | undefined {
    return this.caBundle;
  }

  /**
   * Get certificate by name
   */
  getCertificate(name: string): Buffer | undefined {
    return this.certificates.get(name);
  }

  /**
   * Check if certificate exists
   */
  hasCertificate(name: string): boolean {
    return this.certificates.has(name);
  }
}

/**
 * Get database SSL configuration
 */
export const getDatabaseSSLConfig = (): DatabaseSSLConfig | false => {
  const isProduction = environment.NODE_ENV === 'production';
  const sslManager = SSLCertificateManager.getInstance();
  
  // Allow explicit override to disable DB SSL even in production (e.g., when using Cloud SQL Auth Proxy)
  if (process.env.DB_SSL === 'false' && process.env.FORCE_SSL !== 'true') {
    return false;
  }
  
  // Enable SSL if explicitly requested via DB_SSL=true, or if in production (unless explicitly disabled)
  if (process.env.DB_SSL === 'true' || (isProduction && process.env.DB_SSL !== 'false') || process.env.FORCE_SSL === 'true') {
    // SSL should be enabled
  } else {
    return false;
  }

  const config: DatabaseSSLConfig = {
    enabled: true,
    require: true,
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
    minVersion: 'TLSv1.2',
    maxVersion: 'TLSv1.3',
  };

  // Add CA bundle if available
  const caBundle = sslManager.getCABundle();
  if (caBundle) {
    config.ca = caBundle;
  }

  // Add client certificates if available
  const clientCert = sslManager.getCertificate('client-cert');
  const clientKey = sslManager.getCertificate('client-key');
  if (clientCert && clientKey) {
    config.cert = clientCert;
    config.key = clientKey;
  }

  // Server name for SNI
  if (process.env.DB_SSL_SERVER_NAME) {
    config.serverName = process.env.DB_SSL_SERVER_NAME;
  }

  // Strong cipher suites
  config.ciphers = [
    'ECDHE-RSA-AES128-GCM-SHA256',
    'ECDHE-RSA-AES256-GCM-SHA384',
    'ECDHE-RSA-AES128-SHA256',
    'ECDHE-RSA-AES256-SHA384',
    'DHE-RSA-AES128-GCM-SHA256',
    'DHE-RSA-AES256-GCM-SHA384',
    'DHE-RSA-AES128-SHA256',
    'DHE-RSA-AES256-SHA256'
  ].join(':');

  return config;
};

/**
 * Get API SSL configuration for external service calls
 */
export const getAPISSLConfig = (serviceName?: string): APISSLConfig => {
  const sslManager = SSLCertificateManager.getInstance();
  
  const config: APISSLConfig = {
    enabled: true,
    rejectUnauthorized: process.env.API_SSL_REJECT_UNAUTHORIZED !== 'false',
    checkServerIdentity: true,
    minVersion: 'TLSv1.2',
    maxVersion: 'TLSv1.3',
  };

  // Add CA bundle if available
  const caBundle = sslManager.getCABundle();
  if (caBundle) {
    config.ca = caBundle;
  }

  // Add client certificates if available and service requires them
  if (serviceName && process.env[`${serviceName.toUpperCase()}_CLIENT_CERT_REQUIRED`] === 'true') {
    const clientCert = sslManager.getCertificate('client-cert');
    const clientKey = sslManager.getCertificate('client-key');
    if (clientCert && clientKey) {
      config.cert = clientCert;
      config.key = clientKey;
    }
  }

  // Strong cipher suites for APIs
  config.ciphers = [
    'ECDHE-RSA-AES128-GCM-SHA256',
    'ECDHE-RSA-AES256-GCM-SHA384',
    'ECDHE-ECDSA-AES128-GCM-SHA256',
    'ECDHE-ECDSA-AES256-GCM-SHA384',
    'DHE-RSA-AES128-GCM-SHA256',
    'DHE-RSA-AES256-GCM-SHA384'
  ].join(':');

  return config;
};

/**
 * Create HTTPS agent with SSL configuration
 */
export const createSecureHTTPSAgent = (serviceName?: string): https.Agent => {
  const sslConfig = getAPISSLConfig(serviceName);
  
  return new https.Agent({
    ca: sslConfig.ca,
    cert: sslConfig.cert,
    key: sslConfig.key,
    rejectUnauthorized: sslConfig.rejectUnauthorized,
    ciphers: sslConfig.ciphers,
    minVersion: sslConfig.minVersion as any,
    maxVersion: sslConfig.maxVersion as any,
    keepAlive: true,
    keepAliveMsecs: 30000,
    maxSockets: 50,
    maxFreeSockets: 10,
    timeout: 30000
  });
};

/**
 * Get HTTPS server options for Express
 */
export const getHTTPSServerOptions = (): https.ServerOptions | null => {
  const sslManager = SSLCertificateManager.getInstance();
  
  const serverCert = sslManager.getCertificate('server-cert');
  const serverKey = sslManager.getCertificate('server-key');
  
  if (!serverCert || !serverKey) {
    logger.warn('HTTPS server certificates not found, running HTTP only');
    return null;
  }

  const options: https.ServerOptions = {
    cert: serverCert,
    key: serverKey,
    secureProtocol: 'TLSv1_2_method',
    ciphers: [
      'ECDHE-RSA-AES128-GCM-SHA256',
      'ECDHE-RSA-AES256-GCM-SHA384',
      'ECDHE-ECDSA-AES128-GCM-SHA256',
      'ECDHE-ECDSA-AES256-GCM-SHA384',
      'DHE-RSA-AES128-GCM-SHA256',
      'DHE-RSA-AES256-GCM-SHA384'
    ].join(':'),
    honorCipherOrder: true,
    minVersion: 'TLSv1.2',
    maxVersion: 'TLSv1.3'
  };

  // Add CA bundle if available
  const caBundle = sslManager.getCABundle();
  if (caBundle) {
    options.ca = caBundle;
  }

  // Request client certificates if configured
  if (process.env.HTTPS_REQUEST_CLIENT_CERT === 'true') {
    options.requestCert = true;
    options.rejectUnauthorized = process.env.HTTPS_REJECT_UNAUTHORIZED !== 'false';
  }

  return options;
};

/**
 * Validate SSL certificate
 */
export const validateSSLCertificate = (cert: Buffer): boolean => {
  try {
    // Basic certificate validation
    const certString = cert.toString('utf8');
    
    // Check if it looks like a valid certificate
    if (!certString.includes('-----BEGIN CERTIFICATE-----') || 
        !certString.includes('-----END CERTIFICATE-----')) {
      return false;
    }

    // Additional validation could be added here
    // - Check expiration date
    // - Validate certificate chain
    // - Check key usage
    
    return true;
  } catch (error) {
    logger.error('SSL certificate validation failed:', error);
    return false;
  }
};

/**
 * SSL health check
 */
export const performSSLHealthCheck = async (): Promise<{
  database: boolean;
  apiConnections: boolean;
  certificates: {
    caBundle: boolean;
    clientCert: boolean;
    serverCert: boolean;
  };
}> => {
  const sslManager = SSLCertificateManager.getInstance();
  
  return {
    database: !!getDatabaseSSLConfig(),
    apiConnections: true, // Always available
    certificates: {
      caBundle: !!sslManager.getCABundle(),
      clientCert: sslManager.hasCertificate('client-cert'),
      serverCert: sslManager.hasCertificate('server-cert')
    }
  };
};

/**
 * Initialize SSL configuration
 */
export const initializeSSL = (): void => {
  const sslManager = SSLCertificateManager.getInstance();
  
  logger.info('SSL configuration initialized', {
    hasCABundle: !!sslManager.getCABundle(),
    hasClientCert: sslManager.hasCertificate('client-cert'),
    hasServerCert: sslManager.hasCertificate('server-cert'),
    environment: environment.NODE_ENV
  });
  
  // Warn if running in production without proper SSL setup
  if (environment.NODE_ENV === 'production') {
    if (!sslManager.getCABundle()) {
      logger.warn('Production environment detected but no CA bundle configured');
    }
    
    if (!sslManager.hasCertificate('server-cert')) {
      logger.warn('Production environment detected but no server certificates configured');
    }
  }
};