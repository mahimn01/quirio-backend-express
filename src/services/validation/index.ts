export { emailValidationService, EmailValidationResult, EmailValidationError } from './emailValidationService';
export { phoneValidationService, PhoneValidationResult, PhoneValidationError } from './phoneValidationService';

// Combined validation service for convenience
import emailValidationService from './emailValidationService';
import phoneValidationService from './phoneValidationService';

export interface CombinedValidationResult {
  email?: {
    isValid: boolean;
    result: import('./emailValidationService').EmailValidationResult;
  };
  phone?: {
    isValid: boolean;
    result: import('./phoneValidationService').PhoneValidationResult;
  };
}

export class ValidationService {
  static async validateEmailAndPhone(
    email: string,
    phoneNumber: string,
    options?: {
      includeCarrierInfo?: boolean;
      includeFraudCheck?: boolean;
      defaultCountry?: string;
    }
  ): Promise<CombinedValidationResult> {
    const [emailResult, phoneResult] = await Promise.all([
      emailValidationService.validateEmail(email),
      phoneValidationService.validatePhone(phoneNumber, options),
    ]);

    return {
      email: {
        isValid: emailResult.isValid,
        result: emailResult,
      },
      phone: {
        isValid: phoneResult.isValid,
        result: phoneResult,
      },
    };
  }

  static async getServiceStatus() {
    const emailStatus = emailValidationService.getServiceStatus();
    const phoneStatus = phoneValidationService.getServiceStatus();

    return {
      email: emailStatus,
      phone: phoneStatus,
      overall: emailStatus.isAvailable && phoneStatus.ipqs.isAvailable,
    };
  }

  static async testConnections() {
    const [emailTest, phoneTest] = await Promise.all([
      emailValidationService.testConnection(),
      phoneValidationService.testConnection(),
    ]);

    return {
      email: emailTest,
      phone: phoneTest,
    };
  }
}

// Export a simplified interface that doesn't expose private methods
export const validationServices = {
  email: {
    validateEmail: emailValidationService.validateEmail.bind(emailValidationService),
    validateEmails: emailValidationService.validateEmails.bind(emailValidationService),
    getServiceStatus: emailValidationService.getServiceStatus.bind(emailValidationService),
    testConnection: emailValidationService.testConnection.bind(emailValidationService),
  },
  phone: {
    validatePhone: phoneValidationService.validatePhone.bind(phoneValidationService),
    validatePhones: phoneValidationService.validatePhones.bind(phoneValidationService),
    formatPhoneNumber: phoneValidationService.formatPhoneNumber.bind(phoneValidationService),
    isUSPhoneNumber: phoneValidationService.isUSPhoneNumber.bind(phoneValidationService),
    getServiceStatus: phoneValidationService.getServiceStatus.bind(phoneValidationService),
    testConnection: phoneValidationService.testConnection.bind(phoneValidationService),
  },
  combined: ValidationService,
};