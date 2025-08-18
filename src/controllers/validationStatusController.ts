import { Request, Response } from 'express';
import { ValidationService } from '../services/validation';
import logger from '../lib/logger';

interface ValidationStatusResponse {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  services: {
    email: {
      provider: 'verifalia';
      status: 'available' | 'unavailable';
      error?: string;
      connectionTest?: boolean;
    };
    phone: {
      providers: {
        libphonenumber: {
          status: 'available' | 'unavailable';
          connectionTest?: boolean;
        };
        ipqs: {
          status: 'available' | 'unavailable';
          error?: string;
          connectionTest?: boolean;
        };
      };
    };
  };
  overall: {
    emailValidation: boolean;
    phoneValidation: boolean;
    enhancedPhoneValidation: boolean;
  };
}

class ValidationStatusController {
  /**
   * Get comprehensive status of all validation services
   */
  async getValidationStatus(req: Request, res: Response): Promise<void> {
    try {
      logger.info('Checking validation services status');

      // Get service availability status
      const serviceStatus = await ValidationService.getServiceStatus();

      // Test connections (optional - controlled by query parameter)
      const runConnectivityTests = req.query.test === 'true';
      let connectionTests: any = {};

      if (runConnectivityTests) {
        logger.info('Running connectivity tests for validation services');
        try {
          connectionTests = await ValidationService.testConnections();
        } catch (testError) {
          logger.error('Connection tests failed:', testError);
          connectionTests = {
            email: false,
            phone: {
              libphonenumber: false,
              ipqs: false,
            },
          };
        }
      }

      // Determine overall status
      const emailAvailable = serviceStatus.email.isAvailable;
      const phoneBasicAvailable = serviceStatus.phone.libphonenumber.isAvailable;
      const phoneEnhancedAvailable = serviceStatus.phone.ipqs.isAvailable;

      let overallStatus: 'healthy' | 'degraded' | 'unhealthy';
      if (emailAvailable && phoneBasicAvailable && phoneEnhancedAvailable) {
        overallStatus = 'healthy';
      } else if (phoneBasicAvailable) {
        // Basic phone validation works, this is degraded but functional
        overallStatus = 'degraded';
      } else {
        overallStatus = 'unhealthy';
      }

      const response: ValidationStatusResponse = {
        status: overallStatus,
        timestamp: new Date().toISOString(),
        services: {
          email: {
            provider: 'verifalia',
            status: emailAvailable ? 'available' : 'unavailable',
            error: serviceStatus.email.error,
            connectionTest: runConnectivityTests ? connectionTests.email : undefined,
          },
          phone: {
            providers: {
              libphonenumber: {
                status: phoneBasicAvailable ? 'available' : 'unavailable',
                connectionTest: runConnectivityTests ? connectionTests.phone?.libphonenumber : undefined,
              },
              ipqs: {
                status: phoneEnhancedAvailable ? 'available' : 'unavailable',
                error: serviceStatus.phone.ipqs.error,
                connectionTest: runConnectivityTests ? connectionTests.phone?.ipqs : undefined,
              },
            },
          },
        },
        overall: {
          emailValidation: emailAvailable,
          phoneValidation: phoneBasicAvailable,
          enhancedPhoneValidation: phoneEnhancedAvailable,
        },
      };

      // Set appropriate HTTP status code
      const httpStatus = overallStatus === 'healthy' ? 200 : 
                        overallStatus === 'degraded' ? 202 : 503;

      res.status(httpStatus).json(response);
      logger.info(`Validation status check completed: ${overallStatus}`);

    } catch (error) {
      logger.error('Error checking validation services status:', error);
      res.status(500).json({
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        error: 'Failed to check validation services status',
        details: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }

  /**
   * Test email validation with a sample email
   */
  async testEmailValidation(req: Request, res: Response): Promise<void> {
    try {
      const { email } = req.body;

      if (!email) {
        res.status(400).json({
          error: 'Email address is required',
          usage: 'POST /validation/test/email with body: { "email": "test@example.com" }',
        });
        return;
      }

      logger.info(`Testing email validation for: ${email}`);

      // Import the service here to avoid circular dependencies
      const { emailValidationService } = await import('../services/validation');
      const result = await emailValidationService.validateEmail(email);

      res.json({
        timestamp: new Date().toISOString(),
        input: { email },
        result,
        interpretation: {
          isValid: result.isValid,
          canReceiveEmail: result.status === 'deliverable',
          riskLevel: result.status === 'risky' ? 'high' : 
                    result.isDisposable ? 'medium' : 'low',
          recommendations: this.getEmailRecommendations(result),
        },
      });

    } catch (error) {
      logger.error('Email validation test failed:', error);
      res.status(500).json({
        error: 'Email validation test failed',
        details: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * Test phone validation with a sample phone number
   */
  async testPhoneValidation(req: Request, res: Response): Promise<void> {
    try {
      const { phoneNumber } = req.body;

      if (!phoneNumber) {
        res.status(400).json({
          error: 'Phone number is required',
          usage: 'POST /validation/test/phone with body: { "phoneNumber": "+1-555-123-4567" }',
        });
        return;
      }

      logger.info(`Testing phone validation for: ${phoneNumber}`);

      // Import the service here to avoid circular dependencies
      const { phoneValidationService } = await import('../services/validation');
      const result = await phoneValidationService.validatePhone(phoneNumber, {
        includeCarrierInfo: true,
        includeFraudCheck: true,
        defaultCountry: 'US',
      });

      res.json({
        timestamp: new Date().toISOString(),
        input: { phoneNumber },
        result,
        interpretation: {
          isValid: result.isValid,
          canReceiveSMS: result.isSMSEnabled,
          isActive: result.isActive,
          riskLevel: this.getPhoneRiskLevel(result),
          recommendations: this.getPhoneRecommendations(result),
        },
      });

    } catch (error) {
      logger.error('Phone validation test failed:', error);
      res.status(500).json({
        error: 'Phone validation test failed',
        details: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * Test both email and phone validation together
   */
  async testBothValidation(req: Request, res: Response): Promise<void> {
    try {
      const { email, phoneNumber } = req.body;

      if (!email || !phoneNumber) {
        res.status(400).json({
          error: 'Both email and phone number are required',
          usage: 'POST /validation/test/both with body: { "email": "test@example.com", "phoneNumber": "+1-555-123-4567" }',
        });
        return;
      }

      logger.info(`Testing combined validation for email: ${email}, phone: ${phoneNumber}`);

      const result = await ValidationService.validateEmailAndPhone(email, phoneNumber, {
        includeCarrierInfo: true,
        includeFraudCheck: true,
        defaultCountry: 'US',
      });

      res.json({
        timestamp: new Date().toISOString(),
        input: { email, phoneNumber },
        result,
        interpretation: {
          email: {
            isValid: result.email?.isValid,
            canReceiveEmail: result.email?.result.status === 'deliverable',
            riskLevel: this.getEmailRiskLevel(result.email?.result),
          },
          phone: {
            isValid: result.phone?.isValid,
            canReceiveSMS: result.phone?.result.isSMSEnabled,
            isActive: result.phone?.result.isActive,
            riskLevel: this.getPhoneRiskLevel(result.phone?.result),
          },
          overall: {
            bothValid: result.email?.isValid && result.phone?.isValid,
            recommendation: this.getCombinedRecommendation(result),
          },
        },
      });

    } catch (error) {
      logger.error('Combined validation test failed:', error);
      res.status(500).json({
        error: 'Combined validation test failed',
        details: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * Get email-specific recommendations
   */
  private getEmailRecommendations(result: any): string[] {
    const recommendations: string[] = [];

    if (!result.isValid) {
      recommendations.push('Email address is invalid - please verify and correct');
    } else if (result.status === 'risky') {
      recommendations.push('Email appears risky - consider additional verification');
    } else if (result.status === 'unknown') {
      recommendations.push('Email status unknown - validation service may be unavailable');
    }

    if (result.isDisposable) {
      recommendations.push('Disposable email detected - consider requiring permanent email');
    }

    if (result.isPossibleTypo && result.suggestion) {
      recommendations.push(`Possible typo detected - suggest: ${result.suggestion}`);
    }

    if (result.isRole) {
      recommendations.push('Role-based email (e.g., info@, admin@) - consider requiring personal email');
    }

    if (recommendations.length === 0) {
      recommendations.push('Email appears valid and deliverable');
    }

    return recommendations;
  }

  /**
   * Get phone-specific recommendations
   */
  private getPhoneRecommendations(result: any): string[] {
    const recommendations: string[] = [];

    if (!result.isValid) {
      recommendations.push('Phone number is invalid - please verify format and country code');
    } else if (result.isDisconnected) {
      recommendations.push('Phone number appears disconnected - verify with user');
    } else if (result.fraudScore && result.fraudScore > 75) {
      recommendations.push('High fraud risk detected - require additional verification');
    } else if (result.fraudScore && result.fraudScore > 50) {
      recommendations.push('Elevated fraud risk - monitor user activity');
    }

    if (result.isSpam) {
      recommendations.push('Phone number flagged as spam - consider blocking');
    }

    if (result.lineType === 'voip') {
      recommendations.push('VOIP number detected - may not receive SMS');
    }

    if (result.lineType === 'landline' && !result.isSMSEnabled) {
      recommendations.push('Landline number - cannot receive SMS messages');
    }

    if (recommendations.length === 0) {
      recommendations.push('Phone number appears valid and active');
    }

    return recommendations;
  }

  /**
   * Get email risk level
   */
  private getEmailRiskLevel(result: any): 'low' | 'medium' | 'high' {
    if (!result) return 'high';
    if (!result.isValid) return 'high';
    if (result.status === 'risky') return 'high';
    if (result.isDisposable) return 'medium';
    if (result.isRole) return 'medium';
    return 'low';
  }

  /**
   * Get phone risk level
   */
  private getPhoneRiskLevel(result: any): 'low' | 'medium' | 'high' {
    if (!result) return 'high';
    if (!result.isValid) return 'high';
    if (result.fraudScore && result.fraudScore > 75) return 'high';
    if (result.isSpam || result.recentAbuse) return 'high';
    if (result.fraudScore && result.fraudScore > 50) return 'medium';
    if (result.isDisconnected) return 'medium';
    if (result.lineType === 'voip') return 'medium';
    return 'low';
  }

  /**
   * Get combined recommendation
   */
  private getCombinedRecommendation(result: any): string {
    const emailValid = result.email?.isValid;
    const phoneValid = result.phone?.isValid;

    if (emailValid && phoneValid) {
      return 'Both email and phone appear valid - proceed with registration';
    } else if (emailValid && !phoneValid) {
      return 'Email valid but phone invalid - request phone correction';
    } else if (!emailValid && phoneValid) {
      return 'Phone valid but email invalid - request email correction';
    } else {
      return 'Both email and phone invalid - request correction of both';
    }
  }
}

export const validationStatusController = new ValidationStatusController();
export default validationStatusController;