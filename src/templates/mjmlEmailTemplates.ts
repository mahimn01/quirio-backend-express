import mjml2html from 'mjml';
import environment from '../config/environment';
import { EmailLogoService } from './emailLogoService';

export interface EmailTemplateData {
    fullName: string;
    email?: string;
    [key: string]: any;
}


// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class MJMLEmailTemplates {
    private static renderMJML(mjmlContent: string): string {
        const result = mjml2html(mjmlContent, {
            validationLevel: 'soft',
            minify: true
        });
        
        if (result.errors && result.errors.length > 0) {
            console.warn('MJML compilation warnings:', result.errors);
        }
        
        return result.html;
    }

    static welcomeEmail(data: EmailTemplateData): string {
        const mjmlTemplate = `
        <mjml>
            <mj-head>
                <mj-title>Welcome to Quirio!</mj-title>
                <mj-font name="Inter" href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" />
                <mj-attributes>
                    <mj-all font-family="Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" />
                    <mj-text font-size="14px" color="#555555" line-height="1.6" />
                    <mj-button background-color="#2385C4" border-radius="8px" font-size="16px" font-weight="500" inner-padding="16px 32px" />
                </mj-attributes>
                <mj-style>
                    .gradient-bg {
                        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%) !important;
                    }
                    .highlight-box {
                        border-left: 4px solid #2385C4 !important;
                    }
                </mj-style>
            </mj-head>
            <mj-body background-color="#f3f4f6">
                <mj-section background-color="#ffffff" border-radius="8px" padding="0">
                    <mj-column>
                        <!-- Logo Section -->
                        <mj-image 
                            src="${EmailLogoService.getMultiFallbackLogo('60px', '60px', 'Quirio')}" 
                            alt="Quirio" 
                            width="60px" 
                            padding="40px 0 30px 0"
                        />
                        
                        <!-- Welcome Header -->
                        <mj-text 
                            align="center" 
                            font-size="28px" 
                            font-weight="400" 
                            color="#2385C4"
                            padding="0 30px 35px 30px"
                        >
                            Welcome!
                        </mj-text>
                        
                        <!-- Greeting -->
                        <mj-text 
                            align="center" 
                            font-size="20px" 
                            font-weight="300" 
                            color="#333333"
                            padding="0 30px 35px 30px"
                        >
                            Hi, ${data.fullName}
                        </mj-text>
                        
                        <!-- Welcome Message -->
                        <mj-section padding="0 30px 35px 30px">
                            <mj-column>
                                <mj-text 
                                    css-class="highlight-box"
                                    padding="18px"
                                    background-color="#ffffff"
                                    border="1px solid #e5e7eb"
                                    border-left="4px solid #2385C4"
                                >
                                    Welcome to Quirio and congratulations on taking the first step toward revolutionizing your real estate practice with Liora, your new AI-powered assistant.
                                </mj-text>
                            </mj-column>
                        </mj-section>
                        
                        <!-- What Liora Can Do Section -->
                        <mj-text 
                            align="center" 
                            font-size="18px" 
                            font-weight="500" 
                            color="#333333"
                            padding="0 30px 8px 30px"
                        >
                            What Liora Can Do for You Today
                        </mj-text>
                        
                        <mj-text 
                            align="center" 
                            color="#888888"
                            padding="0 30px 20px 30px"
                        >
                            Starting immediately, Liora will help you:
                        </mj-text>
                        
                        <mj-section padding="0 30px 35px 30px">
                            <mj-column>
                                <mj-text 
                                    css-class="highlight-box"
                                    padding="18px"
                                    background-color="#ffffff"
                                    border="1px solid #e5e7eb"
                                    border-left="4px solid #2385C4"
                                >
                                    <ul style="margin: 0; padding-left: 18px; line-height: 1.7;">
                                        <li style="margin-bottom: 10px;"><strong>Smart Property Search:</strong> Find properties using natural language queries for your clients' specific needs</li>
                                        <li style="margin-bottom: 10px;"><strong>Client Communication:</strong> Draft and send professional emails tailored to each situation</li>
                                        <li style="margin-bottom: 10px;"><strong>Financial Analysis:</strong> Provide comprehensive economic analysis for your clients' housing decisions</li>
                                        <li style="margin-bottom: 0;"><strong>Property Valuation:</strong> Analyze market data to determine accurate property valuations</li>
                                    </ul>
                                </mj-text>
                            </mj-column>
                        </mj-section>
                        
                        <!-- Getting Started Section -->
                        <mj-text 
                            align="center" 
                            font-size="18px" 
                            font-weight="500" 
                            color="#333333"
                            padding="0 30px 20px 30px"
                        >
                            Getting Started
                        </mj-text>
                        
                        <mj-section padding="0 30px 35px 30px">
                            <mj-column>
                                <mj-text 
                                    css-class="highlight-box"
                                    padding="18px"
                                    background-color="#ffffff"
                                    border="1px solid #e5e7eb"
                                    border-left="4px solid #2385C4"
                                >
                                    <ul style="margin: 0; padding-left: 18px; line-height: 1.7;">
                                        <li style="margin-bottom: 10px;">Log into your dashboard at <a href="${environment.APP_URL}/dashboard/chat/new" style="color: #2385C4; text-decoration: none;">${environment.APP_URL}/dashboard/chat/new</a></li>
                                        <li style="margin-bottom: 10px;">Complete your profile setup (5 minutes)</li>
                                        <li style="margin-bottom: 10px;">Try your first property search using natural language</li>
                                        <li style="margin-bottom: 0;">Connect your email for seamless client communication</li>
                                    </ul>
                                </mj-text>
                            </mj-column>
                        </mj-section>
                        
                        <!-- Need Help Section -->
                        <mj-text 
                            align="center" 
                            font-size="18px" 
                            font-weight="500" 
                            color="#333333"
                            padding="0 30px 20px 30px"
                        >
                            Need Help?
                        </mj-text>
                        
                        <mj-text align="center" padding="0 30px 35px 30px">
                            <span style="margin-right: 12px;">Send an Email:</span>
                            <a href="mailto:support@quirio.com" style="color: #2385C4; text-decoration: none; margin-right: 12px;">support@quirio.com</a>
                            <span style="margin-right: 12px;">or</span>
                            <span style="margin-right: 5px;">Call Us:</span>
                            <a href="tel:+1-555-QUIRIO" style="color: #2385C4; text-decoration: none;">+1 (555) QUIRIO</a>
                        </mj-text>
                        
                        <!-- Footer -->
                        <mj-divider border-color="#e9ecef" padding="0 30px" />
                        
                        <mj-text align="center" padding="25px 30px 8px 30px">
                            The Quirio Team
                        </mj-text>
                        
                        <mj-text align="center" color="#888888" font-size="12px" padding="0 30px 8px 30px">
                            P.S. Your first 30 days include unlimited AI queries and priority support. Use this time to see just how much Liora can transform your practice.
                        </mj-text>
                        
                        <mj-text align="center" color="#888888" font-size="11px" font-style="italic" padding="0 30px 8px 30px">
                            Quirio - Redefining Real Estate Through AI Innovation
                        </mj-text>
                        
                        ${data.email ? `<mj-text align="center" color="#cccccc" font-size="10px" padding="8px 30px 40px 30px">
                            This email was sent to: ${data.email}
                        </mj-text>` : ''}
                    </mj-column>
                </mj-section>
            </mj-body>
        </mjml>`;
        
        return this.renderMJML(mjmlTemplate);
    }

    static passwordResetEmail(data: EmailTemplateData & { resetLink: string }): string {
        const mjmlTemplate = `
        <mjml>
            <mj-head>
                <mj-title>Password Reset - Quirio</mj-title>
                <mj-font name="Inter" href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" />
                <mj-attributes>
                    <mj-all font-family="Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" />
                    <mj-text font-size="14px" color="#555555" line-height="1.6" />
                    <mj-button background-color="#2385C4" border-radius="8px" font-size="16px" font-weight="500" inner-padding="16px 32px" />
                </mj-attributes>
            </mj-head>
            <mj-body background-color="#f3f4f6">
                <mj-section background-color="#ffffff" border-radius="8px" padding="0">
                    <mj-column>
                        <!-- Logo Section -->
                        <mj-image 
                            src="${EmailLogoService.getMultiFallbackLogo('60px', '60px', 'Quirio')}" 
                            alt="Quirio" 
                            width="60px" 
                            padding="40px 0 30px 0"
                        />
                        
                        <!-- Password Reset Header -->
                        <mj-text 
                            align="center" 
                            font-size="28px" 
                            font-weight="400" 
                            color="#2385C4"
                            padding="0 30px 35px 30px"
                        >
                            Password Reset
                        </mj-text>
                        
                        <!-- Greeting -->
                        <mj-text 
                            align="center" 
                            font-size="20px" 
                            font-weight="300" 
                            color="#333333"
                            padding="0 30px 35px 30px"
                        >
                            Hi, ${data.fullName}
                        </mj-text>
                        
                        <!-- Message -->
                        <mj-text align="center" padding="0 30px 35px 30px">
                            Seems you have forgotten your password. For a password reset, click on the button below. If this wasn't you, ignore this request.
                        </mj-text>
                        
                        <!-- Reset Button -->
                        <mj-button href="${data.resetLink}" padding="0 30px 40px 30px">
                            Reset Password
                        </mj-button>
                        
                        <!-- Footer -->
                        <mj-divider border-color="#e9ecef" padding="0 30px" />
                        
                        <mj-text align="center" color="#888888" font-size="11px" font-style="italic" padding="25px 30px 8px 30px">
                            Quirio - Redefining Real Estate Through AI Innovation
                        </mj-text>
                        
                        ${data.email ? `<mj-text align="center" color="#cccccc" font-size="10px" padding="8px 30px 40px 30px">
                            This email was sent to: ${data.email}
                        </mj-text>` : ''}
                    </mj-column>
                </mj-section>
            </mj-body>
        </mjml>`;
        
        return this.renderMJML(mjmlTemplate);
    }

    static emailVerificationEmail(data: EmailTemplateData & { verificationLink: string }): string {
        const mjmlTemplate = `
        <mjml>
            <mj-head>
                <mj-title>Verify Email - Quirio</mj-title>
                <mj-font name="Inter" href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" />
                <mj-attributes>
                    <mj-all font-family="Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" />
                    <mj-text font-size="14px" color="#555555" line-height="1.6" />
                    <mj-button background-color="#2385C4" border-radius="8px" font-size="16px" font-weight="500" inner-padding="16px 32px" />
                </mj-attributes>
            </mj-head>
            <mj-body background-color="#f3f4f6">
                <mj-section background-color="#ffffff" border-radius="8px" padding="0">
                    <mj-column>
                        <!-- Logo Section -->
                        <mj-image 
                            src="${EmailLogoService.getMultiFallbackLogo('60px', '60px', 'Quirio')}" 
                            alt="Quirio" 
                            width="60px" 
                            padding="40px 0 30px 0"
                        />
                        
                        <!-- Verify Email Header -->
                        <mj-text 
                            align="center" 
                            font-size="28px" 
                            font-weight="400" 
                            color="#2385C4"
                            padding="0 30px 35px 30px"
                        >
                            Verify Email
                        </mj-text>
                        
                        <!-- Greeting -->
                        <mj-text 
                            align="center" 
                            font-size="20px" 
                            font-weight="300" 
                            color="#333333"
                            padding="0 30px 35px 30px"
                        >
                            Hi, ${data.fullName}
                        </mj-text>
                        
                        <!-- Message -->
                        <mj-text align="center" padding="0 30px 35px 30px">
                            Let's verify your email. Click on the verify button below to get going. Once you have received a notification that your email has been verified, make your way back to the Quirio site.
                        </mj-text>
                        
                        <!-- Verify Button -->
                        <mj-button href="${data.verificationLink}" padding="0 30px 40px 30px">
                            Verify Email
                        </mj-button>
                        
                        <!-- Footer -->
                        <mj-divider border-color="#e9ecef" padding="0 30px" />
                        
                        <mj-text align="center" color="#888888" font-size="11px" font-style="italic" padding="25px 30px 8px 30px">
                            Quirio - Redefining Real Estate Through AI Innovation
                        </mj-text>
                        
                        ${data.email ? `<mj-text align="center" color="#cccccc" font-size="10px" padding="8px 30px 40px 30px">
                            This email was sent to: ${data.email}
                        </mj-text>` : ''}
                    </mj-column>
                </mj-section>
            </mj-body>
        </mjml>`;
        
        return this.renderMJML(mjmlTemplate);
    }

    static twoFASetupEmail(data: EmailTemplateData & { twoFASecret: string; qrCodeUrl: string }): string {
        const mjmlTemplate = `
        <mjml>
            <mj-head>
                <mj-title>Two Factor Authentication - Quirio</mj-title>
                <mj-font name="Inter" href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" />
                <mj-attributes>
                    <mj-all font-family="Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" />
                    <mj-text font-size="14px" color="#555555" line-height="1.6" />
                    <mj-button background-color="#2385C4" border-radius="8px" font-size="16px" font-weight="500" inner-padding="16px 32px" />
                </mj-attributes>
                <mj-style>
                    .secret-box {
                        background: #f8f9fa !important;
                        border: 1px solid #e9ecef !important;
                        border-radius: 6px !important;
                        font-family: monospace !important;
                        word-break: break-all !important;
                    }
                </mj-style>
            </mj-head>
            <mj-body background-color="#f3f4f6">
                <mj-section background-color="#ffffff" border-radius="8px" padding="0">
                    <mj-column>
                        <!-- Logo Section -->
                        <mj-image 
                            src="${EmailLogoService.getMultiFallbackLogo('60px', '60px', 'Quirio')}" 
                            alt="Quirio" 
                            width="60px" 
                            padding="40px 0 30px 0"
                        />
                        
                        <!-- 2FA Header -->
                        <mj-text 
                            align="center" 
                            font-size="28px" 
                            font-weight="400" 
                            color="#2385C4"
                            padding="0 30px 35px 30px"
                        >
                            Two Factor Authentication
                        </mj-text>
                        
                        <!-- Greeting -->
                        <mj-text 
                            align="center" 
                            font-size="20px" 
                            font-weight="300" 
                            color="#333333"
                            padding="0 30px 35px 30px"
                        >
                            Hi, ${data.fullName}
                        </mj-text>
                        
                        <!-- Message -->
                        <mj-text align="center" padding="0 30px 35px 30px">
                            You're setting up two-factor authentication for enhanced security. Use your authenticator app to scan the QR code or enter the secret key manually.
                        </mj-text>
                        
                        <!-- QR Code Section -->
                        <mj-text 
                            align="center" 
                            font-weight="500" 
                            color="#333333"
                            padding="0 30px 20px 30px"
                        >
                            Scan this QR Code with your authenticator app:
                        </mj-text>
                        
                        <mj-section padding="0 30px 35px 30px">
                            <mj-column background-color="#f8f9fa" border-radius="8px" padding="20px">
                                <mj-image 
                                    src="${data.qrCodeUrl}" 
                                    alt="2FA QR Code" 
                                    width="180px"
                                    border-radius="6px"
                                />
                            </mj-column>
                        </mj-section>
                        
                        <!-- Secret Key Section -->
                        <mj-text 
                            align="center" 
                            font-weight="500" 
                            color="#333333"
                            padding="0 30px 15px 30px"
                        >
                            Or enter this secret key manually:
                        </mj-text>
                        
                        <mj-section padding="0 30px 35px 30px">
                            <mj-column>
                                <mj-text 
                                    css-class="secret-box"
                                    padding="15px"
                                    font-size="12px"
                                    color="#495057"
                                    align="center"
                                >
                                    ${data.twoFASecret}
                                </mj-text>
                            </mj-column>
                        </mj-section>
                        
                        <!-- Setup Instructions -->
                        <mj-section padding="0 30px 35px 30px">
                            <mj-column background-color="#f8f9fa" border-radius="8px" padding="20px">
                                <mj-text font-weight="500" color="#333333" padding-bottom="15px">
                                    Setup Instructions:
                                </mj-text>
                                <mj-text font-size="13px">
                                    <ol style="margin: 0; padding-left: 20px; line-height: 1.6;">
                                        <li style="margin-bottom: 8px;">Download an authenticator app (Google Authenticator, Authy, etc.)</li>
                                        <li style="margin-bottom: 8px;">Scan the QR code above, or enter the secret key manually</li>
                                        <li style="margin-bottom: 0;">Enter the 6-digit code from your app to complete setup</li>
                                    </ol>
                                </mj-text>
                            </mj-column>
                        </mj-section>
                        
                        <!-- Footer -->
                        <mj-divider border-color="#e9ecef" padding="0 30px" />
                        
                        <mj-text align="center" color="#888888" font-size="11px" font-style="italic" padding="25px 30px 8px 30px">
                            Quirio - Redefining Real Estate Through AI Innovation
                        </mj-text>
                        
                        ${data.email ? `<mj-text align="center" color="#cccccc" font-size="10px" padding="8px 30px 40px 30px">
                            This email was sent to: ${data.email}
                        </mj-text>` : ''}
                    </mj-column>
                </mj-section>
            </mj-body>
        </mjml>`;
        
        return this.renderMJML(mjmlTemplate);
    }
}