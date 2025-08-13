// services/intentClassificationService.ts
import OpenAI from 'openai';
import { ChatCompletionMessageParam, MessageAttachment } from './types';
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
	needsKnowledgeGathering?: boolean;
	needsHomeGathering?: boolean; // New field for home search trigger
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
	conversationHistory: ChatCompletionMessageParam[],
): Promise<IntentClassification> {
	try {
		// Format context from attachments
		const attachmentContext = formatAttachmentContext(attachments);

		// Format conversation history for context (last 3 exchanges)
		const historyContext = formatConversationHistory(conversationHistory);

		// Create specialized classification prompt
		// Updated prompt to include needsHomeGathering determination
		const classificationPrompt = `
        Analyze this real estate query and determine the primary intent category, transaction stage, and whether this query requires gathering specialized knowledge OR searching for properties:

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

        DETERMINE IF KNOWLEDGE GATHERING IS NEEDED (needsKnowledgeGathering):
        - Set to FALSE for simple conversational queries, general AI questions, or clarifications.
        - Set to TRUE for specific real estate market questions, investment analysis, legal/compliance queries, financing details, complex evaluations, or if attachments suggest deep analysis is needed. Queries about specific data points, trends, regulations, or complex financial calculations require knowledge gathering.

        DETERMINE IF HOME GATHERING IS NEEDED (needsHomeGathering):
        - Set to FALSE if the user is NOT explicitly or implicitly asking for property listings, specific property details via MLS/address, or property comparisons based on search criteria.
        - Set to TRUE if the user explicitly asks to "find homes", "search listings", "look for properties", mentions specific addresses/MLS numbers, provides search criteria (location, price, beds/baths), asks for comparable properties (comps), or attaches property listings they want details on. Intent 'property_search' almost always needs home gathering. 'property_evaluation' and 'investment_analysis' might need it for comps or specific data.

        RETURN ONLY THE INTENT, STAGE, CONFIDENCE, AND GATHERING REQUIREMENTS AS JSON:
        {
          "primaryIntent": "[INTENT CATEGORY]",
          "transactionStage": "[TRANSACTION STAGE]",
          "confidenceScore": [0-1 DECIMAL],
          "needsKnowledgeGathering": [true/false],
          "needsHomeGathering": [true/false]
        }
        `;

		// Get classification from OpenAI (switched to fast nano model)
		// Per request: always use gpt-5-nano for classification and allowed default temperature (1)
		const model = 'gpt-5-nano';
		const completionRequest: any = {
			model,
			messages: [{ role: 'user', content: classificationPrompt }],
			response_format: { type: 'json_object' },
			// Explicitly set to 1 (the only supported non-error value per model error message)
			temperature: 1,
		};

		let classificationResponse;
		try {
			classificationResponse = await openai.chat.completions.create(
				completionRequest,
			);
		} catch (apiErr: any) {
			// If temperature=1 still triggers unsupported (unexpected), retry without temperature
			if (apiErr?.error?.code === 'unsupported_value') {
				logger.warn(`Retry intent classification without temp for model ${model}`);
				delete completionRequest.temperature;
				classificationResponse = await openai.chat.completions.create(completionRequest);
			} else throw apiErr;
		}

		// Parse the classification
		const responseContent =
			classificationResponse.choices[0].message.content;
		if (!responseContent) {
			throw new Error('Empty classification response');
		}

		// Parse the updated structure
		const intentData = JSON.parse(responseContent) as IntentClassification;

		logger.info(
			`Intent classified as: ${intentData.primaryIntent}, Stage: ${intentData.transactionStage}, Needs KG: ${intentData.needsKnowledgeGathering}, Needs HG: ${intentData.needsHomeGathering}`,
		);

		return intentData;
	} catch (error) {
		logger.error('Error classifying intent:', error);
		// Return default classification on error
		// Update default classification
		return {
			primaryIntent: 'general',
			transactionStage: 'not_applicable',
			confidenceScore: 0.5,
			needsKnowledgeGathering: false, // Default to false on error
			needsHomeGathering: false, // Default to false on error
		};
	}
}

/**
 * Format attachment information for context
 */
function formatAttachmentContext(
	attachments: MessageAttachment[] = [],
): string {
	if (!attachments || attachments.length === 0) {
		return '';
	}

	let context = 'User has attached: ';

	// Count attachment types
	const propertyCount = attachments.filter(
		(a) => a.type === 'listing',
	).length;
	const fileCount = attachments.filter((a) => a.type === 'file').length;
	const linkCount = attachments.filter((a) => a.type === 'link').length;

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
function formatConversationHistory(
	history: ChatCompletionMessageParam[] = [],
): string {
	if (!history || history.length === 0) {
		return 'This is a new conversation.';
	}

	// Get last 3 exchanges at most
	const relevantHistory = history.slice(-6);

	return relevantHistory
		.map((msg) => {
			// Check if content is a string before using string methods
			const contentText = typeof msg.content === 'string' ? msg.content : '[Non-text content]';
			// Truncate the string representation
			const truncatedContent = contentText.substring(0, 150);
			const ellipsis = contentText.length > 150 ? '...' : '';

			return `${msg.role.toUpperCase()}: ${truncatedContent}${ellipsis}`;
		})
		.join('\n');
}
