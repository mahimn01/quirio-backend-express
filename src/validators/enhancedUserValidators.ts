import Joi from 'joi';
import userValidators from './userValidators';
import { emailValidationService, phoneValidationService } from '../services/validation';
import logger from '../lib/logger';

export interface ValidationError {
  field: string;
  message: string;
  code: string;
  isRecoverable?: boolean;
}

export interface EnhancedValidationResult {
  isValid: boolean;
  errors: ValidationError[];
  warnings: ValidationError[];
  data?: any;
}

class EnhancedUserValidators {
  /**
   * Enhanced registration validation with real-time email and phone validation
   */
  async validateRegistration(data: any): Promise<EnhancedValidationResult> {
    const result: EnhancedValidationResult = {
      isValid: true,
      errors: [],
      warnings: [],
      data: data,
    };

    try {
      // Step 1: Basic Joi validation first
      const { error: joiError } = userValidators.registerSchema.validate(data);
      if (joiError) {
        result.isValid = false;
        result.errors.push({
          field: joiError.details[0].path.join('.'),
          message: joiError.details[0].message,
          code: 'VALIDATION_ERROR',
        });
        return result;
      }

      // Step 2: Enhanced email validation with fallback
      if (data.email) {
        try {
          const emailResult = await emailValidationService.validateEmail(data.email);
          
          // ENHANCED FALLBACK: Only block clearly undeliverable emails
          // Allow unknown, risky, and service-unavailable emails to pass through
          if (!emailResult.isValid && emailResult.status === 'undeliverable') {
            result.isValid = false;
            result.errors.push({
              field: 'email',
              message: emailResult.reason || 'Email address is not deliverable',
              code: 'EMAIL_UNDELIVERABLE',
              isRecoverable: false,
            });
          } else {
            // For unknown/risky emails or service failures, add warnings but allow registration
            if (!emailResult.isValid && emailResult.status !== 'deliverable') {
              result.warnings.push({
                field: 'email',
                message: `Email validation warning: ${emailResult.reason || 'Email status uncertain'}`,
                code: 'EMAIL_VALIDATION_WARNING',
              });
            }
            // Add warnings for risky emails
            if (emailResult.status === 'risky') {
              result.warnings.push({
                field: 'email',
                message: 'Email address may be risky - please verify',
                code: 'EMAIL_RISKY',
              });
            }

            if (emailResult.isDisposable) {
              result.warnings.push({
                field: 'email',
                message: 'Disposable email address detected',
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

            // Suggest corrections for typos
            if (emailResult.isPossibleTypo && emailResult.suggestion) {
              result.warnings.push({
                field: 'email',
                message: `Did you mean: ${emailResult.suggestion}?`,
                code: 'EMAIL_TYPO_SUGGESTION',
              });
            }
          }
        } catch (emailError) {
          logger.warn('Email validation failed during registration:', emailError);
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

          // ENHANCED FALLBACK: Only block phones with invalid format
          // Allow disconnected/risky phones to pass through with warnings
          if (!phoneResult.isFormatValid) {
            result.isValid = false;
            const errorMessage = phoneResult.errors?.length 
              ? phoneResult.errors[0] 
              : 'Phone number format is invalid';
            
            result.errors.push({
              field: 'phoneNumber',
              message: errorMessage,
              code: 'PHONE_FORMAT_INVALID',
              isRecoverable: false,
            });
          } else {
            // Add warnings for issues but don't block registration
            if (!phoneResult.isValid) {
              result.warnings.push({
                field: 'phoneNumber',
                message: 'Phone number validation uncertain - please verify',
                code: 'PHONE_VALIDATION_WARNING',
              });
            }
            // Add warnings for suspicious phones
            if (phoneResult.fraudScore && phoneResult.fraudScore > 50) {
              result.warnings.push({
                field: 'phoneNumber',
                message: `Phone number has elevated fraud risk (score: ${phoneResult.fraudScore})`,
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

            // Store formatted phone number
            if (phoneResult.formattedNumber) {
              result.data = {
                ...result.data,
                phoneNumber: phoneResult.formattedNumber,
              };
            }
          }
        } catch (phoneError) {
          logger.warn('Phone validation failed during registration:', phoneError);
          result.warnings.push({
            field: 'phoneNumber',
            message: 'Phone validation service temporarily unavailable',
            code: 'PHONE_SERVICE_UNAVAILABLE',
            isRecoverable: true,
          });
        }
      }

      return result;

    } catch (error) {
      logger.error('Enhanced registration validation failed:', error);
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
   * Enhanced profile update validation
   */
  async validateProfileUpdate(data: any): Promise<EnhancedValidationResult> {
    const result: EnhancedValidationResult = {
      isValid: true,
      errors: [],
      warnings: [],
      data: data,
    };

    try {
      // Step 1: Basic Joi validation
      const { error: joiError } = userValidators.updateProfileSchema.validate(data);
      if (joiError) {
        result.isValid = false;
        result.errors.push({
          field: joiError.details[0].path.join('.'),
          message: joiError.details[0].message,
          code: 'VALIDATION_ERROR',
        });
        return result;
      }

      // Step 2: Validate phone if provided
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
          }
        } catch (phoneError) {
          logger.warn('Phone validation failed during profile update:', phoneError);
          result.warnings.push({
            field: 'phoneNumber',
            message: 'Phone validation service temporarily unavailable',
            code: 'PHONE_SERVICE_UNAVAILABLE',
            isRecoverable: true,
          });
        }
      }

      return result;

    } catch (error) {
      logger.error('Enhanced profile update validation failed:', error);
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
   * Basic email validation (for login, password reset, etc.)
   */
  async validateEmail(email: string): Promise<EnhancedValidationResult> {
    const result: EnhancedValidationResult = {
      isValid: true,
      errors: [],
      warnings: [],
      data: { email },
    };

    try {
      // Basic format validation first
      const { error: joiError } = Joi.string().email().required().validate(email);
      if (joiError) {
        result.isValid = false;
        result.errors.push({
          field: 'email',
          message: joiError.message,
          code: 'EMAIL_FORMAT_INVALID',
        });
        return result;
      }

      // Enhanced validation
      const emailResult = await emailValidationService.validateEmail(email);
      
      if (!emailResult.isValid && emailResult.status !== 'unknown') {
        result.isValid = false;
        result.errors.push({
          field: 'email',
          message: emailResult.reason || 'Email address is not valid',
          code: 'EMAIL_INVALID',
        });
      } else if (emailResult.isPossibleTypo && emailResult.suggestion) {
        result.warnings.push({
          field: 'email',
          message: `Did you mean: ${emailResult.suggestion}?`,
          code: 'EMAIL_TYPO_SUGGESTION',
        });
      }

      return result;

    } catch (error) {
      logger.warn('Email validation failed:', error);
      // Don't fail validation if service is unavailable
      return result;
    }
  }

  /**
   * Fast validation for login scenarios (format only)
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
   * Validate all other user schemas with original validators
   */
  validateInitiateLogin(data: any) {
    return userValidators.initiateLoginSchema.validate(data);
  }

  validatePasswordLogin(data: any) {
    return userValidators.passwordLoginSchema.validate(data);
  }

  validateTwoFALogin(data: any) {
    return userValidators.twoFALoginSchema.validate(data);
  }

  validateChangePassword(data: any) {
    return userValidators.changePasswordSchema.validate(data);
  }

  validateRefreshToken(data: any) {
    return userValidators.refreshTokenSchema.validate(data);
  }

  validateRequestPasswordReset(data: any) {
    return userValidators.requestPasswordResetSchema.validate(data);
  }

  validateResetPassword(data: any) {
    return userValidators.resetPasswordSchema.validate(data);
  }

  validateVerifyRecoveryCode(data: any) {
    return userValidators.verifyRecoveryCodeSchema.validate(data);
  }

  validateEnable2FA(data: any) {
    return userValidators.enable2FASchema.validate(data);
  }

  validateVerify2FAToken(data: any) {
    return userValidators.verify2FATokenSchema.validate(data);
  }
}

// Export singleton instance
export const enhancedUserValidators = new EnhancedUserValidators();
export default enhancedUserValidators;