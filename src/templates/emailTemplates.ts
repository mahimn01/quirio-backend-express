import environment from '../config/environment';

export interface EmailTemplateData {
    fullName: string;
    email?: string;
    [key: string]: any;
}

// Gmail-safe font stack (no external fonts)
const customFontImports = `
    /* Gmail strips @font-face, so we use system fonts */
`;

// Gmail-compatible font stack
const fontFamily = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;

const baseStyles = {
    container: `
        max-width: 600px;
        margin: 0 auto;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
        line-height: 1.6;
        color: #333333;
    `,
    header: `
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        padding: 40px 30px;
        text-align: center;
        border-radius: 8px 8px 0 0;
    `,
    headerTitle: `
        color: #ffffff;
        font-size: 28px;
        font-weight: 700;
        margin: 0;
        text-shadow: 0 2px 4px rgba(0,0,0,0.1);
    `,
    content: `
        background: #ffffff;
        padding: 40px 30px;
        border-left: 1px solid #e5e7eb;
        border-right: 1px solid #e5e7eb;
    `,
    greeting: `
        font-size: 18px;
        color: #374151;
        margin-bottom: 20px;
        font-weight: 500;
    `,
    text: `
        font-size: 16px;
        color: #6b7280;
        margin-bottom: 20px;
        line-height: 1.7;
    `,
    button: `
        display: inline-block;
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        color: #ffffff;
        padding: 16px 32px;
        text-decoration: none;
        border-radius: 8px;
        font-weight: 600;
        font-size: 16px;
        margin: 20px 0;
        box-shadow: 0 4px 14px 0 rgba(102, 126, 234, 0.39);
        transition: all 0.3s ease;
    `,
    secondaryButton: `
        display: inline-block;
        background: #f9fafb;
        color: #374151;
        padding: 12px 24px;
        text-decoration: none;
        border-radius: 6px;
        font-weight: 500;
        font-size: 14px;
        border: 1px solid #d1d5db;
        margin: 10px 0;
    `,
    footer: `
        background: #f9fafb;
        padding: 30px;
        text-align: center;
        border-radius: 0 0 8px 8px;
        border: 1px solid #e5e7eb;
        border-top: none;
    `,
    footerText: `
        font-size: 14px;
        color: #9ca3af;
        margin: 0;
    `,
    divider: `
        height: 1px;
        background: linear-gradient(90deg, transparent, #e5e7eb, transparent);
        margin: 30px 0;
        border: none;
    `,
    highlight: `
        background: linear-gradient(135deg, #fef3c7 0%, #fde68a 100%);
        padding: 20px;
        border-radius: 8px;
        border-left: 4px solid #f59e0b;
        margin: 20px 0;
    `,
    codeBlock: `
        background: #f3f4f6;
        border: 1px solid #e5e7eb;
        border-radius: 6px;
        padding: 16px;
        font-family: 'SF Mono', Monaco, Inconsolata, 'Roboto Mono', monospace;
        font-size: 16px;
        letter-spacing: 0.5px;
        text-align: center;
        margin: 20px 0;
        color: #374151;
        font-weight: 600;
    `
};

// Email-client compatible logo using base64 embedded PNG
const getQuirioLogo = () => `
    <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
        <tr>
            <td style="text-align: center; vertical-align: middle;">
                <img src="data:image/png;base64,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" alt="Quirio" width="60" height="60" style="display: block; margin: 0 auto; border: 0; max-width: 60px; height: auto;" />
            </td>
        </tr>
    </table>`;

// Simple, clean button for maximum email client compatibility
const getSimpleButton = (href: string, text: string) => `
    <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
        <tr>
            <td>
                <a href="${href}" style="display: inline-block; background-color: #2385C4; color: #ffffff; text-decoration: none; padding: 16px 32px; border-radius: 8px; font-family: ${fontFamily}; font-size: 16px; font-weight: 500; text-align: center; mso-border-radius-alt: 8px;">
                    ${text}
                </a>
            </td>
        </tr>
    </table>`;


// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class EmailTemplates {
    private static getBaseTemplate(content: string): string {
        return `
        <!DOCTYPE html>
        <html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <meta http-equiv="X-UA-Compatible" content="IE=edge">
            <meta name="x-apple-disable-message-reformatting">
            <meta name="format-detection" content="telephone=no">
            <title>Quirio</title>
            <!--[if mso]>
            <xml>
                <o:OfficeDocumentSettings>
                    <o:PixelsPerInch>96</o:PixelsPerInch>
                    <o:AllowPNG/>
                </o:OfficeDocumentSettings>
            </xml>
            <![endif]-->
            <!--[if !mso]><!-->
            <style>
                ${customFontImports}
                /* Hide from Outlook */
                @media screen and (max-width: 600px) {
                    .mobile-hidden { display: none !important; }
                }
            </style>
            <!--<![endif]-->
        </head>
        <body style="margin: 0; padding: 0; background-color: #f3f4f6; font-family: ${fontFamily}; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%;">
            <!-- Preheader text -->
            <div style="display: none; font-size: 1px; color: #fefefe; line-height: 1px; font-family: ${fontFamily}; max-height: 0; max-width: 0; opacity: 0; overflow: hidden;">
                Quirio - Your AI-Powered Real Estate Assistant
            </div>
            <table cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color: #f3f4f6; margin: 0; padding: 0;">
                <tr>
                    <td align="center" valign="top">
                        <div style="${baseStyles.container}">
                            ${content}
                        </div>
                    </td>
                </tr>
            </table>
        </body>
        </html>`;
    }

    static welcomeEmail(data: EmailTemplateData): string {
        const content = `
            <div style="background: #ffffff; padding: 40px 30px; text-align: center;">
                <!-- Quirio Logo -->
                <div style="margin: 0 auto 30px; text-align: center;">
                    <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
                        <tr>
                            <td style="text-align: center;">
                                ${getQuirioLogo()}
                            </td>
                        </tr>
                    </table>
                </div>
                
                <!-- Welcome Header -->
                <h1 style="color: #2385C4; font-size: 28px; font-weight: 400; margin: 0 0 35px 0; font-family: ${fontFamily};">Welcome!</h1>
                
                <!-- Greeting -->
                <h2 style="color: #333333; font-size: 20px; font-weight: 300; margin: 0 0 35px 0; font-family: ${fontFamily};">Hi, ${data.fullName}</h2>
                
                <!-- Welcome Message -->
                <div style="background: #ffffff; border-left: 4px solid #2385C4; padding: 18px; margin: 0 0 35px 0; text-align: left;">
                    <p style="color: #555555; font-size: 14px; line-height: 1.6; margin: 0; font-family: ${fontFamily};">
                        Welcome to Quirio and congratulations on taking the first step toward revolutionizing your real estate practice with Liora, your new AI-powered assistant.
                    </p>
                </div>
                
                <!-- What Liora Can Do Section -->
                <div style="margin-bottom: 35px;">
                    <h3 style="color: #333333; font-size: 18px; font-weight: 500; margin: 0 0 8px 0; font-family: ${fontFamily};">What Liora Can Do for You Today</h3>
                    <p style="color: #888888; font-size: 14px; margin: 0 0 20px 0; font-family: ${fontFamily};">Starting immediately, Liora will help you:</p>
                    
                    <div style="background: #ffffff; border-left: 4px solid #2385C4; padding: 18px; text-align: left;">
                        <ul style="margin: 0; padding-left: 18px; color: #555555; font-size: 14px; line-height: 1.7; font-family: ${fontFamily};">
                            <li style="margin-bottom: 10px;"><strong>Smart Property Search:</strong> Find properties using natural language queries for your clients' specific needs</li>
                            <li style="margin-bottom: 10px;"><strong>Client Communication:</strong> Draft and send professional emails tailored to each situation</li>
                            <li style="margin-bottom: 10px;"><strong>Financial Analysis:</strong> Provide comprehensive economic analysis for your clients' housing decisions</li>
                            <li style="margin-bottom: 0;"><strong>Property Valuation:</strong> Analyze market data to determine accurate property valuations</li>
                        </ul>
                    </div>
                </div>
                
                <!-- Getting Started Section -->
                <div style="margin-bottom: 35px;">
                    <h3 style="color: #333333; font-size: 18px; font-weight: 500; margin: 0 0 20px 0; font-family: ${fontFamily};">Getting Started</h3>
                    
                    <div style="background: #ffffff; border-left: 4px solid #2385C4; padding: 18px; text-align: left;">
                        <ul style="margin: 0; padding-left: 18px; color: #555555; font-size: 14px; line-height: 1.7; font-family: ${fontFamily};">
                            <li style="margin-bottom: 10px;">Log into your dashboard at <a href="https://quirio.io/dashboard/chat/new" style="color: #2385C4; text-decoration: none;">https://quirio.io/dashboard/chat/new</a></li>
                            <li style="margin-bottom: 10px;">Complete your profile setup (5 minutes)</li>
                            <li style="margin-bottom: 10px;">Try your first property search using natural language</li>
                            <li style="margin-bottom: 0;">Connect your email for seamless client communication</li>
                        </ul>
                    </div>
                </div>
                
                <!-- Need Help Section -->
                <div style="margin-bottom: 35px;">
                    <h3 style="color: #333333; font-size: 18px; font-weight: 500; margin: 0 0 20px 0; font-family: ${fontFamily};">Need Help?</h3>
                    
                    <div style="text-align: center;">
                        <span style="color: #555555; font-size: 14px; margin-right: 12px; font-family: ${fontFamily};">Send an Email:</span>
                        <a href="mailto:support@quirio.io" style="color: #2385C4; text-decoration: none; font-family: ${fontFamily}; font-size: 14px; margin-right: 12px;">support@quirio.io</a>
                        <span style="color: #555555; font-size: 14px; margin-right: 12px; font-family: ${fontFamily};">or</span>
                        <span style="color: #555555; font-size: 14px; margin-right: 5px; font-family: ${fontFamily};">Call Us:</span>
                        <span style="color: #555555; font-size: 14px; font-family: ${fontFamily};">Call Us: <a href="tel:+14374387554" style="color: #2385C4; text-decoration: none; font-family: ${fontFamily}; font-size: 14px;">+1 437-438-7554</a> or <a href="tel:+14374214123" style="color: #2385C4; text-decoration: none; font-family: ${fontFamily}; font-size: 14px;">+1 437-421-4123</a></span>
                    </div>
                </div>
                
                <!-- Footer -->
                <div style="border-top: 1px solid #e9ecef; padding-top: 25px; margin-top: 35px;">
                    <p style="color: #555555; font-size: 14px; margin: 0 0 8px 0; font-family: ${fontFamily};">The Quirio Team</p>
                    <p style="color: #888888; font-size: 12px; margin: 0 0 8px 0; font-family: ${fontFamily};">P.S. Your first 30 days include unlimited AI queries and priority support. Use this time to see just how much Liora can transform your practice.</p>
                    <p style="color: #888888; font-size: 11px; margin: 0 0 8px 0; font-style: italic; font-family: ${fontFamily};">Quirio - Redefining Real Estate Through AI Innovation</p>
                    ${data.email ? `<p style="color: #cccccc; font-size: 10px; margin: 8px 0 0 0; font-family: ${fontFamily}; text-align: center;">This email was sent to: ${data.email}</p>` : ''}
                </div>
            </div>`;
        
        return this.getBaseTemplate(content);
    }

    static passwordResetEmail(data: EmailTemplateData & { resetLink: string }): string {
        const content = `
            <div style="background: #ffffff; padding: 40px 30px; text-align: center;">
                <!-- Quirio Logo -->
                <div style="margin: 0 auto 30px; text-align: center;">
                    <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
                        <tr>
                            <td style="text-align: center;">
                                ${getQuirioLogo()}
                            </td>
                        </tr>
                    </table>
                </div>
                
                <!-- Password Reset Header -->
                <h1 style="color: #2385C4; font-size: 28px; font-weight: 400; margin: 0 0 35px 0; font-family: ${fontFamily};">Password Reset</h1>
                
                <!-- Greeting -->
                <h2 style="color: #333333; font-size: 20px; font-weight: 300; margin: 0 0 35px 0; font-family: ${fontFamily};">Hi, ${data.fullName}</h2>
                
                <!-- Message -->
                <p style="color: #555555; font-size: 14px; line-height: 1.6; margin: 0 0 35px 0; font-family: ${fontFamily}; max-width: 500px; margin-left: auto; margin-right: auto;">
                    Seems you have forgotten your password. For a password reset, click on the button below. If this wasn't you, ignore this request.
                </p>
                
                <!-- Reset Button -->
                <div style="margin: 40px 0; text-align: center;">
                    ${getSimpleButton(data.resetLink, 'Reset Password')}
                </div>
                
                <!-- Footer -->
                <div style="border-top: 1px solid #e9ecef; padding-top: 25px; margin-top: 50px;">
                    <p style="color: #888888; font-size: 11px; margin: 0 0 8px 0; font-style: italic; font-family: ${fontFamily};">Quirio - Redefining Real Estate Through AI Innovation</p>
                    ${data.email ? `<p style="color: #cccccc; font-size: 10px; margin: 8px 0 0 0; font-family: ${fontFamily}; text-align: center;">This email was sent to: ${data.email}</p>` : ''}
                </div>
            </div>`;
        
        return this.getBaseTemplate(content);
    }

    static emailVerificationEmail(data: EmailTemplateData & { verificationLink: string }): string {
        const content = `
            <div style="background: #ffffff; padding: 40px 30px; text-align: center;">
                <!-- Quirio Logo -->
                <div style="margin: 0 auto 30px; text-align: center;">
                    <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
                        <tr>
                            <td style="text-align: center;">
                                ${getQuirioLogo()}
                            </td>
                        </tr>
                    </table>
                </div>
                
                <!-- Verify Email Header -->
                <h1 style="color: #2385C4; font-size: 28px; font-weight: 400; margin: 0 0 35px 0; font-family: ${fontFamily};">Verify Email</h1>
                
                <!-- Greeting -->
                <h2 style="color: #333333; font-size: 20px; font-weight: 300; margin: 0 0 35px 0; font-family: ${fontFamily};">Hi, ${data.fullName}</h2>
                
                <!-- Message -->
                <p style="color: #555555; font-size: 14px; line-height: 1.6; margin: 0 0 35px 0; font-family: ${fontFamily}; max-width: 500px; margin-left: auto; margin-right: auto;">
                    Let's verify your email. Click on the verify button below to get going. Once you have received a notification that your email has been verified, make your way back to the Quirio site.
                </p>
                
                <!-- Verify Button -->
                <div style="margin: 40px 0; text-align: center;">
                    ${getSimpleButton(data.verificationLink, 'Verify Email')}
                </div>
                
                <!-- Footer -->
                <div style="border-top: 1px solid #e9ecef; padding-top: 25px; margin-top: 50px;">
                    <p style="color: #888888; font-size: 11px; margin: 0 0 8px 0; font-style: italic; font-family: ${fontFamily};">Quirio - Redefining Real Estate Through AI Innovation</p>
                    ${data.email ? `<p style="color: #cccccc; font-size: 10px; margin: 8px 0 0 0; font-family: ${fontFamily}; text-align: center;">This email was sent to: ${data.email}</p>` : ''}
                </div>
            </div>`;
        
        return this.getBaseTemplate(content);
    }

    static twoFASetupEmail(data: EmailTemplateData & { twoFASecret: string; qrCodeUrl: string }): string {
        const content = `
            <div style="background: #ffffff; padding: 40px 30px; text-align: center;">
                <!-- Quirio Logo -->
                <div style="margin: 0 auto 30px; text-align: center;">
                    <table cellpadding="0" cellspacing="0" border="0" style="margin: 0 auto;">
                        <tr>
                            <td style="text-align: center;">
                                ${getQuirioLogo()}
                            </td>
                        </tr>
                    </table>
                </div>
                
                <!-- 2FA Header -->
                <h1 style="color: #2385C4; font-size: 28px; font-weight: 400; margin: 0 0 35px 0; font-family: ${fontFamily};">Two Factor Authentication</h1>
                
                <!-- Greeting -->
                <h2 style="color: #333333; font-size: 20px; font-weight: 300; margin: 0 0 35px 0; font-family: ${fontFamily};">Hi, ${data.fullName}</h2>
                
                <!-- Message -->
                <p style="color: #555555; font-size: 14px; line-height: 1.6; margin: 0 0 35px 0; font-family: ${fontFamily}; max-width: 500px; margin-left: auto; margin-right: auto;">
                    You're setting up two-factor authentication for enhanced security. Use your authenticator app to scan the QR code or enter the secret key manually.
                </p>
                
                <!-- QR Code Section -->
                <div style="margin: 35px 0;">
                    <p style="color: #333333; font-size: 14px; font-weight: 500; margin-bottom: 20px; font-family: ${fontFamily};">Scan this QR Code with your authenticator app:</p>
                    <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; display: inline-block; margin: 0 auto;">
                        <img src="${data.qrCodeUrl}" alt="2FA QR Code" style="max-width: 180px; border-radius: 6px;">
                    </div>
                </div>
                
                <!-- Secret Key Section -->
                <div style="margin: 35px 0;">
                    <p style="color: #333333; font-size: 14px; font-weight: 500; margin-bottom: 15px; font-family: ${fontFamily};">Or enter this secret key manually:</p>
                    <!-- Actual secret key for copying -->
                    <div style="background: #f8f9fa; padding: 15px; border-radius: 6px; margin: 20px auto; max-width: 400px; font-family: monospace; font-size: 12px; color: #495057; word-break: break-all; border: 1px solid #e9ecef;">
                        ${data.twoFASecret}
                    </div>
                </div>
                
                <!-- Setup Instructions -->
                <div style="background: #f8f9fa; padding: 20px; border-radius: 8px; margin: 35px auto; max-width: 500px; text-align: left;">
                    <p style="color: #333333; font-size: 14px; font-weight: 500; margin: 0 0 15px 0; font-family: ${fontFamily};">Setup Instructions:</p>
                    <ol style="margin: 0; padding-left: 20px; color: #555555; font-size: 13px; line-height: 1.6; font-family: ${fontFamily};">
                        <li style="margin-bottom: 8px;">Download an authenticator app (Google Authenticator, Authy, etc.)</li>
                        <li style="margin-bottom: 8px;">Scan the QR code above, or enter the secret key manually</li>
                        <li style="margin-bottom: 0;">Enter the 6-digit code from your app to complete setup</li>
                    </ol>
                </div>
                
                <!-- Footer -->
                <div style="border-top: 1px solid #e9ecef; padding-top: 25px; margin-top: 50px;">
                    <p style="color: #888888; font-size: 11px; margin: 0 0 8px 0; font-style: italic; font-family: ${fontFamily};">Quirio - Redefining Real Estate Through AI Innovation</p>
                    ${data.email ? `<p style="color: #cccccc; font-size: 10px; margin: 8px 0 0 0; font-family: ${fontFamily}; text-align: center;">This email was sent to: ${data.email}</p>` : ''}
                </div>
            </div>`;
        
        return this.getBaseTemplate(content);
    }
}