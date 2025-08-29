/**
 * @file Enhanced Enterprise Client Information Tool Handler
 * ENTERPRISE PRINCIPLE: Single Source of Truth - Only works with existing database IDs
 * NEW: Supports batch operations for efficient multi-home management
 */

import { Op } from 'sequelize';
import logger from '../../../lib/logger';
import db from '../../../models';
import { ToolResult } from '../types';
import encryptionService from '../../encryptionService';

/**
 * Helper function to safely decrypt client data for AI processing
 * Ensures no encrypted data is passed to AI tools
 */
function safeDecryptClientData(client: any): any {
	const clientData = client.toJSON();
	
	// Decrypt encrypted fields for AI processing
	if (clientData.phoneNumber && encryptionService.isEncrypted(clientData.phoneNumber)) {
		try {
			const decrypted = encryptionService.decrypt(clientData.phoneNumber);
			clientData.phoneNumber = decrypted || '[DECRYPTION_ERROR]';
			logger.debug(`Decrypted phoneNumber for AI processing for client ${client.id}`);
		} catch (error) {
			logger.error(`Failed to decrypt phoneNumber for AI processing for client ${client.id}:`, error);
			clientData.phoneNumber = '[DECRYPTION_ERROR]';
		}
	}
	
	if (clientData.fullName && encryptionService.isEncrypted(clientData.fullName)) {
		try {
			const decrypted = encryptionService.decrypt(clientData.fullName);
			clientData.fullName = decrypted || '[DECRYPTION_ERROR]';
			logger.debug(`Decrypted fullName for AI processing for client ${client.id}`);
		} catch (error) {
			logger.error(`Failed to decrypt fullName for AI processing for client ${client.id}:`, error);
			clientData.fullName = '[DECRYPTION_ERROR]';
		}
	}
	
	return clientData;
}

/**
 * Process client information tool calls with batch operation support
 * ENTERPRISE VERSION: Works only with existing database home IDs
 */
