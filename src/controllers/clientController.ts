import { Request, Response } from 'express';
import db from '../models';
import rivuletAI from '../lib/rivuletAI';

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
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const newClient = await db.Client.create({
				...req.body,
				realtorId: req.user.userId,
			});

			res.status(201).json({
				message: 'Client created successfully',
				client: newClient,
			});
		} catch (error) {
			console.error('Error creating client:', error);
			res.status(500).json({
				error: 'An error occurred while creating the client',
			});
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

			const client = await db.Client.findOne({
				where: { id: req.params.clientId, realtorId: req.user.userId },
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			await client.update(req.body);

			res.json({
				message: 'Client updated successfully',
				client,
			});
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
