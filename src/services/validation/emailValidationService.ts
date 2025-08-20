import { VerifaliaRestClient } from 'verifalia';
import environment from '../../config/environment';
import logger from '../../lib/logger';

export interface EmailValidationResult {
  isValid: boolean;
  status: 'deliverable' | 'undeliverable' | 'risky' | 'unknown';
  reason?: string;
  suggestion?: string;
  isPossibleTypo: boolean;
  isDisposable: boolean;
  isCatchAll: boolean;
  isRole: boolean;
  originalEmail: string;
}

export interface EmailValidationError {
  code: 'INVALID_CREDENTIALS' | 'QUOTA_EXCEEDED' | 'SERVICE_UNAVAILABLE' | 'INVALID_EMAIL' | 'TIMEOUT' | 'UNKNOWN';
  message: string;
  isRecoverable: boolean;
}

class EmailValidationService {
  private client: VerifaliaRestClient | null = null;
  private isInitialized = false;
  private initializationError: string | null = null;

  constructor() {
    this.initializeClient();
  }

  private initializeClient(): void {
    try {
      // Validate required credentials
      if (!environment.VERIFALIA_USERNAME || !environment.VERIFALIA_PASSWORD) {
        this.initializationError = 'Verifalia credentials not configured';
        logger.warn('Email validation service: Verifalia credentials not found in environment');
        return;
      }

      // Initialize Verifalia client
      this.client = new VerifaliaRestClient({
        username: environment.VERIFALIA_USERNAME,
        password: environment.VERIFALIA_PASSWORD,
      });

      this.isInitialized = true;
      logger.info('Email validation service initialized successfully');
    } catch (error) {
      this.initializationError = `Failed to initialize Verifalia client: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error('Email validation service initialization failed:', error);
    }
  }

  /**
   * Validates a single email address
   */
  async validateEmail(email: string): Promise<EmailValidationResult> {
    // Basic format validation first
    if (!this.isValidEmailFormat(email)) {
      return {
        isValid: false,
        status: 'undeliverable',
        reason: 'Invalid email format',
        isPossibleTypo: false,
        isDisposable: false,
        isCatchAll: false,
        isRole: false,
        originalEmail: email,
      };
    }

    // If service is not available, be more strict
    if (!this.isInitialized || !this.client) {
      logger.warn(`Email validation service not available: ${this.initializationError}. Using strict format validation only.`);
      
      // For production, we should be more conservative when external validation fails
      const isBasicFormatValid = this.isValidEmailFormat(email);
      
      return {
        isValid: isBasicFormatValid,
        status: isBasicFormatValid ? 'unknown' : 'undeliverable',
        reason: isBasicFormatValid ? 'Service unavailable - basic format validation passed' : 'Service unavailable - invalid email format',
        isPossibleTypo: false,
        isDisposable: false,
        isCatchAll: false,
        isRole: false,
        originalEmail: email,
      };
    }

    try {
      logger.info(`Validating email: ${email}`);

      // Submit email for validation - use simplified API
      const result: any = await this.client.emailValidations.submit(email);

      if (!result || !result.entries || result.entries.length === 0) {
        throw new Error('No validation results received');
      }

      const entry: any = result.entries[0];
      const classification = entry.classification;
      const status = classification?.toLowerCase() as EmailValidationResult['status'];

      // Extract suggestions if available
      const suggestions = entry.suggestions || [];
      const firstSuggestion = suggestions.length > 0 ? suggestions[0] : undefined;

      // Map Verifalia results to our format
      // ENHANCED: Be more forgiving - consider deliverable, risky, and unknown as valid
      // Only mark undeliverable emails as invalid
      const validationResult: EmailValidationResult = {
        isValid: status !== 'undeliverable',
        status: this.mapVerifaliaStatus(status),
        reason: typeof entry.status === 'object' ? entry.status?.textDescription : entry.status,
        suggestion: firstSuggestion,
        isPossibleTypo: !!(firstSuggestion && firstSuggestion !== email),
        isDisposable: !!(entry.status && String(entry.status).toLowerCase().includes('disposable')),
        isCatchAll: !!(entry.status && String(entry.status).toLowerCase().includes('catchall')),
        isRole: !!(entry.status && String(entry.status).toLowerCase().includes('role')),
        originalEmail: email,
      };

      logger.info(`Email validation completed for ${email}: ${status}`);
      return validationResult;

    } catch (error) {
      logger.error(`Email validation failed for ${email}:`, error);
      return this.handleValidationError(email, error);
    }
  }

  /**
   * Validates multiple email addresses in batch
   */
  async validateEmails(emails: string[]): Promise<EmailValidationResult[]> {
    if (emails.length === 0) {
      return [];
    }

    // For small batches, validate individually for better error handling
    if (emails.length <= 5) {
      const results: EmailValidationResult[] = [];
      for (const email of emails) {
        results.push(await this.validateEmail(email));
      }
      return results;
    }

    // For larger batches, use Verifalia's batch processing
    if (!this.isInitialized || !this.client) {
      logger.warn('Email validation service not available. Falling back to format validation.');
      return emails.map(email => ({
        isValid: this.isValidEmailFormat(email),
        status: 'unknown' as const,
        reason: 'Service unavailable - format validation only',
        isPossibleTypo: false,
        isDisposable: false,
        isCatchAll: false,
        isRole: false,
        originalEmail: email,
      }));
    }

    try {
      logger.info(`Batch validating ${emails.length} emails`);

      const result: any = await this.client.emailValidations.submit(emails);

      if (!result || !result.entries) {
        throw new Error('No validation results received for batch');
      }

      // Map results
      return result.entries.map((entry: any, index: number) => {
        const classification = entry.classification;
        const status = classification?.toLowerCase() as EmailValidationResult['status'];
        
        // Extract suggestions if available
        const suggestions = entry.suggestions || [];
        const firstSuggestion = suggestions.length > 0 ? suggestions[0] : undefined;
        
        return {
          isValid: status !== 'undeliverable',
          status: this.mapVerifaliaStatus(status),
          reason: typeof entry.status === 'object' ? entry.status?.textDescription : entry.status,
          suggestion: firstSuggestion,
          isPossibleTypo: !!(firstSuggestion && firstSuggestion !== emails[index]),
          isDisposable: !!(entry.status && String(entry.status).toLowerCase().includes('disposable')),
          isCatchAll: !!(entry.status && String(entry.status).toLowerCase().includes('catchall')),
          isRole: !!(entry.status && String(entry.status).toLowerCase().includes('role')),
          originalEmail: emails[index],
        };
      });

    } catch (error) {
      logger.error(`Batch email validation failed:`, error);
      // Return individual validation attempts on batch failure
      const results: EmailValidationResult[] = [];
      for (const email of emails) {
        results.push(this.handleValidationError(email, error));
      }
      return results;
    }
  }

  /**
   * Basic email format validation using regex
   */
  private isValidEmailFormat(email: string): boolean {
    const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
    return emailRegex.test(email) && email.length <= 254; // RFC 5321 limit
  }

  /**
   * Map Verifalia status to our standardized status
   */
  private mapVerifaliaStatus(status: string): EmailValidationResult['status'] {
    switch (status?.toLowerCase()) {
      case 'deliverable':
        return 'deliverable';
      case 'undeliverable':
        return 'undeliverable';
      case 'risky':
        return 'risky';
      default:
        return 'unknown';
    }
  }

  /**
   * Handle validation errors gracefully
   */
  private handleValidationError(email: string, error: any): EmailValidationResult {
    const errorInfo = this.categorizeError(error);
    
    logger.warn(`Email validation error for ${email}: ${errorInfo.message}`);

    // CRITICAL FIX: Be more strict with authentication failures to prevent corruption
    if (errorInfo.code === 'INVALID_CREDENTIALS') {
      // If we can't authenticate with the service, be conservative
      const isBasicFormatValid = this.isValidEmailFormat(email);
      return {
        isValid: isBasicFormatValid,
        status: isBasicFormatValid ? 'unknown' : 'undeliverable',
        reason: `Authentication failed with email service - ${isBasicFormatValid ? 'basic format validation passed' : 'invalid format'}`,
        isPossibleTypo: false,
        isDisposable: false,
        isCatchAll: false,
        isRole: false,
        originalEmail: email,
      };
    }

    // For other recoverable errors, return unknown status
    // For non-recoverable errors, fall back to format validation
    return {
      isValid: errorInfo.isRecoverable ? true : this.isValidEmailFormat(email),
      status: errorInfo.isRecoverable ? 'unknown' : (this.isValidEmailFormat(email) ? 'unknown' : 'undeliverable'),
      reason: errorInfo.message,
      isPossibleTypo: false,
      isDisposable: false,
      isCatchAll: false,
      isRole: false,
      originalEmail: email,
    };
  }

  /**
   * Categorize errors for appropriate handling
   */
  private categorizeError(error: any): EmailValidationError {
    const errorMessage = error?.message || error?.toString() || 'Unknown error';
    const errorName = error?.name || '';

    // Check for specific Verifalia error types
    if (errorMessage.includes('authentication') || errorMessage.includes('unauthorized') || errorName.includes('Authentication')) {
      return {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid Verifalia credentials',
        isRecoverable: false,
      };
    }

    if (errorMessage.includes('credit') || errorMessage.includes('quota') || errorMessage.includes('limit')) {
      return {
        code: 'QUOTA_EXCEEDED',
        message: 'Verifalia quota exceeded',
        isRecoverable: false,
      };
    }

    if (errorMessage.includes('timeout') || errorMessage.includes('ETIMEDOUT')) {
      return {
        code: 'TIMEOUT',
        message: 'Email validation timeout',
        isRecoverable: true,
      };
    }

    if (errorMessage.includes('network') || errorMessage.includes('ECONNREFUSED') || errorMessage.includes('ENOTFOUND')) {
      return {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Email validation service unavailable',
        isRecoverable: true,
      };
    }

    if (errorMessage.includes('invalid email') || errorMessage.includes('malformed')) {
      return {
        code: 'INVALID_EMAIL',
        message: 'Invalid email format',
        isRecoverable: false,
      };
    }

    return {
      code: 'UNKNOWN',
      message: `Email validation failed: ${errorMessage}`,
      isRecoverable: true,
    };
  }

  /**
   * Get service health status
   */
  getServiceStatus(): { isAvailable: boolean; error?: string } {
    return {
      isAvailable: this.isInitialized && this.client !== null,
      error: this.initializationError || undefined,
    };
  }

  /**
   * Test service connectivity
   */
  async testConnection(): Promise<boolean> {
    if (!this.isInitialized || !this.client) {
      return false;
    }

    try {
      // Test with a simple email validation
      await this.validateEmail('test@example.com');
      return true;
    } catch (error) {
      logger.error('Email validation service connection test failed:', error);
      return false;
    }
  }
}

// Export singleton instance
export const emailValidationService = new EmailValidationService();
export default emailValidationService;