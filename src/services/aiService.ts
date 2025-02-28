// services/aiService.ts
import OpenAI from 'openai';
import { createUIControlJSON } from '../utils/aiMessageProcessor';
import { generateUIControls, inferUIControls } from './uiControlService';
import type { MessageAttachment as ModelMessageAttachment } from '../models/message.model';
import threadManager from './threadManagerService';
import pdfService from './pdfService';
import { Chat } from '../models/chat.model';
import { Op } from 'sequelize';

// Define stronger types based on our database models
export interface House {
	id: string;
	street: string;
	city: string;
	state: string;
	zipCode: string;
	price: number;
	squareFootage: number;
	bedrooms: number;
	bathrooms: number;
	propertyType: string;
	yearBuilt: number;
	lotSize?: number;
	stories?: number;
	garage?: Record<string, unknown>;
	heatingCooling?: string;
	architecturalStyle?: string;
	schoolDistrict?: string;
	propertyTaxes?: number;
	hoaFees?: number;
	specialFeatures?: string[];
	images?: string[];
	listingDate: string | Date;
	status: 'active' | 'pending' | 'sold';
	description?: string;
	latitude?: number;
	longitude?: number;
	[key: string]: unknown;
}

export interface ListingAttachment extends ModelMessageAttachment {
	type: 'listing';
	house: House;
}

export interface FileAttachment extends ModelMessageAttachment {
	type: 'file';
	name?: string;
	mimeType?: string;
	url?: string;
	size?: number;
}

export interface LinkAttachment extends ModelMessageAttachment {
	type: 'link';
	url: string;
	title?: string;
}

// Re-export the MessageAttachment type
export type MessageAttachment = ModelMessageAttachment;

// Type guards for attachment types
export function isListingAttachment(attachment: MessageAttachment): attachment is ListingAttachment {
	return attachment.type === 'listing' &&
		attachment.hasOwnProperty('house') &&
		typeof (attachment as any).house === 'object';
}

export function isFileAttachment(attachment: MessageAttachment): attachment is FileAttachment {
	return attachment.type === 'file';
}

export function isLinkAttachment(attachment: MessageAttachment): attachment is LinkAttachment {
	return attachment.type === 'link' && (attachment as any).hasOwnProperty('url');
}

// Initialize OpenAI client
const openai = new OpenAI({
	apiKey: process.env.OPENAI_API_KEY,
});

// Configuration
const ASSISTANT_ID = process.env.OPENAI_ASSISTANT_ID || 'your-assistant-id';

/**
 * Tool definition for UI controls
 */
const UI_CONTROL_TOOL = {
	type: "function" as const,
	function: {
		name: "generate_ui_controls",
		description: "Generate UI controls for the frontend based on the conversation context",
		parameters: {
			type: "object",
			properties: {
				commands: {
					type: "array",
					description: "Array of UI control commands to execute",
					items: {
						type: "object",
						properties: {
							type: {
								type: "string",
								enum: [
									"TOGGLE_SIDEBAR",
									"OPEN_TAB",
									"SELECT_HOME",
									"SELECT_FILE",
									"EXPAND_SIDEBAR",
									"SELECT_TOOL",
									"BATCH_COMMANDS"
								],
								description: "Type of UI control action to perform"
							},
							state: { type: "boolean", description: "State for toggle actions" },
							tab: { type: "string", description: "Tab name to open" },
							homeId: { type: "string", description: "ID of home to select" },
							fileId: { type: "string", description: "ID of file to select" },
							isPdf: { type: "boolean", description: "Whether the file is a PDF" },
							autoExpand: { type: "boolean", description: "Whether to auto-expand the file" },
							toolId: { type: "string", description: "ID of tool to select" },
							commands: {
								type: "array",
								description: "Nested commands for BATCH_COMMANDS",
								items: { type: "object" }
							}
						},
						required: ["type"]
					}
				}
			},
			required: ["commands"]
		}
	}
};

/**
 * Tool definition for document retrieval
 */
const DOCUMENT_TOOL = {
	type: "function" as const,
	function: {
		name: "retrieve_document_content",
		description: "Retrieve the content of a document by its ID",
		parameters: {
			type: "object",
			properties: {
				documentId: {
					type: "string",
					description: "ID of the document to retrieve"
				}
			},
			required: ["documentId"]
		}
	}
};

/**
 * Handle tool calls from OpenAI
 * @param toolCalls Array of tool calls from OpenAI
 * @param attachments User message attachments
 * @param text User message text
 * @returns Processed tool responses
 */
