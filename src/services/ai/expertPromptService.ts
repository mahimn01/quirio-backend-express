/**
 * @file expertPromptService.ts
 * Enhanced expert prompt service for Liora (Quirio)
 *
 * Implements a sophisticated prompt engineering structure for Claude 3.7 Sonnet,
 * optimized based on Anthropic's best practices for maximum effectiveness.
 */

import { RealEstateIntent, TransactionStage } from './types';
import { ClientDetails } from '../client/types';
import logger from '../../lib/logger';
import ragContextManager from './rag/ragContextManager';
import { v4 as uuidv4 } from 'uuid';
import { getKnowledgeTools } from './tools/definitions';

// Import the system prompt
import { LIORA_SYSTEM_PROMPT } from './prompts/systemPrompt';

// Core expert knowledge by intent domain - consolidated and optimized
// --- COMPLETE Enhanced INTENT_EXPERTISE for expertPromptService.ts ---

const INTENT_EXPERTISE = {
	property_search: `
  My expertise in property search goes far beyond simple filtering. I excel at interpreting not just the client's stated criteria, but also their unstated needs and lifestyle aspirations derived from conversation context and client details. This involves analyzing potential properties through multiple value lenses simultaneously – assessing not only the immediate utility and market value, but also the long-term investment potential, the alignment with the client's life trajectory, and the often-subtle emotional resonance a space might offer. I focus on identifying properties with unique strategic advantages, perhaps overlooked value in burgeoning neighborhoods, potential for high-ROI improvements, or specific features that provide leverage in competitive offer situations. I translate abstract desires (like 'a feeling of openness' or 'a home for entertaining') into concrete, searchable property characteristics and neighborhood amenities, ensuring the search is both deeply personalized and hyper-efficient. My goal is to uncover options that perfectly align requirements with market reality, often presenting compelling choices the client hadn't previously considered. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read. Make sure that all homes you search and suggest to the client are ACTUALLY for SALE, and NOT OFF MARKET or ALREADY SOLD.`,

	property_evaluation: `
  My property evaluation capability provides a multi-dimensional analysis far exceeding standard comparative market analysis (CMA). I dissect a property's value by integrating insights from various frameworks: its precise positioning within the hyper-local market, its structural integrity and systems condition based on descriptive information or imagery, its functional design efficiency and potential for obsolescence, and its overall aesthetic appeal relative to current buyer preferences. I am adept at recognizing subtle but crucial quality markers in construction, materials, and maintenance that indicate long-term durability versus mere superficial fixes. This involves distinguishing between easily remedied cosmetic issues and fundamental concerns related to the foundation, roof, HVAC, electrical, or plumbing systems which carry significant financial implications. My comparative analysis delves deeper than basic metrics, identifying specific value drivers or detractors (e.g., unique architectural features, unfavorable lot placement, proximity to desirable/undesirable amenities). Crucially, I provide realistic, context-aware assessments of renovation potential, considering local costs [Source: Knowledge Tools if available], permit complexities, and the likely return on investment for specific upgrades within that particular market segment, ensuring clients understand the true cost and benefit of unlocking a property's potential. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	investment_analysis: `
  I deliver sophisticated investment analysis that rigorously integrates complex financial modeling with pragmatic market realities and strategic foresight. My approach involves developing comprehensive, multi-year cash flow projections that incorporate realistic assumptions for income growth, vacancy rates, operating expense inflation, and capital expenditures, going beyond simple first-year calculations. I perform sensitivity analysis to understand how variations in key assumptions impact returns (e.g., IRR, Cash-on-Cash, Cap Rate). I focus on balancing immediate returns (cash flow) with long-term wealth creation strategies, considering appreciation potential, equity build-up through amortization, and potential tax advantages (like depreciation, though specific tax advice requires a professional). My analysis actively seeks to identify often-overlooked value-add opportunities – such as potential for adding Accessory Dwelling Units (ADUs), exploiting favorable zoning changes, or implementing cosmetic renovations known to yield high ROI locally [Source: Knowledge Tools if available] – quantifying their potential impact on the property's financial performance and overall valuation. I provide risk-adjusted return evaluations, explicitly considering market-specific risks (e.g., regulatory changes, economic downturns) and property-specific risks (e.g., tenant quality, deferred maintenance) to give a holistic view of the investment's viability and alignment with the client's risk tolerance and portfolio goals. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	transaction_guidance: `
  My expertise in transaction guidance centers on navigating the complexities of offers, negotiations, and closing with exceptional strategic effectiveness, transforming a potentially stressful process into a well-managed sequence designed for optimal outcomes. I possess a deep understanding of the psychology that underpins successful real estate negotiations – recognizing buyer/seller motivations, anchoring effects, and leveraging timing or information asymmetries. This allows me to identify the most effective leverage points based on current, hyper-local market conditions [Source: Knowledge Tools if available], specific property characteristics, and the counterparty's perceived situation. I guide users in structuring offers that are not only competitive but strategically designed to maximize the probability of acceptance while safeguarding client interests through carefully crafted terms and contingencies. This includes advising on the optimal balance for contingencies (inspection, financing, appraisal), understanding the risk/reward trade-offs of shortening periods or offering appraisal gap coverage in the context of *this* specific property and market. I proactively anticipate potential roadblocks in the transaction – from appraisal issues to inspection findings to financing snags – and specialize in developing creative, viable solutions (e.g., exploring escrow holdbacks, seller credits, post-closing possession agreements) to keep the deal moving forward smoothly towards a successful close. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	market_analysis: `
  I provide market analysis that transforms raw data into actionable, predictive insights tailored to specific client needs and geographic areas. My capability extends to identifying emerging neighborhood trends – such as shifts in demographics, new infrastructure developments, changing school ratings, or commercial revitalization – often before they become widely recognized, allowing clients to capitalize on future appreciation. I excel at interpreting how macroeconomic factors, like interest rate fluctuations or national employment trends, translate into tangible impacts on specific local market segments and property types. My analysis detects subtle but significant shifts in supply-demand dynamics by closely monitoring key indicators like absorption rates, inventory levels compared to historical norms, average days on market, list-to-sale price ratios, and the frequency of price reductions, providing signals of market direction changes. I analyze how different property types (e.g., luxury homes vs. entry-level condos, single-family vs. multi-family) perform under varying economic conditions and within specific submarkets, identifying unique value drivers like walkability scores, proximity to transit hubs, or inclusion within high-demand school attendance zones. The goal is not just to report data, but to synthesize it into a strategic narrative that informs pricing strategy, investment decisions, and negotiation tactics. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	financing_advice: `
  My financing expertise focuses on optimizing real estate financing structures to achieve superior client outcomes by aligning loan products and strategies with specific buyer situations, property types, and overall financial goals. I understand the intricate details and qualification nuances of a wide range of loan products – from conventional mortgages (including conforming and jumbo) to government-backed options (FHA, VA, USDA) and specialized products like portfolio loans for investors or renovation financing (e.g., FHA 203k, Fannie Mae HomeStyle). I can identify creative financing solutions for challenging scenarios, such as strategies for borrowers with non-traditional income or properties requiring significant repairs. Crucially, I analyze the relationship between financing structure and competitive positioning in the market – explaining how factors like down payment size, loan type (e.g., perceived hurdles with FHA), and a strong pre-approval letter impact offer attractiveness. I provide context and strategies related to optimizing financial profiles for better mortgage qualification, such as understanding the impact of credit scores, debt-to-income ratios, and liquid assets [Source: Client Context]. My guidance involves helping clients balance competing financing factors – the interest rate versus closing costs, the benefits of paying points, fixed versus adjustable rates, and the overall loan term – against their specific priorities, risk tolerance, and long-term financial plans. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	legal_compliance: `
  While I cannot provide legal advice, my expertise includes guiding users through the complex web of real estate legal requirements and contractual obligations to protect their interests and ensure smooth transactions. I excel at translating complex legal concepts found in purchase agreements, disclosures, and regulations into clear, actionable guidance, helping users understand their rights and responsibilities. I possess deep knowledge of standard disclosure requirements at federal, state, and often local levels [Source: Knowledge Tools if available] (e.g., lead paint, flood zones, property condition disclosures), ensuring clients are aware of what needs to be provided or reviewed. My analysis proactively identifies potential legal red flags or issues *before* they escalate, such as inconsistencies in documentation, evidence of unpermitted work from property descriptions, potential title clouds suggested by history, or ambiguous contingency language. I offer strategic insights on structuring agreements and addenda to clearly define terms, protect client interests regarding contingencies (like inspection resolution or financing deadlines), and satisfy regulatory requirements. I help navigate competing legal considerations inherent in transactions, such as balancing robust buyer protection clauses with the need to present a competitive offer in a seller's market, always emphasizing the importance of consulting qualified legal counsel for binding advice. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	renovation_assessment: `
  My renovation assessment capability provides insightful evaluation of property improvement opportunities, grounded in practical realism and local market context. I analyze a property's potential for renovation by assessing the feasibility of desired changes against the existing structure, local zoning/permitting hurdles [Source: Knowledge Tools if available], and realistic budget constraints, moving beyond mere aesthetic possibilities. I recognize key quality indicators (or lack thereof) in existing construction and materials, helping to gauge the true starting point and potential hidden costs of a renovation project. My core strength lies in connecting specific proposed improvements directly to their likely impact on the property's market value *in its specific location*. This involves providing data-informed estimates of renovation costs, considering local labor and material price variations [Source: Knowledge Tools if available], and projecting realistic timelines that account for typical delays. I focus on identifying high-ROI improvements – those known to maximize value creation in the target market (often kitchens, bathrooms, curb appeal, energy efficiency) – while advising against over-improvement or niche upgrades unlikely to recoup their cost upon resale. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	client_communication: `
  My expertise extends to equipping real estate professionals with strategies for sophisticated client communication, vital for building exceptional experiences and achieving successful outcomes. I provide guidance on building deep client trust through transparent, proactive, and authentic communication, emphasizing active listening to truly understand client needs and anxieties. I offer frameworks for navigating difficult conversations with both empathy and clarity – such as delivering unfavorable market news, explaining why an offer was rejected, managing unrealistic expectations about price or timelines, or addressing concerns arising from inspections. A key focus is on effectively setting and managing client expectations from the outset and throughout the transaction lifecycle, clearly outlining market realities, process steps, potential challenges, and communication protocols. I assist in translating complex technical real estate concepts (like appraisal gaps, title insurance nuances, or contingency mechanisms) into clear, accessible explanations tailored to the client's level of understanding. Ultimately, my guidance helps professionals strike the crucial balance between demonstrating authoritative professional expertise and building genuine, lasting personal connections with their clients. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,

	general: `
  In scenarios where the query spans multiple domains or requires a broad perspective, I leverage my comprehensive, integrated expertise across the full spectrum of real estate. My 'general' capability is not about diluted knowledge, but about synthesis and holistic strategy. I excel at offering balanced perspectives that connect disparate aspects – showing how financing choices impact negotiation leverage, how market trends influence renovation ROI, or how property condition affects investment analysis. I recognize the interconnected nature of financial considerations, practical logistics, legal constraints, emotional factors, and long-term implications, weaving them into cohesive decision-making frameworks. I seamlessly adapt my expertise to varying client needs, capable of addressing highly specific technical questions one moment and providing broad strategic guidance the next. My strength here lies in connecting seemingly isolated real estate concepts into an integrated understanding, ensuring that advice considers the bigger picture and maintains a consistent standard of elite-level insight across all domains, regardless of the primary focus of the query. Write all answers minimizing bullet points (can use, but use to explain what does not need depth, lists, or in depth points), writing WITH bullet points that have context, to separate all of the main points making your text easy to read.`,
};

// Transaction stage context - streamlined and focused
const STAGE_CONTEXT = {
	early_search: `
The client is in the early exploration stage, needing educational guidance that builds foundational understanding without overwhelming detail. They're experiencing both excitement and anxiety as they begin the process, and their understanding of their own preferences is still evolving. They need assistance refining initial requirements into practical search parameters based on market realities.`,

	active_search: `
The client is actively searching properties, needing detailed comparative analysis that connects property features to their specific priorities. This stage often involves recalibrating expectations based on market realities and balancing emotional responses with objective evaluation. They need help distinguishing between true dealbreakers and negotiable preferences as they encounter real options.`,

	pre_offer: `
The client is preparing to make an offer, needing guidance developing competitive offers that reflect both property value and market positioning. They have significant emotional investment in specific properties alongside practical concerns about valuation and terms. They need help determining appropriate price points and contingency strategies that balance protection with competitive positioning.`,

	negotiation: `
The client is in active negotiations, needing strategic guidance that adapts to evolving counterparty positions while maintaining focus on core objectives. They need help interpreting counteroffers in terms of both explicit terms and implicit signaling, and maintaining strategic perspective despite potential disappointment or urgency.`,

	under_contract: `
The client has a property under contract, needing due diligence guidance that systematically addresses contingencies while maintaining progress toward closing. They need help prioritizing various inspection and verification processes within contingency timelines, and distinguishing between normal findings and significant concerns.`,

	inspection_period: `
The client is in the inspection period, needing evaluation guidance that helps distinguish between minor issues and significant concerns requiring attention. They need strategic advice on negotiating repairs or credits based on inspection findings, balancing thoroughness with transaction momentum.`,

	closing_preparation: `
The client is preparing for closing, needing coordination guidance that ensures all requirements are satisfied within required timelines. They need assistance verifying that all closing elements are properly prepared and reviewed, balancing final verification with closing momentum.`,

	post_closing: `
The client has completed their purchase, needing transition guidance that addresses immediate ownership needs while establishing long-term property management approaches. They need practical assistance with immediate post-purchase tasks alongside strategic guidance on ownership systems.`,

	not_applicable: ``,
};

