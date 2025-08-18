import { parsePhoneNumber, isValidPhoneNumber, NumberType, CountryCode } from 'libphonenumber-js/max';
import axios from 'axios';
import environment from '../../config/environment';
import logger from '../../lib/logger';

export interface PhoneValidationResult {
  isValid: boolean;
  isFormatValid: boolean;
  phoneNumber: string;
  formattedNumber?: string;
  nationalFormat?: string;
  internationalFormat?: string;
  e164Format?: string;
  country?: string;
  carrierName?: string;
  lineType?: 'mobile' | 'landline' | 'voip' | 'toll-free' | 'premium' | 'unknown';
  isActive?: boolean;
  riskScore?: number;
  isDisconnected?: boolean;
  isSMSEnabled?: boolean;
  fraudScore?: number;
  isSpam?: boolean;
  recentAbuse?: boolean;
  originalNumber: string;
  validationSource: 'libphonenumber' | 'libphonenumber+ipqs' | 'format-only';
  warnings?: string[];
  errors?: string[];
}

export interface PhoneValidationError {
  code: 'INVALID_FORMAT' | 'INVALID_CREDENTIALS' | 'QUOTA_EXCEEDED' | 'SERVICE_UNAVAILABLE' | 'TIMEOUT' | 'UNKNOWN';
  message: string;
  isRecoverable: boolean;
}

class PhoneValidationService {
  private ipqsInitialized = false;
  private ipqsError: string | null = null;

  constructor() {
    this.initializeIPQS();
  }

  private initializeIPQS(): void {
    try {
      if (!environment.IPQS_API_KEY) {
        this.ipqsError = 'IPQualityScore API key not configured';
        logger.warn('Phone validation service: IPQualityScore API key not found in environment');
        return;
      }

      this.ipqsInitialized = true;
      logger.info('Phone validation service initialized successfully');
    } catch (error) {
      this.ipqsError = `Failed to initialize IPQualityScore: ${error instanceof Error ? error.message : 'Unknown error'}`;
      logger.error('Phone validation service initialization failed:', error);
    }
  }

