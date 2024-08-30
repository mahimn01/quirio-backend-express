import { Request, Response } from 'express';
import { Op, WhereOptions } from 'sequelize';
import { validate as uuidValidate } from 'uuid';
import { Home } from '../models/home.model';
import { User } from '../models/user.model';
import { Client } from '../models/client.model';
import rivuletAI from '../lib/rivuletAI';
import upload from '../middleware/uploadMiddleware';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
	};
}

type HomeWhereClause = WhereOptions<Home>;

const homeController = {
	// Create a new home listing
	async createHome(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const newHome = await Home.create({
				...req.body,
				price: parseFloat(req.body.price),
				listingDate: new Date(),
				listingAgentId: req.user.userId,
				status: 'active',
			});

			res.status(201).json({
				message: 'Home listing created successfully',
				home: newHome,
			});
		} catch (error) {
			console.error('Error creating home listing:', error);
			res.status(500).json({
				error: 'An error occurred while creating the home listing',
			});
		}
	},

	// Get all homes (with optional filtering)
	async getHomes(req: Request, res: Response): Promise<void> {
		try {
			const {
				minPrice,
				maxPrice,
				minBedrooms,
				minBathrooms,
				propertyType,
				city,
				state,
			} = req.query;

			const whereClause: HomeWhereClause = {};

			if (minPrice) whereClause.price = { [Op.gte]: Number(minPrice) };
			if (maxPrice)
				whereClause.price = {
					...(whereClause.price as object),
					[Op.lte]: Number(maxPrice),
				};
			if (minBedrooms)
				whereClause.bedrooms = { [Op.gte]: Number(minBedrooms) };
			if (minBathrooms)
				whereClause.bathrooms = { [Op.gte]: Number(minBathrooms) };
			if (propertyType) whereClause.propertyType = propertyType as string;
			if (city) whereClause.city = city as string;
			if (state) whereClause.state = state as string;

			const homes = await Home.findAll({
				where: whereClause,
				include: [
					{
						model: User,
						as: 'listingAgent',
						attributes: ['id', 'fullName', 'email', 'phoneNumber'],
					},
				],
			});

			res.json(homes);
		} catch (error) {
			console.error('Error fetching homes:', error);
			res.status(500).json({
				error: 'An error occurred while fetching homes',
			});
		}
	},

	// Get a specific home
	async getHome(req: Request, res: Response): Promise<void> {
		try {
			const homeId = req.params.homeId;

			if (!uuidValidate(homeId)) {
				res.status(400).json({ error: 'Invalid home ID format' });
				return;
			}

			const home = await Home.findByPk(homeId, {
				include: [
					{
						model: User,
						as: 'listingAgent',
						attributes: ['id', 'fullName', 'email', 'phoneNumber'],
					},
				],
			});

			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			res.json(home);
		} catch (error) {
			console.error('Error fetching home:', error);
			if (
				error instanceof Error &&
				error.name === 'SequelizeDatabaseError' &&
				'parent' in error &&
				typeof error.parent === 'object' &&
				error.parent !== null &&
				'code' in error.parent &&
				typeof error.parent.code === 'string' &&
				error.parent.code === '22P02'
			) {
				res.status(400).json({ error: 'Invalid home ID format' });
				return;
			}
			res.status(500).json({
				error: 'An error occurred while fetching the home',
			});
		}
	},

	// Update home information
	async updateHome(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const home = await Home.findOne({
				where: {
					id: req.params.homeId,
					listingAgentId: req.user.userId,
				},
			});

			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			await home.update(req.body);

			res.json({
				message: 'Home listing updated successfully',
				home,
			});
		} catch (error) {
			console.error('Error updating home listing:', error);
			res.status(500).json({
				error: 'An error occurred while updating the home listing',
			});
		}
	},

	// Delete a home listing
	async deleteHome(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const result = await Home.destroy({
				where: {
					id: req.params.homeId,
					listingAgentId: req.user.userId,
				},
			});

			if (result === 0) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			res.json({ message: 'Home listing deleted successfully' });
		} catch (error) {
			console.error('Error deleting home listing:', error);
			res.status(500).json({
				error: 'An error occurred while deleting the home listing',
			});
		}
	},

	// Get AI-generated market analysis for a home
	async getHomeMarketAnalysis(req: Request, res: Response): Promise<void> {
		try {
			const home = await Home.findByPk(req.params.homeId);

			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			// actually give property to AI for analysis in the future
			const marketAnalysis = await rivuletAI.analyzeProperty();

			res.json({ marketAnalysis });
		} catch (error) {
			console.error('Error getting home market analysis:', error);
			res.status(500).json({
				error: 'An error occurred while getting home market analysis',
			});
		}
	},

	// Upload home images
	async uploadHomeImages(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const homeId = req.params.homeId;
			const home = await Home.findOne({
				where: { id: homeId, listingAgentId: req.user.userId },
			});

			if (!home) {
				res.status(404).json({ error: 'Home not found' });
				return;
			}

			upload.array('images', 5)(req, res, async function (err) {
				if (err) {
					res.status(400).json({ error: 'File upload failed' });
					return;
				}

				const uploadedFiles = (req.files as Express.Multer.File[]).map(
					(file) => file.filename,
				);
				const updatedImages = [
					...(home.images || []),
					...uploadedFiles,
				];

				await home.update({ images: updatedImages });

				res.json({
					message: 'Home images uploaded successfully',
					images: updatedImages,
				});
			});
		} catch (error) {
			console.error('Error uploading home images:', error);
			res.status(500).json({
				error: 'An error occurred while uploading home images',
			});
		}
	},

	// Search homes based on client preferences
	async searchHomesForClient(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const clientId = req.params.clientId;
			const client = await Client.findOne({
				where: { id: clientId, realtorId: req.user.userId },
			});

			if (!client) {
				res.status(404).json({ error: 'Client not found' });
				return;
			}

			const whereClause = {
				price: { [Op.between]: [client.budgetMin, client.budgetMax] },
				bedrooms: { [Op.gte]: client.desiredBedrooms },
				bathrooms: { [Op.gte]: client.desiredBathrooms },
				propertyType: client.desiredPropertyType,
				city: { [Op.in]: client.preferredLocations },
			};

			const homes = await Home.findAll({
				where: whereClause,
				include: [
					{
						model: User,
						as: 'listingAgent',
						attributes: ['id', 'fullName', 'email', 'phoneNumber'],
					},
				],
			});

			res.json(homes);
		} catch (error) {
			console.error('Error searching homes for client:', error);
			res.status(500).json({
				error: 'An error occurred while searching homes for the client',
			});
		}
	},
};

export default homeController;