async function handleClientInfoToolCall(
	toolCallId: string,
	args: any,
	attachments: any[] = [],
	text = '',
): Promise<ToolResult> {
	try {
		const params = args || {};
		params.action = params.action || 'update_client_details';

		if (!params.clientId) {
			throw new Error('Client ID is required for all client operations');
		}

		logger.info(
			`Processing client information action: ${params.action} for client ${params.clientId}`,
		);

		// Find client
		const client = await db.Client.findByPk(params.clientId);
		if (!client) {
			throw new Error(`Client with ID ${params.clientId} not found`);
		}

		// Validate operation-specific required parameters
		switch (params.action) {
			case 'update_client_details':
				if (
					!params.clientData ||
					typeof params.clientData !== 'object' ||
					Object.keys(params.clientData).length === 0
				) {
					throw new Error(
						'clientData object with at least one field is required for update_client_details action',
					);
				}
				break;

			case 'add_client_note':
				if (
					!params.noteData ||
					!params.noteData.content ||
					!params.noteData.author
				) {
					throw new Error(
						'noteData with content and author is required for add_client_note action',
					);
				}
				break;

			case 'add_suggested_home':
			case 'remove_suggested_home':
			case 'set_final_picked_home':
				if (!params.homeId) {
					throw new Error(
						'homeId is required for ' +
							params.action +
							' action. Ensure property search tools have been executed first to save homes to database.',
					);
				}
				break;

			// NEW: Batch operation validations
			case 'batch_add_suggested_homes':
			case 'batch_remove_suggested_homes':
				if (
					!params.homeIds ||
					!Array.isArray(params.homeIds) ||
					params.homeIds.length === 0
				) {
					throw new Error(
						'homeIds array with at least one home ID is required for ' +
							params.action +
							' action. Ensure property search tools have been executed first to save homes to database.',
					);
				}
				if (params.homeIds.length > 50) {
					throw new Error(
						'Maximum 50 home IDs allowed per batch operation for optimal performance. Please split into smaller batches.',
					);
				}
				// Validate each homeId is a non-empty string
				for (let i = 0; i < params.homeIds.length; i++) {
					if (
						!params.homeIds[i] ||
						typeof params.homeIds[i] !== 'string' ||
						params.homeIds[i].trim() === ''
					) {
						throw new Error(
							`Invalid home ID at index ${i}: must be a non-empty string. Received: ${JSON.stringify(params.homeIds[i])}`,
						);
					}
				}
				break;

			case 'update_buyer_preferences':
				if (
					!params.buyerPreferences ||
					typeof params.buyerPreferences !== 'object'
				) {
					throw new Error(
						'buyerPreferences object is required for update_buyer_preferences action',
					);
				}
				break;

			case 'get_client_details':
				// No additional parameters needed
				break;

			default:
				throw new Error(`Unsupported action: ${params.action}`);
		}

		// Process based on action type
		let result: ToolResult;
		switch (params.action) {
			case 'get_client_details':
				result = await getClientDetails(toolCallId, client);
				break;
			case 'update_client_details':
				result = await updateClientDetails(
					toolCallId,
					client,
					params.clientData,
				);
				break;
			case 'add_client_note':
				result = await addClientNote(
					toolCallId,
					client,
					params.noteData,
				);
				break;
			case 'add_suggested_home':
				result = await addSuggestedHome(
					toolCallId,
					client,
					params.homeId,
				);
				break;
			case 'remove_suggested_home':
				result = await removeSuggestedHome(
					toolCallId,
					client,
					params.homeId,
				);
				break;
			// NEW: Batch operations
			case 'batch_add_suggested_homes':
				result = await batchAddSuggestedHomes(
					toolCallId,
					client,
					params.homeIds,
				);
				break;
			case 'batch_remove_suggested_homes':
				result = await batchRemoveSuggestedHomes(
					toolCallId,
					client,
					params.homeIds,
				);
				break;
			case 'set_final_picked_home':
				result = await setFinalPickedHome(
					toolCallId,
					client,
					params.homeId,
				);
				break;
			case 'update_buyer_preferences':
				result = await updateBuyerPreferences(
					toolCallId,
					client,
					params.buyerPreferences,
				);
				break;
			default:
				throw new Error(`Unsupported action: ${params.action}`);
		}

		if (!result) {
			throw new Error(`No result generated for action: ${params.action}`);
		}

		return result;
	} catch (error) {
		logger.error('Client information tool error:', {
			toolCallId,
			action: args?.action,
			clientId: args?.clientId,
			error: error instanceof Error ? error.message : 'Unknown error',
			stack: error instanceof Error ? error.stack : undefined,
		});

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: false,
				error: error instanceof Error ? error.message : 'Unknown error',
				action: args?.action || 'unspecified',
				clientId: args?.clientId || 'missing',
			}),
		};
	}
}

/**
 * Get client details
 */
async function getClientDetails(
	toolCallId: string,
	client: any,
): Promise<ToolResult> {
	try {
		await client.reload({
			include: [
				{ model: db.Home, as: 'suggestedHomes' },
				{ model: db.Home, as: 'finalPickedHome' },
				{ model: db.User, as: 'realtor' },
			],
		});

		// CRITICAL: Use safe decryption for AI processing
		const clientData = safeDecryptClientData(client);
		logger.info(`Retrieved client details for client ${client.id} (data decrypted for AI)`);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				client: clientData,
			}),
		};
	} catch (error) {
		logger.error('Error getting client details:', error);
		throw error;
	}
}

/**
 * Update client details
 */
async function updateClientDetails(
	toolCallId: string,
	client: any,
	clientData: any,
): Promise<ToolResult> {
	try {
		const allowedFields = [
			'fullName',
			'email',
			'phoneNumber',
			'annualIncome',
			'creditScore',
			'employmentStatus',
			'desiredPropertyType',
			'budgetMin',
			'budgetMax',
			'preferredLocations',
			'desiredBedrooms',
			'desiredBathrooms',
			'desiredGarageSpaces',
			'desiredStories',
			'desiredLivingAreaMin',
			'desiredLivingAreaMax',
			'desiredLotSizeMin',
			'desiredLotSizeMax',
			'clientType',
			'currentStage',
			'otherPreferences',
		];

		const filteredData: Record<string, any> = {};
		for (const field of allowedFields) {
			if (clientData[field] !== undefined) {
				filteredData[field] = clientData[field];
			}
		}

		logger.info(
			`Updating client ${client.id} with fields: ${Object.keys(filteredData).join(', ')}`,
		);

		// Capture previous values for the fields being updated
		const previousValues: Record<string, any> = {};
		try {
			const plain = client.get({ plain: true });
			for (const k of Object.keys(filteredData)) {
				previousValues[k] = plain?.[k];
			}
		} catch { /* noop */ }

		await client.update(filteredData);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Client details updated successfully',
				updatedFields: Object.keys(filteredData),
				updatedValues: filteredData,
				previousValues,
			}),
		};
	} catch (error) {
		logger.error('Error updating client details:', error);
		throw error;
	}
}

