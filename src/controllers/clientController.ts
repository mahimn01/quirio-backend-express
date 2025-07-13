import { Request, Response } from 'express';
import db from '../models';
import rivuletAI from '../lib/rivuletAI';
import clientValidators from '../validators/clientValidators';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
	};
}

const clientController = {
	// Create a new client
	async createClient(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user || !req.user.userId) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { error: validationError } =
				clientValidators.createClientSchema.validate(req.body, {
					abortEarly: false,
				});
			if (validationError) {
				res.status(400).json({
					error: 'Validation failed',
					details: validationError.details.map(
						(detail) => detail.message,
					),
				});
				return;
			}

			const existingClient = await db.Client.findOne({
				where: { email: req.body.email },
			});
			if (existingClient) {
				res.status(409).json({
					error: 'A client with this email already exists',
					field: 'email',
				});
				return;
			}

			const newClient = await db.Client.create({
				...req.body,
				realtorId: req.user.userId,
			});

			// Return the client object directly
			res.status(201).json(newClient);
		} catch (error: unknown) {
			console.error('Error creating client:', error);
			const err = error as {
				name?: string;
				errors?: { path: string; value: unknown }[];
			};
			if (err.name === 'SequelizeUniqueConstraintError' && err.errors) {
				res.status(409).json({
					error: 'Unique constraint violation',
					details: err.errors.map(
						(e: { path: string; value: unknown }) =>
							`${e.path}: ${String(e.value)} is already taken`,
					),
				});
			} else if (err.name === 'SequelizeValidationError' && err.errors) {
				res.status(400).json({
					error: 'Database validation error',
					details: err.errors.map(
						(e: { path: string; value: unknown }) =>
							`${e.path}: ${String(e.value)} is already taken`,
					),
				});
			} else if (err.name === 'SequelizeForeignKeyConstraintError') {
				res.status(400).json({
					error: 'Invalid realtor ID',
					details: 'The specified realtor does not exist',
				});
			} else {
				res.status(500).json({
					error: 'An unexpected error occurred while creating the client',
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

	// Update client information
	async updateClient(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			// Assuming you created an 'updateClientSchema' in your validators
			const { error: validationError } =
				clientValidators.updateClientSchema.validate(req.body, {
					abortEarly: false,
				});
			if (validationError) {
				res.status(400).json({
					error: 'Validation failed',
					details: validationError.details.map(
						(detail) => detail.message,
					),
				});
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

			// Validate notes structure if it's being updated
			if (req.body.notes) {
				if (!Array.isArray(req.body.notes)) {
					res.status(400).json({ error: 'Notes must be an array' });
					return;
				}

				for (const note of req.body.notes) {
					if (!note.date || !note.content || !note.author) {
						res.status(400).json({
							error: 'Each note must have date, content, and author fields',
						});
						return;
					}
				}
			}

			await client.update(req.body);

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

			res.json(updatedClient);
		} catch (error) {
			console.error('Error updating client:', error);
			res.status(500).json({
				error: 'An error occurred while updating the client',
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
