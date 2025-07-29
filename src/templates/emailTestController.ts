import { Request, Response } from 'express';
import { MJMLEmailTemplates } from './mjmlEmailTemplates';

interface TestEmailRequest extends Request {
    body: {
        email: string;
        fullName: string;
        templateType: 'welcome' | 'passwordReset' | 'emailVerification' | 'twoFA';
        resetLink?: string;
        verificationLink?: string;
        twoFASecret?: string;
        qrCodeUrl?: string;
    };
}

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class EmailTestController {
    static async testTemplate(req: TestEmailRequest, res: Response): Promise<void> {
        try {
            const { email, fullName, templateType, resetLink, verificationLink, twoFASecret, qrCodeUrl } = req.body;

            let html: string;

            switch (templateType) {
                case 'welcome':
                    html = MJMLEmailTemplates.welcomeEmail({ fullName, email });
                    break;
                case 'passwordReset':
                    if (!resetLink) {
                        res.status(400).json({ error: 'resetLink is required for passwordReset template' });
                        return;
                    }
                    html = MJMLEmailTemplates.passwordResetEmail({ fullName, email, resetLink });
                    break;
                case 'emailVerification':
                    if (!verificationLink) {
                        res.status(400).json({ error: 'verificationLink is required for emailVerification template' });
                        return;
                    }
                    html = MJMLEmailTemplates.emailVerificationEmail({ fullName, email, verificationLink });
                    break;
                case 'twoFA':
                    if (!twoFASecret || !qrCodeUrl) {
                        res.status(400).json({ error: 'twoFASecret and qrCodeUrl are required for twoFA template' });
                        return;
                    }
                    html = MJMLEmailTemplates.twoFASetupEmail({ fullName, email, twoFASecret, qrCodeUrl });
                    break;
                default:
                    res.status(400).json({ error: 'Invalid template type' });
                    return;
            }

            res.status(200).json({
                success: true,
                message: 'MJML template rendered successfully',
                html
            });
        } catch (error) {
            console.error('Error testing MJML template:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to render MJML template',
                error: error instanceof Error ? error.message : 'Unknown error'
            });
        }
    }
}