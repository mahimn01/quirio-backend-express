// services/clientContextService.ts
import db from '../models';
import { Chat } from '../models/chat.model';

interface ClientNote {
	date: Date;
	content: string;
	author: string;
	category?: string;
}

interface ClientDetails {
	// Basic information
	id: string;
	fullName: string;
	email?: string;
	phoneNumber?: string;

	// Financial information
	annualIncome?: number;
	creditScore?: number;
	employmentStatus?: string;

	// Property preferences
	desiredPropertyType?: string;
	budgetMin?: number;
	budgetMax?: number;
	preferredLocations?: string[];
	desiredBedrooms?: number;
	desiredBathrooms?: number;
	otherPreferences?: Record<string, any>;
	buyerPreferences?: Record<string, any>;

	// Status information
	currentStage?: string;
	clientType?: string;

	// Associated information
	realtorId?: string;
	realtor?: {
		id: string;
		fullName: string;
		email?: string;
		[key: string]: any;
	};
	finalPickedHomeId?: string;
	finalPickedHome?: any;

	// Notes
	notes?: ClientNote[];

	// Properties
	interestedHomes?: any[];
	suggestedHomes?: any[];
	ownedHomes?: any[];

	// Timestamps
	createdAt: Date;
	updatedAt?: Date;

	// Other fields
	[key: string]: any;
}

class ClientContextService {
	/**
	 * Get client details associated with a chat
	 * @param chatId ID of the chat
	 * @returns Client details if found, null otherwise
	 */
	async getClientDetailsForChat(chatId: string): Promise<ClientDetails | null> {
		try {
			// Find the chat to get the clientId
			const chat = await Chat.findOne({
				where: { id: chatId },
				attributes: ['id', 'clientId', 'settings']
			});

			if (!chat || !chat.clientId) {
				return null;
			}

			// Get the client from the database with associated realtor information
			const client = await db.Client.findOne({
				where: { id: chat.clientId },
				include: [
					{
						model: db.User,
						as: 'realtor',
						attributes: ['id', 'fullName', 'email']
					},
					{
						model: db.Home,
						as: 'finalPickedHome',
						attributes: ['id', 'street', 'city', 'state', 'zipCode', 'price', 'bedrooms', 'bathrooms', 'squareFootage', 'yearBuilt', 'propertyType']
					}
				]
			});

			if (!client) {
				console.log(`Client with ID ${chat.clientId} not found for chat ${chatId}`);
				return null;
			}

			// Convert to plain object to manipulate
			const clientData = client.toJSON() as ClientDetails;

			// Process associated properties
			try {
				// Get suggested homes through explicit association
				if (client.suggestedHomes) {
					clientData.suggestedHomes = client.suggestedHomes.map(home => ({
						id: home.id,
						street: home.street,
						city: home.city,
						state: home.state,
						zipCode: home.zipCode,
						price: home.price,
						bedrooms: home.bedrooms,
						bathrooms: home.bathrooms,
						squareFootage: home.squareFootage
					}));
				} else {
					// Try to fetch suggested homes explicitly if the association wasn't included
					try {
						// const suggestedHomesData = await db.ClientSuggestedHomes.findAll({
						// 	where: { clientId: client.id },
						// 	include: [{
						// 		model: db.Home,
						// 		attributes: ['id', 'street', 'city', 'state', 'zipCode', 'price', 'bedrooms', 'bathrooms', 'squareFootage']
						// 	}]
						// });

						// if (suggestedHomesData?.length > 0) {
						// 	clientData.suggestedHomes = suggestedHomesData.map(data => data.Home);
						// }
					} catch (suggestedError) {
						console.warn('Could not fetch suggested homes:', suggestedError);
					}
				}

				// Fetch other home associations if they exist in the database schema
				// These are more specific to your database structure and may need adjustment

				// Interested homes - if this association exists
				if (typeof db.Client.associations.interestedHomes !== 'undefined') {
					try {
						const interestedHomes = await db.Home.findAll({
							include: [{
								model: db.Client,
								as: 'interestedClients',
								where: { id: client.id },
								attributes: []
							}],
							attributes: ['id', 'street', 'city', 'state', 'zipCode', 'price', 'bedrooms', 'bathrooms', 'squareFootage', 'yearBuilt', 'propertyType']
						});

						if (interestedHomes?.length > 0) {
							clientData.interestedHomes = interestedHomes.map(home => home.toJSON());
						}
					} catch (error) {
						console.warn('Error fetching interested homes:', error);
					}
				}

				// Owned homes - if this association exists
				if (typeof db.Client.associations.ownedHomes !== 'undefined') {
					try {
						const ownedHomes = await db.Home.findAll({
							include: [{
								model: db.Client,
								as: 'owner',
								where: { id: client.id },
								attributes: []
							}],
							attributes: ['id', 'street', 'city', 'state', 'zipCode', 'price', 'bedrooms', 'bathrooms', 'squareFootage', 'yearBuilt', 'propertyType']
						});

						if (ownedHomes?.length > 0) {
							clientData.ownedHomes = ownedHomes.map(home => home.toJSON());
						}
					} catch (error) {
						console.warn('Error fetching owned homes:', error);
					}
				}
			} catch (associationError) {
				console.error('Error fetching associated data:', associationError);
				// Continue without associated homes if there's an error
			}

			return clientData;
		} catch (error) {
			console.error(`Error getting client details for chat ${chatId}:`, error);
			return null;
		}
	}