/**
 * Add client note
 */
async function addClientNote(
	toolCallId: string,
	client: any,
	noteData: any,
): Promise<ToolResult> {
	try {
		if (!noteData.content) {
			throw new Error('Note content is required');
		}

		if (!noteData.author) {
			throw new Error('Note author is required');
		}

		const note = {
			date: new Date(),
			content: noteData.content,
			author: noteData.author,
			category: noteData.category || 'General',
		};

		const currentNotes = Array.isArray(client.notes) ? client.notes : [];
		await client.update({
			notes: [...currentNotes, note],
		});

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Client note added successfully',
				note,
			}),
		};
	} catch (error) {
		logger.error('Error adding client note:', error);
		throw error;
	}
}

/**
 * Update buyer preferences
 */
async function updateBuyerPreferences(
	toolCallId: string,
	client: any,
	buyerPreferences: any,
): Promise<ToolResult> {
	try {
		if (typeof buyerPreferences !== 'object') {
			throw new Error('Buyer preferences must be an object');
		}

		await client.update({
			buyerPreferences,
		});

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Buyer preferences updated successfully',
				buyerPreferences,
			}),
		};
	} catch (error) {
		logger.error('Error updating buyer preferences:', error);
		throw error;
	}
}

/**
 * NEW: Batch add multiple suggested homes
 * ENTERPRISE VERSION: Only works with existing database IDs
 */
async function batchAddSuggestedHomes(
	toolCallId: string,
	client: any,
	homeIds: string[],
): Promise<ToolResult> {
	try {
		const Home = db.Home;
		const ClientSuggestedHomes = db.ClientSuggestedHomes;

		if (!Home || !ClientSuggestedHomes) {
			throw new Error('Required models not found');
		}

		logger.info(
			`Batch adding ${homeIds.length} homes to suggested homes for client ${client.id}`,
		);

		// Results tracking
		const results: any[] = [];
		let totalSuccess = 0;
		let totalSkipped = 0;
		let totalFailed = 0;

		// Process each home
		for (const homeId of homeIds) {
			try {
				// **ENTERPRISE APPROACH: Only work with existing database homes**
				let home = await Home.findByPk(homeId);

				// Fallback: try by apiId
				if (!home) {
					home = await Home.findOne({
						where: { apiId: homeId },
					});
				}

				if (!home) {
					totalFailed++;
					results.push({
						homeId: homeId,
						success: false,
						error: `Home with ID ${homeId} not found in database`,
						error_type: 'HOME_NOT_FOUND',
					});
					continue;
				}

				// Check if already suggested
				const existingSuggestion = await ClientSuggestedHomes.findOne({
					where: {
						clientId: client.id,
						homeId: home.id,
					},
				});

				if (existingSuggestion) {
					totalSkipped++;
					results.push({
						homeId: home.id,
						success: true,
						message: 'Home was already suggested for this client',
						wasAlreadySuggested: true,
						home_details: {
							address:
								home.formattedAddress ||
								`${home.street}, ${home.city}, ${home.state}`,
							price: home.price,
							bedrooms: home.bedrooms,
							bathrooms: home.bathrooms,
						},
					});
					continue;
				}

				// Create the association
				await ClientSuggestedHomes.create({
					clientId: client.id,
					homeId: home.id,
				} as any);

				totalSuccess++;
				results.push({
					homeId: home.id,
					success: true,
					message: 'Suggested home added successfully',
					wasAlreadySuggested: false,
					home_details: {
						address:
							home.formattedAddress ||
							`${home.street}, ${home.city}, ${home.state}`,
						price: home.price,
						bedrooms: home.bedrooms,
						bathrooms: home.bathrooms,
					},
				});
			} catch (homeError) {
				totalFailed++;
				results.push({
					homeId: homeId,
					success: false,
					error:
						homeError instanceof Error
							? homeError.message
							: 'Unknown error processing home',
				});
				logger.error(
					`Error processing home ${homeId} in batch:`,
					homeError,
				);
			}
		}

		const overallSuccess = totalFailed === 0;
		const summary = {
			total_requested: homeIds.length,
			successful_additions: totalSuccess,
			already_suggested: totalSkipped,
			failed: totalFailed,
			overall_success: overallSuccess,
		};

		logger.info(
			`Batch add completed for client ${client.id}: ${totalSuccess} added, ${totalSkipped} skipped, ${totalFailed} failed`,
		);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: overallSuccess,
				message: `Batch operation completed: ${totalSuccess} homes added, ${totalSkipped} already suggested, ${totalFailed} failed`,
				clientId: client.id,
				summary: summary,
				results: results,
				// Include guidance for failed items
				...(totalFailed > 0 && {
					guidance: {
						message: 'Some homes were not found in database',
						suggested_actions: [
							'Execute property search tools to ensure all homes are saved to database',
							'Retry batch operation with only the failed home IDs',
							'Check that home IDs are valid database UUIDs or apiIds',
						],
					},
				}),
			}),
		};
	} catch (error) {
		logger.error('Error in batch add suggested homes:', error);
		throw error;
	}
}