async function handleToolCalls(
	toolCalls: any[],
	attachments: MessageAttachment[] = [],
	text: string = ''
): Promise<{ toolResults: any[]; uiControlCommands: any[] | null }> {
	const toolResults = [];
	let uiControlCommands = null;

	for (const toolCall of toolCalls) {
		if (toolCall.function.name === 'generate_ui_controls') {
			try {
				const args = JSON.parse(toolCall.function.arguments);

				// Enhance the commands with attachment information
				const enhancedCommands = generateUIControls(args.commands, attachments, text);
				uiControlCommands = enhancedCommands;

				toolResults.push({
					tool_call_id: toolCall.id,
					output: JSON.stringify({ success: true, commands: enhancedCommands })
				});
			} catch (error) {
				console.error('Error processing UI control tool call:', error);
				toolResults.push({
					tool_call_id: toolCall.id,
					output: JSON.stringify({ success: false, error: 'Failed to process UI controls' })
				});
			}
		} else if (toolCall.function.name === 'retrieve_document_content') {
			try {
				const args = JSON.parse(toolCall.function.arguments);

				// Use the PDF service to get document content
				try {
					const pdfContent = await pdfService.extractPDFContent(args.documentId);

					// Return the PDF content along with metadata
					toolResults.push({
						tool_call_id: toolCall.id,
						output: JSON.stringify({
							success: true,
							content: pdfContent.text,
							metadata: {
								title: pdfContent.metadata.title || pdfContent.fileInfo.name,
								pageCount: pdfContent.metadata.pageCount,
								author: pdfContent.metadata.author,
								fileType: pdfContent.fileInfo.mimetype,
								fileName: pdfContent.fileInfo.name
							}
						})
					});
				} catch (pdfError) {
					console.error('Error retrieving PDF content:', pdfError);
					toolResults.push({
						tool_call_id: toolCall.id,
						output: JSON.stringify({
							success: false,
							error: `Error retrieving document content: ${pdfError instanceof Error ? pdfError.message : 'Unknown error'}`
						})
					});
				}
			} catch (error) {
				console.error('Error parsing document tool arguments:', error);
				toolResults.push({
					tool_call_id: toolCall.id,
					output: JSON.stringify({
						success: false,
						error: `Error parsing arguments: ${error instanceof Error ? error.message : 'Unknown error'}`
					})
				});
			}
		}
	}

	return { toolResults, uiControlCommands };
}

/**
 * Generate AI response using thread-based persistence for a specific chat
 * @param chatId The ID of the chat
 * @param text The user's message text
 * @param attachments Any attachments from the user
 * @returns AI generated response with UI controls
 */
