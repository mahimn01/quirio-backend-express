// services/uiControlService.ts
import { MessageAttachment, isListingAttachment, isFileAttachment } from './aiService';

/**
 * Enhances generic UI controls with specific information from attachments
 * @param commands Generic UI commands from OpenAI
 * @param attachments User message attachments
 * @param text User message text
 * @returns Enhanced commands with specific IDs and properties
 */
export function generateUIControls(
	commands: any[],
	attachments: MessageAttachment[] = [],
	text: string = ''
): any[] {
	if (!commands || !Array.isArray(commands) || commands.length === 0) {
		return inferUIControls(text, attachments);
	}

	// Process the commands to enhance them with attachment information
	return commands.map(command => {
		// Process each command type
		switch (command.type) {
			case 'SELECT_HOME':
				return enhanceSelectHomeCommand(command, attachments);

			case 'SELECT_FILE':
				return enhanceSelectFileCommand(command, attachments);

			case 'BATCH_COMMANDS':
				// Recursively process nested commands
				if (command.commands && Array.isArray(command.commands)) {
					return {
						...command,
						commands: generateUIControls(command.commands, attachments, text)
					};
				}
				return command;

			default:
				return command;
		}
	});
}

/**
 * Enhance a SELECT_HOME command with actual home ID from attachments
 */
function enhanceSelectHomeCommand(command: any, attachments: MessageAttachment[] = []): any {
	// If command already has a specific homeId, leave it as is
	if (command.homeId && command.homeId !== 'auto') {
		return command;
	}

	// Find listing attachments
	const listingAttachments = attachments.filter(isListingAttachment);
	if (listingAttachments.length === 0) {
		// If no listings found, keep original command or use placeholder
		return {
			...command,
			homeId: command.homeId || 'home-123456' // Fallback ID
		};
	}

	// Use the first listing's home ID
	const selectedListing = listingAttachments[0];

	try {
		return {
			...command,
			homeId: selectedListing.house.id
		};
	} catch (error) {
		console.error('Error accessing house ID from listing attachment:', error);
		return {
			...command,
			homeId: command.homeId || 'home-123456' // Fallback ID
		};
	}
}

/**
 * Enhance a SELECT_FILE command with actual file ID from attachments
 */
function enhanceSelectFileCommand(command: any, attachments: MessageAttachment[] = []): any {
	// If command already has a specific fileId, leave it as is
	if (command.fileId && command.fileId !== 'auto') {
		return command;
	}

	// Find file attachments
	const fileAttachments = attachments.filter(isFileAttachment);
	if (fileAttachments.length === 0) {
		// If no files found, keep original command or use placeholder
		return {
			...command,
			fileId: command.fileId || 'document-123456' // Fallback ID
		};
	}

	// Use the first file's ID and detect if it's a PDF
	const selectedFile = fileAttachments[0];

	try {
		const isPdf = selectedFile.mimeType
			? selectedFile.mimeType.includes('pdf')
			: false;

		return {
			...command,
			fileId: selectedFile.id,
			isPdf: command.isPdf !== undefined ? command.isPdf : isPdf,
			autoExpand: command.autoExpand !== undefined ? command.autoExpand : isPdf
		};
	} catch (error) {
		console.error('Error processing file attachment:', error);
		return {
			...command,
			fileId: selectedFile.id || command.fileId || 'document-123456'
		};
	}
}

/**
 * Generate UI controls based on message content and attachments
 * Used as a fallback when no explicit controls are provided
 */
export function inferUIControls(text: string, attachments: MessageAttachment[] = []): any[] {
	const commands = [];
	const userMessageText = text.toLowerCase();

	try {
		// Process attachments to find listings, files, etc.
		const listingAttachments = attachments.filter(isListingAttachment);
		const fileAttachments = attachments.filter(isFileAttachment);

		// If we have property listings
		if (listingAttachments.length > 0) {
			// Get the first listing for simplicity
			const selectedListing = listingAttachments[0];

			commands.push({ type: 'TOGGLE_SIDEBAR', state: true });
			commands.push({ type: 'OPEN_TAB', tab: 'homes' });
			commands.push({ type: 'SELECT_HOME', homeId: selectedListing.house.id });
			commands.push({ type: 'EXPAND_SIDEBAR', state: true });
		}
		// If we have file attachments
		else if (fileAttachments.length > 0) {
			const selectedFile = fileAttachments[0];
			// Safely check if mimeType exists and includes 'pdf'
			const isPdf = selectedFile.mimeType
				? selectedFile.mimeType.includes('pdf')
				: false;

			commands.push({ type: 'TOGGLE_SIDEBAR', state: true });
			commands.push({ type: 'OPEN_TAB', tab: 'files' });
			commands.push({
				type: 'SELECT_FILE',
				fileId: selectedFile.id,
				isPdf: isPdf,
				autoExpand: true
			});
			commands.push({ type: 'EXPAND_SIDEBAR', state: true });
		}
		// No attachments but keywords in text
		else if (userMessageText.includes('file') || userMessageText.includes('pdf') ||
			userMessageText.includes('document')) {
			// Simple sidebar open for files tab
			commands.push({ type: 'TOGGLE_SIDEBAR', state: true });
			commands.push({ type: 'OPEN_TAB', tab: 'files' });
		}
		else if (userMessageText.includes('home') || userMessageText.includes('house') ||
			userMessageText.includes('property')) {
			// Simple sidebar open for homes tab
			commands.push({ type: 'TOGGLE_SIDEBAR', state: true });
			commands.push({ type: 'OPEN_TAB', tab: 'homes' });
		}
		else if (userMessageText.includes('tool') || userMessageText.includes('calculator')) {
			// Simple sidebar open for tools tab
			commands.push({ type: 'TOGGLE_SIDEBAR', state: true });
			commands.push({ type: 'OPEN_TAB', tab: 'tools' });
			if (userMessageText.includes('calculator')) {
				commands.push({ type: 'SELECT_TOOL', toolId: 'calculator' });
			}
		}
	} catch (error) {
		console.error('Error inferring UI controls:', error);
	}

	return commands;
}