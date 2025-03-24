/**
 * @file Response Formatter
 * Enhanced for proper tool call positioning in AI responses
 * Optimized for Claude API
 */

import logger from '../../../lib/logger';
import { createUIControlJSON } from '../../../utils/aiMessageProcessor';
import { generateUIControls, inferUIControls } from '../../ui/uiControlService';
import type { MessageAttachment } from '../../../models/message.model';
import { IntentClassification } from '../intentClassificationService';
import { getResponsePrefix } from '../expertPromptService';
import {
	ClaudeResponse,
	ClaudeToolCall,
	ToolCallPosition,
	AIResponse,
	ToolResult,
} from '../types';

// Regex for tool call placeholders
const TOOL_CALL_PLACEHOLDER_REGEX = /\[TOOL_CALL:([\w-]+)\]/g;

/**
 * Extract text content and tool call positions from Claude's response
 * Preserves positional information for proper rendering
 *
 * @param content - The content array from Claude response
 * @returns Object with text content and tool call positions
 */
export function extractTextContent(content: ClaudeResponse['content']): {
	text: string;
	toolCallPositions: ToolCallPosition[];
} {
	try {
		// Handle empty or invalid content
		if (!content || !Array.isArray(content) || content.length === 0) {
			return { text: '', toolCallPositions: [] };
		}

		// Sort content blocks by their position if available
		const sortedContent = [...content].sort((a, b) => {
			const posA = (a as any).position || (a as any).index || 0;
			const posB = (b as any).position || (b as any).index || 0;
			return posA - posB;
		});

		// Track tool call positions and build text with placeholders
		const parts: string[] = [];
		const toolCallPositions: ToolCallPosition[] = [];
		let currentPosition = 0;

		// Process each content block in order
		for (const block of sortedContent) {
			if (block.type === 'text') {
				// Add text block
				parts.push(block.text || '');
				currentPosition += (block.text || '').length;
			} else if (block.type === 'tool_use') {
				// Create a placeholder for this tool call
				const placeholder = `[TOOL_CALL:${block.id}]`;

				// Track this tool call's position (at the current text length)
				toolCallPositions.push({
					id: block.id,
					name: block.name,
					position: currentPosition,
					placeholder,
				});

				// Add placeholder to text
				parts.push(`\n\n${placeholder}\n\n`);
				currentPosition += placeholder.length + 4; // Add 4 for the newlines
			}
		}

		const combinedText = parts.join('');

		logger.info(
			`Extracted text with ${toolCallPositions.length} positioned tool calls`,
		);
		if (toolCallPositions.length > 0) {
			logger.debug(
				`Tool call positions: ${JSON.stringify(
					toolCallPositions.map((tcp) => ({
						id: tcp.id,
						name: tcp.name,
						position: tcp.position,
					})),
				)}`,
			);
		}

		return { text: combinedText, toolCallPositions };
	} catch (error) {
		logger.error('Error extracting text content with positions:', error);
		return { text: '', toolCallPositions: [] };
	}
}

/**
 * Process and enhance the AI response with tool call positioning
 * Ensures tool calls appear at the correct position in the response
 *
 * @param responseText - The raw response text from the AI
 * @param uiControlCommands - UI control commands from tool calls
 * @param toolResults - Results from tool calls
 * @param toolCallPositions - Position information for tool calls
 * @param attachments - User message attachments
 * @param text - User message text
 * @param intentClassification - Intent classification results
 * @returns Processed response with UI controls and positioned tool calls
 */
export function processAIResponse(
	responseText: string,
	uiControlCommands: any[] | null,
	toolResults?: ToolResult[],
	toolCallPositions?: ToolCallPosition[],
	attachments: MessageAttachment[] = [],
	text = '',
	intentClassification?: IntentClassification,
): AIResponse {
	try {
		logger.info(
			`Processing AI response with ${toolResults?.length || 0} tool results and ${toolCallPositions?.length || 0} positioned tool calls`,
		);

		// Add response prefix based on intent if needed
		if (intentClassification) {
			const responsePrefix = getResponsePrefix(intentClassification);
			if (responsePrefix && !responseText.startsWith(responsePrefix)) {
				responseText = responsePrefix + responseText;
			}
		}

		// Process UI control commands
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
					if (
						jsonData.type === 'ui_control' &&
						Array.isArray(jsonData.commands)
					) {
						// Generate enhanced UI controls based on attachments
						const enhancedControls = generateUIControls(
							jsonData.commands,
							attachments,
							text,
						);
						uiControlJSON = createUIControlJSON(enhancedControls);

						// Remove the JSON block from the response text
						responseText = responseText
							.replace(match[0], '')
							.trim();
					}
				} catch (error) {
					logger.error(
						'Error parsing JSON in assistant response:',
						error,
					);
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

		// Process tool call placeholders if we have tool results and positions
		if (
			toolResults &&
			toolResults.length > 0 &&
			toolCallPositions &&
			toolCallPositions.length > 0
		) {
			const modifiedText = processToolCallPlaceholders(
				responseText,
				toolResults,
				toolCallPositions,
			);

			return {
				responseText: modifiedText,
				uiControlJSON,
				toolCallPositions,
			};
		}

		// If we have tool call positions but no results yet, just save the positions
		if (toolCallPositions && toolCallPositions.length > 0) {
			return {
				responseText,
				uiControlJSON,
				toolCallPositions,
			};
		}

		return { responseText, uiControlJSON };
	} catch (error) {
		logger.error('Error processing AI response:', error);
		return {
			responseText:
				responseText ||
				"I'm sorry, an error occurred while processing the response.",
			uiControlJSON: null,
		};
	}
}

