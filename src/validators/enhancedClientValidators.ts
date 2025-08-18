import Joi from 'joi';
import clientValidators from './clientValidators';
import { emailValidationService, phoneValidationService } from '../services/validation';
import { ValidationError, EnhancedValidationResult } from './enhancedUserValidators';
import logger from '../lib/logger';

class EnhancedClientValidators {
  /**
   * Enhanced client creation validation with real-time email and phone validation
   */
  async validateCreateClient(data: any): Promise<EnhancedValidationResult> {
    const result: EnhancedValidationResult = {
      isValid: true,
      errors: [],
      warnings: [],
      data: data,
    };

    try {
      // Step 1: Basic Joi validation first
      const { error: joiError } = clientValidators.createClientSchema.validate(data, {
        abortEarly: false,
      });
      
      if (joiError) {
        result.isValid = false;
        // Map all Joi errors
        joiError.details.forEach(detail => {
          result.errors.push({
            field: detail.path.join('.'),
            message: detail.message,
            code: 'VALIDATION_ERROR',
          });
        });
        return result;
      }

      // Step 2: Enhanced email validation
      if (data.email) {
        try {
          const emailResult = await emailValidationService.validateEmail(data.email);
          
          if (!emailResult.isValid) {
            result.isValid = false;
            result.errors.push({
              field: 'email',
              message: emailResult.reason || 'Email address is not valid or deliverable',
              code: 'EMAIL_INVALID',
              isRecoverable: emailResult.status === 'unknown',
            });
          } else {
            // Add warnings for risky emails
            if (emailResult.status === 'risky') {
              result.warnings.push({
                field: 'email',
                message: 'Email address may be risky - please verify with client',
                code: 'EMAIL_RISKY',
              });
            }

            if (emailResult.isDisposable) {
              result.warnings.push({
                field: 'email',
                message: 'Client using disposable email address',
                code: 'EMAIL_DISPOSABLE',
              });
            }

            if (emailResult.isRole) {
              result.warnings.push({
                field: 'email',
                message: 'Role-based email address (e.g., info@, admin@)',
                code: 'EMAIL_ROLE',
              });
            }

            if (emailResult.isCatchAll) {
              result.warnings.push({
                field: 'email',
                message: 'Domain accepts all emails (catch-all)',
                code: 'EMAIL_CATCHALL',
              });
            }

            // Suggest corrections for typos
            if (emailResult.isPossibleTypo && emailResult.suggestion) {
              result.warnings.push({
                field: 'email',
                message: `Possible typo detected. Did you mean: ${emailResult.suggestion}?`,
                code: 'EMAIL_TYPO_SUGGESTION',
              });
            }
          }
        } catch (emailError) {
          logger.warn('Email validation failed during client creation:', emailError);
          result.warnings.push({
            field: 'email',
            message: 'Email validation service temporarily unavailable',
            code: 'EMAIL_SERVICE_UNAVAILABLE',
            isRecoverable: true,
          });
        }
      }

      // Step 3: Enhanced phone validation
      if (data.phoneNumber) {
        try {
          const phoneResult = await phoneValidationService.validatePhone(data.phoneNumber, {
            includeCarrierInfo: true,
            includeFraudCheck: true,
            defaultCountry: 'US',
          });

          if (!phoneResult.isValid) {
            result.isValid = false;
            const errorMessage = phoneResult.errors?.length 
              ? phoneResult.errors[0] 
              : 'Phone number is not valid';
            
            result.errors.push({
              field: 'phoneNumber',
              message: errorMessage,
              code: 'PHONE_INVALID',
              isRecoverable: !phoneResult.isFormatValid,
            });
          } else {
            // Add warnings for suspicious phones
            if (phoneResult.fraudScore && phoneResult.fraudScore > 75) {
              result.warnings.push({
                field: 'phoneNumber',
                message: `Phone number has high fraud risk score: ${phoneResult.fraudScore}`,
                code: 'PHONE_HIGH_FRAUD_RISK',
              });
            } else if (phoneResult.fraudScore && phoneResult.fraudScore > 50) {
              result.warnings.push({
                field: 'phoneNumber',
                message: `Phone number has elevated fraud risk score: ${phoneResult.fraudScore}`,
                code: 'PHONE_FRAUD_RISK',
              });
            }

            if (phoneResult.isSpam) {
              result.warnings.push({
                field: 'phoneNumber',
                message: 'Phone number flagged as spam',
                code: 'PHONE_SPAM',
              });
            }

            if (phoneResult.recentAbuse) {
              result.warnings.push({
                field: 'phoneNumber',
                message: 'Recent abuse detected on this phone number',
                code: 'PHONE_RECENT_ABUSE',
              });
            }

            if (phoneResult.isDisconnected) {
              result.warnings.push({
                field: 'phoneNumber',
                message: 'Phone number appears to be disconnected',
                code: 'PHONE_DISCONNECTED',
              });
            }

            if (phoneResult.lineType === 'voip') {
              result.warnings.push({
                field: 'phoneNumber',
                message: 'VOIP number detected',
                code: 'PHONE_VOIP',
              });
            }

            // Store formatted phone number and additional info
            if (phoneResult.formattedNumber) {
              result.data = {
                ...result.data,
                phoneNumber: phoneResult.formattedNumber,
              };
            }

            // Store carrier information for future reference
            if (phoneResult.carrierName) {
              result.data = {
                ...result.data,
                phoneCarrier: phoneResult.carrierName,
                phoneLineType: phoneResult.lineType,
              };
            }
          }
        } catch (phoneError) {
          logger.warn('Phone validation failed during client creation:', phoneError);
          result.warnings.push({
            field: 'phoneNumber',
            message: 'Phone validation service temporarily unavailable',
            code: 'PHONE_SERVICE_UNAVAILABLE',
            isRecoverable: true,
          });
        }
      }

      // Step 4: Additional business rule validations for clients
      this.validateClientBusinessRules(data, result);

      return result;

    } catch (error) {
      logger.error('Enhanced client creation validation failed:', error);
      result.isValid = false;
      result.errors.push({
        field: 'general',
        message: 'Validation service error',
        code: 'VALIDATION_SERVICE_ERROR',
        isRecoverable: true,
      });
      return result;
    }
  }