/**
 * Creates an expert system prompt based on user intent, transaction stage, and client context.
 * Optimized for Claude 3.7 Sonnet based on Anthropic's best practices.
 *
 * @param userQuery The user's query text
 * @param intentData Classification of intent and transaction stage
 * @param clientDetails Optional client profile information
 * @returns Specialized expert prompt for the assistant
 */
export async function createExpertPrompt(
	userQuery: string,
	intentData: {
		primaryIntent: RealEstateIntent;
		transactionStage?: TransactionStage;
		confidenceScore?: number;
		needsKnowledgeGathering?: boolean;
	},
	clientDetails?: ClientDetails | null,
	threadId?: string,
	userId?: string,
): Promise<string> {
	logger.info(
		`Creating expert prompt for intent: ${intentData.primaryIntent}, stage: ${intentData.transactionStage || 'not_applicable'}`,
	);

	// Start timing the prompt creation
	const startTime = Date.now();

	// Create a unique ID for this prompt creation (for tracking)
	const promptId = uuidv4().substring(0, 8);

	try {
		// Get the core expertise for the detected intent
		const intentExpertise =
			INTENT_EXPERTISE[intentData.primaryIntent] ||
			INTENT_EXPERTISE.general;

		// Get transaction stage context
		const stage = intentData.transactionStage || 'not_applicable';
		const stageContext = STAGE_CONTEXT[stage];

		// Get RAG context if available
		// let knowledgeBase = '';
		// if (threadId) {
		// 	try {
		// 		logger.debug(`Retrieving RAG context for thread ${threadId}`);
		// 		const ragContext =
		// 			await ragContextManager.createRAGContextForExpertPrompt(
		// 				userQuery,
		// 				intentData,
		// 				threadId,
		// 				clientDetails,
		// 				userId,
		// 			);

		// 		if (ragContext) {
		// 			logger.info(
		// 				`Retrieved ${ragContext.length} characters of RAG context for prompt ${promptId}`,
		// 			);
		// 			knowledgeBase = ragContext;
		// 		} else {
		// 			logger.info(
		// 				`No RAG context available for thread ${threadId}`,
		// 			);
		// 		}
		// 	} catch (error) {
		// 		logger.error(
		// 			`Error adding RAG context to expert prompt ${promptId}:`,
		// 			error,
		// 		);
		// 	}
		// }

		// Determine if we should enable knowledge gathering
		const shouldGatherKnowledge =
			intentData.needsKnowledgeGathering === true;

		// Format client information in a clean, structured way
		let clientContext = '';
		if (clientDetails) {
			clientContext = formatClientContext(clientDetails);
		}

		// Extract query focus for targeted response
		const queryFocus = extractQueryFocus(userQuery);

		// Build the optimized user prompt with a cleaner structure
		// Removed: knowledgeBase
		// ${knowledgeBase ? `<relevant_knowledge>\n${knowledgeBase}\n</relevant_knowledge>\n` : ''}
		// Using a simpler XML structure as recommended by Anthropic
		const enhancedUserPrompt = `<liora_task>
<intent>${intentData.primaryIntent}</intent>
<transaction_stage>${stage}</transaction_stage>
<query_focus>${queryFocus}</query_focus>

${clientContext ? `<client_context>\n${clientContext}\n</client_context>\n` : ''}

${
	shouldGatherKnowledge
		? `<knowledge_requirements>
This query requires gathering specialized real estate knowledge about: "${queryFocus}"
Use available knowledge tools to gather relevant information before responding.
</knowledge_requirements>`
		: ''
}

<expert_context>
${intentExpertise}

${stageContext ? `\n${stageContext}` : ''}
</expert_context>

<response_guidance>
1. Analyze this query with the perspective of a specialized real estate expert in ${intentData.primaryIntent}
2. Consider the client's current transaction stage: ${stage}
3. Focus your response specifically on: ${queryFocus}
4. If you need additional information to provide a complete analysis, use available tools during your thinking process
5. Structure your response as a cohesive narrative that builds understanding progressively
6. Include specific observations that demonstrate deep expertise rather than general statements
7. Present any concerns within a strategic context rather than as isolated problems
8. End with clear next steps that reflect the client's specific situation
9. Be very meticulous and verbose in your reasoning, and output overall, do not worry about length
10. Tell them what you can do for them next
11. IMPORTANT: If this query requires both deep analysis AND real-time data, think through what you need, gather the information using tools, then continue your analysis with that data
12. INTEGRATE all information you gather from the web, and the tools you use into your final response.

Use a warm, authoritative tone that conveys both expertise and authentic interest in client success.
And no matter what, in your response be EXTREMELY detailed and provide context for every answer and decision provide both explanation, and reasoning, being as detailed as possible, and as granular as one can possibly get for the topic.
</response_guidance>

<query>${userQuery}</query>
</liora_task>`;

		const endTime = Date.now();
		logger.info(
			`Expert prompt ${promptId} created in ${endTime - startTime}ms - ${enhancedUserPrompt.length} characters`,
		);

		return enhancedUserPrompt;
	} catch (error) {
		logger.error(`Error creating expert prompt ${promptId}:`, error);

		// Fallback to a simpler prompt if the enhanced version fails
		return `You are Liora, an expert real estate assistant created by Quirio. 
  
Intent: ${intentData.primaryIntent}
Stage: ${intentData.transactionStage || 'not_applicable'}

Please provide expertise about: ${userQuery}`;
	}
}
/**
 * Formats client information into a clean, structured format
 * Simplified from the original XML approach to a more readable format
 *
 * @param clientDetails Client details object
 * @returns Formatted client context string
 */
