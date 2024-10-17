import request from 'supertest';
import initApp from '../../testApp';
import Settings from '../../../src/models/settings.model';
import User from '../../../src/models/user.model';
import { sequelize } from '../../../src/config/database';
import { Application } from 'express';
import logger from '../../../src/lib/logger';

jest.setTimeout(30000); // Increase timeout to 30 seconds

describe('Settings Controller End-to-End Tests', () => {
	let app: Application;
	let authToken: string;
	let userId: string;

	beforeAll(async () => {
		try {
			app = await initApp();
			await sequelize.sync({ force: true });
		} catch (error) {
			logger.error('Error in test setup:', error);
			throw error;
		}
	});

	afterAll(async () => {
		logger.info('Starting afterAll cleanup…');
		try {
			await new Promise((resolve) => setTimeout(resolve, 500));
			await sequelize.close();
			await new Promise<void>((resolve, reject) => {
				app.listen().close((err) => {
					if (err) {
						logger.error('Error closing server:', err);
						reject(err);
					} else {
						logger.info('Server closed successfully');
						resolve();
					}
				});
			});
			logger.info('Cleanup completed successfully');
		} catch (error) {
			logger.error('Error in afterAll:', error);
			throw error;
		}
	});

	beforeEach(async () => {
		try {
			await Settings.destroy({
				where: {},
				truncate: true,
				cascade: true,
			});
			await User.destroy({ where: {}, truncate: true, cascade: true });

			const newUser = {
				fullName: 'John Doe',
				email: 'john@example.com',
				password: 'password123',
				phoneNumber: '1234567890',
			};

			await request(app).post('/v1/users/register').send(newUser);

			const initiateLoginResponse = await request(app)
				.post('/v1/users/initiate-login')
				.send({ email: 'john@example.com' })
				.expect(200);

			userId = initiateLoginResponse.body.userId;

			const loginResponse = await request(app)
				.post('/v1/users/password-login')
				.send({ userId, password: 'password123' });

			authToken = loginResponse.body.token;

			logger.info('User created:', userId);
			logger.info('Auth token:', authToken);

			const defaultSettings = {
				userId,
				appearanceSettings: { theme: 'light' },
				notificationSettings: {
					generalNotifications: 'all',
					emailNotifications: {
						communicationEmails: true,
						marketingEmails: false,
						socialEmails: false,
						securityEmails: true,
					},
					mobileNotifications: {
						notifyForAll: true,
						notifyForDirect: false,
						notifyForNone: false,
					},
				},
				emailPreferences: {
					communicationEmails: true,
					marketingEmails: false,
					socialEmails: false,
					securityEmails: true,
				},
				mobileSettings: {
					theme: 'light',
					notificationPreferences: 'all',
				},
			};

			const settingsResponse = await request(app)
				.post('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`)
				.send(defaultSettings);
			logger.info('Settings created:', settingsResponse.body);
		} catch (error) {
			logger.error('Error in beforeEach:', error);
			throw error;
		}
	});

	describe('Get Settings', () => {
		it('should retrieve settings successfully', async () => {
			const response = await request(app)
				.get('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`);

			expect(response.status).toBe(200);
			expect(response.body).toHaveProperty('userId', userId);
			expect(response.body).toHaveProperty('appearanceSettings');
			expect(response.body).toHaveProperty('notificationSettings');
			expect(response.body).toHaveProperty('emailPreferences');
			expect(response.body).toHaveProperty('mobileSettings');
		});

		it('should return 401 if unauthorized', async () => {
			const response = await request(app).get('/v1/settings');

			expect(response.status).toBe(401);
			expect(response.body).toHaveProperty('error', 'Unauthorized');
		});

		it('should return 404 if settings not found', async () => {
			await Settings.destroy({ where: { userId } });

			const response = await request(app)
				.get('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`);

			expect(response.status).toBe(404);
			expect(response.body).toHaveProperty('error', 'Settings not found');
		});
	});

	describe('Update Settings', () => {
		it('should update settings successfully', async () => {
			const updatedSettings = {
				appearanceSettings: { theme: 'dark' },
				notificationSettings: {
					generalNotifications: 'direct',
					emailNotifications: {
						communicationEmails: false,
						marketingEmails: true,
						socialEmails: true,
						securityEmails: true,
					},
					mobileNotifications: {
						notifyForAll: false,
						notifyForDirect: true,
						notifyForNone: false,
					},
				},
			};

			const response = await request(app)
				.put('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`)
				.send(updatedSettings);

			expect(response.status).toBe(200);
			expect(response.body).toHaveProperty(
				'message',
				'Settings updated successfully',
			);
			expect(response.body.settings).toHaveProperty(
				'appearanceSettings.theme',
				'dark',
			);
			expect(response.body.settings.notificationSettings).toMatchObject(
				updatedSettings.notificationSettings,
			);
		});

		it('should return 401 if unauthorized', async () => {
			const response = await request(app)
				.put('/v1/settings')
				.send({ appearanceSettings: { theme: 'dark' } });

			expect(response.status).toBe(401);
			expect(response.body).toHaveProperty('error', 'Unauthorized');
		});

		it('should return 400 for invalid data', async () => {
			const invalidSettings = {
				appearanceSettings: { theme: 'blue' }, // Invalid theme value
			};

			const response = await request(app)
				.put('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`)
				.send(invalidSettings);

			expect(response.status).toBe(400);
			expect(response.body).toHaveProperty('error');
			expect(response.body.error).toContain(
				'must be one of [light, dark]',
			);
		});

		it('should return 404 if settings not found', async () => {
			await Settings.destroy({ where: { userId } });

			const response = await request(app)
				.put('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`)
				.send({ appearanceSettings: { theme: 'dark' } });

			expect(response.status).toBe(404);
			expect(response.body).toHaveProperty('error', 'Settings not found');
		});
	});

	describe('Create Settings', () => {
		it('should create settings for a new user successfully', async () => {
			await Settings.destroy({ where: { userId } });

			const newSettings = {
				userId,
				appearanceSettings: { theme: 'dark' },
				notificationSettings: {
					generalNotifications: 'all',
					emailNotifications: {
						communicationEmails: true,
						marketingEmails: false,
						socialEmails: false,
						securityEmails: true,
					},
					mobileNotifications: {
						notifyForAll: true,
						notifyForDirect: false,
						notifyForNone: false,
					},
				},
				emailPreferences: {
					communicationEmails: true,
					marketingEmails: false,
					socialEmails: false,
					securityEmails: true,
				},
				mobileSettings: {
					theme: 'dark',
					notificationPreferences: 'all',
				},
			};

			const response = await request(app)
				.post('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`)
				.send(newSettings);

			expect(response.status).toBe(201);
			expect(response.body).toHaveProperty('userId', userId);
			expect(response.body).toHaveProperty(
				'appearanceSettings.theme',
				'dark',
			);
		});

		it('should return 401 if unauthorized', async () => {
			const response = await request(app).post('/v1/settings').send({});

			expect(response.status).toBe(401);
			expect(response.body).toHaveProperty('error', 'Unauthorized');
		});

		it('should return 400 for invalid data', async () => {
			const invalidSettings = {
				userId,
				appearanceSettings: { theme: 'invalid' },
			};

			const response = await request(app)
				.post('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`)
				.send(invalidSettings);

			expect(response.status).toBe(400);
			expect(response.body).toHaveProperty('error');
		});

		it('should return 409 if settings already exist', async () => {
			const existingSettings = await Settings.findOne({
				where: { userId },
			});
			expect(existingSettings).not.toBeNull();

			const newSettings = {
				userId,
				appearanceSettings: { theme: 'light' },
				notificationSettings: {
					generalNotifications: 'all',
					emailNotifications: {
						communicationEmails: true,
						marketingEmails: false,
						socialEmails: false,
						securityEmails: true,
					},
					mobileNotifications: {
						notifyForAll: true,
						notifyForDirect: false,
						notifyForNone: false,
					},
				},
				emailPreferences: {
					communicationEmails: true,
					marketingEmails: false,
					socialEmails: false,
					securityEmails: true,
				},
				mobileSettings: {
					theme: 'light',
					notificationPreferences: 'all',
				},
			};

			const response = await request(app)
				.post('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`)
				.send(newSettings);

			expect(response.status).toBe(409);
			expect(response.body).toHaveProperty(
				'error',
				'Settings already exist for this user',
			);
		});
	});

	describe('Delete Settings', () => {
		it('should delete settings successfully', async () => {
			const response = await request(app)
				.delete('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`);

			expect(response.status).toBe(200);
			expect(response.body).toHaveProperty(
				'message',
				'Settings deleted successfully',
			);

			const settings = await Settings.findOne({ where: { userId } });
			expect(settings).toBeNull();
		});

		it('should return 401 if unauthorized', async () => {
			const response = await request(app).delete('/v1/settings');

			expect(response.status).toBe(401);
			expect(response.body).toHaveProperty('error', 'Unauthorized');
		});

		it('should return 404 if settings not found', async () => {
			await Settings.destroy({ where: { userId } });

			const response = await request(app)
				.delete('/v1/settings')
				.set('Authorization', `Bearer ${authToken}`);

			expect(response.status).toBe(404);
			expect(response.body).toHaveProperty('error', 'Settings not found');
		});
	});
});
