import nodemailer, { Transporter } from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';
import environment from '../config/environment';
import { MJMLEmailTemplates } from '../templates/mjmlEmailTemplates';
import { EmailLogoService } from '../templates/emailLogoService';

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
	attachments: Mail.Attachment[] = [],
	): Promise<nodemailer.SentMessageInfo> {
		const logoAttachment = EmailLogoService.getLogoAttachment();
	const mailOptions: Mail.Options = {
			from: 'Quirio Support <support@quirio.io>',
			to,
			subject,
			text,
			html,
			attachments: [
				...(logoAttachment ? [logoAttachment] : []),
				...attachments,
			],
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
		const subject = 'Welcome to Quirio! 🎉';
		const text = `Hello ${user.fullName}, welcome to Quirio! We're excited to have you on board.`;
		const html = MJMLEmailTemplates.welcomeEmail({
			fullName: user.fullName,
			email: user.email
		});

	return this.sendEmail(user.email, subject, text, html);
	}

	async sendPasswordResetEmail(
		user: User,
		resetToken: string,
	): Promise<nodemailer.SentMessageInfo> {
		const subject = 'Password Reset Request 🔐';
		const resetLink = `${environment.APP_URL}/reset-password/${resetToken}`;
		const text = `Hello ${user.fullName}, you requested a password reset. Please use this link to reset your password: ${resetLink}`;
		const html = MJMLEmailTemplates.passwordResetEmail({
			fullName: user.fullName,
			email: user.email,
			resetLink
		});

	return this.sendEmail(user.email, subject, text, html);
	}

	async sendVerificationEmail(
		user: User,
		verificationToken: string,
	): Promise<nodemailer.SentMessageInfo> {
		const subject = 'Verify Your Email Address ✉️';
		const verificationLink = `${environment.APP_URL}/api/users/verify-email/${verificationToken}`;
		const text = `Hello ${user.fullName}, please verify your email address by clicking on this link: ${verificationLink}`;
		const html = MJMLEmailTemplates.emailVerificationEmail({
			fullName: user.fullName,
			email: user.email,
			verificationLink
		});

		return this.sendEmail(user.email, subject, text, html);
	}

	async send2FASetupEmail(
		user: User,
		twoFASecret: string,
		qrCodeUrl: string,
	): Promise<nodemailer.SentMessageInfo> {
		const subject = 'Two-Factor Authentication Setup 🔒';
		const text = `Hello ${user.fullName}, please set up two-factor authentication using the QR code or secret provided in the email.`;
		const html = MJMLEmailTemplates.twoFASetupEmail({
			fullName: user.fullName,
			email: user.email,
			twoFASecret,
			qrCodeUrl
		});
		// Build a CID attachment for the QR code to maximize deliverability
		const qrAttachment = EmailLogoService.getQrAttachmentFromDataUrl(qrCodeUrl);
		return this.sendEmail(user.email, subject, text, html, qrAttachment ? [qrAttachment] : []);
	}
}

export default new EmailService();
