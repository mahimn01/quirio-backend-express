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

// ---------------- FAST LOCAL CLASSIFIER (Primary path) ----------------

interface LocalClassificationResult {
	classification: IntentClassification;
	confidence: number; // 0..1
	reason?: string;
}

// Very small in-memory cache to avoid recomputing on rapid repeat inputs
const LOCAL_CLASSIFIER_CACHE_LIMIT = 500;
const localClassifierCache = new Map<string, LocalClassificationResult>();

function getFromCache(key: string): LocalClassificationResult | undefined {
	const hit = localClassifierCache.get(key);
	if (hit) {
		// simple LRU move: delete and set again
		localClassifierCache.delete(key);
		localClassifierCache.set(key, hit);
	}
	return hit;
}

function setCache(key: string, value: LocalClassificationResult): void {
	if (localClassifierCache.size >= LOCAL_CLASSIFIER_CACHE_LIMIT) {
		// delete first inserted (poor-man's LRU)
		const firstKey = localClassifierCache.keys().next().value as string | undefined;
		if (firstKey) localClassifierCache.delete(firstKey);
	}
	localClassifierCache.set(key, value);
}

function normalize(str: string): string {
	return (str || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function hasAny(text: string, patterns: (string | RegExp)[]): boolean {
	for (const p of patterns) {
		if (typeof p === 'string') {
			if (text.includes(p)) return true;
		} else {
			if (p.test(text)) return true;
		}
	}
	return false;
}

function countHits(text: string, patterns: (string | RegExp)[]): number {
	let c = 0;
	for (const p of patterns) {
		if (typeof p === 'string') {
			if (text.includes(p)) c++;
		} else {
			if (p.test(text)) c++;
		}
	}
	return c;
}

// Keyword/regex banks for each intent
const BANK = {
	property_search: [
		'find homes', 'find houses', 'show listings', 'browse listings', 'search listings', 'search homes', 'look for properties',
		/\bmls\b/i, /\blisting\b/i, /\blistings\b/i, /\bcomps?\b/i, /\bopen house\b/i,
		'bed', 'bdr', 'bedroom', 'bath', 'sq ft', 'square feet', 'price range', 'budget', 'zip', 'neighborhood'
	],
	property_evaluation: [
		'property value', 'what is it worth', 'valuation', 'cma', 'comparable', 'appraisal', 'estimate price', 'evaluate property',
		/\bcap rate\b/i, /\bnoi\b/i
	],
	investment_analysis: [
		'investment', 'rental yield', 'cash flow', 'cap rate', 'irr', 'roi', 'rent', 'vacancy', 'expense ratio', 'dscr'
	],
	transaction_guidance: [
		'offer', 'make an offer', 'negotiate', 'counteroffer', 'earnest money', 'option period', 'closing costs', 'closing', 'title', 'escrow', 'contract terms', 'contingency'
	],
	market_analysis: [
		'market', 'trends', 'median price', 'average price', 'inventory', 'days on market', 'months of supply', 'absorption rate', 'comparative market', 'market data'
	],
	financing_advice: [
		'mortgage', 'loan', 'interest rate', 'apr', 'points', 'down payment', 'lender', 'preapproval', 'pre-approval', 'closing costs', 'pmi'
	],
	legal_compliance: [
		'legal', 'compliance', 'trec', 'disclosure', 'regulation', 'statute', 'law', 'addendum', 'agreement', 'contract language', 'clause', 'form 20-14', /\b\d{2}-\d{2}\b/ , 'texas real estate commission'
	],
	renovation_assessment: [
		'renovation', 'remodel', 'upgrade', 'repair', 'contractor', 'scope of work', 'permit', 'zoning', 'roi on improvements'
	],
	client_communication: [
		'email client', 'text the client', 'follow up', 'draft message', 'write an email', 'script', 'outreach', 'communication'
	]
} as Record<Exclude<RealEstateIntent, 'general'>, (string | RegExp)[]>;

const STAGE_BANK: Record<TransactionStage, (string | RegExp)[]> = {
	early_search: ['starting to look', 'just looking', 'exploring options', 'early stage', 'browsing'],
	active_search: ['tour', 'open house', 'actively', 'shortlist', 'schedule showing', 'schedule a showing'],
	pre_offer: ['write an offer', 'prepare offer', 'pre-offer', 'submit offer', 'offer price'],
	negotiation: ['negotiate', 'counteroffer', 'counter offer', 'negotiation'],
	under_contract: ['under contract', 'pending', 'in escrow'],
	inspection_period: ['inspection', 'inspector', 'repair request', 'option period'],
	closing_preparation: ['closing', 'clear to close', 'final walk-through', 'final walkthrough', 'title company'],
	post_closing: ['post closing', 'after closing', 'moved in', 'move-in'],
	not_applicable: []
};

function inferStage(text: string): TransactionStage {
	const t = normalize(text);
	for (const [stage, pats] of Object.entries(STAGE_BANK) as [TransactionStage, (string | RegExp)[]][]) {
		if (stage === 'not_applicable') continue;
		if (hasAny(t, pats)) return stage;
	}
	return 'not_applicable';
}

function localClassify(text: string, attachments: MessageAttachment[] = [], history: ChatCompletionMessageParam[] = []): LocalClassificationResult {
	const normalized = normalize(text);
	const cacheKey = `${normalized}|a:${attachments?.length || 0}|h:${history?.length || 0}`;
	const cached = getFromCache(cacheKey);
	if (cached) return cached;

	const scores: Record<RealEstateIntent, number> = {
		property_search: 0,
		property_evaluation: 0,
		investment_analysis: 0,
		transaction_guidance: 0,
		market_analysis: 0,
		financing_advice: 0,
		legal_compliance: 0,
		renovation_assessment: 0,
		client_communication: 0,
		general: 0,
	};

	// score based on keyword hits per bucket
	for (const key of Object.keys(BANK) as Exclude<RealEstateIntent, 'general'>[]) {
		scores[key] += countHits(normalized, BANK[key]);
	}

	// attachments heuristic
	const hasListingAttachment = (attachments || []).some((a) => (a as any)?.type === 'listing');
	if (hasListingAttachment) scores.property_search += 2;

	// stage inference from message text and last few history lines
	let stage = inferStage(normalized);
	if (stage === 'not_applicable' && history?.length) {
		const lastTexts = history.slice(-4).map((m) => (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.filter((c: any) => c?.type === 'text').map((c: any) => c.text).join(' ') : '')).join(' ');
		stage = inferStage(lastTexts || '');
	}

	// choose intent
	const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
	let primary: RealEstateIntent = (sorted[0]?.[0] as RealEstateIntent) || 'general';
	const top = sorted[0]?.[1] || 0;
	const second = sorted[1]?.[1] || 0;

	// If no strong signal, fallback to general
	if (top === 0) primary = 'general';

	// compute confidence: sigmoidish on top hits + margin to second
	const margin = top - second;
	let confidence = 0.5;
	if (top >= 4) confidence = 0.92;
	else if (top === 3) confidence = 0.82;
	else if (top === 2) confidence = 0.7;
	else if (top === 1) confidence = 0.58;
	if (margin >= 2) confidence += 0.08;
	else if (margin === 1) confidence += 0.02;
	confidence = Math.max(0.05, Math.min(0.99, confidence));

	// Determine gathering needs
	const needsHomeGathering = primary === 'property_search' || hasAny(normalized, ['find homes', 'find houses', 'mls', 'listings', 'comps']) || hasListingAttachment;
	const needsKnowledgeGathering = hasAny(normalized, [
		// complex knowledge domains
		...BANK.market_analysis,
		...BANK.investment_analysis,
		...BANK.legal_compliance,
		...BANK.financing_advice,
		'permit', 'zoning', 'hoa', 'tax', 'assessment', 'trend', 'regulation'
	]);

	const classification: IntentClassification = {
		primaryIntent: primary,
		transactionStage: stage,
		confidenceScore: Number(confidence.toFixed(2)),
		needsKnowledgeGathering: needsKnowledgeGathering,
		needsHomeGathering: needsHomeGathering,
	};

	const result = { classification, confidence, reason: `top=${top}, margin=${margin}, stage=${stage}` };
	setCache(cacheKey, result);
	return result;
}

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
		// 1) Local fast classifier first (primary path)
		const mode = (process.env.INTENT_CLASSIFIER_MODE || 'hybrid').toLowerCase(); // 'local' | 'hybrid' | 'llm'
		const local = localClassify(text, attachments, conversationHistory);
		logger.info(`Local intent guess: ${local.classification.primaryIntent} (conf=${local.classification.confidenceScore}) stage=${local.classification.transactionStage} kg=${local.classification.needsKnowledgeGathering} hg=${local.classification.needsHomeGathering}`);

		if (mode === 'local') {
			return local.classification;
		}

		if (mode === 'hybrid') {
			// If high confidence or simple scenarios, return immediately; otherwise fall back to LLM
			const highConfidence = (local.confidence >= 0.7);
			const simpleScenario = local.classification.primaryIntent === 'property_search' || local.classification.primaryIntent === 'client_communication' || local.classification.primaryIntent === 'general';
			if (highConfidence || simpleScenario) {
				return local.classification;
			}
			// Otherwise do a fast LLM validation/fallback below
		}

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

		// If LLM result contradicts local but is still close, prefer high-confidence local for latency consistency
		if (mode === 'hybrid' && local.confidence >= 0.8) {
			return local.classification;
		}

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