	/**
	 * Format client details as a human-readable string for the AI model
	 * @param client Client details object
	 * @returns Formatted string with client information
	 */
	formatClientContext(client: ClientDetails): string {
		if (!client) {
			return '';
		}

		let context = `# Client Profile: ${client.fullName}\n\n`;

		// Basic Information Section
		context += `## Basic Information\n`;
		context += `- **Name**: ${client.fullName}\n`;

		if (client.email) {
			context += `- **Email**: ${client.email}\n`;
		}

		if (client.phoneNumber) {
			context += `- **Phone**: ${client.phoneNumber}\n`;
		}

		if (client.clientType) {
			context += `- **Client Type**: ${client.clientType}\n`;
		}

		if (client.currentStage) {
			context += `- **Current Stage**: ${client.currentStage}\n`;
		}

		if (client.realtor?.fullName) {
			context += `- **Realtor**: ${client.realtor.fullName}\n`;
		}

		context += `- **Client Since**: ${new Date(client.createdAt).toLocaleDateString()}\n`;

		// Financial Information Section
		const hasFinancialInfo = client.annualIncome || client.creditScore || client.employmentStatus;
		if (hasFinancialInfo) {
			context += `\n## Financial Information\n`;

			if (client.annualIncome) {
				context += `- **Annual Income**: $${typeof client.annualIncome === 'number' ?
					client.annualIncome.toLocaleString() : client.annualIncome}\n`;
			}

			if (client.creditScore) {
				context += `- **Credit Score**: ${client.creditScore}\n`;
			}

			if (client.employmentStatus) {
				context += `- **Employment Status**: ${client.employmentStatus}\n`;
			}
		}

		// Housing Preferences Section
		const hasPreferences = client.desiredPropertyType || client.budgetMin || client.budgetMax ||
			client.preferredLocations || client.desiredBedrooms || client.desiredBathrooms;

		if (hasPreferences) {
			context += `\n## Housing Preferences\n`;

			if (client.desiredPropertyType) {
				context += `- **Desired Property Type**: ${client.desiredPropertyType}\n`;
			}

			// Budget information
			if (client.budgetMin && client.budgetMax) {
				context += `- **Budget Range**: $${typeof client.budgetMin === 'number' ?
					client.budgetMin.toLocaleString() : client.budgetMin} - $${typeof client.budgetMax === 'number' ?
					client.budgetMax.toLocaleString() : client.budgetMax}\n`;
			} else if (client.budgetMin) {
				context += `- **Minimum Budget**: $${typeof client.budgetMin === 'number' ?
					client.budgetMin.toLocaleString() : client.budgetMin}\n`;
			} else if (client.budgetMax) {
				context += `- **Maximum Budget**: $${typeof client.budgetMax === 'number' ?
					client.budgetMax.toLocaleString() : client.budgetMax}\n`;
			}

			if (client.preferredLocations && client.preferredLocations.length > 0) {
				context += `- **Preferred Locations**: ${client.preferredLocations.join(', ')}\n`;
			}

			if (client.desiredBedrooms) {
				context += `- **Desired Bedrooms**: ${client.desiredBedrooms}\n`;
			}

			if (client.desiredBathrooms) {
				context += `- **Desired Bathrooms**: ${client.desiredBathrooms}\n`;
			}
		}

		// Additional Preferences
		if (client.otherPreferences && Object.keys(client.otherPreferences).length > 0) {
			context += `\n### Additional Preferences\n`;

			for (const [key, value] of Object.entries(client.otherPreferences)) {
				// Format the key from camelCase to Title Case
				const formattedKey = key
					.replace(/([A-Z])/g, ' $1')
					.replace(/^./, (str) => str.toUpperCase());

				context += `- **${formattedKey}**: ${value}\n`;
			}
		}

		// Buyer-specific preferences
		if (client.buyerPreferences && Object.keys(client.buyerPreferences).length > 0) {
			context += `\n### Buyer Preferences\n`;

			for (const [key, value] of Object.entries(client.buyerPreferences)) {
				// Format the key from camelCase to Title Case
				const formattedKey = key
					.replace(/([A-Z])/g, ' $1')
					.replace(/^./, (str) => str.toUpperCase());

				context += `- **${formattedKey}**: ${value}\n`;
			}
		}

		// Property Information Sections
		// Final picked home
		if (client.finalPickedHome) {
			const home = client.finalPickedHome;
			context += `\n## Selected Property\n`;
			context += `- **Address**: ${home.street}, ${home.city}, ${home.state} ${home.zipCode}\n`;
			context += `- **Details**: ${home.bedrooms} bed, ${home.bathrooms} bath, ${home.squareFootage} sq ft\n`;
			context += `- **Price**: $${typeof home.price === 'number' ? home.price.toLocaleString() : home.price}\n`;

			if (home.yearBuilt) {
				context += `- **Year Built**: ${home.yearBuilt}\n`;
			}

			if (home.propertyType) {
				context += `- **Property Type**: ${home.propertyType}\n`;
			}
		}

		// Properties of interest
		if (client.interestedHomes && client.interestedHomes.length > 0) {
			context += `\n## Properties of Interest\n`;

			client.interestedHomes.forEach((home, index) => {
				context += `### Property ${index + 1}: ${home.street}, ${home.city}, ${home.state}\n`;
				context += `- **Details**: ${home.bedrooms} bed, ${home.bathrooms} bath, ${home.squareFootage} sq ft\n`;
				context += `- **Price**: $${typeof home.price === 'number' ? home.price.toLocaleString() : home.price}\n`;
				context += `- **Property ID**: ${home.id}\n`;

				if (home.yearBuilt) {
					context += `- **Year Built**: ${home.yearBuilt}\n`;
				}

				if (home.propertyType) {
					context += `- **Property Type**: ${home.propertyType}\n`;
				}
			});
		}

		// Suggested homes
		if (client.suggestedHomes && client.suggestedHomes.length > 0) {
			context += `\n## Suggested Properties\n`;

			client.suggestedHomes.forEach((home, index) => {
				context += `### Property ${index + 1}: ${home.street}, ${home.city}, ${home.state}\n`;
				context += `- **Details**: ${home.bedrooms} bed, ${home.bathrooms} bath, ${home.squareFootage} sq ft\n`;
				context += `- **Price**: $${typeof home.price === 'number' ? home.price.toLocaleString() : home.price}\n`;
				context += `- **Property ID**: ${home.id}\n`;

				if (home.yearBuilt) {
					context += `- **Year Built**: ${home.yearBuilt}\n`;
				}

				if (home.propertyType) {
					context += `- **Property Type**: ${home.propertyType}\n`;
				}
			});
		}

		// Owned properties
		if (client.ownedHomes && client.ownedHomes.length > 0) {
			context += `\n## Properties Owned\n`;

			client.ownedHomes.forEach((home, index) => {
				context += `### Property ${index + 1}: ${home.street}, ${home.city}, ${home.state}\n`;
				context += `- **Details**: ${home.bedrooms} bed, ${home.bathrooms} bath, ${home.squareFootage} sq ft\n`;
				context += `- **Value**: $${typeof home.price === 'number' ? home.price.toLocaleString() : home.price}\n`;
				context += `- **Property ID**: ${home.id}\n`;

				if (home.yearBuilt) {
					context += `- **Year Built**: ${home.yearBuilt}\n`;
				}

				if (home.propertyType) {
					context += `- **Property Type**: ${home.propertyType}\n`;
				}
			});
		}

		// Notes section
		if (client.notes && client.notes.length > 0) {
			context += `\n## Client Notes\n`;

			// Sort notes by date, newest first
			const sortedNotes = [...client.notes].sort((a, b) =>
				new Date(b.date).getTime() - new Date(a.date).getTime()
			);

			sortedNotes.forEach((note, index) => {
				const formattedDate = new Date(note.date).toLocaleDateString();
				const category = note.category ? ` [${note.category}]` : '';

				context += `### Note ${index + 1} - ${formattedDate}${category}\n`;
				context += `${note.content}\n`;
				context += `*By: ${note.author}*\n\n`;
			});
		}

		return context;
	}

	/**
	 * Generate a system message with client context
	 * @param chatId ID of the chat
	 * @returns System message with client context if client found, empty string otherwise
	 */
	async generateClientContextForChat(chatId: string): Promise<string> {
		try {
			const clientDetails = await this.getClientDetailsForChat(chatId);

			if (!clientDetails) {
				return '';
			}

			const formattedContext = this.formatClientContext(clientDetails);

			return formattedContext;
		} catch (error) {
			console.error(`Error generating client context for chat ${chatId}:`, error);
			return '';
		}
	}
}

export default new ClientContextService();