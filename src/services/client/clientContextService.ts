/**
 * @file clientContextService.ts
 * Enterprise-grade client context service for AI assistants
 *
 * This service generates rich, structured client context for AI assistants
 * with comprehensive data fetching and formatting capabilities.
 */
import { Sequelize, QueryTypes } from 'sequelize';
import db from '../../models';
import { Chat } from '../../models/chat.model';
import { ClientDetails, ClientNote } from './types';
import logger from '../../lib/logger';
import encryptionService from '../encryptionService';

/**
 * Helper function to safely decrypt client data for AI processing
 * Ensures no encrypted data is passed to AI tools
 */
function safeDecryptClientData(clientData: any): any {
	// Decrypt client's encrypted fields
	if (clientData.phoneNumber && encryptionService.isEncrypted(clientData.phoneNumber)) {
		try {
			const decrypted = encryptionService.decrypt(clientData.phoneNumber);
			clientData.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
			logger.debug(`Decrypted client phoneNumber for AI processing`);
		} catch (error) {
			logger.error(`Failed to decrypt client phoneNumber for AI processing:`, error);
			clientData.phoneNumber = '[DECRYPTION_ERROR]';
		}
	}
	
	if (clientData.fullName && encryptionService.isEncrypted(clientData.fullName)) {
		try {
			const decrypted = encryptionService.decrypt(clientData.fullName);
			clientData.fullName = decrypted || '[DECRYPTION_ERROR]';
			logger.debug(`Decrypted client fullName for AI processing`);
		} catch (error) {
			logger.error(`Failed to decrypt client fullName for AI processing:`, error);
			clientData.fullName = '[DECRYPTION_ERROR]';
		}
	}
	
	// Decrypt realtor's encrypted fields if realtor exists
	if (clientData.realtor) {
		if (clientData.realtor.phoneNumber && encryptionService.isEncrypted(clientData.realtor.phoneNumber)) {
			try {
				const decrypted = encryptionService.decrypt(clientData.realtor.phoneNumber);
				clientData.realtor.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
				logger.debug(`Decrypted realtor phoneNumber for AI processing`);
			} catch (error) {
				logger.error(`Failed to decrypt realtor phoneNumber for AI processing:`, error);
				clientData.realtor.phoneNumber = '[DECRYPTION_ERROR]';
			}
		}
	}
	
	return clientData;
}

/**
 * ClientContextService
 *
 * Generates comprehensive client context for AI assistants
 * with rich data fetching and structured formatting.
 */
