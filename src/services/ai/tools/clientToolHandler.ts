/**
 * @file Client Information Tool Handler
 * Handles client information-related tool calls from the Claude API
 */

import { Op } from 'sequelize';
import logger from '../../../lib/logger';
import db from '../../../models';
import { v4 as uuidv4 } from 'uuid';
import { ToolResult } from '../types';

/**
 * Process client information tool calls
 * Updates client details, preferences, and home relationships
 *
 * @param toolCallId - The ID of the tool call
 * @param args - The parsed arguments from the tool call
 * @param attachments - Message attachments if any
 * @param text - Original user text
 * @returns Tool response with updated client information or error
 */
async function handleClientInfoToolCall(
	toolCallId: string,
	args: any,
	attachments: any[] = [],
	text = '',
): Promise<ToolResult> {
	try {
        // Initialize args if undefined
        const params = args || {};

        // Apply schema defaults for critical fields
        // This is safer than relying on external defaults and more explicit
        params.action = params.action || 'update_client_details';

        // Validate client ID - this is still required with no defaults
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
						'homeId is required for ' + params.action + ' action',
					);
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
                // Add a default case to handle any unexpected action
                throw new Error(`Unsupported action: ${params.action}`);    
		}

        // Make sure result is defined before returning
        if (!result) {
            throw new Error(`No result generated for action: ${params.action}`);
        }

        return result;
	} catch (error) {
		// Log the error with structured details
		logger.error('Client information tool error:', {
			toolCallId,
			action: args?.action,
			clientId: args?.clientId,
			error: error instanceof Error ? error.message : 'Unknown error',
			stack: error instanceof Error ? error.stack : undefined,
		});

		// Return error as a properly formatted ToolResult with detailed context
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
 * Try to extract client ID from the message text
 */
function extractClientIdFromText(text: string): string | null {
	if (!text) return null;

	// Look for UUID pattern in the text
	const uuidPattern =
		/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
	const match = text.match(uuidPattern);

	return match ? match[0] : null;
}

/**
 * Get client details
 * @param toolCallId - The ID of the tool call
 * @param client - The client object
 * @returns Tool response with client details
 */
async function getClientDetails(
	toolCallId: string,
	client: any,
): Promise<ToolResult> {
	try {
		// Get suggested homes
		await client.reload({
			include: [
				{ model: db.Home, as: 'suggestedHomes' },
				{ model: db.Home, as: 'finalPickedHome' },
				{ model: db.User, as: 'realtor' },
			],
		});

		// Extract client data
		const clientData = client.toJSON();
		logger.info(`Retrieved client details for client ${client.id}`);

		// Return success response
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
 * @param toolCallId - The ID of the tool call
 * @param client - The client object
 * @param clientData - The client data to update
 * @returns Tool response with updated client details
 */
async function updateClientDetails(
	toolCallId: string,
	client: any,
	clientData: any,
): Promise<ToolResult> {
	try {
		// Get allowable fields from the Client model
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
			'clientType',
			'currentStage',
			'otherPreferences',
		];

		// Filter client data to only allowed fields
		const filteredData: Record<string, any> = {};
		for (const field of allowedFields) {
			if (clientData[field] !== undefined) {
				filteredData[field] = clientData[field];
			}
		}

		// Log the changes being made
		logger.info(
			`Updating client ${client.id} with fields: ${Object.keys(filteredData).join(', ')}`,
		);

		// Update the client
		await client.update(filteredData);

		// Get the updated client data to verify changes
		const updatedClient = await db.Client.findByPk(client.id);
		logger.info(
			`Client ${client.id} updated successfully. New currentStage: ${updatedClient?.currentStage}`,
		);

		// Return success response
		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Client details updated successfully',
				updatedFields: Object.keys(filteredData),
				updatedValues: filteredData,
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
		// Validate required note fields
		if (!noteData.content) {
			throw new Error('Note content is required');
		}

		if (!noteData.author) {
			throw new Error('Note author is required');
		}

		// Prepare the note
		const note = {
			date: new Date(),
			content: noteData.content,
			author: noteData.author,
			category: noteData.category || 'General',
		};

		// Get current notes or initialize empty array
		const currentNotes = Array.isArray(client.notes) ? client.notes : [];
		logger.info(
			`Adding note to client ${client.id}. Current notes count: ${currentNotes.length}`,
		);

		// Add the new note
		await client.update({
			notes: [...currentNotes, note],
		});

		// Verify note was added
		const updatedClient = await db.Client.findByPk(client.id);
		const updatedNotes = Array.isArray(updatedClient?.notes)
			? updatedClient?.notes
			: [];
		logger.info(
			`Note added successfully. New notes count: ${updatedNotes.length}`,
		);

		// Return success response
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
 * Add suggested home
 */
async function addSuggestedHome(
	toolCallId: string,
	client: any,
	homeId: string,
): Promise<ToolResult> {
	try {
		// Find the home
		const Home = db.Home;
		if (!Home) {
			throw new Error('Home model not found');
		}

		const home = await Home.findByPk(homeId);
		if (!home) {
			throw new Error(`Home with ID ${homeId} not found`);
		}

		// Check if the home is already suggested
		const ClientSuggestedHomes = db.ClientSuggestedHomes;
		if (!ClientSuggestedHomes) {
			throw new Error('ClientSuggestedHomes model not found');
		}

		const existingSuggestion = await ClientSuggestedHomes.findOne({
			where: {
				clientId: client.id,
				homeId,
			},
		});

		if (existingSuggestion) {
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					message: 'Home is already suggested for this client',
					homeId,
				}),
			};
		}

		// Add the home to suggested homes
		await ClientSuggestedHomes.create({
			clientId: client.id,
			homeId,
		} as any);

		logger.info(
			`Added home ${homeId} to suggested homes for client ${client.id}`,
		);

		// Return success response
		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Suggested home added successfully',
				homeId,
			}),
		};
	} catch (error) {
		logger.error('Error adding suggested home:', error);
		throw error;
	}
}

