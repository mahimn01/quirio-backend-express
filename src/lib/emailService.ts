import nodemailer, { Transporter } from 'nodemailer';
import environment from '../config/environment';
import qrcode from 'qrcode';

interface User {
	fullName: string;
	email: string;
}

class EmailService {
	private transporter: Transporter;

	constructor() {
		this.transporter = nodemailer.createTransport({
			service: environment.EMAIL_SERVICE,
			host: environment.EMAIL_HOST,
			port: Number(environment.EMAIL_PORT),
			auth: {
				user: environment.EMAIL_USER,
				pass: environment.EMAIL_PASS,
			},
		});
	}

	async sendEmail(
		to: string,
		subject: string,
		text: string,
		html: string,
	): Promise<nodemailer.SentMessageInfo> {
		const mailOptions = {
			from: environment.EMAIL_USER,
			to,
			subject,
			text,
			html,
		};

		try {
			const info = await this.transporter.sendMail(mailOptions);
			console.log('Email sent: ' + info.response);
			return info;
		} catch (error) {
			console.error('Error sending email:', error);
			throw new Error('Failed to send email');
		}
	}

	async sendWelcomeEmail(user: User): Promise<nodemailer.SentMessageInfo> {
		const subject = 'Welcome to Quirio!';
		const text = `Hello ${user.fullName}, welcome to Quirio! We're excited to have you on board.`;
		const html = `<h1>Welcome to Quirio!</h1><p>Hello ${user.fullName}, we're excited to have you on board.</p>`;

		return this.sendEmail(user.email, subject, text, html);
	}

	async sendPasswordResetEmail(
		user: User,
		resetToken: string,
	): Promise<nodemailer.SentMessageInfo> {
		const subject = 'Password Reset Request';
		const resetLink = `${environment.APP_URL}/reset-password?token=${resetToken}`;
		const text = `Hello ${user.fullName}, you requested a password reset. Please use this link to reset your password: ${resetLink}`;
		const html = `<h1>Password Reset Request</h1><p>Hello ${user.fullName}, you requested a password reset. Please click <a href="${resetLink}">here</a> to reset your password.</p>`;

		return this.sendEmail(user.email, subject, text, html);
	}

	async sendVerificationEmail(
		user: User,
		verificationToken: string,
	): Promise<nodemailer.SentMessageInfo> {
		const subject = 'Verify Your Email Address';
		const verificationLink = `${environment.APP_URL}/verify-email?token=${verificationToken}`;
		const text = `Hello ${user.fullName}, please verify your email address by clicking on this link: ${verificationLink}`;
		const html = `<h1>Verify Your Email Address</h1><p>Hello ${user.fullName}, please verify your email address by clicking <a href="${verificationLink}">here</a>.</p>`;

		return this.sendEmail(user.email, subject, text, html);
	}

	async send2FASetupEmail(
		user: User,
		twoFASecret: string,
	): Promise<nodemailer.SentMessageInfo> {
		const subject = 'Two-Factor Authentication Setup';
		const qrCodeUrl = await this.generateQRCode(twoFASecret, user.email);
		const text = `Hello ${user.fullName}, please set up two-factor authentication using the QR code or secret provided in the email.`;
		const html = `
            <h1>Two-Factor Authentication Setup</h1>
            <p>Hello ${user.fullName}, please set up two-factor authentication using the QR code below or the secret key provided.</p>
            <img src="${qrCodeUrl}" alt="2FA QR Code" />
            <p>Secret Key: ${twoFASecret}</p>
            <p>Please use an authenticator app like Google Authenticator or Authy to scan the QR code or enter the secret key manually.</p>
        `;

		return this.sendEmail(user.email, subject, text, html);
	}

	private async generateQRCode(
		secret: string,
		email: string,
	): Promise<string> {
		const otpAuthUrl = `otpauth://totp/Quirio:${email}?secret=${secret}&issuer=Quirio`;
		return qrcode.toDataURL(otpAuthUrl);
	}
}

export default new EmailService();
