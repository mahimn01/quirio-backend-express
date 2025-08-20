import { Request, Response } from 'express';
import db from '../models';
import rivuletAI from '../lib/rivuletAI';
import clientValidators from '../validators/clientValidators';
import enhancedClientValidators from '../validators/enhancedClientValidators';
import logger from '../lib/logger';
import encryptionService from '../services/encryptionService';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
	};
}

/**
 * Auto-calculate isSellingCurrentHome if not explicitly provided by frontend
 * Logic: If homeBeingSold and currentHome are the same (and not empty), then true
 * Otherwise false. Respects explicit frontend values.
 */
function calculateIsSellingCurrentHome(
	homeBeingSold?: string | null,
	currentHome?: string | null,
	explicitValue?: boolean | null
): boolean | null {
	// If frontend explicitly provided a value, respect it
	if (explicitValue !== undefined && explicitValue !== null) {
		return explicitValue;
	}

	// Auto-calculate logic
	// Both must be truthy (not null, undefined, or empty string) and equal
	if (
		homeBeingSold && 
		currentHome && 
		homeBeingSold.trim() !== '' && 
		currentHome.trim() !== '' &&
		homeBeingSold.trim() === currentHome.trim()
	) {
		return true;
	}

	// All other cases: different values, one/both empty, one/both null
	return false;
}

