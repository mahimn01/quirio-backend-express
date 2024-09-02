import request from 'supertest';
import initApp from '../../testApp'; // Adjust the import path as needed
import User from '../../../src/models/user.model';
import environment from '../../../src/config/environment';
import { encrypt } from '../../../src/lib/crypto';
import jwt from 'jsonwebtoken';
import speakeasy from 'speakeasy';
import emailService from '../../../src/lib/emailService';
import { sequelize } from '../../../src/config/database'; // Import your Sequelize instance
import { Application } from 'express';
import logger from '../../../src/lib/logger';

// Mock email service
jest.mock('../../../src/lib/emailService', () => ({
	sendWelcomeEmail: jest.fn(),
	sendPasswordResetEmail: jest.fn(),
	sendVerificationEmail: jest.fn().mockImplementation((user, token) => {
		console.log('Mock sendVerificationEmail called with token:', token);
		return Promise.resolve();
	}),
	send2FASetupEmail: jest
		.fn()
		.mockImplementation((user, twoFASecret, qrCodeUrl) => {
			console.log('Mock send2FASetupEmail called');
			console.log('2FA Secret:', twoFASecret);
			console.log('QR Code URL:', qrCodeUrl);
			return Promise.resolve({
				messageId: 'mock-message-id',
				response: 'mock-response',
			});
		}),
}));

