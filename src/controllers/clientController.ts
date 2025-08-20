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
	/**
	 * Helper method to detect encrypted values using the proper encryption service logic
	 */
	isEncryptedValue(value: string): boolean {
		return encryptionService.isEncrypted(value);
	},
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

			// Step 2: ENHANCED pre-creation validation - Check constraints BEFORE database operations
			// This prevents partial record creation that causes the critical bug
			
			// Check if client already exists by email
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
			
			// Additional constraint validation - Check for realtor existence
			const realtorExists = await db.User.findByPk(req.user.userId);
			if (!realtorExists) {
				logger.error('Realtor not found during client creation:', req.user.userId);
				res.status(400).json({
					error: 'Invalid realtor ID - realtor not found',
					field: 'realtorId',
					code: 'INVALID_REALTOR_ID',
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

			// Step 3: Final data preparation and business logic validation
			const clientData = {
				...validationResult.data, // Use validated and formatted data
				realtorId: req.user.userId,
				isSellingCurrentHome: calculateIsSellingCurrentHome(
					validationResult.data.homeBeingSold,
					validationResult.data.currentHome,
					validationResult.data.isSellingCurrentHome
				)
			};
			
			// Step 3b: Final constraint checks - CRITICAL for preventing partial creation bug
			// Validate client type enum value
			const validClientTypes = ['Current Buyer', 'Current Seller', 'Unactive', 'Past Client'];
			if (!validClientTypes.includes(clientData.clientType)) {
				logger.error('Invalid client type provided:', clientData.clientType);
				res.status(400).json({
					error: 'Invalid client type',
					field: 'clientType',
					code: 'INVALID_CLIENT_TYPE',
					validValues: validClientTypes
				});
				return;
			}
			
			// Validate credit score range if provided
			if (clientData.creditScore && (clientData.creditScore < 300 || clientData.creditScore > 850)) {
				logger.error('Invalid credit score provided:', clientData.creditScore);
				res.status(400).json({
					error: 'Credit score must be between 300 and 850',
					field: 'creditScore',
					code: 'INVALID_CREDIT_SCORE'
				});
				return;
			}
			
			// Validate budget range if both provided
			if (clientData.budgetMin && clientData.budgetMax && clientData.budgetMin > clientData.budgetMax) {
				logger.error('Invalid budget range - min greater than max:', { min: clientData.budgetMin, max: clientData.budgetMax });
				res.status(400).json({
					error: 'Minimum budget cannot be greater than maximum budget',
					field: 'budget',
					code: 'INVALID_BUDGET_RANGE'
				});
				return;
			}

			logger.info('Creating client with validated data');

			// Step 4: FINAL validation check before database creation
			// This catches any issues that might have been missed
			if (!validationResult.data.email || !validationResult.data.fullName || !validationResult.data.clientType) {
				logger.error('CRITICAL: Missing required fields after validation', {
					email: !!validationResult.data.email,
					fullName: !!validationResult.data.fullName,
					clientType: !!validationResult.data.clientType
				});
				res.status(400).json({
					error: 'Missing required fields - client creation blocked',
					code: 'MISSING_REQUIRED_FIELDS'
				});
				return;
			}

			// Validate email format one more time before creation
			const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
			if (!emailRegex.test(validationResult.data.email)) {
				logger.error('CRITICAL: Invalid email format detected before database creation', {
					email: validationResult.data.email?.substring(0, 10) + '...'
				});
				res.status(400).json({
					error: 'Invalid email format - client creation blocked',
					field: 'email',
					code: 'INVALID_EMAIL_FORMAT'
				});
				return;
			}

			logger.info('Final validation passed - proceeding with database creation');

			// Step 5: Create client with explicit transaction to prevent partial creation
			let newClient;
			const transaction = await db.sequelize.transaction();
			
			try {
				logger.info('Starting client creation transaction');
				
				// Create client within transaction
				newClient = await db.Client.create(clientData, { transaction });
				
				// Commit transaction only if everything succeeds
				await transaction.commit();
				logger.info('Client creation transaction committed successfully:', newClient.id);
				
			} catch (createError) {
				// Rollback transaction on any error
				await transaction.rollback();
				logger.error('Client creation transaction rolled back due to error:', createError);
				
				// Re-throw the error to be handled by the outer catch block
				throw createError;
			}

			// Step 5: Prepare response with validation warnings if any
			const clientJson = newClient.toJSON();
			
			// CRITICAL: Manual decryption for creation response (afterFindHook doesn't run on create)
			if (clientJson.fullName && clientController.isEncryptedValue(clientJson.fullName)) {
				try {
					const decrypted = encryptionService.decrypt(clientJson.fullName);
					clientJson.fullName = decrypted || '[DECRYPTION_ERROR]';
					logger.debug(`Manually decrypted fullName in creation response for client ${newClient.id}`);
				} catch (error) {
					logger.error(`Failed to decrypt fullName in creation response for client ${newClient.id}:`, error);
					clientJson.fullName = '[DECRYPTION_ERROR]';
				}
			}
			if (clientJson.phoneNumber && clientController.isEncryptedValue(clientJson.phoneNumber)) {
				try {
					const decrypted = encryptionService.decrypt(clientJson.phoneNumber);
					clientJson.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
					logger.debug(`Manually decrypted phoneNumber in creation response for client ${newClient.id}`);
				} catch (error) {
					logger.error(`Failed to decrypt phoneNumber in creation response for client ${newClient.id}:`, error);
					clientJson.phoneNumber = '[DECRYPTION_ERROR]';
				}
			}
			
			const response: any = {
				...clientJson,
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

			logger.info(`Fetching clients for realtor: ${req.user.userId}`);

			const clients = await db.Client.findAll({
				where: { realtorId: req.user.userId },
				attributes: { exclude: ['realtorId'] },
			});

			logger.info(`Successfully fetched ${clients.length} clients for realtor: ${req.user.userId}`);
			
			// Enhanced: Convert to plain objects and ensure no encrypted data leaks
			const clientsData = clients.map(client => {
				try {
					const clientJson = client.toJSON();
					
					// CRITICAL: Manual decryption fallback if afterFindHook failed
					if (clientJson.fullName && clientController.isEncryptedValue(clientJson.fullName)) {
						try {
							const decrypted = encryptionService.decrypt(clientJson.fullName);
							clientJson.fullName = decrypted || '[DECRYPTION_ERROR]';
							logger.debug(`Manually decrypted fullName for client ${client.id} (afterFindHook failed)`);
						} catch (error) {
							logger.error(`Failed to decrypt fullName for client ${client.id}:`, error);
							clientJson.fullName = '[DECRYPTION_ERROR]';
						}
					}
					if (clientJson.phoneNumber && clientController.isEncryptedValue(clientJson.phoneNumber)) {
						try {
							const decrypted = encryptionService.decrypt(clientJson.phoneNumber);
							clientJson.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
							logger.debug(`Manually decrypted phoneNumber for client ${client.id} (afterFindHook failed)`);
						} catch (error) {
							logger.error(`Failed to decrypt phoneNumber for client ${client.id}:`, error);
							clientJson.phoneNumber = '[DECRYPTION_ERROR]';
						}
					}
					
					return clientJson;
				} catch (error) {
					logger.error(`Error serializing client ${client.id}:`, error);
					// Return a safe version if serialization fails
					return {
						id: client.id,
						email: client.email || '[ENCRYPTION_ERROR]',
						fullName: client.fullName || '[ENCRYPTION_ERROR]',
						clientType: client.clientType,
						createdAt: client.createdAt
					};
				}
			});
			
			res.json(clientsData);
		} catch (error) {
			logger.error('Error fetching clients:', error);
			
			// ENHANCED: Provide more specific error information
			if (error instanceof Error) {
				if (error.name === 'SequelizeConnectionError') {
					res.status(503).json({
						error: 'Database connection error - please try again',
						code: 'DATABASE_CONNECTION_ERROR',
					});
				} else if (error.name === 'SequelizeTimeoutError') {
					res.status(504).json({
						error: 'Database query timeout - please try again',
						code: 'DATABASE_TIMEOUT_ERROR',
					});
				} else if (error.name === 'SequelizeDatabaseError') {
					logger.error('Database error during client fetch:', error.message);
					res.status(500).json({
						error: 'Database error occurred while fetching clients',
						code: 'DATABASE_ERROR',
					});
				} else {
					res.status(500).json({
						error: 'An error occurred while fetching clients',
						code: 'CLIENT_FETCH_FAILED',
					});
				}
			} else {
				res.status(500).json({
					error: 'An unexpected error occurred while fetching clients',
					code: 'UNKNOWN_ERROR',
				});
			}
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

			// Use transaction for client update to prevent partial updates
			const transaction = await db.sequelize.transaction();
			
			try {
				logger.info('Starting client update transaction');
				
				// Update client within transaction
				await client.update(updateData, { transaction });
				
				// Commit transaction only if everything succeeds
				await transaction.commit();
				logger.info('Client update transaction committed successfully:', client.id);
				
			} catch (updateError) {
				// Rollback transaction on any error
				await transaction.rollback();
				logger.error('Client update transaction rolled back due to error:', updateError);
				
				// Re-throw the error to be handled by the outer catch block
				throw updateError;
			}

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
