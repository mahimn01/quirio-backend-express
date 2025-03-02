// services/intentClassificationService.ts
import OpenAI from 'openai';
import { MessageAttachment } from './types';
import logger from '../../lib/logger';

// Initialize OpenAI client
const openai = new OpenAI({
	apiKey: process.env.OPENAI_API_KEY,
});

// Intent classification types
export interface IntentClassification {
	primaryIntent: RealEstateIntent;
	transactionStage?: TransactionStage;
	confidenceScore?: number;
}
import { RealEstateIntent, TransactionStage } from './types';

/**
 * Classify the real estate intent of a user message
 * @param text User message text
 * @param attachments Optional message attachments
 * @param conversationHistory Previous message history
 * @returns Classification of user intent and transaction stage
 */
export async function classifyIntent(
	text: string,
	attachments: MessageAttachment[] = [],
	conversationHistory: { role: string; content: string }[] = []
): Promise<IntentClassification> {
	try {
		// Format context from attachments
		const attachmentContext = formatAttachmentContext(attachments);

		// Format conversation history for context (last 3 exchanges)
		const historyContext = formatConversationHistory(conversationHistory);

		// Create specialized classification prompt
		const classificationPrompt = `
        Analyze this real estate query and determine the primary intent category and transaction stage:
        
        USER QUERY: "${text}"
        
        ${attachmentContext ? `ATTACHMENT CONTEXT: ${attachmentContext}\n` : ''}
        
        ${historyContext ? `PREVIOUS CONVERSATION: ${historyContext}\n` : ''}
        
        CHOOSE ONE PRIMARY INTENT:
        - property_search: User is looking for properties or filtering listings
        - property_evaluation: User wants analysis of a specific property's value or features
        - investment_analysis: User is evaluating a property from an investment perspective
        - transaction_guidance: User needs help with an offer, negotiation, or closing process
        - market_analysis: User wants information about market trends or neighborhood data
        - financing_advice: User is asking about mortgages, loans, or financial aspects
        - legal_compliance: User needs help with contracts, disclosures, or regulations
        - renovation_assessment: User is asking about property improvements or modifications
        - client_communication: User wants help with client interactions or outreach
        - general: None of the above categories apply
        
        ALSO IDENTIFY TRANSACTION STAGE (if applicable):
        - early_search: Just starting to look at properties
        - active_search: Actively viewing properties
        - pre_offer: Preparing to make an offer
        - negotiation: In the negotiation process
        - under_contract: Property is under contract
        - inspection_period: During inspection contingency
        - closing_preparation: Preparing for closing
        - post_closing: After purchase completed
        - not_applicable: No clear transaction stage or not in active transaction
        
        RETURN ONLY THE INTENT AND STAGE AS JSON:
        {
          "primaryIntent": "[INTENT CATEGORY]",
          "transactionStage": "[TRANSACTION STAGE]",
          "confidenceScore": [0-1 DECIMAL]
        }
        `;

		// Get classification from OpenAI (use a smaller, faster model for classification)
		const classificationResponse = await openai.chat.completions.create({
			model: "gpt-3.5-turbo-0125", // Smaller, faster model for classification
			messages: [{ role: "user", content: classificationPrompt }],
			response_format: { type: "json_object" },
			temperature: 0.3 // Lower temperature for more consistent results
		});

		// Parse the classification
		const responseContent = classificationResponse.choices[0].message.content;
		if (!responseContent) {
			throw new Error('Empty classification response');
		}

		const intentData = JSON.parse(responseContent) as IntentClassification;

		logger.info(`Intent classified as: ${intentData.primaryIntent}, Stage: ${intentData.transactionStage}`);

		return intentData;
	} catch (error) {
		logger.error('Error classifying intent:', error);
		// Return default classification on error
		return {
			primaryIntent: 'general',
			transactionStage: 'not_applicable',
			confidenceScore: 0.5
		};
	}
}

/**
 * Format attachment information for context
 */
function formatAttachmentContext(attachments: MessageAttachment[] = []): string {
	if (!attachments || attachments.length === 0) {
		return '';
	}

	let context = 'User has attached: ';

	// Count attachment types
	const propertyCount = attachments.filter(a => a.type === 'listing').length;
	const fileCount = attachments.filter(a => a.type === 'file').length;
	const linkCount = attachments.filter(a => a.type === 'link').length;

	if (propertyCount > 0) {
		context += `${propertyCount} property listing${propertyCount > 1 ? 's' : ''}. `;
	}

	if (fileCount > 0) {
		context += `${fileCount} file${fileCount > 1 ? 's' : ''}. `;
	}

	if (linkCount > 0) {
		context += `${linkCount} link${linkCount > 1 ? 's' : ''}. `;
	}

	return context;
}

/**
 * Format conversation history for context
 */
function formatConversationHistory(history: { role: string; content: string }[] = []): string {
	if (!history || history.length === 0) {
		return 'This is a new conversation.';
	}

	// Get last 3 exchanges at most
	const relevantHistory = history.slice(-6);

	return relevantHistory.map(msg =>
		`${msg.role.toUpperCase()}: ${msg.content.substring(0, 150)}${msg.content.length > 150 ? '...' : ''}`
	).join('\n');
}