/**
 * NEW: Batch remove multiple suggested homes
 * ENTERPRISE VERSION: Only works with existing database IDs
 */
async function batchRemoveSuggestedHomes(
	toolCallId: string,
	client: any,
	homeIds: string[],
): Promise<ToolResult> {
	try {
		const Home = db.Home;
		const ClientSuggestedHomes = db.ClientSuggestedHomes;

		if (!Home || !ClientSuggestedHomes) {
			throw new Error('Required models not found');
		}

		logger.info(
			`Batch removing ${homeIds.length} homes from suggested homes for client ${client.id}`,
		);

		// Results tracking
		const results: any[] = [];
		let totalSuccess = 0;
		let totalNotFound = 0;

		// Process each home
		for (const homeId of homeIds) {
			try {
				// Resolve home ID (database UUID or apiId)
				let targetHomeId = homeId;
				const home =
					(await Home.findByPk(homeId)) ||
					(await Home.findOne({ where: { apiId: homeId } }));

				if (home) {
					targetHomeId = home.id;
				}

				const existingSuggestion = await ClientSuggestedHomes.findOne({
					where: {
						clientId: client.id,
						homeId: targetHomeId,
					},
				});

				if (!existingSuggestion) {
					totalNotFound++;
					results.push({
						homeId: targetHomeId,
						success: true,
						message:
							'Home was not in the suggested list for this client',
						wasNotSuggested: true,
					});
					continue;
				}

				await existingSuggestion.destroy();
				totalSuccess++;
				results.push({
					homeId: targetHomeId,
					success: true,
					message: 'Suggested home removed successfully',
					wasNotSuggested: false,
				});
			} catch (homeError) {
				results.push({
					homeId: homeId,
					success: false,
					error:
						homeError instanceof Error
							? homeError.message
							: 'Unknown error processing home',
				});
				logger.error(
					`Error processing home ${homeId} in batch remove:`,
					homeError,
				);
			}
		}

		const summary = {
			total_requested: homeIds.length,
			successful_removals: totalSuccess,
			not_suggested: totalNotFound,
			overall_success: true, // Batch remove is generally always successful
		};

		logger.info(
			`Batch remove completed for client ${client.id}: ${totalSuccess} removed, ${totalNotFound} were not suggested`,
		);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: `Batch removal completed: ${totalSuccess} homes removed, ${totalNotFound} were not in suggested list`,
				clientId: client.id,
				summary: summary,
				results: results,
			}),
		};
	} catch (error) {
		logger.error('Error in batch remove suggested homes:', error);
		throw error;
	}
}

/**
 * ENTERPRISE VERSION: Add suggested home (Database ID Only)
 * NO HOME CREATION - Single Source of Truth Principle
 */