/**
 * Remove suggested home
 */
async function removeSuggestedHome(
	toolCallId: string,
	client: any,
	homeId: string,
): Promise<ToolResult> {
	try {
		// Find the suggested home relationship
		const ClientSuggestedHomes = db.ClientSuggestedHomes;
		if (!ClientSuggestedHomes) {
			throw new Error('ClientSuggestedHomes model not found');
		}

		const existingSuggestion = await ClientSuggestedHomes.findOne({
			where: {
				clientId: client.id,
				homeId,
			},
		});

		if (!existingSuggestion) {
			return {
				tool_call_id: toolCallId,
				output: JSON.stringify({
					success: true,
					message:
						'Home is not in the suggested list for this client',
					homeId,
				}),
			};
		}

		// Remove the home from suggested homes
		await existingSuggestion.destroy();
		logger.info(
			`Removed home ${homeId} from suggested homes for client ${client.id}`,
		);

		// Return success response
		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Suggested home removed successfully',
				homeId,
			}),
		};
	} catch (error) {
		logger.error('Error removing suggested home:', error);
		throw error;
	}
}

/**
 * Set final picked home
 */
async function setFinalPickedHome(
	toolCallId: string,
	client: any,
	homeId: string,
): Promise<ToolResult> {
	try {
		// Find the home
		const Home = db.Home;
		if (!Home) {
			throw new Error('Home model not found');
		}

		const home = await Home.findByPk(homeId);
		if (!home) {
			throw new Error(`Home with ID ${homeId} not found`);
		}

		// Set the final picked home
		await client.update({
			finalPickedHomeId: homeId,
		});

		logger.info(`Set final picked home ${homeId} for client ${client.id}`);

		// Return success response
		return {
			tool_call_id: toolCallId,
			output: JSON.stringify({
				success: true,
				message: 'Final picked home set successfully',
				homeId,
			}),
		};
	} catch (error) {
		logger.error('Error setting final picked home:', error);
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
		// Validate buyer preferences
		if (typeof buyerPreferences !== 'object') {
			throw new Error('Buyer preferences must be an object');
		}

		logger.info(`Updating buyer preferences for client ${client.id}`);
		logger.info(`New preferences: ${JSON.stringify(buyerPreferences)}`);

		// Update the client
		await client.update({
			buyerPreferences,
		});

		// Verify update
		const updatedClient = await db.Client.findByPk(client.id);
		logger.info(
			`Buyer preferences updated successfully for client ${client.id}`,
		);

		// Return success response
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

export default handleClientInfoToolCall;