class ClientContextService {
	private tableDiscoveryCache: { checked: boolean; clientSuggestedHomesTable?: string; joinCols?: { homeFkQuoted: string; clientFkQuoted: string } } = { checked: false };
	/**
	 * Get client details associated with a chat
	 * @param chatId ID of the chat
	 * @returns Client details if found, null otherwise
	 */
	async getClientDetailsForChat(
		chatId: string,
	): Promise<ClientDetails | null> {
		try {
			// Find the chat to get the clientId
			const chat = await Chat.findOne({
				where: { id: chatId },
				attributes: ['id', 'clientId', 'settings'],
			});

			if (!chat || !chat.clientId) {
				logger.debug(`No client ID found for chat ${chatId}`);
				return null;
			}

			// Get the client from the database with all associated information
			// Use eager loading to reduce database queries
			const client = await db.Client.findOne({
				where: { id: chat.clientId },
				include: [
					{
						model: db.User,
						as: 'realtor',
						attributes: [
							'id',
							'fullName',
							'email',
							'phoneNumber',
							// 'profileImageUrl',
						],
					},
					{
						model: db.Home,
						as: 'finalPickedHome',
						attributes: [
							'id',
							'street',
							'city',
							'state',
							'zipCode',
							'price',
							'bedrooms',
							'bathrooms',
							'squareFootage',
							'yearBuilt',
							'propertyType',
							'status',
							'description',
						],
					},
					{
						model: db.Home,
						as: 'suggestedHomes',
						attributes: [
							'id',
							'street',
							'city',
							'state',
							'zipCode',
							'price',
							'bedrooms',
							'bathrooms',
							'squareFootage',
							'yearBuilt',
							'propertyType',
							'status',
						],
					},
				],
			});

			if (!client) {
				logger.warn(
					`Client with ID ${chat.clientId} not found for chat ${chatId}`,
				);
				return null;
			}

			// Convert to plain object and safely decrypt for AI processing
			const rawClientData = client.toJSON() as ClientDetails;
			const clientData = safeDecryptClientData(rawClientData);
			logger.info(
				`Successfully fetched and decrypted client data for ${clientData.fullName} (${clientData.id})`,
			);

			// Load additional relationships if not already loaded
			if (!client.suggestedHomes || client.suggestedHomes.length === 0) {
				try {
					logger.debug(
						`Fetching suggested homes for client ${client.id}`,
					);

					// Try to fetch through the association table if available (cached discovery)
					let clientSuggestedHomesTable = this.tableDiscoveryCache.clientSuggestedHomesTable;
					if (!this.tableDiscoveryCache.checked) {
						clientSuggestedHomesTable = await db.sequelize
							.getQueryInterface()
							.showAllTables()
							.then((tables: string[]) =>
										tables.find(
											(t: string) =>
												t.toLowerCase() ===
													'clientsuggestedhomes' ||
												t.toLowerCase() ===
													'client_suggested_homes',
											),
								);
						this.tableDiscoveryCache.clientSuggestedHomesTable = clientSuggestedHomesTable;
						this.tableDiscoveryCache.checked = true;
					}

					if (clientSuggestedHomesTable) {
							// Use raw query to fetch suggested homes with correct table and FK names
							const qi: any = db.sequelize.getQueryInterface();
							const qg: any = qi?.queryGenerator;
							const quoteTable = (name: any) =>
								qg && qg.quoteTable ? qg.quoteTable(name) : `"${name}"`;

							// Resolve actual Home table name via Sequelize
							const homeTableName: any = (db.Home as any).getTableName
								? (db.Home as any).getTableName()
								: 'Homes';
							const quotedHomeTable = quoteTable(homeTableName);
							const quotedJoinTable = quoteTable(clientSuggestedHomesTable);

							// Detect correct FK column names in join table (cached)
							let homeFkQuoted = '"homeId"';
							let clientFkQuoted = '"clientId"';
							try {
								let cachedCols = this.tableDiscoveryCache.joinCols;
								if (!cachedCols) {
									const described: any = await qi.describeTable(
										clientSuggestedHomesTable,
									);
									cachedCols = {
										homeFkQuoted: described?.homeId ? '"homeId"' : '"home_id"',
										clientFkQuoted: described?.clientId ? '"clientId"' : '"client_id"',
									};
									this.tableDiscoveryCache.joinCols = cachedCols;
								}
								homeFkQuoted = cachedCols.homeFkQuoted;
								clientFkQuoted = cachedCols.clientFkQuoted;
							} catch (e) {
								// If describeTable fails, keep defaults and proceed
								logger.debug(
									`describeTable failed for ${clientSuggestedHomesTable}, using default FK names`,
								);
							}

							const sql = `SELECT h.* FROM ${quotedHomeTable} h
							JOIN ${quotedJoinTable} csh ON h.id = csh.${homeFkQuoted}
							WHERE csh.${clientFkQuoted} = :clientId`;

							const suggestedHomes = await db.sequelize.query(sql, {
								replacements: { clientId: client.id },
								type: QueryTypes.SELECT,
								model: db.Home,
								mapToModel: true,
							});

						if (suggestedHomes && suggestedHomes.length > 0) {
							clientData.suggestedHomes = suggestedHomes.map(
								(home: any) => home.toJSON(),
							);
							logger.debug(
								`Found ${suggestedHomes.length} suggested homes for client ${client.id}`,
							);
						}
					}
				} catch (suggestedError) {
					logger.warn(
						`Could not fetch suggested homes for client ${client.id}:`,
						suggestedError,
					);
				}
			}

			// Try to fetch other relationships like interested homes or owned homes
			try {
				// Interested homes - if this association exists
				if (db.Client.associations?.interestedHomes) {
					logger.debug(
						`Fetching interested homes for client ${client.id}`,
					);

					const interestedHomes = await db.Home.findAll({
						include: [
							{
								model: db.Client,
								as: 'interestedClients',
								where: { id: client.id },
								attributes: [],
							},
						],
						attributes: [
							'id',
							'street',
							'city',
							'state',
							'zipCode',
							'price',
							'bedrooms',
							'bathrooms',
							'squareFootage',
							'yearBuilt',
							'propertyType',
							'status',
						],
					});

					if (interestedHomes?.length > 0) {
						clientData.interestedHomes = interestedHomes.map(
							(home: any) => home.toJSON(),
						);
						logger.debug(
							`Found ${interestedHomes.length} interested homes for client ${client.id}`,
						);
					}
				}

				// Owned homes - if this association exists
				if (db.Client.associations?.ownedHomes) {
					logger.debug(
						`Fetching owned homes for client ${client.id}`,
					);

					const ownedHomes = await db.Home.findAll({
						include: [
							{
								model: db.Client,
								as: 'owner',
								where: { id: client.id },
								attributes: [],
							},
						],
						attributes: [
							'id',
							'street',
							'city',
							'state',
							'zipCode',
							'price',
							'bedrooms',
							'bathrooms',
							'squareFootage',
							'yearBuilt',
							'propertyType',
							'status',
						],
					});

					if (ownedHomes?.length > 0) {
						clientData.ownedHomes = ownedHomes.map((home: any) =>
							home.toJSON(),
						);
						logger.debug(
							`Found ${ownedHomes.length} owned homes for client ${client.id}`,
						);
					}
				}
			} catch (associationError) {
				logger.warn(
					'Error fetching associated homes data:',
					associationError,
				);
				// Continue without associated homes if there's an error
			}

			return clientData;
		} catch (error) {
			logger.error(
				`Error getting client details for chat ${chatId}:`,
				error,
			);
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

		// Log client details as JSON for debugging
		logger.info("Formatting client context for AI model:", client);
		logger.debug(`Client details as JSON: ${JSON.stringify(client, null, 2)}`);


		let context = `# Client Profile: ${client.fullName}\n\n`;

		// Basic Information Section
		context += `## Basic Information\n`;
		context += `- **Client ID**: ${client.id}\n`;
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

			if (client.realtor.email) {
				context += `- **Realtor Email**: ${client.realtor.email}\n`;
			}

			if (client.realtor.phoneNumber) {
				context += `- **Realtor Phone**: ${client.realtor.phoneNumber}\n`;
			}
		}

		context += `- **Client Since**: ${new Date(client.createdAt).toLocaleDateString()}\n`;

		// Add client type-specific home information
		const hasHomeInfo = client.homeBeingSold || client.currentHome || client.isSellingCurrentHome !== null;
		const isSellerType = client.clientType?.toLowerCase().includes('seller');
		
		if (hasHomeInfo || isSellerType) {
			context += `\n### Home Ownership & Selling Status\n`;
			
			if (client.currentHome) {
				context += `- **Current Home**: ${client.currentHome}\n`;
			}
			
			if (client.homeBeingSold) {
				context += `- **Home Being Sold**: ${client.homeBeingSold}\n`;
				
				// Check if current home and home being sold are the same
				if (client.currentHome && client.homeBeingSold) {
					const isSameProperty = client.currentHome.toLowerCase().trim() === client.homeBeingSold.toLowerCase().trim();
					context += `- **Same Property as Current Home**: ${isSameProperty ? 'Yes' : 'No'}\n`;
				}
			}
			
			if (client.isSellingCurrentHome !== null && client.isSellingCurrentHome !== undefined) {
				const sellingStatus = client.isSellingCurrentHome ? 'Yes' : 'No';
				context += `- **Is Selling Current Home**: ${sellingStatus}\n`;
			}
			
			// Add selling timeline or additional context for sellers
			if (isSellerType) {
				context += `- **Client Type**: ${client.clientType} (Currently in selling process)\n`;
			}
		}

		logger.info(`Formatted basic information for ${client.fullName} (${client.id})`);
		logger.info(`Basic information context: ${context}`);

		// Financial Information Section
		const hasFinancialInfo =
			client.annualIncome ||
			client.creditScore ||
			client.employmentStatus;
		if (hasFinancialInfo) {
			context += `\n## Financial Information\n`;

			if (client.annualIncome) {
				context += `- **Annual Income**: $${typeof client.annualIncome === 'number'
						? client.annualIncome.toLocaleString()
						: client.annualIncome
					}\n`;
			}

			if (client.creditScore) {
				context += `- **Credit Score**: ${client.creditScore}\n`;
			}

			if (client.employmentStatus) {
				context += `- **Employment Status**: ${client.employmentStatus}\n`;
			}
		}

		// Housing Preferences Section - Contextual based on client type
		const hasPreferences =
			client.desiredPropertyType ||
			client.budgetMin ||
			client.budgetMax ||
			client.preferredLocations ||
			client.desiredBedrooms ||
			client.desiredBathrooms ||
			client.desiredGarageSpaces ||
			client.desiredStories ||
			client.desiredLivingAreaMin ||
			client.desiredLivingAreaMax ||
			client.desiredLotSizeMin ||
			client.desiredLotSizeMax;

		if (hasPreferences) {
			// Determine contextual header based on client type
			const clientTypeLower = client.clientType?.toLowerCase() || '';
			let preferencesHeader = '';
			let preferencesNote = '';
			
			if (clientTypeLower.includes('buyer')) {
				preferencesHeader = 'Current Buyer Preferences';
				preferencesNote = '';
			} else if (clientTypeLower.includes('seller')) {
				preferencesHeader = 'Previous Buyer Preferences';
				preferencesNote = '*Note: These preferences were set when the client was looking to buy. They may now be outdated as the client is currently selling.*\n\n';
			} else if (clientTypeLower.includes('inactive') || clientTypeLower.includes('past')) {
				preferencesHeader = 'Previous Buyer Preferences';
				preferencesNote = `*Note: Client is currently ${client.clientType}. These buyer preferences may be from when they were actively looking to purchase.*\n\n`;
			} else {
				preferencesHeader = 'Buyer Preferences';
				preferencesNote = `*Note: Client type is ${client.clientType}. These preferences may be current or historical.*\n\n`;
			}
			
			context += `\n## ${preferencesHeader}\n`;
			if (preferencesNote) {
				context += preferencesNote;
			}

			if (client.desiredPropertyType) {
				context += `- **Desired Property Type**: ${client.desiredPropertyType}\n`;
			}

			// Budget information
			if (client.budgetMin && client.budgetMax) {
				context += `- **Budget Range**: $${typeof client.budgetMin === 'number'
						? client.budgetMin.toLocaleString()
						: client.budgetMin
					} - $${typeof client.budgetMax === 'number'
						? client.budgetMax.toLocaleString()
						: client.budgetMax
					}\n`;
			} else if (client.budgetMin) {
				context += `- **Minimum Budget**: $${typeof client.budgetMin === 'number'
						? client.budgetMin.toLocaleString()
						: client.budgetMin
					}\n`;
			} else if (client.budgetMax) {
				context += `- **Maximum Budget**: $${typeof client.budgetMax === 'number'
						? client.budgetMax.toLocaleString()
						: client.budgetMax
					}\n`;
			}

			if (
				client.preferredLocations &&
				client.preferredLocations.length > 0
			) {
				context += `- **Preferred Locations**: ${Array.isArray(client.preferredLocations)
						? client.preferredLocations.join(', ')
						: client.preferredLocations
					}\n`;
			}

			if (client.desiredBedrooms) {
				context += `- **Desired Bedrooms**: ${client.desiredBedrooms}\n`;
			}

			if (client.desiredBathrooms) {
				context += `- **Desired Bathrooms**: ${client.desiredBathrooms}\n`;
			}

			if (client.desiredGarageSpaces !== null && client.desiredGarageSpaces !== undefined) {
				context += `- **Desired Garage Spaces**: ${client.desiredGarageSpaces}\n`;
			}

			if (client.desiredStories !== null && client.desiredStories !== undefined) {
				context += `- **Desired Stories**: ${client.desiredStories}\n`;
			}

			// Living Area Range
			if ((client.desiredLivingAreaMin !== null && client.desiredLivingAreaMin !== undefined) && 
				(client.desiredLivingAreaMax !== null && client.desiredLivingAreaMax !== undefined)) {
				context += `- **Desired Living Area**: ${client.desiredLivingAreaMin.toLocaleString()} - ${client.desiredLivingAreaMax.toLocaleString()} sq ft\n`;
			} else if (client.desiredLivingAreaMin !== null && client.desiredLivingAreaMin !== undefined) {
				context += `- **Minimum Living Area**: ${client.desiredLivingAreaMin.toLocaleString()} sq ft\n`;
			} else if (client.desiredLivingAreaMax !== null && client.desiredLivingAreaMax !== undefined) {
				context += `- **Maximum Living Area**: ${client.desiredLivingAreaMax.toLocaleString()} sq ft\n`;
			}

			// Lot Size Range
			if ((client.desiredLotSizeMin !== null && client.desiredLotSizeMin !== undefined) && 
				(client.desiredLotSizeMax !== null && client.desiredLotSizeMax !== undefined)) {
				context += `- **Desired Lot Size**: ${client.desiredLotSizeMin.toLocaleString()} - ${client.desiredLotSizeMax.toLocaleString()} sq ft\n`;
			} else if (client.desiredLotSizeMin !== null && client.desiredLotSizeMin !== undefined) {
				context += `- **Minimum Lot Size**: ${client.desiredLotSizeMin.toLocaleString()} sq ft\n`;
			} else if (client.desiredLotSizeMax !== null && client.desiredLotSizeMax !== undefined) {
				context += `- **Maximum Lot Size**: ${client.desiredLotSizeMax.toLocaleString()} sq ft\n`;
			}
		}

		// Recursive helper function to format values with indentation
		const formatValueRecursive = (value: any, indentLevel = 1): string => {
			const indent = '  '.repeat(indentLevel); // Two spaces per level
			const type = typeof value;

			if (value === null || value === undefined) return 'N/A';

			if (type === 'string' || type === 'number' || type === 'boolean') {
				return String(value);
			}

			if (Array.isArray(value)) {
				if (value.length === 0) return '[]';
				// Format array elements, potentially recursively
				const items = value.map(item => `${indent}- ${formatValueRecursive(item, indentLevel + 1)}`).join('\n');
				return `\n${items}`; // Start array items on new lines
			}

			if (type === 'object') {
				const keys = Object.keys(value);
				if (keys.length === 0) return '{}';
				// Format object key-value pairs, potentially recursively
				const pairs = keys.map(key => {
					const formattedKey = key.replace(/([A-Z])/g, ' $1').replace(/^./, (str) => str.toUpperCase());
					return `${indent}${formattedKey}: ${formatValueRecursive(value[key], indentLevel + 1)}`;
				}).join('\n');
				return `\n${pairs}`; // Start object pairs on new lines
			}

			return String(value); // Fallback
		};


		// Additional Preferences
		if (
			client.otherPreferences &&
			Object.keys(client.otherPreferences).length > 0
		) {
			context += `\n### Additional Preferences\n`;
			for (const [key, value] of Object.entries(
				client.otherPreferences,
			)) {
				const formattedKey = key.replace(/([A-Z])/g, ' $1').replace(/^./, (str) => str.toUpperCase());
				// Use the recursive helper function
				context += `- **${formattedKey}**: ${formatValueRecursive(value, 1)}\n`; // Start nesting at level 1
			}
		}

		// Buyer-specific preferences
		if (
			client.buyerPreferences &&
			Object.keys(client.buyerPreferences).length > 0
		) {
			context += `\n### Buyer Preferences\n`;
			for (const [key, value] of Object.entries(
				client.buyerPreferences,
			)) {
				const formattedKey = key.replace(/([A-Z])/g, ' $1').replace(/^./, (str) => str.toUpperCase());
				// Use the recursive helper function
				context += `- **${formattedKey}**: ${formatValueRecursive(value, 1)}\n`; // Start nesting at level 1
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

			if (home.status) {
				context += `- **Status**: ${home.status}\n`;
			}

			if (home.description) {
				context += `- **Description**: ${home.description}\n`;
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

				if (home.status) {
					context += `- **Status**: ${home.status}\n`;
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

				if (home.status) {
					context += `- **Status**: ${home.status}\n`;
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

				if (home.status) {
					context += `- **Status**: ${home.status}\n`;
				}
			});
		}

		// Notes section
		if (client.notes && client.notes.length > 0) {
			context += `\n## Client Notes\n`;

			// Sort notes by date, newest first
			const sortedNotes = [...client.notes].sort(
				(a, b) =>
					new Date(b.date).getTime() - new Date(a.date).getTime(),
			);

			sortedNotes.forEach((note, index) => {
				const formattedDate = new Date(note.date).toLocaleDateString();
				const category = note.category ? ` [${note.category}]` : '';

				context += `### Note ${index + 1} - ${formattedDate}${category}\n`;
				context += `${note.content}\n`;
				context += `*By: ${note.author}*\n\n`;
			});
		}

		logger.debug(
			`Generated client context for ${client.fullName} (${client.id})`,
		);
		
		return context;
	}

	/**
	 * Generate a system message with client context
	 * @param chatId ID of the chat
	 * @returns System message with client context if client found, empty string otherwise
	 */
	async generateClientContextForChat(chatId: string): Promise<string> {
		try {
			logger.info(`Generating client context for chat ${chatId}`);
			const clientDetails = await this.getClientDetailsForChat(chatId);

			if (!clientDetails) {
				logger.info(`No client details found for chat ${chatId}`);
				return '';
			}

			const formattedContext = this.formatClientContext(clientDetails);
			logger.info(
				`Successfully generated client context for chat ${chatId}`,
			);

			return formattedContext;
		} catch (error) {
			logger.error(
				`Error generating client context for chat ${chatId}:`,
				error,
			);
			return '';
		}
	}
}

export default new ClientContextService();