const clientController = {
	// Create a new client with enhanced validation
	async createClient(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user || !req.user.userId) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			logger.info('Creating client with enhanced validation');
			logger.info('Request body:', { ...req.body, email: '[PROTECTED]', phoneNumber: '[PROTECTED]' });

			// Step 1: Enhanced validation with real-time email and phone verification
			const validationResult = await enhancedClientValidators.validateCreateClient(req.body);
			
			if (!validationResult.isValid) {
				logger.warn('Client creation validation failed:', validationResult.errors);
				res.status(400).json({
					error: 'Validation failed',
					details: validationResult.errors,
					warnings: validationResult.warnings,
				});
				return;
			}

			// Log any warnings for monitoring
			if (validationResult.warnings.length > 0) {
				logger.warn('Client creation validation warnings:', validationResult.warnings);
			}

			logger.info('Enhanced validation passed for client creation');

			// Step 2: Check if client already exists (email and phone number)
			const existingClient = await db.Client.findOne({
				where: { email: validationResult.data.email },
			});
			if (existingClient) {
				logger.warn('Client already exists with email:', validationResult.data.email);
				res.status(409).json({
					error: 'A client with this email already exists',
					field: 'email',
					code: 'CLIENT_EXISTS',
				});
				return;
			}

			// Check for existing phone number if provided (handle encrypted phone numbers)
			if (validationResult.data.phoneNumber) {
				const originalPhoneNumber = req.body.phoneNumber; // Original unformatted version
				const allClients = await db.Client.findAll({
					attributes: ['id', 'phoneNumber', 'email'],
				});
				
				// Check if any existing client has the same phone number (encrypted comparison)
				const existingPhoneClient = allClients.find(client => {
					const clientPhone = client.phoneNumber || null;
					const validatedPhone = validationResult.data.phoneNumber || null;
					const originalPhone = originalPhoneNumber || null;
					
					return encryptionService.secureCompare(clientPhone, validatedPhone) ||
						   encryptionService.secureCompare(clientPhone, originalPhone);
				});
				
				if (existingPhoneClient) {
					logger.warn('Client with this phone number already exists:', { 
						formatted: validationResult.data.phoneNumber, 
						original: originalPhoneNumber,
						existingClientId: existingPhoneClient.id
					});
					res.status(409).json({
						error: 'A client with this phone number already exists',
						field: 'phoneNumber',
						code: 'CLIENT_PHONE_EXISTS',
					});
					return;
				}
			}

			// Step 3: Auto-calculate isSellingCurrentHome if not explicitly provided
			const clientData = {
				...validationResult.data, // Use validated and formatted data
				realtorId: req.user.userId,
				isSellingCurrentHome: calculateIsSellingCurrentHome(
					validationResult.data.homeBeingSold,
					validationResult.data.currentHome,
					validationResult.data.isSellingCurrentHome
				)
			};

			logger.info('Creating client with validated data');

			// Step 4: Create client
			const newClient = await db.Client.create(clientData);

			// Step 5: Prepare response with validation warnings if any
			const response: any = {
				...newClient.toJSON(),
			};

			// Include warnings in response for realtor awareness
			if (validationResult.warnings.length > 0) {
				response.validationWarnings = validationResult.warnings;
			}

			logger.info('Client created successfully:', newClient.id);
			res.status(201).json(response);
		} catch (error: any) {
			logger.error('Error creating client:', error);
			
			// Handle specific constraint violations
			if (error.name === 'SequelizeUniqueConstraintError') {
				const constraintError = error.errors?.[0];
				if (constraintError) {
					const field = constraintError.path;
					const value = constraintError.value;
					
					if (field === 'email') {
						logger.warn('Email constraint violation during client creation:', value);
						res.status(409).json({
							error: 'A client with this email already exists',
							field: 'email',
							code: 'CLIENT_EXISTS',
						});
					} else if (field === 'phone_number') {
						logger.warn('Phone number constraint violation during client creation:', value);
						res.status(409).json({
							error: 'A client with this phone number already exists',
							field: 'phoneNumber',
							code: 'CLIENT_PHONE_EXISTS',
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
						error: 'A client with this information already exists',
						code: 'UNIQUE_CONSTRAINT_ERROR',
					});
				}
			} else if (error.name === 'SequelizeValidationError' && error.errors) {
				res.status(400).json({
					error: 'Database validation error',
					details: error.errors.map(
						(e: { path: string; value: unknown }) =>
							`${e.path}: ${String(e.value)} is invalid`,
					),
					code: 'DATABASE_VALIDATION_ERROR',
				});
			} else if (error.name === 'SequelizeForeignKeyConstraintError') {
				res.status(400).json({
					error: 'Invalid realtor ID',
					details: 'The specified realtor does not exist',
					code: 'INVALID_REALTOR_ID',
				});
			} else {
				res.status(500).json({
					error: 'An unexpected error occurred while creating the client',
					code: 'CLIENT_CREATION_FAILED',
				});
			}
		}
	},

	// Get all clients for a realtor
	async getClientsForRealtor(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const clients = await db.Client.findAll({
				where: { realtorId: req.user.userId },
				attributes: { exclude: ['realtorId'] },
			});

			res.json(clients);
		} catch (error) {
			console.error('Error fetching clients:', error);
			res.status(500).json({
				error: 'An error occurred while fetching clients',
			});
		}
	},

	// Get a specific client
	async getClient(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const client = await db.Client.findOne({
				where: { id: req.params.clientId, realtorId: req.user.userId },
				include: [
					{
						model: db.Home,
						as: 'suggestedHomes',
						through: { attributes: [] },
					},
					{
						model: db.Home,
						as: 'finalPickedHome',
					},
				],
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			res.json(client);
		} catch (error) {
			console.error('Error fetching client:', error);
			res.status(500).json({
				error: 'An error occurred while fetching the client',
			});
		}
	},

	// Update client information with enhanced validation
	async updateClient(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			logger.info('Updating client with enhanced validation');

			// Enhanced validation with real-time email and phone verification
			const validationResult = await enhancedClientValidators.validateUpdateClient(req.body);
			
			if (!validationResult.isValid) {
				logger.warn('Client update validation failed:', validationResult.errors);
				res.status(400).json({
					error: 'Validation failed',
					details: validationResult.errors,
					warnings: validationResult.warnings,
				});
				return;
			}

			// Log any warnings
			if (validationResult.warnings.length > 0) {
				logger.warn('Client update validation warnings:', validationResult.warnings);
			}

			const client = await db.Client.findOne({
				where: { id: req.params.clientId, realtorId: req.user.userId },
				include: [
					{
						model: db.Home,
						as: 'suggestedHomes',
						through: { attributes: [] },
					},
					{
						model: db.Home,
						as: 'finalPickedHome',
					},
				],
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			// Auto-calculate isSellingCurrentHome for updates if not explicitly provided
			const updateData = { ...validationResult.data };
			
			// Only recalculate if home fields are being updated or isSellingCurrentHome is not explicitly set
			if (
				updateData.homeBeingSold !== undefined || 
				updateData.currentHome !== undefined || 
				updateData.isSellingCurrentHome === undefined
			) {
				// Get the final values after the update (current values + updates)
				const finalHomeBeingSold = updateData.homeBeingSold !== undefined 
					? updateData.homeBeingSold 
					: client.homeBeingSold;
				const finalCurrentHome = updateData.currentHome !== undefined 
					? updateData.currentHome 
					: client.currentHome;
				
				// Calculate isSellingCurrentHome (respects explicit value if provided)
				updateData.isSellingCurrentHome = calculateIsSellingCurrentHome(
					finalHomeBeingSold,
					finalCurrentHome,
					updateData.isSellingCurrentHome
				);
			}

			await client.update(updateData);

			// Fetch the updated client with all associations
			const updatedClient = await db.Client.findOne({
				where: { id: req.params.clientId },
				include: [
					{
						model: db.Home,
						as: 'suggestedHomes',
						through: { attributes: [] },
					},
					{
						model: db.Home,
						as: 'finalPickedHome',
					},
				],
			});

			// Prepare response with validation warnings if any
			const response: any = updatedClient?.toJSON();

			// Include warnings in response
			if (validationResult.warnings.length > 0) {
				response.validationWarnings = validationResult.warnings;
			}

			logger.info('Client updated successfully with enhanced validation');
			res.json(response);
		} catch (error) {
			logger.error('Error updating client:', error);
			res.status(500).json({
				error: 'An error occurred while updating the client',
				code: 'CLIENT_UPDATE_FAILED',
			});
		}
	},

	// Delete a client
	async deleteClient(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const result = await db.Client.destroy({
				where: { id: req.params.clientId, realtorId: req.user.userId },
			});

			if (result === 0) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			res.json({ message: 'Client deleted successfully' });
		} catch (error) {
			console.error('Error deleting client:', error);
			res.status(500).json({
				error: 'An error occurred while deleting the client',
			});
		}
	},

	// Add a suggested home for a client
	async addSuggestedHome(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { clientId, homeId } = req.body;

			const client = await db.Client.findOne({
				where: { id: clientId, realtorId: req.user.userId },
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			const home = await db.Home.findByPk(homeId);
			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			await client.$add('suggestedHomes', home);

			res.json({ message: 'Suggested home added successfully' });
		} catch (error) {
			console.error('Error adding suggested home:', error);
			res.status(500).json({
				error: 'An error occurred while adding the suggested home',
			});
		}
	},

	// Set final picked home for a client
	async setFinalPickedHome(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { clientId, homeId } = req.body;

			const client = await db.Client.findOne({
				where: { id: clientId, realtorId: req.user.userId },
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			const home = await db.Home.findByPk(homeId);
			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			await client.update({ finalPickedHomeId: homeId });

			res.json({ message: 'Final picked home set successfully' });
		} catch (error) {
			console.error('Error setting final picked home:', error);
			res.status(500).json({
				error: 'An error occurred while setting the final picked home',
			});
		}
	},

	async removeSuggestedHome(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { clientId, homeId } = req.params;

			const client = await db.Client.findOne({
				where: { id: clientId, realtorId: req.user.userId },
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			const home = await db.Home.findByPk(homeId);
			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			await client.$remove('suggestedHomes', home);

			res.json({ message: 'Suggested home removed successfully' });
		} catch (error) {
			console.error('Error removing suggested home:', error);
			res.status(500).json({
				error: 'An error occurred while removing the suggested home',
			});
		}
	},

	// Get AI-generated recommendations for a client
	async getClientRecommendations(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const client = await db.Client.findOne({
				where: { id: req.params.clientId, realtorId: req.user.userId },
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			// Use Rivulet AI to generate recommendations
			const recommendations = await rivuletAI.generateResponse(
				'Generate home recommendations',
				{
					clientPreferences: {
						desiredPropertyType: client.desiredPropertyType,
						budgetMin: client.budgetMin,
						budgetMax: client.budgetMax,
						preferredLocations: client.preferredLocations,
						desiredBedrooms: client.desiredBedrooms,
						desiredBathrooms: client.desiredBathrooms,
						otherPreferences: client.otherPreferences,
					},
				},
			);

			res.json({ recommendations });
		} catch (error) {
			console.error('Error getting client recommendations:', error);
			res.status(500).json({
				error: 'An error occurred while getting client recommendations',
			});
		}
	},
};

export default clientController;