  /**
   * Enhanced client update validation
   */
  async validateUpdateClient(data: any): Promise<EnhancedValidationResult> {
    const result: EnhancedValidationResult = {
      isValid: true,
      errors: [],
      warnings: [],
      data: data,
    };

    try {
      // Step 1: Basic Joi validation
      const { error: joiError } = clientValidators.updateClientSchema.validate(data, {
        abortEarly: false,
      });
      
      if (joiError) {
        result.isValid = false;
        joiError.details.forEach(detail => {
          result.errors.push({
            field: detail.path.join('.'),
            message: detail.message,
            code: 'VALIDATION_ERROR',
          });
        });
        return result;
      }

      // Step 2: Validate email if provided
      if (data.email) {
        try {
          const emailResult = await emailValidationService.validateEmail(data.email);
          
          if (!emailResult.isValid) {
            result.isValid = false;
            result.errors.push({
              field: 'email',
              message: emailResult.reason || 'Email address is not valid',
              code: 'EMAIL_INVALID',
            });
          } else {
            // Add warnings
            if (emailResult.status === 'risky') {
              result.warnings.push({
                field: 'email',
                message: 'Email address may be risky',
                code: 'EMAIL_RISKY',
              });
            }

            if (emailResult.isPossibleTypo && emailResult.suggestion) {
              result.warnings.push({
                field: 'email',
                message: `Possible typo. Did you mean: ${emailResult.suggestion}?`,
                code: 'EMAIL_TYPO_SUGGESTION',
              });
            }
          }
        } catch (emailError) {
          logger.warn('Email validation failed during client update:', emailError);
          result.warnings.push({
            field: 'email',
            message: 'Email validation service temporarily unavailable',
            code: 'EMAIL_SERVICE_UNAVAILABLE',
            isRecoverable: true,
          });
        }
      }

      // Step 3: Validate phone if provided
      if (data.phoneNumber) {
        try {
          const phoneResult = await phoneValidationService.validatePhone(data.phoneNumber, {
            includeCarrierInfo: true,
            includeFraudCheck: true,
            defaultCountry: 'US',
          });

          if (!phoneResult.isValid) {
            result.isValid = false;
            result.errors.push({
              field: 'phoneNumber',
              message: phoneResult.errors?.[0] || 'Phone number is not valid',
              code: 'PHONE_INVALID',
            });
          } else {
            // Store formatted phone number
            if (phoneResult.formattedNumber) {
              result.data = {
                ...result.data,
                phoneNumber: phoneResult.formattedNumber,
              };
            }

            // Add warnings
            if (phoneResult.fraudScore && phoneResult.fraudScore > 50) {
              result.warnings.push({
                field: 'phoneNumber',
                message: 'Phone number has elevated fraud risk',
                code: 'PHONE_FRAUD_RISK',
              });
            }

            if (phoneResult.isSpam) {
              result.warnings.push({
                field: 'phoneNumber',
                message: 'Phone number flagged as spam',
                code: 'PHONE_SPAM',
              });
            }
          }
        } catch (phoneError) {
          logger.warn('Phone validation failed during client update:', phoneError);
          result.warnings.push({
            field: 'phoneNumber',
            message: 'Phone validation service temporarily unavailable',
            code: 'PHONE_SERVICE_UNAVAILABLE',
            isRecoverable: true,
          });
        }
      }

      // Additional business rule validations for updates
      this.validateClientBusinessRules(data, result);

      return result;

    } catch (error) {
      logger.error('Enhanced client update validation failed:', error);
      result.isValid = false;
      result.errors.push({
        field: 'general',
        message: 'Validation service error',
        code: 'VALIDATION_SERVICE_ERROR',
        isRecoverable: true,
      });
      return result;
    }
  }

