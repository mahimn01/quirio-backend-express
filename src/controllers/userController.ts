import { Request, Response, NextFunction } from 'express';
import userValidators from '../validators/userValidators';
import enhancedUserValidators from '../validators/enhancedUserValidators';
import { User, UserCreationAttributes } from '../models/user.model';
import emailService from '../lib/emailService';
import jwt, { SignOptions, Secret } from 'jsonwebtoken';
import environment from '../config/environment';
import { v4 as uuidv4 } from 'uuid';
import speakeasy from 'speakeasy';
import qrcode from 'qrcode';
import logger from '../lib/logger'; 
import { generateRecoveryCodes, hashRecoveryCodes, verifyRecoveryCode } from '../lib/recoveryCode';
import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import encryptionService from '../services/encryptionService';

export interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
	};
}

const accessTokenOptions: SignOptions = {
    expiresIn: environment.JWT_EXPIRATION as any,
};

const userController = {
	/**
	 * Helper method to detect encrypted values using the proper encryption service logic
	 */
	isEncryptedValue(value: string): boolean {
		return encryptionService.isEncrypted(value);
	},
	// Register a new user with enhanced validation
	async register(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('Register function called with enhanced validation');
			logger.info('Request body:', { ...req.body, password: '[REDACTED]' });

			// Step 1: Enhanced validation with real-time email and phone verification
			const validationResult = await enhancedUserValidators.validateRegistration(req.body);
			
			if (!validationResult.isValid) {
				logger.warn('Enhanced validation failed:', validationResult.errors);
				res.status(400).json({
					error: 'Validation failed',
					details: validationResult.errors,
					warnings: validationResult.warnings,
				});
				return;
			}

			// Log any warnings for monitoring
			if (validationResult.warnings.length > 0) {
				logger.warn('Registration validation warnings:', validationResult.warnings);
			}

			logger.info('Enhanced validation passed');

			// Use validated and potentially formatted data
			const {
				fullName,
				email,
				password,
				phoneNumber,
				licenseNumber,
				agencyAffiliation,
			} = validationResult.data;

			await User.sync(); // Ensure the User table exists

			// Step 2: Check if user already exists (email and phone number)
			const existingUser = await User.findOne({ where: { email } });
			if (existingUser) {
				logger.warn('User already exists:', email);
				res.status(409).json({
					error: 'User with this email already exists',
					code: 'USER_EXISTS',
				});
				return;
			}

			// Check for existing phone number (handle encrypted phone numbers)
			const originalPhoneNumber = req.body.phoneNumber; // Original unformatted version
			const allUsers = await User.findAll({
				attributes: ['id', 'phoneNumber'],
			});
			
			// Check if any existing user has the same phone number (encrypted comparison)
			const existingPhoneUser = allUsers.find(user => 
				encryptionService.secureCompare(user.phoneNumber, phoneNumber) ||
				encryptionService.secureCompare(user.phoneNumber, originalPhoneNumber)
			);
			
			if (existingPhoneUser) {
				logger.warn('User with this phone number already exists:', { 
					formatted: phoneNumber, 
					original: originalPhoneNumber,
					existingUserId: existingPhoneUser.id
				});
				res.status(409).json({
					error: 'User with this phone number already exists',
					code: 'PHONE_EXISTS',
				});
				return;
			}
			logger.info('No existing user found, proceeding with creation');

			// Step 3: Hash password with bcrypt
			let hashedPassword;
			try {
				const saltRounds = 12; // High security salt rounds for production
				hashedPassword = await bcrypt.hash(password, saltRounds);
				logger.info('Password hashed successfully');
			} catch (hashError) {
				logger.error('Error hashing password:', hashError);
				res.status(500).json({
					error: 'Error during user registration',
					code: 'PASSWORD_HASH_FAILED',
				});
				return;
			}

			// Step 4: Create user with validated data
			const userCreationData: UserCreationAttributes = {
				fullName,
				email,
				password: hashedPassword,
				phoneNumber, // This will be the formatted version from validation
				licenseNumber,
				agencyAffiliation,
			};

			logger.info('Attempting to create user with validated data:', {
				...userCreationData,
				password: '[REDACTED]',
			});

			let user;
			try {
				user = await User.create(userCreationData);
				logger.info('User created successfully:', user.id);
			} catch (createError: any) {
				logger.error('Error creating user:', createError);
				
				// Handle specific constraint violations
				if (createError.name === 'SequelizeUniqueConstraintError') {
					const constraintError = createError.errors?.[0];
					if (constraintError) {
						const field = constraintError.path;
						const value = constraintError.value;
						
						if (field === 'email') {
							logger.warn('Email constraint violation during user creation:', value);
							res.status(409).json({
								error: 'User with this email already exists',
								code: 'USER_EXISTS',
							});
						} else if (field === 'phone_number') {
							logger.warn('Phone number constraint violation during user creation:', value);
							res.status(409).json({
								error: 'User with this phone number already exists',
								code: 'PHONE_EXISTS',
							});
						} else {
							res.status(409).json({
								error: 'Unique constraint violation',
								details: `${field}: ${String(value)} is already taken`,
								code: 'UNIQUE_CONSTRAINT_ERROR',
							});
						}
					} else {
						res.status(409).json({
							error: 'A user with this information already exists',
							code: 'UNIQUE_CONSTRAINT_ERROR',
						});
					}
				} else {
					res.status(500).json({
						error: 'Error during user registration',
						code: 'USER_CREATION_FAILED',
					});
				}
				return;
			}

			// Step 5: Generate JWT token
			let token;
			try {
				token = jwt.sign({ id: user.id }, environment.JWT_SECRET, accessTokenOptions);
				logger.info('Token generated successfully');
			} catch (tokenError) {
				logger.error('Error generating token:', tokenError);
				res.status(500).json({
					error: 'Error during user registration',
					code: 'TOKEN_GENERATION_FAILED',
				});
				return;
			}

			// Step 6: Send welcome email (non-blocking)
			try {
				await emailService.sendWelcomeEmail(user);
				logger.info('Welcome email sent successfully');
			} catch (emailError) {
				logger.error('Error sending welcome email:', emailError);
				// Note: We're not failing the registration if email fails
			}

			// Step 7: Prepare response with validation warnings if any - ENSURE NO ENCRYPTED DATA
			const userJson = user.toJSON();
			
			// CRITICAL: Manual decryption for registration response (afterFindHook doesn't run on create)
			if (userJson.phoneNumber && userController.isEncryptedValue(userJson.phoneNumber)) {
				try {
					const decrypted = encryptionService.decrypt(userJson.phoneNumber);
					userJson.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
					logger.debug(`Manually decrypted phoneNumber in registration response for user ${user.id}`);
				} catch (error) {
					logger.error(`Failed to decrypt phoneNumber in registration response for user ${user.id}:`, error);
					userJson.phoneNumber = '[DECRYPTION_ERROR]';
				}
			}
			
			const response: any = {
				message: 'User registered successfully',
				user: {
					id: userJson.id,
					fullName: userJson.fullName,
					email: userJson.email,
					phoneNumber: userJson.phoneNumber, // Decrypted phone number
				},
				token,
			};

			// Include warnings in response for client awareness
			if (validationResult.warnings.length > 0) {
				response.validationWarnings = validationResult.warnings;
			}

			res.status(201).json(response);
			logger.info('Registration complete with enhanced validation, response sent');
		} catch (error) {
			logger.error('Unexpected error in register function:', error);
			next(error);
		}
	},

	async initiateLogin(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('=== INITIATE LOGIN REQUEST ===');
			logger.info('Request method:', req.method);
			logger.info('Request URL:', req.url);
			logger.info('Request headers:', JSON.stringify(req.headers, null, 2));
			logger.info('Request body:', JSON.stringify(req.body, null, 2));
			logger.info('Request IP:', req.ip);
			logger.info('Request user-agent:', req.get('User-Agent'));

			const { error } = userValidators.initiateLoginSchema.validate(
				req.body,
			);
			if (error) {
				logger.warn('Validation failed in initiateLogin:', error.details[0].message);
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { email } = req.body;
			logger.info('Looking for user with email:', email);

			// Find user
			const user = await User.findOne({ where: { email } });
			if (!user) {
				logger.warn('User not found for email:', email);
				res.status(401).json({ error: 'Invalid email' });
				return;
			}

			logger.info('User found - initiating login for user:', user.id, user.email);
			if (user.twoFAEnabled) {
				logger.info('2FA is enabled for this account');
				res.json({
					requiresTwoFA: true,
					userId: user.id,
				});
			} else {
				logger.info('2FA is not enabled for this account');
				res.json({
					requiresTwoFA: false,
					requiresPassword: true,
					userId: user.id,
				});
			}
		} catch (error) {
			logger.error('Error in initiateLogin:', error);
			next(error);
		}
	},

	async passwordLogin(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			const { error } = userValidators.passwordLoginSchema.validate(
				req.body,
			);
			if (error) {
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { userId, password } = req.body;

			const user = await User.findByPk(userId);
			if (!user) {
				res.status(401).json({ error: 'Invalid user' });
				return;
			}

			if (user.twoFAEnabled) {
				res.status(400).json({
					error: '2FA is enabled for this account. Please use 2FA login.',
				});
				return;
			}

			// Verify password with bcrypt
			const isPasswordValid = await bcrypt.compare(password, user.password);
			if (!isPasswordValid) {
				res.status(401).json({ error: 'Invalid password' });
				return;
			}

			// Generate tokens and complete login
			const { accessToken, refreshToken } = generateTokens(user.id);

			// Update last login
			await updateLastLogin(user, req);

			res.json({
				message: 'Login successful',
				user: {
					id: user.id,
					fullName: user.fullName,
					email: user.email,
				},
				token: accessToken,
				refreshToken,
			});
		} catch (error) {
			next(error);
		}
	},

	async twoFALogin(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			const { error } = userValidators.twoFALoginSchema.validate(
				req.body,
			);
			if (error) {
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { userId, twoFACode } = req.body;

			const user = await User.findByPk(userId);
			if (!user) {
				res.status(401).json({ error: 'Invalid user' });
				return;
			}

			if (!user.twoFAEnabled) {
				res.status(400).json({
					error: '2FA is not enabled for this account. Please use password login.',
				});
				return;
			}

			const isValid = speakeasy.totp.verify({
				secret: user.twoFASecret as string,
				encoding: 'base32',
				token: twoFACode,
				window: 1,
			});

			if (!isValid) {
				res.status(401).json({ error: 'Invalid 2FA code' });
				return;
			}

			// Generate tokens and complete login
			const { accessToken, refreshToken } = generateTokens(user.id);

			// Update last login
			await updateLastLogin(user, req);

			res.json({
				message: 'Login successful',
				user: {
					id: user.id,
					fullName: user.fullName,
					email: user.email,
				},
				token: accessToken,
				refreshToken,
			});
		} catch (error) {
			next(error);
		}
	},

	async disable2FA(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const user = await User.findByPk(req.user.userId);
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}

			console.log('Disabling 2FA for user:', user.id, user.email);

			await user.update({ twoFAEnabled: false, twoFASecret: null });
			res.json({ message: '2FA disabled successfully' });
		} catch (error) {
			next(error);
		}
	},

	// Get user profile
	async getProfile(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const user = await User.findByPk(req.user.userId, {
				attributes: { exclude: ['password'] },
			});
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}
			
			// CRITICAL: Ensure no encrypted data is sent back to frontend
			const userJson = user.toJSON();
			
			// Manual decryption fallback if afterFindHook failed
			if (userJson.phoneNumber && userController.isEncryptedValue(userJson.phoneNumber)) {
				try {
					const decrypted = encryptionService.decrypt(userJson.phoneNumber);
					userJson.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
					logger.debug(`Manually decrypted phoneNumber in getProfile for user ${user.id}`);
				} catch (error) {
					logger.error(`Failed to decrypt phoneNumber in getProfile for user ${user.id}:`, error);
					userJson.phoneNumber = '[DECRYPTION_ERROR]';
				}
			}
			
			res.json(userJson);
		} catch (error) {
			next(error);
		}
	},

	// Update user profile with enhanced validation
	async updateProfile(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			// Enhanced validation with phone number verification
			const validationResult = await enhancedUserValidators.validateProfileUpdate(req.body);
			
			if (!validationResult.isValid) {
				logger.warn('Profile update validation failed:', validationResult.errors);
				res.status(400).json({
					error: 'Validation failed',
					details: validationResult.errors,
					warnings: validationResult.warnings,
				});
				return;
			}

			// Log any warnings
			if (validationResult.warnings.length > 0) {
				logger.warn('Profile update validation warnings:', validationResult.warnings);
			}

			const { fullName, phoneNumber, licenseNumber, agencyAffiliation } =
				validationResult.data;
				
			const user = await User.findByPk(req.user.userId);
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}

			await user.update({
				fullName,
				phoneNumber, // This will be the formatted version from validation
				licenseNumber,
				agencyAffiliation,
			});

			// CRITICAL: Ensure no encrypted data is sent back to frontend
			const userJson = user.toJSON();
			
			// Manual decryption for update response (afterFindHook might not work consistently on updates)
			if (userJson.phoneNumber && userController.isEncryptedValue(userJson.phoneNumber)) {
				try {
					const decrypted = encryptionService.decrypt(userJson.phoneNumber);
					userJson.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
					logger.debug(`Manually decrypted phoneNumber in update response for user ${user.id}`);
				} catch (error) {
					logger.error(`Failed to decrypt phoneNumber in update response for user ${user.id}:`, error);
					userJson.phoneNumber = '[DECRYPTION_ERROR]';
				}
			}

			// Prepare response with warnings if any - using decrypted data
			const response: any = {
				message: 'Profile updated successfully',
				user: {
					id: userJson.id,
					fullName: userJson.fullName,
					email: userJson.email,
					phoneNumber: userJson.phoneNumber, // Now guaranteed to be decrypted
					licenseNumber: userJson.licenseNumber,
					agencyAffiliation: userJson.agencyAffiliation,
				},
			};

			// Include warnings in response
			if (validationResult.warnings.length > 0) {
				response.validationWarnings = validationResult.warnings;
			}

			res.json(response);
			logger.info('Profile updated successfully with enhanced validation');
		} catch (error) {
			logger.error('Error updating profile:', error);
			next(error);
		}
	},

	// Request password reset
	async requestPasswordReset(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('=== PASSWORD RESET REQUEST ===');
			logger.info('Request method:', req.method);
			logger.info('Request URL:', req.url);
			logger.info('Request headers:', JSON.stringify(req.headers, null, 2));
			logger.info('Request body:', JSON.stringify(req.body, null, 2));
			logger.info('Request IP:', req.ip);
			logger.info('Request user-agent:', req.get('User-Agent'));

			const { error } =
				userValidators.requestPasswordResetSchema.validate(req.body);
			if (error) {
				logger.warn('Password reset validation failed:', error.details[0].message);
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { email } = req.body;
			logger.info('Looking for user with email for password reset:', email);

			const user = await User.findOne({ where: { email } });
			if (!user) {
				logger.warn('User not found for password reset:', email);
				// Security: Don't reveal if user exists or not
				res.json({ 
					message: 'If an account with that email exists, a password reset email has been sent.',
					success: true 
				});
				return;
			}

			logger.info('User found for password reset - generating reset token for user:', user.id, user.email);

			// Generate reset token
			const resetToken = jwt.sign(
				{ id: user.id, type: 'password_reset' },
				environment.JWT_SECRET,
				{
					expiresIn: '1h',
				},
			);

			logger.info('Reset token generated successfully for user:', user.id);

			// Send password reset email
			try {
				await emailService.sendPasswordResetEmail(user, resetToken);
				logger.info('Password reset email sent successfully to:', user.email);
			} catch (emailError) {
				logger.error('Failed to send password reset email:', emailError);
				res.status(500).json({ error: 'Failed to send password reset email. Please try again later.' });
				return;
			}

			res.json({ 
				message: 'Password reset email sent successfully',
				success: true 
			});
		} catch (error) {
			logger.error('Error in requestPasswordReset:', error);
			next(error);
		}
	},

	// Reset password
	async resetPassword(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('=== PASSWORD RESET COMPLETION ===');
			logger.info('Request body:', JSON.stringify(req.body, null, 2));

			const { error } = userValidators.resetPasswordSchema.validate(
				req.body,
			);
			if (error) {
				logger.warn('Password reset completion validation failed:', error.details[0].message);
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { token, newPassword } = req.body;
			logger.info('Verifying reset token...');

			// Verify token
			let decoded;
			try {
				decoded = jwt.verify(token, environment.JWT_SECRET) as {
					id: string;
					type?: string;
				};
				
				// Verify this is actually a password reset token
				if (decoded.type !== 'password_reset') {
					logger.warn('Invalid token type for password reset:', decoded.type);
					res.status(400).json({ error: 'Invalid or expired reset token' });
					return;
				}
				
				logger.info('Reset token verified successfully for user:', decoded.id);
			} catch (error) {
				logger.error('Token verification failed:', error);
				res.status(400).json({ error: 'Invalid or expired reset token' });
				return;
			}

			const user = await User.findByPk(decoded.id);
			if (!user) {
				logger.warn('User not found for reset token:', decoded.id);
				res.status(404).json({ error: 'User not found' });
				return;
			}

			logger.info('User found for password reset:', user.id, user.email);

			// Hash new password with bcrypt
			try {
				const saltRounds = 12; // High security salt rounds for production
				const hashedPassword = await bcrypt.hash(newPassword, saltRounds);
				logger.info('New password hashed successfully');

				// Update password
				await user.update({ password: hashedPassword });
				logger.info('Password updated successfully for user:', user.id);

				res.json({ 
					message: 'Password reset successful',
					success: true 
				});
			} catch (hashError) {
				logger.error('Error updating password:', hashError);
				res.status(500).json({ error: 'Failed to update password. Please try again.' });
				return;
			}
		} catch (error) {
			logger.error('Error in resetPassword:', error);
			next(error);
		}
	},

	logout: async (
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> => {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { userId } = req.user;
			const refreshToken = req.body.refreshToken;

			// 1. Invalidate the current access token
			const currentToken = req.headers.authorization?.split(' ')[1];
			if (currentToken) {
				await userController.invalidateAccessToken(currentToken);
			}

			// 2. Remove the refresh token from the user record
			if (refreshToken) {
				await userController.removeRefreshToken(userId, refreshToken);
			}

			// 3. Optionally terminate all user sessions
			const terminateAllSessions = req.body.terminateAllSessions || false;
			if (terminateAllSessions) {
				await userController.terminateAllSessions(userId);
			}

			// 4. Log the logout event
			await userController.logLogoutEvent(
				userId,
				'test_ip_for_development',
				req.headers['user-agent'] as string,
			);

			res.json({ message: 'Logout successful' });
		} catch (error) {
			logger.error('Error in logout:', error);
			next(error);
		}
	},

	invalidateAccessToken: async (token: string): Promise<void> => {
		// In a production environment, you'd want to use a distributed cache or database for token blacklisting
		// For this example, we'll just log it, but you should implement a proper blacklisting mechanism
		logger.info(`Token invalidated: ${token}`);
	},

	removeRefreshToken: async (
		userId: string,
		refreshToken: string,
	): Promise<void> => {
		await User.update(
			{ refreshToken: null },
			{ where: { id: userId, refreshToken: refreshToken } },
		);
	},

	terminateAllSessions: async (userId: string): Promise<void> => {
		await User.update({ refreshToken: null }, { where: { id: userId } });
	},

	logLogoutEvent: async (
		userId: string,
		ip: string,
		userAgent?: string,
	): Promise<void> => {
		// Log the logout event
		logger.info(
			`User logged out - User ID: ${userId}, IP: ${ip}, User Agent: ${userAgent}`,
		);

		// Update last login info in the user record
		await User.update(
			{
				lastLoginDate: new Date(),
				lastLoginIpAddress: ip,
				lastLoginDevice: userAgent,
			},
			{ where: { id: userId } },
		);
	},

	// Refresh token
	async refreshToken(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			const { error } = userValidators.refreshTokenSchema.validate(
				req.body,
			);
			if (error) {
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { refreshToken } = req.body;

			// Verify refresh token
			let decoded;
			try {
				decoded = jwt.verify(
					refreshToken,
					environment.REFRESH_TOKEN_SECRET,
				) as { id: string };
			} catch (error) {
				res.status(401).json({ error: 'Invalid refresh token' });
				return;
			}

			const user = await User.findByPk(decoded.id);
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}

			// Generate new access token
			const newAccessToken = jwt.sign(
				{ id: user.id },
				environment.JWT_SECRET,
				accessTokenOptions,
			);

			res.json({ accessToken: newAccessToken });
		} catch (error) {
			next(error);
		}
	},

	// Change password
	async changePassword(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { error } = userValidators.changePasswordSchema.validate(
				req.body,
			);
			if (error) {
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { currentPassword, newPassword } = req.body;
			const user = await User.findByPk(req.user.userId);
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}

			// Verify current password with bcrypt
			const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.password);
			if (!isCurrentPasswordValid) {
				res.status(400).json({
					error: 'Current password is incorrect',
				});
				return;
			}

			// Hash and update new password
			const saltRounds = 12; // High security salt rounds for production
			const hashedNewPassword = await bcrypt.hash(newPassword, saltRounds);
			await user.update({ password: hashedNewPassword });

			res.json({ message: 'Password changed successfully' });
		} catch (error) {
			next(error);
		}
	},

	// Send email verification
	async sendEmailVerification(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			console.log('sendEmailVerification called');
			if (!req.user) {
				console.log('No user in request');
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			console.log('User from request:', req.user);

			const user = await User.findByPk(req.user.userId);
			if (!user) {
				console.log('User not found');
				res.status(404).json({ error: 'User not found' });
				return;
			}

			const verificationToken = uuidv4();
			console.log('Generated verification token:', verificationToken);

			await user.update({ emailVerificationToken: verificationToken });
			await user.reload();
			console.log('User updated with verification token:', user.toJSON());

			// Send verification email
			await emailService.sendVerificationEmail(user, verificationToken);

			console.log('Verification email sent successfully');
			res.json({ message: 'Verification email sent' });
		} catch (error) {
			console.error('Error in sendEmailVerification:', error);
			next(error);
		}
	},

	// Verify email
	async verifyEmail(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			const { token } = req.params;
			console.log('Received verification token:', token);

			const user = await User.findOne({
				where: { emailVerificationToken: token },
			});
			console.log('User found:', user ? user.id : 'No user found');

			if (!user) {
				console.log('Invalid verification token');
				res.status(400).json({ error: 'Invalid verification token' });
				return;
			}

			await user.update({
				emailVerified: true,
				emailVerificationToken: null,
			});
			console.log('User updated, email verified for user:', user.id);

			res.json({ message: 'Email verified successfully' });
		} catch (error) {
			console.error('Error in verifyEmail:', error);
			next(error);
		}
	},
	// Enable 2FA
	enable2FA: async (
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> => {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const user = await User.findByPk(req.user.userId);
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}
			const secret = speakeasy.generateSecret({
				name: `Quirio:${user.email}`,
			});
			try {
				console.log(
					'User found:',
					user.toJSON(),
					'Generating 2FA secret',
				);
				// Generate 2FA secret

				// Update the user's twoFASecret
				user.twoFASecret = secret.base32;
				await user.save();

				console.log('2FA secret saved:', user.twoFASecret);
			} catch (error) {
				console.error('Error saving 2FA secret:', error);
				throw new Error('Failed to save 2FA secret');
			}

			console.log('2FA secret generated:', secret);

			let qrCodeUrl = '';
			try {
				if (!secret.otpauth_url) {
					console.error(
						'otpauth_url is missing from the generated secret',
					);
					throw new Error('Invalid 2FA secret format');
				}

				qrCodeUrl = await userController.generateQRCode(
					secret.otpauth_url,
				);
				console.log('QR code generated successfully');
			} catch (error) {
				console.error('Error generating QR code:', error);
				// Depending on your error handling strategy, you might want to throw this error
				// or continue with an empty qrCodeUrl
			}

			// Send 2FA setup email
			console.log('Sending 2FA setup email');
			try {
				await emailService.send2FASetupEmail(
					{ fullName: user.fullName, email: user.email },
					secret.base32,
					qrCodeUrl,
				);
				console.log('2FA setup email sent successfully');
			} catch (emailError) {
				console.error('Failed to send 2FA setup email:', emailError);
				// You might want to log this error or handle it differently
				// For now, we'll continue with the process even if the email fails
			}

			res.json({
				message: '2FA setup initiated',
				secret: secret.base32,
				qrCode: qrCodeUrl,
			});
		} catch (error) {
			next(error);
		}
	},

	async generateQRCode(otpAuthUrl: string): Promise<string> {
		return qrcode.toDataURL(otpAuthUrl);
	},

	// Verify 2FA token
	async verify2FAToken(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { token } = req.body;
			const user = await User.findByPk(req.user.userId);
			if (!user || !user.twoFASecret) {
				res.status(400).json({
					error: '2FA not enabled for this user',
				});
				return;
			}

			// Verify 2FA token
			const isValid = speakeasy.totp.verify({
				secret: user.twoFASecret,
				encoding: 'base32',
				token: token,
				window: 1, // Allows for 1 step before and after the current time
			});

			if (!isValid) {
				res.status(400).json({ error: 'Invalid 2FA token' });
				return;
			}

			// If this is the first successful verification, enable 2FA for the user
			if (!user.twoFAEnabled) {
				await user.update({ twoFAEnabled: true });
			}

			res.json({ message: '2FA token verified successfully' });
		} catch (error) {
			next(error);
		}
	},

	async complete2FASetup(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { token } = req.body;
			const user = await User.findByPk(req.user.userId);
			if (!user || !user.twoFASecret) {
				res.status(400).json({ error: '2FA setup not initiated' });
				return;
			}

			const isValid = speakeasy.totp.verify({
				secret: user.twoFASecret,
				encoding: 'base32',
				token: token,
				window: 1,
			});

			const recoveryCodes = generateRecoveryCodes();
			const hashedRecoveryCodes = await hashRecoveryCodes(recoveryCodes);

			if (isValid) {
				await user.update({
					twoFAEnabled: true,
					recoveryCodes: hashedRecoveryCodes,
				});
				res.json({
					message: '2FA setup completed successfully',
					recoveryCodes,
				});
			} else {
				res.status(400).json({ error: 'Invalid 2FA token' });
			}
		} catch (error) {
			next(error);
		}
	},

	async recover2FA(
		req: Request,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			const { error } = userValidators.verifyRecoveryCodeSchema.validate(
				req.body,
			);
			if (error) {
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const { email, recoveryCode } = req.body;

			const user = await User.findOne({ where: { email } });
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}

			if (!user.recoveryCodes) {
				res.status(400).json({
					error: 'No recovery codes found for this user',
				});
				return;
			}

			const isValidRecoveryCode = await verifyRecoveryCode(
				user.recoveryCodes,
				recoveryCode,
			);
			if (!isValidRecoveryCode) {
				res.status(401).json({ error: 'Invalid recovery code' });
				return;
			}

			// Remove the used recovery code
			const updatedRecoveryCodes = user.recoveryCodes.filter(
				async (code) => !(await bcrypt.compare(recoveryCode, code)),
			);

			// Disable 2FA
			await user.update({
				twoFAEnabled: false,
				twoFASecret: null,
				recoveryCodes: updatedRecoveryCodes,
			});

			// Generate new tokens
			const { accessToken, refreshToken } = generateTokens(user.id);

			res.json({
				message:
					'2FA disabled successfully. Please set up 2FA again for security.',
				user: {
					id: user.id,
					fullName: user.fullName,
					email: user.email,
				},
				token: accessToken,
				refreshToken,
			});
		} catch (error) {
			next(error);
		}
	},

	// Delete account
	async deleteAccount(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const user = await User.findByPk(req.user.userId);
			if (!user) {
				res.status(404).json({ error: 'User not found' });
				return;
			}

			// Implement account deletion logic
			// This might involve deleting or anonymizing user data
			await user.destroy();

			res.json({ message: 'Account deleted successfully' });
		} catch (error) {
			next(error);
		}
	},
};

// Helper functions
function generateTokens(userId: string) {
	const accessToken = jwt.sign({ id: userId }, environment.JWT_SECRET, accessTokenOptions);

	const refreshToken = jwt.sign(
		{ id: userId },
		environment.REFRESH_TOKEN_SECRET,
		{
			expiresIn: '7d',
		},
	);

	return { accessToken, refreshToken };
}

async function updateLastLogin(user: User, req: Request) {
	await user.update({
		lastLoginDate: new Date(),
		lastLoginIpAddress: req.ip,
		lastLoginDevice: req.get('User-Agent'),
	});
}

export default userController;