  /**
   * Validates a single phone number with comprehensive checks
   */
  async validatePhone(phoneNumber: string, options?: { 
    includeCarrierInfo?: boolean;
    includeFraudCheck?: boolean;
    defaultCountry?: string;
  }): Promise<PhoneValidationResult> {
    const { 
      includeCarrierInfo = true, 
      includeFraudCheck = true,
      defaultCountry = 'US' 
    } = options || {};

    const result: PhoneValidationResult = {
      isValid: false,
      isFormatValid: false,
      phoneNumber: this.cleanPhoneNumber(phoneNumber),
      originalNumber: phoneNumber,
      validationSource: 'format-only',
      warnings: [],
      errors: [],
    };

    try {
      // Step 1: Basic format validation and parsing with libphonenumber
      const libphoneResult = this.validateWithLibphonenumber(result.phoneNumber, defaultCountry);
      
      // Merge libphonenumber results
      Object.assign(result, libphoneResult);
      result.validationSource = 'libphonenumber';

      // If format is invalid, return early
      if (!result.isFormatValid) {
        return result;
      }

      // Step 2: Enhanced validation with IPQualityScore (if available and requested)
      if (this.ipqsInitialized && (includeCarrierInfo || includeFraudCheck) && result.e164Format) {
        try {
          const ipqsResult = await this.validateWithIPQS(result.e164Format);
          
          // Merge IPQS results
          if (ipqsResult) {
            result.isActive = ipqsResult.active;
            result.carrierName = ipqsResult.carrier || result.carrierName;
            result.lineType = this.mapIPQSLineType(ipqsResult.line_type) || result.lineType;
            result.riskScore = ipqsResult.fraud_score;
            result.fraudScore = ipqsResult.fraud_score;
            result.isSpam = ipqsResult.spam;
            result.recentAbuse = ipqsResult.recent_abuse;
            result.isDisconnected = !ipqsResult.active;
            result.isSMSEnabled = ipqsResult.sms;
            result.validationSource = 'libphonenumber+ipqs';

            // Add warnings based on IPQS data
            if (ipqsResult.spam) {
              result.warnings?.push('Number flagged as spam');
            }
            if (ipqsResult.recent_abuse) {
              result.warnings?.push('Recent abuse detected');
            }
            if (ipqsResult.fraud_score > 75) {
              result.warnings?.push('High fraud risk score');
            }
            if (!ipqsResult.active) {
              result.warnings?.push('Number appears to be disconnected');
            }
          }
        } catch (ipqsError) {
          // Don't fail validation if IPQS fails, just log and continue
          logger.warn(`IPQS validation failed for ${result.phoneNumber}:`, ipqsError);
          result.warnings?.push('Enhanced validation unavailable');
        }
      }

      // Step 3: Final validation decision
      result.isValid = result.isFormatValid && (result.isActive !== false);

      logger.info(`Phone validation completed for ${phoneNumber}: ${result.isValid ? 'valid' : 'invalid'}`);
      return result;

    } catch (error) {
      logger.error(`Phone validation failed for ${phoneNumber}:`, error);
      result.errors?.push(`Validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      return result;
    }
  }

  /**
   * Validates phone number using Google's libphonenumber
   */
  private validateWithLibphonenumber(phoneNumber: string, defaultCountry: string = 'US'): Partial<PhoneValidationResult> {
    try {
      // Check basic format first
      if (!phoneNumber || phoneNumber.length < 10) {
        return {
          isFormatValid: false,
          errors: ['Phone number too short'],
        };
      }

      // Parse the phone number
      const countryCode = defaultCountry as CountryCode;
      const parsed = parsePhoneNumber(phoneNumber, countryCode);
      
      if (!parsed) {
        return {
          isFormatValid: false,
          errors: ['Could not parse phone number'],
        };
      }

      // Validate the parsed number
      const isValid = isValidPhoneNumber(phoneNumber, countryCode);
      
      // Get number type from parsed object
      const numberType = parsed.getType();
      
      return {
        isFormatValid: isValid,
        formattedNumber: parsed.formatNational(),
        nationalFormat: parsed.formatNational(),
        internationalFormat: parsed.formatInternational(),
        e164Format: parsed.format('E.164'),
        country: parsed.country,
        lineType: this.mapLibphoneNumberType(numberType),
      };

    } catch (error) {
      logger.error('libphonenumber validation error:', error);
      return {
        isFormatValid: false,
        errors: [`Format validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`],
      };
    }
  }

  /**
   * Validates phone number using IPQualityScore via direct HTTP API
   */
  private async validateWithIPQS(phoneNumber: string): Promise<any | null> {
    if (!this.ipqsInitialized || !environment.IPQS_API_KEY) {
      return null;
    }

    try {
      logger.info(`Validating phone with IPQS: ${phoneNumber}`);
      
      // Use axios for HTTP request instead of the problematic SDK
      const url = `https://ipqualityscore.com/api/json/phone/${environment.IPQS_API_KEY}/${encodeURIComponent(phoneNumber)}`;
      
      const response = await axios.get(url, {
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'Quirio-Backend/1.0'
        },
        timeout: 5000, // 5 second timeout
      });

      const data = response.data;

      if (data && data.success !== false) {
        return data;
      } else {
        logger.warn(`IPQS validation unsuccessful for ${phoneNumber}:`, data);
        return null;
      }

    } catch (error: any) {
      logger.error(`IPQS API error for ${phoneNumber}:`, error);
      
      // Handle axios errors
      if (error.response) {
        if (error.response.status === 401) {
          throw new Error('Invalid IPQS API credentials');
        }
        if (error.response.status === 429) {
          throw new Error('IPQS quota exceeded');
        }
        throw new Error(`IPQS API returned status ${error.response.status}`);
      }
      
      // Handle other errors
      if (error instanceof Error) {
        if (error.message.includes('unauthorized') || error.message.includes('invalid key')) {
          throw new Error('Invalid IPQS API credentials');
        }
        if (error.message.includes('quota') || error.message.includes('limit')) {
          throw new Error('IPQS quota exceeded');
        }
      }
      
      throw error;
    }
  }

  /**
   * Validates multiple phone numbers in batch
   */
  async validatePhones(phoneNumbers: string[], options?: { 
    includeCarrierInfo?: boolean;
    includeFraudCheck?: boolean;
    defaultCountry?: string;
  }): Promise<PhoneValidationResult[]> {
    if (phoneNumbers.length === 0) {
      return [];
    }

    // Validate each phone number individually
    // Note: We could optimize this with batch processing for large numbers,
    // but for now, individual validation provides better error handling
    const results: PhoneValidationResult[] = [];
    
    for (const phoneNumber of phoneNumbers) {
      try {
        const result = await this.validatePhone(phoneNumber, options);
        results.push(result);
      } catch (error) {
        logger.error(`Batch phone validation failed for ${phoneNumber}:`, error);
        results.push({
          isValid: false,
          isFormatValid: false,
          phoneNumber: this.cleanPhoneNumber(phoneNumber),
          originalNumber: phoneNumber,
          validationSource: 'format-only',
          errors: [`Validation failed: ${error instanceof Error ? error.message : 'Unknown error'}`],
        });
      }
    }

    return results;
  }

