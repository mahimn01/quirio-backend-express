/**
 * @file Message Formatter for Claude API
 * Formats user messages and attachments for the Claude API
 */

import logger from '../../../lib/logger';
import type { MessageAttachment } from '../../../models/message.model';
import {
	isListingAttachment,
	isFileAttachment,
	isLinkAttachment,
	ListingAttachment,
	FileAttachment,
	LinkAttachment,
	House,
} from '../types';
import type { ChatCompletionMessageParam } from '../types';

/**
 * Format a property listing in a readable way for the AI
 * @param listing - Property listing attachment
 * @param index - Index of the listing in the attachments array
 * @returns Formatted property listing text
 */
function formatPropertyListing(
	listing: ListingAttachment,
	index: number,
): string {
	let formattedText = '';

	try {
		// Check if house data exists and is valid
		const house: House = listing.house;
		if (!house || typeof house !== 'object') {
			logger.warn(
				`Property listing ${index} has no house data or invalid data`,
			);
			return `Property ${index + 1}: [Incomplete property data]\n\n`;
		}

		// Format address
		const address = [
			house.street || 'No address',
			house.city || 'No city',
			house.state || 'No state',
			house.zipCode || 'No ZIP',
		].join(', ');

		formattedText += `Property ${index + 1}: ${address}\n`;

		// Collect property details
		const details: string[] = [];

		// Add bedroom/bathroom info
		if (
			typeof house.bedrooms === 'number' &&
			typeof house.bathrooms === 'number'
		) {
			details.push(`${house.bedrooms} bed, ${house.bathrooms} bath`);
		}

		// Add square footage
		if (typeof house.squareFootage === 'number') {
			details.push(`${house.squareFootage.toLocaleString()} sq ft`);
		}

		// Add collected details
		if (details.length > 0) {
			formattedText += `- ${details.join(', ')}\n`;
		}

		// Add price with formatting
		if (house.price !== undefined) {
			const priceText =
				typeof house.price === 'number'
					? `$${house.price.toLocaleString()}`
					: String(house.price);
			formattedText += `- ${priceText}\n`;
		}

		// Add year built
		if (house.yearBuilt) {
			formattedText += `- Built in ${house.yearBuilt}\n`;
		}

		// Add architectural style
		if (house.architecturalStyle) {
			formattedText += `- ${house.architecturalStyle} style\n`;
		}

		// Add property ID
		formattedText += `- Property ID: ${house.id || 'Unknown'}\n\n`;
	} catch (error) {
		logger.error(`Error formatting property listing ${index}:`, error);
		formattedText = `Property ${index + 1}: [Error formatting property data]\n\n`;
	}

	return formattedText;
}

/**
 * Format a file attachment in a readable way for the AI
 * @param file - File attachment
 * @param index - Index of the file in the attachments array
 * @returns Formatted file attachment text
 */
function formatFileAttachment(file: FileAttachment, index: number): string {
	try {
		return [
			`File ${index + 1}: ${file.name || 'Unnamed file'}\n`,
			`- Type: ${file.mimeType || 'Unknown'}\n`,
			`- File ID: ${file.id || 'Unknown'}\n\n`,
		].join('');
	} catch (error) {
		logger.error(`Error formatting file attachment ${index}:`, error);
		return `File ${index + 1}: [Error formatting file data]\n\n`;
	}
}

/**
 * Format a link attachment in a readable way for the AI
 * @param link - Link attachment
 * @param index - Index of the link in the attachments array
 * @returns Formatted link attachment text
 */
function formatLinkAttachment(link: LinkAttachment, index: number): string {
	try {
		return [
			`Link ${index + 1}: ${link.title || link.url || 'Unnamed link'}\n`,
			`- URL: ${link.url || 'No URL provided'}\n\n`,
		].join('');
	} catch (error) {
		logger.error(`Error formatting link attachment ${index}:`, error);
		return `Link ${index + 1}: [Error formatting link data]\n\n`;
	}
}

/**
 * Format user message with attachments for text-only use
 * Creates a descriptive text representation of attachments
 *
 * @param text - The user's message text
 * @param attachments - Any attachments from the user
 * @returns Formatted message text including attachment descriptions
 */