async function addSuggestedHome(
	toolCallId: string,
	client: any,
	homeId: string,
): Promise<ToolResult> {
	try {
		const Home = db.Home;
		if (!Home) {
			throw new Error('Home model not found');
		}

		// **ENTERPRISE APPROACH: Only work with existing database homes**
		// First try primary key (database UUID)
		let home = await Home.findByPk(homeId);

		// Fallback: try by apiId (for backward compatibility with older data)
		if (!home) {
			home = await Home.findOne({
				where: { apiId: homeId },
			});
		}

		// **NO HOME CREATION - Fail with helpful message**
		if (!home) {
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: false,
					error: `Home with ID ${homeId} not found in database`,
					error_type: 'HOME_NOT_FOUND',
					guidance: {
						message:
							'Execute property search tools first to ensure homes are saved to database',
						suggested_actions: [
							'Run lookup_property_data tool to search for properties',
							'Wait for properties to be saved to database during iteration processing',
							'Then retry this client association operation',
						],
						enterprise_note:
							'This tool only works with existing database homes to maintain data integrity',
					},
					homeId: homeId,
				}),
			};
		}

		// Check if already suggested
		const ClientSuggestedHomes = db.ClientSuggestedHomes;
		if (!ClientSuggestedHomes) {
			throw new Error('ClientSuggestedHomes model not found');
		}

		const existingSuggestion = await ClientSuggestedHomes.findOne({
			where: {
				clientId: client.id,
				homeId: home.id, // Use the resolved database ID
			},
		});

		if (existingSuggestion) {
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					message: 'Home is already suggested for this client',
					homeId: home.id,
					wasAlreadySuggested: true,
				}),
			};
		}

		// Create the association
		await ClientSuggestedHomes.create({
			clientId: client.id,
			homeId: home.id,
		} as any);

		logger.info(
			`Added home ${home.id} to suggested homes for client ${client.id}`,
		);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Suggested home added successfully',
				homeId: home.id,
				clientId: client.id,
				home_details: {
					address:
						home.formattedAddress ||
						`${home.street}, ${home.city}, ${home.state}`,
					price: home.price,
					bedrooms: home.bedrooms,
					bathrooms: home.bathrooms,
				},
			}),
		};
	} catch (error) {
		logger.error('Error adding suggested home:', error);
		throw error;
	}
}

/**
 * ENTERPRISE VERSION: Remove suggested home (Database ID Only)
 */
async function removeSuggestedHome(
	toolCallId: string,
	client: any,
	homeId: string,
): Promise<ToolResult> {
	try {
		const ClientSuggestedHomes = db.ClientSuggestedHomes;
		const Home = db.Home;

		// Resolve home ID (database UUID or apiId)
		let targetHomeId = homeId;
		const home =
			(await Home.findByPk(homeId)) ||
			(await Home.findOne({ where: { apiId: homeId } }));

		if (home) {
			targetHomeId = home.id;
		}

		const existingSuggestion = await ClientSuggestedHomes.findOne({
			where: {
				clientId: client.id,
				homeId: targetHomeId,
			},
		});

		if (!existingSuggestion) {
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					message:
						'Home is not in the suggested list for this client',
					homeId: targetHomeId,
				}),
			};
		}

		await existingSuggestion.destroy();
		logger.info(
			`Removed home ${targetHomeId} from suggested homes for client ${client.id}`,
		);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Suggested home removed successfully',
				homeId: targetHomeId,
			}),
		};
	} catch (error) {
		logger.error('Error removing suggested home:', error);
		throw error;
	}
}

/**
 * ENTERPRISE VERSION: Set final picked home (Database ID Only)
 */
async function setFinalPickedHome(
	toolCallId: string,
	client: any,
	homeId: string,
): Promise<ToolResult> {
	try {
		const Home = db.Home;

		// Resolve home (same pattern as other methods)
		let home = await Home.findByPk(homeId);
		if (!home) {
			home = await Home.findOne({ where: { apiId: homeId } });
		}

		if (!home) {
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: false,
					error: `Home with ID ${homeId} not found in database for final pick`,
					error_type: 'HOME_NOT_FOUND',
					guidance:
						'Execute property search tools first to ensure home exists in database',
					homeId: homeId,
				}),
			};
		}

		await client.update({
			finalPickedHomeId: home.id,
		});

		logger.info(`Set final picked home ${home.id} for client ${client.id}`);

		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Final picked home set successfully',
				homeId: home.id,
				clientId: client.id,
				home_details: {
					address:
						home.formattedAddress ||
						`${home.street}, ${home.city}, ${home.state}`,
					price: home.price,
				},
			}),
		};
	} catch (error) {
		logger.error('Error setting final picked home:', error);
		throw error;
	}
}

export default handleClientInfoToolCall;