  /**
   * Clean and normalize phone number for processing
   */
  private cleanPhoneNumber(phoneNumber: string): string {
    // Remove all non-digit characters except + for international numbers
    return phoneNumber.replace(/[^\d+]/g, '');
  }

  /**
   * Map libphonenumber NumberType to our standardized line types
   */
  private mapLibphoneNumberType(numberType?: NumberType): PhoneValidationResult['lineType'] {
    if (!numberType) return 'unknown';

    switch (numberType) {
      case 'MOBILE':
        return 'mobile';
      case 'FIXED_LINE':
        return 'landline';
      case 'FIXED_LINE_OR_MOBILE':
        return 'mobile'; // Default to mobile for ambiguous cases
      case 'TOLL_FREE':
        return 'toll-free';
      case 'PREMIUM_RATE':
        return 'premium';
      case 'VOIP':
        return 'voip';
      default:
        return 'unknown';
    }
  }

  /**
   * Map IPQS line type to our standardized line types
   */
  private mapIPQSLineType(lineType?: string): PhoneValidationResult['lineType'] {
    if (!lineType) return undefined;

    const type = lineType.toLowerCase();
    if (type.includes('mobile') || type.includes('wireless')) return 'mobile';
    if (type.includes('landline') || type.includes('fixed')) return 'landline';
    if (type.includes('voip')) return 'voip';
    if (type.includes('toll') && type.includes('free')) return 'toll-free';
    if (type.includes('premium')) return 'premium';
    
    return 'unknown';
  }

  /**
   * Check if a phone number is likely a US number
   */
  isUSPhoneNumber(phoneNumber: string): boolean {
    try {
      const cleaned = this.cleanPhoneNumber(phoneNumber);
      
      // US numbers start with +1 or 1, or are 10 digits without country code
      if (cleaned.startsWith('+1')) return true;
      if (cleaned.startsWith('1') && cleaned.length === 11) return true;
      if (cleaned.length === 10 && !cleaned.startsWith('0')) return true;
      
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Format phone number for display
   */
  formatPhoneNumber(phoneNumber: string, format: 'national' | 'international' | 'e164' = 'national'): string {
    try {
      const parsed = parsePhoneNumber(phoneNumber, 'US' as CountryCode);
      if (!parsed) return phoneNumber;

      switch (format) {
        case 'national':
          return parsed.formatNational();
        case 'international':
          return parsed.formatInternational();
        case 'e164':
          return parsed.format('E.164');
        default:
          return parsed.formatNational();
      }
    } catch {
      return phoneNumber;
    }
  }

  /**
   * Get service health status
   */
  getServiceStatus(): { 
    libphonenumber: { isAvailable: boolean };
    ipqs: { isAvailable: boolean; error?: string };
  } {
    return {
      libphonenumber: { isAvailable: true }, // libphonenumber is always available (offline)
      ipqs: {
        isAvailable: this.ipqsInitialized,
        error: this.ipqsError || undefined,
      },
    };
  }

  /**
   * Test service connectivity
   */
  async testConnection(): Promise<{ libphonenumber: boolean; ipqs: boolean }> {
    const libphoneTest = (() => {
      try {
        const result = this.validateWithLibphonenumber('+1-555-123-4567', 'US');
        return result.isFormatValid === true;
      } catch {
        return false;
      }
    })();

    let ipqsTest = false;
    if (this.ipqsInitialized) {
      try {
        // Use a test number that won't count against quota
        await this.validateWithIPQS('+15551234567');
        ipqsTest = true;
      } catch (error) {
        logger.error('IPQS connection test failed:', error);
        ipqsTest = false;
      }
    }

    return {
      libphonenumber: libphoneTest,
      ipqs: ipqsTest,
    };
  }
}

// Export singleton instance
export const phoneValidationService = new PhoneValidationService();
export default phoneValidationService;