export function formatUserMessage(
	text: string,
	attachments: MessageAttachment[] = [],
): string {
	// Early return if no attachments
	if (!attachments || attachments.length === 0) {
		return text;
	}

	// Start with the user's message
	let formattedMessage = text.trim();
	if (formattedMessage) formattedMessage += '\n\n';

	try {
		// Filter attachments by type using type guards with proper type assertions
		const listingAttachments = attachments.filter(
			isListingAttachment,
		) as unknown as ListingAttachment[];
		const fileAttachments = attachments.filter(
			isFileAttachment,
		) as FileAttachment[];
		const linkAttachments = attachments.filter(
			isLinkAttachment,
		) as unknown as LinkAttachment[];

		// Log attachment counts for troubleshooting
		logger.info(
			`Formatting message with: ${attachments.length} attachments (${listingAttachments.length} listings, ${fileAttachments.length} files, ${linkAttachments.length} links)`,
		);

		// Format property listings
		if (listingAttachments.length > 0) {
			formattedMessage += '**Property Listings:**\n';
			formattedMessage += listingAttachments
				.map((listing, i) => formatPropertyListing(listing, i))
				.join('');
		}

		// Format file attachments
		if (fileAttachments.length > 0) {
			formattedMessage += '**Attached Files:**\n';
			formattedMessage += fileAttachments
				.map((file, i) => formatFileAttachment(file, i))
				.join('');
		}

		// Format link attachments
		if (linkAttachments.length > 0) {
			formattedMessage += '**Attached Links:**\n';
			formattedMessage += linkAttachments
				.map((link, i) => formatLinkAttachment(link, i))
				.join('');
		}
	} catch (error) {
		logger.error('Unexpected error formatting user message:', error);
		formattedMessage += '\n\n[Error formatting attachments]';
	}

	return formattedMessage;
}

/**
 * Format a user message with attachment content blocks for Claude API
 *
 * @param text - User message text
 * @param attachmentBlocks - Processed attachment content blocks
 * @returns Formatted message content array for Claude API
 */
export function formatMessageWithContentBlocks(
	text: string,
	attachmentBlocks: any[] = [],
): any[] {
	const contentBlocks = [];

	try {
		// Add attachment blocks first (Claude documentation recommends this order)
		if (attachmentBlocks && attachmentBlocks.length > 0) {
			contentBlocks.push(...attachmentBlocks);
		}

		// Add text content if provided
		if (text && text.trim()) {
			contentBlocks.push({
				type: 'text',
				text: text,
			});
		}

		// If no content blocks, add an empty text block
		// If no content blocks, add a meaningful text block instead of empty one
		if (contentBlocks.length === 0) {
			contentBlocks.push({
				type: 'text',
				text: 'Help me with real estate.',
			});
			logger.info(
				'Added meaningful fallback content block - no content was provided',
			);
		}
	} catch (error) {
		logger.error('Error formatting message with content blocks:', error);

		// Fallback to just text
		return [
			{
				type: 'text',
				text: text || '[Error processing message]',
			},
		];
	}

	return contentBlocks;
}

export function formatMessagesWithAttachments(
	messages: any[] = [],
	attachmentBlocks: any[] = [],
): any[] {
	// Validate input messages
	if (!messages || !Array.isArray(messages) || messages.length === 0) {
		logger.warn('No messages provided for formatting');
		return [
			{
				role: 'user',
				content: 'Hello, I need assistance.',
			},
		];
	}

	const formattedMessages = messages
		.map((message) => {
			// Skip messages without role
			if (!message.role) {
				logger.warn(`Message missing role: ${JSON.stringify(message)}`);
				return null;
			}

			// Handle system messages separately
			if (message.role === 'system') {
				return {
					role: 'system',
					content:
						message.content || 'You are a helpful AI assistant.',
				};
			}

			// For user messages with attachments
			if (
				message.role === 'user' &&
				attachmentBlocks.length > 0 &&
				messages.indexOf(message) === messages.length - 1
			) {
				// Ensure content is a string before continuing
				const textContent =
					typeof message.content === 'string'
						? message.content
						: Array.isArray(message.content)
							? message.content
									.filter((c: any) => typeof c === 'string')
									.join(' ')
							: 'Please assist me.';

				return {
					role: 'user',
					content: [
						{
							type: 'text',
							text: textContent || 'Please assist me.',
						},
						...attachmentBlocks,
					],
				};
			}

			// For regular messages, ensure content is not empty
			return {
				role: message.role,
				content: message.content || 'Please assist me.',
			};
		})
		.filter(Boolean); // Remove null messages

	// Ensure we have at least one message
	if (formattedMessages.length === 0) {
		logger.warn(
			'No valid messages after formatting, adding default user message',
		);
		formattedMessages.push({
			role: 'user',
			content: 'Hello, I need assistance.',
		});
	}

	return formattedMessages;
}
