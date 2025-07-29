import { Request, Response } from 'express';
import { EmailTemplates } from '../templates/emailTemplates';
import environment from '../config/environment';

interface EmailTestRequest extends Request {
    query: {
        type?: 'welcome' | 'password-reset' | 'verify-email' | '2fa-setup';
        fullName?: string;
        email?: string;
    };
}

export const emailTestController = {
    // Preview email templates without sending
    async previewEmail(req: EmailTestRequest, res: Response): Promise<void> {
        try {
            const { type = 'welcome', fullName = 'Test User', email = 'test@example.com' } = req.query;
            
            let html = '';
            
            switch (type) {
                case 'welcome':
                    html = EmailTemplates.welcomeEmail({
                        fullName,
                        email
                    });
                    break;
                    
                case 'password-reset':
                    html = EmailTemplates.passwordResetEmail({
                        fullName,
                        email,
                        resetLink: `${environment.APP_URL}/reset-password/test-token-123`
                    });
                    break;
                    
                case 'verify-email':
                    html = EmailTemplates.emailVerificationEmail({
                        fullName,
                        email,
                        verificationLink: `${environment.APP_URL}/api/users/verify-email/test-token-123`
                    });
                    break;
                    
                case '2fa-setup':
                    html = EmailTemplates.twoFASetupEmail({
                        fullName,
                        email,
                        twoFASecret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
                        qrCodeUrl: 'https://via.placeholder.com/200x200/4A90E2/ffffff?text=QR+Code'
                    });
                    break;
                    
                default:
                    res.status(400).json({ error: 'Invalid email type. Use: welcome, password-reset, verify-email, or 2fa-setup' });
                    return;
            }
            
            res.setHeader('Content-Type', 'text/html');
            res.send(html);
            
        } catch (error) {
            console.error('Error previewing email:', error);
            res.status(500).json({ error: 'Failed to preview email' });
        }
    },

    // Get list of available email templates
    async listTemplates(req: Request, res: Response): Promise<void> {
        try {
            const templates = [
                {
                    type: 'welcome',
                    name: 'Welcome Email',
                    description: 'Sent when a new user registers',
                    previewUrl: '/api/test-emails/preview?type=welcome'
                },
                {
                    type: 'password-reset',
                    name: 'Password Reset Email',
                    description: 'Sent when user requests password reset',
                    previewUrl: '/api/test-emails/preview?type=password-reset'
                },
                {
                    type: 'verify-email',
                    name: 'Email Verification',
                    description: 'Sent to verify user email address',
                    previewUrl: '/api/test-emails/preview?type=verify-email'
                },
                {
                    type: '2fa-setup',
                    name: '2FA Setup Email',
                    description: 'Sent when user enables two-factor authentication',
                    previewUrl: '/api/test-emails/preview?type=2fa-setup'
                }
            ];
            
            res.json({
                message: 'Available email templates',
                templates,
                usage: {
                    preview: 'GET /api/test-emails/preview?type={type}&fullName={name}&email={email}',
                    parameters: {
                        type: 'welcome | password-reset | verify-email | 2fa-setup',
                        fullName: 'Optional: Name to display in email (default: Test User)',
                        email: 'Optional: Email to display in email (default: test@example.com)'
                    }
                }
            });
            
        } catch (error) {
            console.error('Error listing templates:', error);
            res.status(500).json({ error: 'Failed to list templates' });
        }
    }
};

export default emailTestController;