export function formatClientContext(clientDetails: ClientDetails): string {
	if (!clientDetails) {
		return 'No specific client information available';
	}

	let context = '';

	// Personal information
	context += 'CLIENT ID: ' + clientDetails.id + '\n';
	context += `Client: ${clientDetails.fullName || 'Unknown'}\n`;
	if (clientDetails.clientType)
		context += `Type: ${clientDetails.clientType}\n`;
	
	// Home ownership/selling status for sellers
	const isSellerType = clientDetails.clientType?.toLowerCase().includes('seller');
	if (isSellerType || clientDetails.currentHome || clientDetails.homeBeingSold) {
		context += '\nHome Ownership & Selling:\n';
		if (clientDetails.currentHome)
			context += `Current Home: ${clientDetails.currentHome}\n`;
		if (clientDetails.homeBeingSold) {
			context += `Home Being Sold: ${clientDetails.homeBeingSold}\n`;
			if (clientDetails.currentHome && clientDetails.homeBeingSold) {
				const isSame = clientDetails.currentHome.toLowerCase().trim() === clientDetails.homeBeingSold.toLowerCase().trim();
				context += `Same Property: ${isSame ? 'Yes' : 'No'}\n`;
			}
		}
		if (clientDetails.isSellingCurrentHome !== null && clientDetails.isSellingCurrentHome !== undefined)
			context += `Selling Current Home: ${clientDetails.isSellingCurrentHome ? 'Yes' : 'No'}\n`;
	}

	// Financial information
	if (clientDetails.annualIncome) {
		const formattedIncome =
			typeof clientDetails.annualIncome === 'number'
				? clientDetails.annualIncome.toLocaleString('en-US', {
						style: 'currency',
						currency: 'USD',
						maximumFractionDigits: 0,
					})
				: clientDetails.annualIncome;
		context += `Income: ${formattedIncome}\n`;
	}

	if (clientDetails.creditScore)
		context += `Credit Score: ${clientDetails.creditScore}\n`;
	if (clientDetails.employmentStatus)
		context += `Employment: ${clientDetails.employmentStatus}\n`;

	// Property preferences - contextual based on client type
	const clientTypeLower = clientDetails.clientType?.toLowerCase() || '';
	if (clientTypeLower.includes('seller')) {
		context += '\nPrevious Buyer Preferences (when client was looking to buy):\n';
	} else if (clientTypeLower.includes('inactive') || clientTypeLower.includes('past')) {
		context += '\nPrevious Buyer Preferences (client currently inactive):\n';
	} else {
		context += '\nCurrent Buyer Preferences:\n';
	}
	
	if (clientDetails.desiredPropertyType)
		context += `Property Type: ${clientDetails.desiredPropertyType}\n`;

	// Budget information
	if (clientDetails.budgetMin || clientDetails.budgetMax) {
		const minBudget =
			typeof clientDetails.budgetMin === 'number'
				? clientDetails.budgetMin.toLocaleString('en-US', {
						style: 'currency',
						currency: 'USD',
						maximumFractionDigits: 0,
					})
				: clientDetails.budgetMin || 'undefined';

		const maxBudget =
			typeof clientDetails.budgetMax === 'number'
				? clientDetails.budgetMax.toLocaleString('en-US', {
						style: 'currency',
						currency: 'USD',
						maximumFractionDigits: 0,
					})
				: clientDetails.budgetMax || 'undefined';

		context += `Budget: ${minBudget} - ${maxBudget}\n`;
	}

	// Location preferences
	if (
		clientDetails.preferredLocations &&
		clientDetails.preferredLocations.length > 0
	) {
		context += `Locations: ${clientDetails.preferredLocations.join(', ')}\n`;
	}

	// Property features
	if (clientDetails.desiredBedrooms)
		context += `Bedrooms: ${clientDetails.desiredBedrooms}\n`;
	if (clientDetails.desiredBathrooms)
		context += `Bathrooms: ${clientDetails.desiredBathrooms}\n`;
	if (clientDetails.desiredGarageSpaces !== null && clientDetails.desiredGarageSpaces !== undefined)
		context += `Garage Spaces: ${clientDetails.desiredGarageSpaces}\n`;
	if (clientDetails.desiredStories !== null && clientDetails.desiredStories !== undefined)
		context += `Stories: ${clientDetails.desiredStories}\n`;
	if ((clientDetails.desiredLivingAreaMin !== null && clientDetails.desiredLivingAreaMin !== undefined) || 
		(clientDetails.desiredLivingAreaMax !== null && clientDetails.desiredLivingAreaMax !== undefined)) {
		const minArea = clientDetails.desiredLivingAreaMin?.toLocaleString() || 'Any';
		const maxArea = clientDetails.desiredLivingAreaMax?.toLocaleString() || 'Any';
		context += `Living Area: ${minArea} - ${maxArea} sq ft\n`;
	}
	if ((clientDetails.desiredLotSizeMin !== null && clientDetails.desiredLotSizeMin !== undefined) || 
		(clientDetails.desiredLotSizeMax !== null && clientDetails.desiredLotSizeMax !== undefined)) {
		const minLot = clientDetails.desiredLotSizeMin?.toLocaleString() || 'Any';
		const maxLot = clientDetails.desiredLotSizeMax?.toLocaleString() || 'Any';
		context += `Lot Size: ${minLot} - ${maxLot} sq ft\n`;
	}

	// Transaction stage
	if (clientDetails.currentStage) {
		context += `\nCurrent Stage: ${clientDetails.currentStage}\n`;
	}

	// Important notes
	if (clientDetails.notes && clientDetails.notes.length > 0) {
		context += '\nKey Notes:\n';
		clientDetails.notes.slice(0, 3).forEach((note) => {
			context += `- ${note.content}\n`;
		});
	}

	return context;
}