describe('User Controller End-to-End Tests', () => {
	let app: Application;
	let authToken: string;

	beforeAll(async () => {
		try {
			app = await initApp();
			// Sync all models with the database
			await sequelize.sync({ force: true });
		} catch (error) {
			console.error('Error in test setup:', error);
			throw error;
		}
	});

	afterAll(async () => {
		console.log('Starting afterAll cleanup...');
		try {
			console.log('Waiting for pending operations...');
			await new Promise((resolve) => setTimeout(resolve, 500));

			console.log('Closing database connection...');
			await sequelize.close();

			console.log('Closing Express server...');
			await new Promise<void>((resolve, reject) => {
				app.listen().close((err) => {
					if (err) {
						console.error('Error closing server:', err);
						reject(err);
					} else {
						console.log('Server closed successfully');
						resolve();
					}
				});
			});

			console.log('Cleanup completed successfully');
		} catch (error) {
			console.error('Error in afterAll:', error);
			throw error;
		}
	});

	afterEach(async () => {
		try {
			await User.destroy({
				where: {},
				truncate: true,
				cascade: true,
				force: true,
			});
			console.log('Users table truncated successfully');
		} catch (error) {
			console.error('Error in AfterEach:', error);
			throw error;
		}
	});

	describe('User Registration', () => {
		it('should register a new user successfully', async () => {
			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
				licenseNumber: 'LIC123456',
				agencyAffiliation: 'Real Estate Co.',
			};

			const response = await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(201);

			logger.info('Response status:', response.status);
			logger.info('Response body:', response.body);

			expect(response.body).toHaveProperty(
				'message',
				'User registered successfully',
			);
			expect(response.body).toHaveProperty('user');
			expect(response.body.user).toHaveProperty('id');
			expect(response.body.user.fullName).toBe(newUser.fullName);
			expect(response.body.user.email).toBe(newUser.email);
			expect(response.body).toHaveProperty('token');

			expect(emailService.sendWelcomeEmail).toHaveBeenCalled();
		});

		it('should not register a user with an existing email', async () => {
			// First, register a user
			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
				licenseNumber: 'LIC123456',
				agencyAffiliation: 'Real Estate Co.',
			};

			await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(201);

			// Then try to register the same user again
			const response = await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(400);

			expect(response.body).toHaveProperty(
				'error',
				'User with this email already exists',
			);
		});
	});

	describe('User Login', () => {
		it('should login successfully with correct credentials', async () => {
			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
			};

			await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(201);

			const loginCredentials = {
				email: 'john@example.com',
				password: 'password123',
			};

			const response = await request(app)
				.post('/v1/users/login')
				.send(loginCredentials)
				.expect(200);

			authToken = response.body.token; // Set the authToken here
			console.log('authToken for loggedIn User:', authToken);

			expect(response.body).toHaveProperty('message', 'Login successful');
			expect(response.body).toHaveProperty('user');
			expect(response.body).toHaveProperty('token');
		});

		it('should not login with incorrect password', async () => {
			const wrongCredentials = {
				email: 'john@example.com',
				password: 'wrongpassword',
			};

			const response = await request(app)
				.post('/v1/users/login')
				.send(wrongCredentials)
				.expect(401);

			expect(response.body).toHaveProperty(
				'error',
				'Invalid email or password',
			);
		});

		it('should not login with non-existent email', async () => {
			const nonExistentUser = {
				email: 'nonexistent@example.com',
				password: 'somepassword',
			};

			const response = await request(app)
				.post('/v1/users/login')
				.send(nonExistentUser)
				.expect(401);

			expect(response.body).toHaveProperty(
				'error',
				'Invalid email or password',
			);
		});
	});

	describe('User Profile', () => {
		beforeEach(async () => {
			// Register and login a user before each test in this describe block
			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
			};

			await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(201);

			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'john@example.com', password: 'password123' })
				.expect(200);

			authToken = loginResponse.body.token;
		});

		it('should get user profile successfully', async () => {
			const response = await request(app)
				.get('/v1/users/profile')
				.set('Authorization', `Bearer ${authToken}`)
				.expect(200);

			expect(response.body).toHaveProperty('fullName', 'John Doe');
			expect(response.body).toHaveProperty('email', 'john@example.com');
			expect(response.body).not.toHaveProperty('password');
		});

		it('should update user profile successfully', async () => {
			const updatedProfile = {
				fullName: 'John Updated Doe',
				phoneNumber: '9876543210',
				licenseNumber: 'LIC987654',
				agencyAffiliation: 'Updated Real Estate Co.',
			};

			const response = await request(app)
				.put('/v1/users/profile')
				.set('Authorization', `Bearer ${authToken}`)
				.send(updatedProfile)
				.expect(200);

			expect(response.body).toHaveProperty(
				'message',
				'Profile updated successfully',
			);
			expect(response.body.user).toHaveProperty(
				'fullName',
				updatedProfile.fullName,
			);
			expect(response.body.user).toHaveProperty(
				'phoneNumber',
				updatedProfile.phoneNumber,
			);
		});

		it('should not update profile without authentication', async () => {
			const updatedProfile = {
				fullName: 'Unauthorized Update',
			};

			const response = await request(app)
				.put('/v1/users/profile')
				.send(updatedProfile)
				.expect(401);

			expect(response.body).toHaveProperty('error', 'Unauthorized');
		});
	});

	describe('Password Reset', () => {
		const testUserEmail = 'john@example.com';

		beforeEach(async () => {
			// Create a user before each test in this describe block
			await User.create({
				fullName: 'John Doe',
				email: testUserEmail,
				password: encrypt('password123', environment.ENCRYPTION_SECRET),
				phoneNumber: '1234567890',
				// Add other required fields
			});
		});

		it('should request password reset successfully', async () => {
			const resetRequest = {
				email: testUserEmail,
			};

			const response = await request(app)
				.post('/v1/users/request-password-reset')
				.send(resetRequest)
				.expect(200);

			expect(response.body).toHaveProperty(
				'message',
				'Password reset email sent',
			);
			expect(emailService.sendPasswordResetEmail).toHaveBeenCalled();
		});

		it('should reset password successfully', async () => {
			// Find the user created in beforeEach
			const user = await User.findOne({
				where: { email: testUserEmail },
			});

			if (!user) {
				throw new Error('Test user not found');
			}

			// Generate a valid reset token
			const resetToken = jwt.sign(
				{ id: user.id },
				environment.JWT_SECRET,
				{ expiresIn: '1h' },
			);

			const resetPassword = {
				token: resetToken,
				newPassword: 'newpassword123',
			};

			const response = await request(app)
				.post('/v1/users/reset-password')
				.send(resetPassword)
				.expect(200);

			expect(response.body).toHaveProperty(
				'message',
				'Password reset successful',
			);
		});

		it('should not reset password with invalid token', async () => {
			const invalidReset = {
				token: 'invalidtoken',
				newPassword: 'newpassword123',
			};

			const response = await request(app)
				.post('/v1/users/reset-password')
				.send(invalidReset)
				.expect(400);

			expect(response.body).toHaveProperty('error');
		});
	});

	describe('Email Verification', () => {
		async function setupUserAndGetToken() {
			// Clear the database
			await User.destroy({ truncate: true, cascade: true });

			// Register a new user
			const registerResponse = await request(app)
				.post('/v1/users/register')
				.send({
					fullName: 'John Doe',
					email: 'john@example.com',
					password: 'password123',
					phoneNumber: '1234567890',
				});

			console.log('Register response:', registerResponse.body);

			// Login to get a fresh auth token
			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'john@example.com', password: 'password123' });

			console.log('Login response:', loginResponse.body);

			if (!loginResponse.body.token) {
				throw new Error('No access token in login response');
			}

			return loginResponse.body.token;
		}

		it('should send verification email successfully', async () => {
			const authToken = await setupUserAndGetToken();
			console.log('Auth token for verify email:', authToken);

			const response = await request(app)
				.post('/v1/users/send-email-verification')
				.set('Authorization', `Bearer ${authToken}`)
				.expect(200);

			console.log('Send verification email response:', response.body);
			expect(response.body).toHaveProperty(
				'message',
				'Verification email sent',
			);

			// Verify that the token is stored in the database
			const user = await User.findOne({
				where: { email: 'john@example.com' },
			});
			console.log(
				'User after sending verification email:',
				user?.toJSON(),
			);

			expect(user?.emailVerificationToken).toBeTruthy();
		});

		it('should verify email successfully', async () => {
			const authToken = await setupUserAndGetToken();
			console.log('Auth token for verify email:', authToken);

			// First, send verification email to get the token
			const sendVerificationResponse = await request(app)
				.post('/v1/users/send-email-verification')
				.set('Authorization', `Bearer ${authToken}`)
				.expect(200);

			console.log(
				'Send verification response:',
				sendVerificationResponse.body,
			);

			// Get the updated user with the verification token
			const user = await User.findOne({
				where: { email: 'john@example.com' },
			});
			console.log(
				'User after sending verification email:',
				user?.toJSON(),
			);

			if (!user || !user.emailVerificationToken) {
				throw new Error('User not found or verification token not set');
			}

			const verificationToken = user.emailVerificationToken;

			const response = await request(app)
				.get(`/v1/users/verify-email/${verificationToken}`)
				.expect(200);

			console.log('Verify email response:', response.body);

			expect(response.body).toHaveProperty(
				'message',
				'Email verified successfully',
			);

			// Check if the user's email is marked as verified in the database
			const updatedUser = await User.findOne({ where: { id: user.id } });
			console.log(
				'Updated user after verification:',
				updatedUser?.toJSON(),
			);

			expect(updatedUser?.emailVerified).toBe(true);
			expect(updatedUser?.emailVerificationToken).toBeNull();
		});

		it('should not verify email with invalid token', async () => {
			const response = await request(app)
				.get('/v1/users/verify-email/invalidtoken')
				.expect(400);

			expect(response.body).toHaveProperty(
				'error',
				'Invalid verification token',
			);
		});
	});

	describe('Two-Factor Authentication', () => {
		let authToken: string;
		let userId: string;
		let twoFASecret: string;

		beforeEach(async () => {
			try {
				console.log('Starting 2FA setup...');
				// Register a new user
				const registerResponse = await request(app)
					.post('/v1/users/register')
					.send({
						fullName: 'John Doe',
						email: 'john@example.com',
						password: 'password123',
						phoneNumber: '1234567890',
					})
					.expect(201);

				console.log('Register response:', registerResponse.body);
				userId = registerResponse.body.user.id;
				authToken = registerResponse.body.token; // Assuming registration returns a token

				// Enable 2FA
				const enable2FAResponse = await request(app)
					.post('/v1/users/enable-2fa')
					.set('Authorization', `Bearer ${authToken}`)
					.expect(200);

				console.log('Enable 2FA response:', enable2FAResponse.body);
				twoFASecret = enable2FAResponse.body.secret;

				// Complete 2FA setup
				const setupToken = speakeasy.totp({
					secret: twoFASecret,
					encoding: 'base32',
				});

				await request(app)
					.post('/v1/users/complete-2fa-setup')
					.set('Authorization', `Bearer ${authToken}`)
					.send({ token: setupToken })
					.expect(200);

				// Login
				const loginResponse = await request(app)
					.post('/v1/users/login')
					.send({
						email: 'john@example.com',
						password: 'password123',
					})
					.expect(200);

				console.log('Login response:', loginResponse.body);

				// Verify 2FA login
				const twoFACode = speakeasy.totp({
					secret: twoFASecret,
					encoding: 'base32',
				});

				const verify2FAResponse = await request(app)
					.post('/v1/users/verify-2fa-login')
					.send({
						userId: userId,
						twoFACode: twoFACode,
						password: 'password123',
						email: 'john@example.com',
					})
					.expect(200);

				console.log(
					'Verify 2FA and Login response:',
					verify2FAResponse.body,
				);
				authToken = verify2FAResponse.body.token;
			} catch (error) {
				console.error('Error in beforeEach:', error);
				throw error;
			}
		});

		it('should require 2FA after it has been enabled', async () => {
			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({
					email: 'john@example.com',
					password: 'password123',
				})
				.expect(200);

			expect(loginResponse.body.requiresTwoFA).toBe(true);
			expect(loginResponse.body.userId).toBe(userId);
		});

		it('should verify 2FA token successfully', async () => {
			const token = speakeasy.totp({
				secret: twoFASecret,
				encoding: 'base32',
			});

			console.log('Generated 2FA token:', token);

			const response = await request(app)
				.post('/v1/users/verify-2fa')
				.set('Authorization', `Bearer ${authToken}`)
				.send({ token })
				.expect(200);

			console.log('Verify 2FA response:', response.body);
			expect(response.body).toHaveProperty(
				'message',
				'2FA token verified successfully',
			);
		});

		it('should not verify invalid 2FA token', async () => {
			const response = await request(app)
				.post('/v1/users/verify-2fa')
				.set('Authorization', `Bearer ${authToken}`)
				.send({ token: 'invalid_token' })
				.expect(400);

			console.log('Invalid 2FA token response:', response.body);
			expect(response.body).toHaveProperty('error', 'Invalid 2FA token');
		});

		it('should handle case when 2FA is not yet enabled', async () => {
			// Register a new user without enabling 2FA
			const newUserResponse = await request(app)
				.post('/v1/users/register')
				.send({
					fullName: 'Jane Doe',
					email: 'jane@example.com',
					password: 'password456',
					phoneNumber: '9876543210',
				})
				.expect(201);

			console.log('New user response:', newUserResponse.body);

			// Login with the new user (should not require 2FA)
			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'jane@example.com', password: 'password456' })
				.expect(200);

			console.log(
				'Login response for user without 2FA:',
				loginResponse.body,
			);
			expect(loginResponse.body.requiresTwoFA).toBeUndefined();
			const newAuthToken = loginResponse.body.token;

			const response = await request(app)
				.post('/v1/users/verify-2fa')
				.set('Authorization', `Bearer ${newAuthToken}`)
				.send({ token: '123456' })
				.expect(400);

			console.log('2FA not enabled response:', response.body);
			expect(response.body).toHaveProperty(
				'error',
				'2FA not enabled for this user',
			);
		});

		// afterEach(async () => {
		// 	try {
		// 		// Clean up: delete the test users
		// 		await User.destroy({ where: { email: 'john@example.com' } });
		// 		await User.destroy({ where: { email: 'jane@example.com' } });
		// 		console.log('Test users deleted successfully - for the 2FA tests');
		// 	} catch (error) {
		// 		console.error('Error in afterEach:', error);
		// 	}
		// });
	});

	describe('Refresh Token', () => {
		let refreshToken: string;

		beforeEach(async () => {
			// Register and login a user
			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
			};

			await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(201);

			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'john@example.com', password: 'password123' })
				.expect(200);

			authToken = loginResponse.body.token;
			refreshToken = loginResponse.body.refreshToken;
		});

		it('should refresh token successfully', async () => {
			const response = await request(app)
				.post('/v1/users/refresh-token')
				.send({ refreshToken })
				.expect(200);

			expect(response.body).toHaveProperty('accessToken');
		});

		it('should not refresh token with invalid refresh token', async () => {
			const response = await request(app)
				.post('/v1/users/refresh-token')
				.send({ refreshToken: 'invalid_refresh_token' })
				.expect(401);

			expect(response.body).toHaveProperty(
				'error',
				'Invalid refresh token',
			);
		});
	});

	describe('Change Password', () => {
		beforeEach(async () => {
			// Register and login a user before each test in this describe block
			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
			};

			await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(201);

			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'john@example.com', password: 'password123' })
				.expect(200);

			authToken = loginResponse.body.token;
		});

		it('should change password successfully', async () => {
			const changePasswordData = {
				currentPassword: 'password123',
				newPassword: 'newpassword123',
			};

			const response = await request(app)
				.put('/v1/users/change-password')
				.set('Authorization', `Bearer ${authToken}`)
				.send(changePasswordData)
				.expect(200);

			expect(response.body).toHaveProperty(
				'message',
				'Password changed successfully',
			);

			// Try logging in with the new password
			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'john@example.com', password: 'newpassword123' })
				.expect(200);

			expect(loginResponse.body).toHaveProperty('token');
		});

		it('should not change password with incorrect current password', async () => {
			const changePasswordData = {
				currentPassword: 'wrongpassword',
				newPassword: 'newpassword123',
			};

			const response = await request(app)
				.put('/v1/users/change-password')
				.set('Authorization', `Bearer ${authToken}`)
				.send(changePasswordData)
				.expect(400);

			expect(response.body).toHaveProperty(
				'error',
				'Current password is incorrect',
			);
		});
	});

	describe('Delete Account', () => {
		beforeEach(async () => {
			// Register and login a user before each test in this describe block
			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
			};

			await request(app)
				.post('/v1/users/register')
				.send(newUser)
				.expect(201);

			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'john@example.com', password: 'password123' })
				.expect(200);

			authToken = loginResponse.body.token;
		});

		it('should delete account successfully', async () => {
			const response = await request(app)
				.delete('/v1/users/delete-account')
				.set('Authorization', `Bearer ${authToken}`)
				.expect(200);

			expect(response.body).toHaveProperty(
				'message',
				'Account deleted successfully',
			);

			// Try to login with the deleted account
			const loginResponse = await request(app)
				.post('/v1/users/login')
				.send({ email: 'john@example.com', password: 'password123' })
				.expect(401);

			expect(loginResponse.body).toHaveProperty(
				'error',
				'Invalid email or password',
			);
		});

		it('should not delete account without authentication', async () => {
			const response = await request(app)
				.delete('/v1/users/delete-account')
				.expect(401);

			expect(response.body).toHaveProperty('error', 'Unauthorized');
		});
	});
});