/**
 * Process tool call placeholders in the text
 * Replaces placeholders with formatted results or removes them
 *
 * @param text - The response text with placeholders
 * @param toolResults - Tool call results
 * @param toolCallPositions - Position information for tool calls
 * @returns Text with processed tool call placeholders
 */
function processToolCallPlaceholders(
	text: string,
	toolResults: ToolResult[],
	toolCallPositions: ToolCallPosition[],
): string {
	let modifiedText = text;

	// Create a map of tool call IDs to results for quick lookup
	const resultMap = new Map<string, ToolResult>();
	for (const result of toolResults) {
		resultMap.set(result.tool_call_id, result);
	}

	// Find all placeholders in the text
	const placeholderMatches = Array.from(
		text.matchAll(TOOL_CALL_PLACEHOLDER_REGEX),
	);

	if (placeholderMatches.length === 0) {
		logger.info('No tool call placeholders found in text');
		return text;
	}

	logger.info(
		`Found ${placeholderMatches.length} tool call placeholders in text`,
	);

	// Process each placeholder
	for (const match of placeholderMatches) {
		const toolCallId = match[1];
		const fullMatch = match[0];
		const placeholder = `\n\n${fullMatch}\n\n`;

		// Find the result for this tool call
		const result = resultMap.get(toolCallId);

		if (result) {
			try {
				// Parse the tool result
				const resultData = JSON.parse(result.output);

				// Format based on the type of data
				let formattedResult = '';

				// Skip UI controls in text content
				if (resultData.commands && Array.isArray(resultData.commands)) {
					// UI control - remove placeholder
					modifiedText = modifiedText.replace(placeholder, '');
					continue;
				}
				// Property search results
				else if (resultData.properties) {
					formattedResult = formatPropertyResults(resultData);
				}
				// Client information results
				else if (resultData.clientDetails || resultData.updatedValues) {
					formattedResult = formatClientResults(resultData);
				}
				// Generic results
				else if (resultData.success || resultData.message) {
					formattedResult = formatGenericResult(resultData);
				}
				// Document content
				else if (resultData.content) {
					formattedResult = formatDocumentResult(resultData);
				}

				// Replace the placeholder with the formatted result or remove if empty
				if (formattedResult) {
					modifiedText = modifiedText.replace(
						placeholder,
						`\n\n${formattedResult}\n\n`,
					);
				} else {
					modifiedText = modifiedText.replace(placeholder, '');
				}
			} catch (error) {
				logger.error(
					`Error processing tool result for ${toolCallId}:`,
					error,
				);
				// Remove the placeholder on error
				modifiedText = modifiedText.replace(placeholder, '');
			}
		} else {
			// No result found for this tool call - remove the placeholder
			modifiedText = modifiedText.replace(placeholder, '');
		}
	}

	return modifiedText;
}

/**
 * Format property search results
 */
function formatPropertyResults(resultData: any): string {
	if (
		!resultData.success ||
		!resultData.properties ||
		resultData.properties.length === 0
	) {
		return (
			resultData.message ||
			"Sorry, I couldn't find any properties matching your criteria."
		);
	}

	const properties = resultData.properties;
	let resultText = `**Property Search Results**\n\n`;

	properties.forEach((property: any, index: number) => {
		resultText += `**Property ${index + 1}:** ${property.address || property.street}, ${property.city}, ${property.state}\n`;
		resultText += `**Price:** $${property.price.toLocaleString()}\n`;
		resultText += `**Details:** ${property.bedrooms} bed, ${property.bathrooms} bath, ${property.squareFeet ? property.squareFeet.toLocaleString() : property.squareFootage?.toLocaleString() || '?'} sq.ft.\n`;

		if (property.description) {
			resultText += `**Description:** ${property.description}\n`;
		}

		if (index < properties.length - 1) {
			resultText += `\n---\n\n`;
		}
	});

	return resultText;
}

/**
 * Format client information results
 */
function formatClientResults(resultData: any): string {
	if (!resultData.success) {
		return (
			resultData.message ||
			"Sorry, I couldn't process the client information."
		);
	}

	// Different format for updates vs. retrievals
	if (resultData.updatedValues) {
		const fields = Object.keys(resultData.updatedValues).filter(
			(key) => key !== 'clientId',
		);

		if (fields.length === 0) {
			return '';
		}

		let resultText = `**Client Information Updated**\n\n`;
		fields.forEach((field) => {
			const value = resultData.updatedValues[field];
			resultText += `- **${field}:** ${value}\n`;
		});

		return resultText;
	} else if (resultData.clientDetails) {
		let resultText = `**Client Information**\n\n`;

		const client = resultData.clientDetails;
		Object.entries(client).forEach(([key, value]: [string, any]) => {
			if (key !== 'clientId' && value) {
				resultText += `- **${key}:** ${value}\n`;
			}
		});

		return resultText;
	}

	return '';
}

/**
 * Format document retrieval results
 */
function formatDocumentResult(resultData: any): string {
	if (!resultData.success) {
		return (
			resultData.message ||
			"Sorry, I couldn't retrieve the document content."
		);
	}

	if (resultData.content) {
		let resultText = `**Document Content**\n\n`;
		resultText += resultData.content;
		return resultText;
	}

	if (resultData.message) {
		return resultData.message;
	}

	return '';
}

/**
 * Format generic tool results
 */
function formatGenericResult(resultData: any): string {
	if (!resultData.success) {
		return (
			resultData.message || "Sorry, I couldn't complete that operation."
		);
	}

	if (resultData.message) {
		return resultData.message;
	}

	// For results with data property
	if (resultData.data) {
		return `**Results**\n\n${typeof resultData.data === 'object' ? JSON.stringify(resultData.data, null, 2) : resultData.data}\n`;
	}

	return '';
}