export async function generateAIResponseForChat(
	chatId: string,
	text: string,
	attachments: MessageAttachment[] = []
): Promise<{ responseText: string; uiControlJSON: string | null }> {
	try {
		console.log(`Generating AI response for chat ${chatId}: ${text.substring(0, 50)}${text.length > 50 ? '...' : ''}`);
		console.log(`Attachments count: ${attachments.length}`);

		if (attachments.length > 0) {
			console.log('Attachment types:', attachments.map(a => a.type).join(', '));
		}

		// Format the user message with attachment details
		const formattedUserMessage = formatUserMessage(text, attachments);

		// Get or create the thread for this chat and ensure it's synced with history
		const threadId = await threadManager.syncThreadWithChatHistory(chatId);
		console.log(`Using thread ${threadId} for chat ${chatId}`);

		// Add the current user message to the thread
		await threadManager.addMessageToThread(threadId, formattedUserMessage, 'user');

		// Run the assistant on the thread with tools
		const run = await openai.beta.threads.runs.create(threadId, {
			assistant_id: ASSISTANT_ID,
			tools: [UI_CONTROL_TOOL, DOCUMENT_TOOL],
		});

		// Wait for the assistant to complete processing
		let runStatus = await openai.beta.threads.runs.retrieve(threadId, run.id);

		// Poll for completion or tool calls
		while (
			!['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status) &&
			runStatus.status !== 'requires_action'
			) {
			// Wait before checking again
			await new Promise(resolve => setTimeout(resolve, 1000));

			try {
				runStatus = await openai.beta.threads.runs.retrieve(threadId, run.id);
			} catch (error) {
				console.error('Error retrieving run status:', error);
				throw new Error('Failed to retrieve assistant run status');
			}
		}

		// Handle tool calls if needed
		let uiControlCommands = null;

		if (runStatus.status === 'requires_action') {
			if (
				runStatus.required_action &&
				runStatus.required_action.type === 'submit_tool_outputs' &&
				runStatus.required_action.submit_tool_outputs.tool_calls
			) {
				const toolCalls = runStatus.required_action.submit_tool_outputs.tool_calls;

				// Process the tool calls and get results
				const { toolResults, uiControlCommands: commands } = await handleToolCalls(
					toolCalls,
					attachments,
					text
				);

				uiControlCommands = commands;

				// Submit the tool outputs back to OpenAI
				await openai.beta.threads.runs.submitToolOutputs(
					threadId,
					run.id,
					{ tool_outputs: toolResults }
				);

				// Continue polling for completion
				while (
					!['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status)
					) {
					await new Promise(resolve => setTimeout(resolve, 1000));
					runStatus = await openai.beta.threads.runs.retrieve(threadId, run.id);
				}
			}
		}

		// Handle errors or cancellations
		if (runStatus.status === 'failed') {
			throw new Error(`Assistant run failed: ${runStatus.last_error?.message || 'Unknown error'}`);
		} else if (['cancelled', 'expired'].includes(runStatus.status)) {
			throw new Error(`Assistant run ${runStatus.status}`);
		}

		// Retrieve the assistant's response messages
		const messages = await openai.beta.threads.messages.list(threadId, {
			order: 'desc',
			limit: 1
		});

		// Get the latest message from the assistant
		const latestMessage = messages.data.find(msg => msg.role === 'assistant');

		if (!latestMessage || !latestMessage.content || latestMessage.content.length === 0) {
			throw new Error('No response received from assistant');
		}

		// Extract the text content from the message
		let responseText = '';
		for (const content of latestMessage.content) {
			if (content.type === 'text') {
				responseText += content.text.value;
			}
		}

		// Process UI control commands if available
		let uiControlJSON = null;

		if (uiControlCommands && uiControlCommands.length > 0) {
			// Create UI control JSON using the commands from tool calls
			uiControlJSON = createUIControlJSON(uiControlCommands);
		} else {
			// Check for JSON blocks in the response that might contain UI control commands
			const jsonPattern = /```json\s*(\{[\s\S]*?\})\s*```/;
			const match = responseText.match(jsonPattern);

			if (match && match[1]) {
				try {
					const jsonData = JSON.parse(match[1]);
					if (jsonData.type === 'ui_control' && Array.isArray(jsonData.commands)) {
						// Generate enhanced UI controls based on attachments
						const enhancedControls = generateUIControls(jsonData.commands, attachments, text);
						uiControlJSON = createUIControlJSON(enhancedControls);

						// Remove the JSON block from the response text
						responseText = responseText.replace(match[0], '').trim();
					}
				} catch (error) {
					console.error('Error parsing JSON in assistant response:', error);
				}
			}
		}

		// If no UI controls found, but we have attachments, infer UI controls
		if (!uiControlJSON && attachments.length > 0) {
			const uiCommands = inferUIControls(text, attachments);
			if (uiCommands.length > 0) {
				uiControlJSON = createUIControlJSON(uiCommands);
			}
		}

		return { responseText, uiControlJSON };
	} catch (error) {
		console.error('Error generating AI response:', error);
		throw error;
	}
}

/**
 * Legacy method for backward compatibility
 * @param text User message text
 * @param attachments Message attachments
 * @param chatHistory Previous message history
 * @returns AI generated response
 */
export async function generateAIResponse(
	text: string,
	attachments: MessageAttachment[] = [],
	chatHistory: { role: string; content: string }[] = []
): Promise<{ responseText: string; uiControlJSON: string | null }> {
	try {
		console.log(`[LEGACY] Generating AI response without chat context: ${text.substring(0, 50)}...`);

		// Create a temporary thread
		const thread = await openai.beta.threads.create();

		// Add previous messages to the thread
		if (chatHistory && chatHistory.length > 0) {
			for (const msg of chatHistory) {
				await openai.beta.threads.messages.create(thread.id, {
					role: msg.role === 'assistant' ? 'assistant' : 'user',
					content: msg.content
				});
			}
		}

		// Format the user message with attachment details
		const formattedUserMessage = formatUserMessage(text, attachments);

		// Add the current user message to the thread
		await openai.beta.threads.messages.create(thread.id, {
			role: 'user',
			content: formattedUserMessage
		});

		// Run the assistant
		const run = await openai.beta.threads.runs.create(thread.id, {
			assistant_id: ASSISTANT_ID,
			tools: [UI_CONTROL_TOOL, DOCUMENT_TOOL],
		});

		// Process the run and tool calls
		let runStatus = await openai.beta.threads.runs.retrieve(thread.id, run.id);
		let uiControlCommands = null;

		// Wait for completion or tool calls
		while (
			!['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status) &&
			runStatus.status !== 'requires_action'
			) {
			await new Promise(resolve => setTimeout(resolve, 1000));
			runStatus = await openai.beta.threads.runs.retrieve(thread.id, run.id);
		}

		// Handle tool calls
		if (runStatus.status === 'requires_action') {
			if (
				runStatus.required_action &&
				runStatus.required_action.type === 'submit_tool_outputs' &&
				runStatus.required_action.submit_tool_outputs.tool_calls
			) {
				const toolCalls = runStatus.required_action.submit_tool_outputs.tool_calls;

				// Process the tool calls
				const { toolResults, uiControlCommands: commands } = await handleToolCalls(
					toolCalls,
					attachments,
					text
				);

				uiControlCommands = commands;

				// Submit tool outputs
				await openai.beta.threads.runs.submitToolOutputs(
					thread.id,
					run.id,
					{ tool_outputs: toolResults }
				);

				// Continue polling
				while (
					!['completed', 'failed', 'cancelled', 'expired'].includes(runStatus.status)
					) {
					await new Promise(resolve => setTimeout(resolve, 1000));
					runStatus = await openai.beta.threads.runs.retrieve(thread.id, run.id);
				}
			}
		}

		// Handle errors
		if (runStatus.status !== 'completed') {
			throw new Error(`Assistant run ${runStatus.status}: ${runStatus.last_error?.message || 'Unknown error'}`);
		}

		// Get the response
		const messages = await openai.beta.threads.messages.list(thread.id, {
			order: 'desc',
			limit: 1
		});

		const latestMessage = messages.data.find(msg => msg.role === 'assistant');

		if (!latestMessage || !latestMessage.content || latestMessage.content.length === 0) {
			throw new Error('No response received from assistant');
		}

		// Extract text content
		let responseText = '';
		for (const content of latestMessage.content) {
			if (content.type === 'text') {
				responseText += content.text.value;
			}
		}

		// Process UI controls
		let uiControlJSON = null;

		if (uiControlCommands && uiControlCommands.length > 0) {
			uiControlJSON = createUIControlJSON(uiControlCommands);
		} else {
			// Try to extract UI controls from the response
			const jsonPattern = /```json\s*(\{[\s\S]*?\})\s*```/;
			const match = responseText.match(jsonPattern);

			if (match && match[1]) {
				try {
					const jsonData = JSON.parse(match[1]);
					if (jsonData.type === 'ui_control' && Array.isArray(jsonData.commands)) {
						const enhancedControls = generateUIControls(jsonData.commands, attachments, text);
						uiControlJSON = createUIControlJSON(enhancedControls);
						responseText = responseText.replace(match[0], '').trim();
					}
				} catch (error) {
					console.error('Error parsing JSON in assistant response:', error);
				}
			}
		}

		// Clean up the temporary thread
		try {
			await openai.beta.threads.del(thread.id);
		} catch (cleanupError) {
			console.warn(`Error cleaning up temporary thread ${thread.id}:`, cleanupError);
		}

		return { responseText, uiControlJSON };
	} catch (error) {
		console.error('Error in legacy generateAIResponse:', error);
		return {
			responseText: "I'm sorry, I encountered an error processing your request. Please try again.",
			uiControlJSON: null,
		};
	}
}

/**
 * Format user message with attachments for OpenAI
 */
function formatUserMessage(text: string, attachments: MessageAttachment[] = []): string {
	if (!attachments || attachments.length === 0) {
		return text;
	}

	// Create formatted message with attachment details
	let formattedMessage = text + '\n\n';

	// Process different attachment types
	const listingAttachments = attachments.filter(isListingAttachment);
	const fileAttachments = attachments.filter(isFileAttachment);
	const linkAttachments = attachments.filter(isLinkAttachment);

	// Format property listings
	if (listingAttachments.length > 0) {
		formattedMessage += '**Property Listings:**\n';
		listingAttachments.forEach((listing, index) => {
			const house = listing.house;

			formattedMessage += `Property ${index + 1}: ${house.street}, ${house.city}, ${house.state} ${house.zipCode}\n`;
			formattedMessage += `- ${house.bedrooms} bed, ${house.bathrooms} bath, ${house.squareFootage} sq ft\n`;
			formattedMessage += `- $${typeof house.price === 'number' ? house.price.toLocaleString() : house.price}\n`;

			if (house.yearBuilt) {
				formattedMessage += `- Built in ${house.yearBuilt}\n`;
			}

			if (house.architecturalStyle) {
				formattedMessage += `- ${house.architecturalStyle} style\n`;
			}

			formattedMessage += `- Property ID: ${house.id}\n\n`;
		});
	}

	// Format file attachments
	if (fileAttachments.length > 0) {
		formattedMessage += '**Attached Files:**\n';
		fileAttachments.forEach((file, index) => {
			formattedMessage += `File ${index + 1}: ${file.name || 'Unnamed file'}\n`;
			formattedMessage += `- Type: ${file.mimeType || 'Unknown'}\n`;
			formattedMessage += `- File ID: ${file.id}\n\n`;
		});
	}

	// Format link attachments
	if (linkAttachments.length > 0) {
		formattedMessage += '**Attached Links:**\n';
		linkAttachments.forEach((link, index) => {
			formattedMessage += `Link ${index + 1}: ${link.title || link.url}\n`;
			formattedMessage += `- URL: ${link.url}\n\n`;
		});
	}

	return formattedMessage;
}