  /**
   * Additional business rule validations specific to real estate clients
   */
  private validateClientBusinessRules(data: any, result: EnhancedValidationResult): void {
    // Budget validation
    if (data.budgetMin && data.budgetMax && data.budgetMin > data.budgetMax) {
      result.isValid = false;
      result.errors.push({
        field: 'budget',
        message: 'Minimum budget cannot be greater than maximum budget',
        code: 'BUDGET_INVALID_RANGE',
      });
    }

    // Unrealistic budget warnings
    if (data.budgetMax && data.budgetMax < 50000) {
      result.warnings.push({
        field: 'budgetMax',
        message: 'Budget seems low for real estate market',
        code: 'BUDGET_LOW_WARNING',
      });
    }

    if (data.budgetMax && data.budgetMax > 10000000) {
      result.warnings.push({
        field: 'budgetMax',
        message: 'High-value client - consider additional verification',
        code: 'BUDGET_HIGH_VALUE',
      });
    }

    // Credit score validation
    if (data.creditScore && (data.creditScore < 300 || data.creditScore > 850)) {
      result.isValid = false;
      result.errors.push({
        field: 'creditScore',
        message: 'Credit score must be between 300 and 850',
        code: 'CREDIT_SCORE_INVALID',
      });
    }

    if (data.creditScore && data.creditScore < 600) {
      result.warnings.push({
        field: 'creditScore',
        message: 'Client has below-average credit score',
        code: 'CREDIT_SCORE_LOW',
      });
    }

    // Age validation based on birth date
    if (data.birthDate) {
      const age = this.calculateAge(data.birthDate);
      if (age < 18) {
        result.warnings.push({
          field: 'birthDate',
          message: 'Client is under 18 years old',
          code: 'CLIENT_MINOR',
        });
      }
      if (age > 100) {
        result.warnings.push({
          field: 'birthDate',
          message: 'Please verify client age',
          code: 'CLIENT_AGE_VERIFICATION',
        });
      }
    }

    // Location and property type consistency
    if (data.desiredPropertyType === 'Commercial' && data.clientType !== 'Current Buyer') {
      result.warnings.push({
        field: 'desiredPropertyType',
        message: 'Commercial property type with non-buyer client type',
        code: 'PROPERTY_TYPE_INCONSISTENCY',
      });
    }

    // Notes structure validation
    if (data.notes && Array.isArray(data.notes)) {
      data.notes.forEach((note: any, index: number) => {
        if (!note.date || !note.content || !note.author) {
          result.isValid = false;
          result.errors.push({
            field: `notes[${index}]`,
            message: 'Each note must have date, content, and author fields',
            code: 'NOTE_INCOMPLETE',
          });
        }
      });
    }
  }

  /**
   * Calculate age from birth date
   */
  private calculateAge(birthDate: string | Date): number {
    const birth = new Date(birthDate);
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();
    
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    
    return age;
  }

  /**
   * Validate all other client schemas with original validators
   */
  validateSuggestedHome(data: any) {
    return clientValidators.suggestedHomeSchema.validate(data);
  }

  validateFinalPickedHome(data: any) {
    return clientValidators.finalPickedHomeSchema.validate(data);
  }

  /**
   * Quick email format validation for duplicate checks
   */
  validateEmailFormat(email: string): EnhancedValidationResult {
    const result: EnhancedValidationResult = {
      isValid: true,
      errors: [],
      warnings: [],
      data: { email },
    };

    const { error: joiError } = Joi.string().email().required().validate(email);
    if (joiError) {
      result.isValid = false;
      result.errors.push({
        field: 'email',
        message: joiError.message,
        code: 'EMAIL_FORMAT_INVALID',
      });
    }

    return result;
  }

  /**
   * Batch validation for multiple clients
   */
  async validateMultipleClients(clients: any[]): Promise<EnhancedValidationResult[]> {
    const results = await Promise.all(
      clients.map(client => this.validateCreateClient(client))
    );
    return results;
  }
}

// Export singleton instance
export const enhancedClientValidators = new EnhancedClientValidators();
export default enhancedClientValidators;