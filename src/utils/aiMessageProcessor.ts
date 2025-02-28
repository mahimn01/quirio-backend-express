// utils/aiMessageProcessor.ts
/**
 * Utilities for processing AI messages and extracting UI controls
 */

/**
 * Interface for UI control payload
 */
interface AIUIControlPayload {
	type: 'ui_control';
	commands: any[];
	metadata?: {
		timestamp: number;
		source?: string;
		priority?: 'low' | 'medium' | 'high';
	};
}

/**
 * Create a UI control JSON string from commands
 * @param commands Array of UI control commands
 * @returns JSON string for UI controls
 */
export function createUIControlJSON(commands: any[]): string {
	if (!commands || !Array.isArray(commands) || commands.length === 0) {
		return '';
	}

	try {
		// Create the payload in the format expected by the frontend
		const controlData: AIUIControlPayload = {
			type: 'ui_control',
			commands: commands,
			metadata: {
				timestamp: Date.now(),
				source: 'assistant',
				priority: 'medium'
			}
		};

		// Return as a JSON code block for easy extraction
		return '```json\n' + JSON.stringify(controlData, null, 2) + '\n```';
	} catch (error) {
		console.error('Error creating UI control JSON:', error);
		return '';
	}
}

/**
 * Extract UI control commands from an AI response
 * @param text AI response text
 * @returns Extracted UI control commands or null
 */
export function extractUIControlsFromResponse(text: string): {
	cleanText: string;
	commands: any[] | null;
} {
	try {
		// First, look for a JSON code block pattern
		const jsonBlockPattern = /```json\s*(\{[\s\S]*?\})\s*```/;
		const jsonBlockMatch = text.match(jsonBlockPattern);

		if (jsonBlockMatch && jsonBlockMatch[1]) {
			const payload = JSON.parse(jsonBlockMatch[1]) as AIUIControlPayload;
			if (payload.type === 'ui_control' && Array.isArray(payload.commands)) {
				// Remove the JSON block from the text
				const cleanText = text.replace(jsonBlockMatch[0], '').trim();
				return { cleanText, commands: payload.commands };
			}
		}

		// Next, check for HTML comment format: <!-- ui-controls: {...} -->
		const commentPattern = /<!--\s*ui-controls:\s*(\{[\s\S]*?\})\s*-->/;
		const commentMatch = text.match(commentPattern);

		if (commentMatch && commentMatch[1]) {
			try {
				// Try to parse the JSON within the comment
				const payload = JSON.parse(commentMatch[1]) as AIUIControlPayload;
				if (payload.type === 'ui_control' && Array.isArray(payload.commands)) {
					// Remove the comment from the text
					const cleanText = text.replace(commentMatch[0], '').trim();
					return { cleanText, commands: payload.commands };
				}
			} catch (jsonError) {
				// If parsing as a single object fails, it might be an array of commands
				// We need to fix the format to match what the frontend expects

				// First, clean up the string - remove initial comma if present and fix any trailing brackets
				let commandsStr = commentMatch[1].trim();
				if (commandsStr.startsWith(',')) {
					commandsStr = commandsStr.substring(1);
				}

				// If it ends with extra brackets, fix them
				if (commandsStr.endsWith(']}')) {
					commandsStr = commandsStr.replace(/\]}$/, '');
				}

				// Check if it's an array syntax or individual objects
				if (!commandsStr.startsWith('[')) {
					commandsStr = '[' + commandsStr + ']';
				}

				try {
					// Parse the commands array
					const commands = JSON.parse(commandsStr);
					if (Array.isArray(commands) && commands.length > 0) {
						// Remove the comment from the text
						const cleanText = text.replace(commentMatch[0], '').trim();
						return { cleanText, commands };
					}
				} catch (arrayError) {
					console.error('Error parsing commands array:', arrayError);
				}
			}
		}

		// No valid UI controls found
		return { cleanText: text, commands: null };
	} catch (error) {
		console.error('Error extracting UI controls from response:', error);
		return { cleanText: text, commands: null };
	}
}

/**
 * Check if a string contains UI controls
 * @param text Text to check
 * @returns True if the text contains UI controls
 */
export function containsUIControls(text: string): boolean {
	// Check for JSON code blocks or UI control comments
	return /```json\s*\{[\s\S]*?\}\s*```/.test(text) ||
		/<!--\s*ui-controls:/.test(text);
}

/**
 * Process an AI message to extract UI controls and clean up the text
 * @param message AI message text
 * @returns Processed message with cleaned text and UI controls
 */
export function processAIMessage(message: string): {
	text: string;
	uiControls: any[] | null;
} {
	// Extract UI controls from the message
	const { cleanText, commands } = extractUIControlsFromResponse(message);

	return {
		text: cleanText,
		uiControls: commands
	};
}