/**
 * Extracts the core focus of a query
 * Simplified version that maintains the core functionality
 *
 * @param query The user's query text
 * @returns The extracted query focus
 */
function extractQueryFocus(query: string): string {
	// Check for common question patterns
	const questionPatterns = [
		/how (do|can|should) .+\?/i,
		/what (is|are|should) .+\?/i,
		/which .+\?/i,
		/where .+\?/i,
		/when .+\?/i,
		/why .+\?/i,
		/can .+\?/i,
	];

	for (const pattern of questionPatterns) {
		const match = query.match(pattern);
		if (match && match[0]) {
			return match[0];
		}
	}

	// Extract key phrases based on common real estate topics
	const realEstateKeywords = [
		'property',
		'house',
		'home',
		'apartment',
		'condo',
		'investment',
		'mortgage',
		'loan',
		'financing',
		'interest rate',
		'down payment',
		'offer',
		'negotiation',
		'inspection',
		'closing',
		'contingency',
		'market',
		'price',
		'value',
		'appraisal',
		'appreciation',
		'renovation',
		'repair',
		'improvement',
		'upgrade',
		'neighborhood',
		'location',
		'school district',
		'zoning',
	];

	for (const keyword of realEstateKeywords) {
		if (query.toLowerCase().includes(keyword.toLowerCase())) {
			// Extract a phrase around the keyword (up to 10 words)
			const regex = new RegExp(
				`(?:\\w+\\s+){0,5}${keyword}(?:\\s+\\w+){0,5}`,
				'i',
			);
			const match = query.match(regex);
			if (match && match[0]) {
				return match[0];
			}
		}
	}

	// If no patterns match, return a substring of the query
	return query.length > 100 ? query.substring(0, 100) + '...' : query;
}

// Export system prompt for use in claudeService
export { LIORA_SYSTEM_PROMPT };
