import request from 'supertest';
import initApp from '../../testApp'; // Adjust the import path as needed
import User from '../../../src/models/user.model';
import Home from '../../../src/models/home.model';
import Client from '../../../src/models/client.model';
import { sequelize } from '../../../src/config/database'; // Import your Sequelize instance
import { Application } from 'express';
import { v4 as uuidv4 } from 'uuid';

// Mock rivuletAI
jest.mock('../../../src/lib/rivuletAI', () => ({
	analyzeProperty: jest
		.fn()
		.mockResolvedValue('AI-generated market analysis'),
}));

describe('Home Controller End-to-End Tests', () => {
	let app: Application;
	let authToken: string;
	let testHome: Home;
	let testClient: Client;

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

	beforeEach(async () => {
		await Home.destroy({ where: {}, truncate: true, cascade: true });
		await User.destroy({ where: {}, truncate: true, cascade: true });
		await Client.destroy({ where: {}, truncate: true, cascade: true });

		const newUser = {
			fullName: 'John Doe',
			email: 'john@example.com',
			password: 'password123',
			phoneNumber: '1234567890',
		};

		await request(app).post('/v1/users/register').send(newUser);

		const initiateLoginResponse = await request(app)
			.post('/v1/users/initiate-login')
			.send({ email: 'john@example.com' });

		const userId = initiateLoginResponse.body.userId;

		const loginResponse = await request(app)
			.post('/v1/users/password-login')
			.send({ userId, password: 'password123' });

		authToken = loginResponse.body.token;

		(await User.findOne({
			where: { email: 'john@example.com' },
		})) as User;

		// Create a test home
		const newHome = {
			street: '123 Test St',
			city: 'Test City',
			state: 'TS',
			zipCode: '12345',
			price: 300000,
			squareFootage: 2000,
			bedrooms: 3,
			bathrooms: 2,
			propertyType: 'Single Family',
			yearBuilt: 2000,
		};

		const createHomeResponse = await request(app)
			.post('/v1/homes')
			.set('Authorization', `Bearer ${authToken}`)
			.send(newHome);
		testHome = createHomeResponse.body.home;

		// Create a test client
		const newClient = {
			fullName: 'Test Client',
			email: 'testclient@example.com',
			phoneNumber: '9876543210',
			budgetMin: 250000,
			budgetMax: 350000,
			desiredBedrooms: 3,
			desiredBathrooms: 2,
			desiredPropertyType: 'Single Family',
			preferredLocations: ['Test City'],
		};

		const createClientResponse = await request(app)
			.post('/v1/clients')
			.set('Authorization', `Bearer ${authToken}`)
			.send(newClient);
		testClient = createClientResponse.body.client;
	});

	afterEach(async () => {
		try {
			await Home.destroy({
				where: {},
				truncate: true,
				cascade: true,
				force: true,
			});
			await Client.destroy({
				where: {},
				truncate: true,
				cascade: true,
				force: true,
			});
			await User.destroy({
				where: {},
				truncate: true,
				cascade: true,
				force: true,
			});
			console.log('Database tables truncated successfully');
		} catch (error) {
			console.error('Error in AfterEach:', error);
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
			if (app && typeof app.listen === 'function') {
				await new Promise<void>((resolve, reject) => {
					const server = app.listen();
					server.close((err) => {
						if (err) {
							console.error('Error closing server:', err);
							reject(err);
						} else {
							console.log('Server closed successfully');
							resolve();
						}
					});
				});
			} else {
				console.log('No server to close');
			}

			console.log('Cleanup completed successfully');
		} catch (error) {
			console.error('Error in afterAll:', error);
			throw error;
		}
	});

	describe('Home Creation', () => {
		it('should create a new home listing successfully', async () => {
			const newHome = {
				street: '456 New St',
				city: 'New City',
				state: 'NS',
				zipCode: '54321',
				price: 400000,
				squareFootage: 2500,
				bedrooms: 4,
				bathrooms: 3,
				propertyType: 'Single Family',
				yearBuilt: 2010,
			};

			const response = await request(app)
				.post('/v1/homes')
				.set('Authorization', `Bearer ${authToken}`)
				.send(newHome);

			expect(response.status).toBe(201);
			expect(response.body).toHaveProperty(
				'message',
				'Home listing created successfully',
			);
			expect(response.body).toHaveProperty('home');
			expect(response.body.home).toMatchObject({
				...newHome,
				price: '400000.00',
				bathrooms: '3.0',
			});
		});

		it('should not create a home listing without authentication', async () => {
			const newHome = {
				street: '456 New St',
				city: 'New City',
				state: 'NS',
				zipCode: '67890',
				price: 400000,
				squareFootage: 2500,
				bedrooms: 4,
				bathrooms: 3,
				propertyType: 'Single Family',
				yearBuilt: 2010,
			};

			const response = await request(app)
				.post('/v1/homes')
				.send(newHome)
				.expect(401);

			expect(response.body).toHaveProperty('error', 'Unauthorized');
		});
	});

	describe('Get Homes', () => {
		it('should get all homes with optional filtering', async () => {
			const response = await request(app)
				.get('/v1/homes')
				.query({ minPrice: 200000, maxPrice: 400000, minBedrooms: 3 })
				.expect(200);

			expect(Array.isArray(response.body)).toBe(true);
			expect(response.body.length).toBeGreaterThan(0);
			expect(response.body[0]).toHaveProperty('listingAgent');
		});

		it('should get a specific home', async () => {
			const response = await request(app)
				.get(`/v1/homes/${testHome.id}`)
				.expect(200);

			expect(response.body).toHaveProperty('id', testHome.id);
			expect(response.body).toHaveProperty('street', testHome.street);
			expect(response.body).toHaveProperty('listingAgent');
		});

		it('should return 404 for non-existent home', async () => {
			const nonExistentId = '00000000-0000-0000-0000-000000000000';
			const response = await request(app)
				.get(`/v1/homes/${nonExistentId}`)
				.expect(404);

			expect(response.body).toHaveProperty('error', 'Home not found');
		});
	});

	describe('Update Home', () => {
		it('should update home information successfully', async () => {
			const updateData = {
				price: 350000,
				status: 'pending',
			};

			const response = await request(app)
				.put(`/v1/homes/${testHome.id}`)
				.set('Authorization', `Bearer ${authToken}`)
				.send(updateData)
				.expect(200);

			expect(response.body).toHaveProperty(
				'message',
				'Home listing updated successfully',
			);
			expect(response.body.home).toHaveProperty(
				'price',
				updateData.price,
			);
			expect(response.body.home).toHaveProperty(
				'status',
				updateData.status,
			);
		});

		it('should return 404 for updating non-existent home', async () => {
			const nonExistentId = '00000000-0000-0000-0000-000000000000';
			const updateData = { price: 350000 };

			const response = await request(app)
				.put(`/v1/homes/${nonExistentId}`)
				.set('Authorization', `Bearer ${authToken}`)
				.send(updateData)
				.expect(404);

			expect(response.body).toHaveProperty('error', 'Home not found');
		});
	});

	describe('Delete Home', () => {
		it('should delete a home listing successfully', async () => {
			const response = await request(app)
				.delete(`/v1/homes/${testHome.id}`)
				.set('Authorization', `Bearer ${authToken}`)
				.expect(200);

			expect(response.body).toHaveProperty(
				'message',
				'Home listing deleted successfully',
			);

			// Verify the home is deleted
			const deletedHomeResponse = await request(app)
				.get(`/v1/homes/${testHome.id}`)
				.expect(404);

			expect(deletedHomeResponse.body).toHaveProperty(
				'error',
				'Home not found',
			);
		});

		it('should return 404 for deleting non-existent home', async () => {
			const nonExistentId = '00000000-0000-0000-0000-000000000000';
			const response = await request(app)
				.delete(`/v1/homes/${nonExistentId}`)
				.set('Authorization', `Bearer ${authToken}`)
				.expect(404);

			expect(response.body).toHaveProperty('error', 'Home not found');
		});
	});

    describe('Home Market Analysis', () => {
		it('should get AI-generated market analysis for a home', async () => {
			const response = await request(app)
				.get(`/v1/homes/${testHome.id}/market-analysis`)
				.set('Authorization', `Bearer ${authToken}`);

			expect(response.status).toBe(200);
			expect(response.body).toHaveProperty('marketAnalysis');
			expect(typeof response.body.marketAnalysis).toBe('string');
		});

		it('should return 404 for non-existent home', async () => {
			const nonExistentId = uuidv4();
			const response = await request(app)
				.get(`/v1/homes/${nonExistentId}/market-analysis`)
				.set('Authorization', `Bearer ${authToken}`);

			expect(response.status).toBe(404);
			expect(response.body).toHaveProperty('error', 'Home not found');
		});
	});

	describe('Upload Home Images', () => {
		it('should upload images for a home successfully', async () => {
			const response = await request(app)
				.post(`/v1/homes/${testHome.id}/images`)
				.set('Authorization', `Bearer ${authToken}`)
				.attach(
					'images',
					Buffer.from('fake image data'),
					'test-image.jpg',
				);

			expect(response.status).toBe(200);
			expect(response.body).toHaveProperty(
				'message',
				'Home images uploaded successfully',
			);
			expect(Array.isArray(response.body.images)).toBe(true);
			expect(response.body.images[0]).toMatch(/^\d+\.jpg$/);
		});

		it('should return 404 for uploading to non-existent home', async () => {
			const nonExistentId = uuidv4();
			const response = await request(app)
				.post(`/v1/homes/${nonExistentId}/images`)
				.set('Authorization', `Bearer ${authToken}`)
				.attach(
					'images',
					Buffer.from('fake image data'),
					'test-image.jpg',
				);

			expect(response.status).toBe(404);
			expect(response.body).toHaveProperty('error', 'Home not found');
		});
	});

	describe('Search Homes for Client', () => {
		it('should search homes based on client preferences', async () => {
			const response = await request(app)
				.get(`/v1/homes/search/${testClient.id}`)
				.set('Authorization', `Bearer ${authToken}`)
				.expect(200);

			expect(Array.isArray(response.body)).toBe(true);
			expect(response.body.length).toBeGreaterThan(0);
			expect(response.body[0]).toHaveProperty('listingAgent');
		});

		it('should return 404 for non-existent client', async () => {
			const nonExistentId = '00000000-0000-0000-0000-000000000000';
			const response = await request(app)
				.get(`/v1/homes/search/${nonExistentId}`)
				.set('Authorization', `Bearer ${authToken}`)
				.expect(404);

			expect(response.body).toHaveProperty('error', 'Client not found');
		});
	});
});
