import { Response, NextFunction } from 'express';
import { Settings, SettingsCreationAttributes } from '../models/settings.model';
import logger from '../lib/logger'; // Assuming you have a logger set up
import { AuthenticatedRequest } from '../controllers/userController';
import settingsValidators from '../validators/settingsValidators';

const settingsController = {
	// Get settings for the authenticated user
	async getSettings(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('getSettings function called');

			if (!req.user) {
				logger.warn('Unauthorized access attempt to getSettings');
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const settings = await Settings.findOne({
				where: { userId: req.user.userId },
			});
			if (!settings) {
				logger.warn(
					`Settings not found for userId: ${req.user.userId}`,
				);
				res.status(404).json({ error: 'Settings not found' });
				return;
			}

			logger.info(
				`Settings retrieved successfully for userId: ${req.user.userId}`,
			);
			res.json(settings);
		} catch (error) {
			logger.error('Error in getSettings:', error);
			next(error);
		}
	},

	// Update settings for the authenticated user
	async updateSettings(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('updateSettings function called');

			if (!req.user) {
				logger.warn('Unauthorized access attempt to updateSettings');
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { error } = settingsValidators.updateSettingsSchema.validate(
				req.body,
			);
			if (error) {
				logger.warn('Validation failed:', error.details[0].message);
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const {
				appearanceSettings,
				notificationSettings,
				emailPreferences,
				mobileSettings,
			} = req.body;

			const settings = await Settings.findOne({
				where: { userId: req.user.userId },
			});
			if (!settings) {
				logger.warn(
					`Settings not found for userId: ${req.user.userId}`,
				);
				res.status(404).json({ error: 'Settings not found' });
				return;
			}

			await settings.update({
				appearanceSettings:
					appearanceSettings || settings.appearanceSettings,
				notificationSettings:
					notificationSettings || settings.notificationSettings,
				emailPreferences: emailPreferences || settings.emailPreferences,
				mobileSettings: mobileSettings || settings.mobileSettings,
			});

			logger.info(
				`Settings updated successfully for userId: ${req.user.userId}`,
			);
			res.json({ message: 'Settings updated successfully', settings });
		} catch (error) {
			logger.error('Error in updateSettings:', error);
			next(error);
		}
	},

	// Create settings for a new user
	async createSettings(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('createSettings function called');

			if (!req.user) {
				logger.warn('Unauthorized access attempt to createSettings');
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			logger.info('Request body:', req.body);

			const { error } = settingsValidators.createSettingsSchema.validate(
				req.body,
			);
			if (error) {
				logger.warn('Validation failed:', error.details[0].message);
				res.status(400).json({ error: error.details[0].message });
				return;
			}

			const existingSettings = await Settings.findOne({
				where: { userId: req.user.userId },
			});
			logger.info('Existing settings:', existingSettings);

			if (existingSettings) {
				logger.warn(
					`Settings already exist for userId: ${req.user.userId}`,
				);
				res.status(409).json({
					error: 'Settings already exist for this user',
				});
				return;
			}

			const newSettings: SettingsCreationAttributes = {
				userId: req.user.userId,
				...req.body,
			};

			const settings = await Settings.create(newSettings);
			logger.info(
				`Settings created successfully for userId: ${req.user.userId}`,
			);
			res.status(201).json(settings);
		} catch (error) {
			logger.error('Error in createSettings:', error);
			next(error);
		}
	},

	// Delete settings for a user
	async deleteSettings(
		req: AuthenticatedRequest,
		res: Response,
		next: NextFunction,
	): Promise<void> {
		try {
			logger.info('deleteSettings function called');

			if (!req.user) {
				logger.warn('Unauthorized access attempt to deleteSettings');
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const settings = await Settings.findOne({
				where: { userId: req.user.userId },
			});
			if (!settings) {
				logger.warn(
					`Settings not found for userId: ${req.user.userId}`,
				);
				res.status(404).json({ error: 'Settings not found' });
				return;
			}

			await settings.destroy();
			logger.info(
				`Settings deleted successfully for userId: ${req.user.userId}`,
			);
			res.json({ message: 'Settings deleted successfully' });
		} catch (error) {
			logger.error('Error in deleteSettings:', error);
			next(error);
		}
	},
};

export default settingsController;
