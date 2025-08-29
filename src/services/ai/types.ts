/**
 * @file AI Service Type Definitions
 * Updated for Anthropic Claude API with position tracking for tool calls
 */

import type { MessageAttachment as ModelMessageAttachment } from '../../models/message.model';

export type MessageAttachment = ModelMessageAttachment;

// 1. Add ThinkingProgress interface definition
export interface ThinkingProgress {
	progress: number;
	status:
		| 'thinking_started'
		| 'thinking_in_progress'
		| 'thinking_block_complete'
		| 'thinking_complete'
		| 'error';
	totalChars?: number;
	completedBlocks?: number;
	error?: string;
	signature?: string; // Signature associated with thinking content
}

// 2. Update ClaudeToolCall status to include 'complete' and 'error'
// Corrected ClaudeToolCall - Represents ONLY the tool_use information extracted or used
export interface ClaudeToolCall {
	// No 'thinking' method here!
	id: string;
	name: string;
	input: any;
	type: 'tool_use'; // Explicitly tool_use
	status?:
		| 'starting'
		| 'in_progress'
		| 'ready'
		| 'complete'
		| 'error'
		| 'ready_for_execution'
		| 'input_complete'; // More complete status list
	// Optional fields added during processing
	output?: string;
	toolResult?: ToolResult;
	position?: number;
	sequence?: number;
	contentBlockId?: string;
	partialInputChunk?: string;
	accumulatedInput?: string;
	iteration?: number;
	updateSequence?: number;
	// Fields specific to UI updates/display
	readableStatus?: string;
	contextDescription?: string;
	estimatedCompletion?: string;
	_historicalFix?: boolean; // Internal flag
}

// Enhanced content block with position information
export interface PositionedContentBlock {
	id: string;
	type: string;
	index: number; // Position index in the message
}

export interface PositionedTextBlock extends PositionedContentBlock {
	type: 'text';
	text: string;
}

export interface PositionedToolBlock extends PositionedContentBlock {
	type: 'tool_use';
	name: string;
	input: Record<string, any>;
	status: string;
}

export interface ClaudeResponse {
	id: string;
	content: ContentBlock[]; // Use the ContentBlock union type
	model: string;
	role: 'assistant';
	type: 'message';
	usage: {
		input_tokens: number;
		output_tokens: number;
	};
	stop_reason?: string;
	stop_sequence?: string; // Changed from number to string based on potential API responses
}

// 3. Update StreamingOptions to include thinking-related callbacks
export interface StreamingOptions {
	onStart?: () => void;
	onChunk?: (
		chunk: string,
		fullText: string | null,
		isFollowUp?: boolean,
		position?: number,
		requestId?: string,
	) => void; // Keep fullText nullable as it might not always be reliable across iterations
	onToolCall?: (toolCall: ClaudeToolCall) => void; // Use corrected ClaudeToolCall type
	onToolCallUpdate?: (toolCall: ClaudeToolCall) => void; // Use corrected ClaudeToolCall type
	onToolCallComplete?: (toolCall: ClaudeToolCall) => void; // Use corrected ClaudeToolCall type
	onComplete?: (fullMessage: ClaudeResponse) => void; // Use ClaudeResponse type
	onFollowUpStart?: () => void;
	onFollowUpComplete?: (fullMessage: ClaudeResponse) => void; // Use ClaudeResponse type
	onSignatureUpdate?: (blockId: string, signature: string) => void;
	onError?: (error: any) => void;
	phase?: 'knowledge' | 'response' | 'thinking'; // Add thinking phase possibility
	messageId?: string;
	requestId?: string; // Add requestId for stream tracking and cancellation
	threadId?: string; // Add threadId for attachment context and thread management
	enableExtendedThinking?: boolean;
	thinkingBudget?: number;
	enableInterleavedThinking?: boolean;
	onThinkingProgress?: (progress: ThinkingProgress) => void;
	onThinkingChunk?: (
		chunk: string,
		fullThinking: string,
		signature?: string,
	) => void; // fullThinking is for the *current* block being streamed
	onThinkingSummary?: (summary: string, hasEncrypted: boolean) => void;
	onContentBlock?: (contentBlock: ContentBlock) => void; // Use ContentBlock type
	toolExecutionHandler?: (toolCall: ClaudeToolCall) => Promise<ToolResult>; // Use corrected ClaudeToolCall type
	iterationNumber?: number;
	// Enhanced error handling and rate limiting support
	userId?: string; // User ID for rate limiting and error tracking
	userRole?: string; // User role for tier-based rate limiting
}

/** House property model */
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

/** Property listing attachment */
export interface ListingAttachment extends MessageAttachment {
	type: 'listing';
	house: House;
}

/** File attachment with enhanced properties */
export interface FileAttachment extends MessageAttachment {
	type: 'file';
	id: string;
	name: string;
	fileReference?: string; // Still optional, as it's derived from Document
	mimeType: string;
	size?: number;
	documentId: string; // Now required for file attachments
}

/** Link attachment */
export interface LinkAttachment extends MessageAttachment {
	type: 'link';
	url: string;
	title?: string;
}

/** Intent classification types */
export type RealEstateIntent =
	| 'property_search'
	| 'property_evaluation'
	| 'investment_analysis'
	| 'transaction_guidance'
	| 'market_analysis'
	| 'financing_advice'
	| 'legal_compliance'
	| 'renovation_assessment'
	| 'client_communication'
	| 'general';

/** Transaction stage types */
export type TransactionStage =
	| 'early_search'
	| 'active_search'
	| 'pre_offer'
	| 'negotiation'
	| 'under_contract'
	| 'inspection_period'
	| 'closing_preparation'
	| 'post_closing'
	| 'not_applicable';

/** Intent classification result */
export interface IntentClassification {
	primaryIntent: RealEstateIntent;
	transactionStage?: TransactionStage;
	confidenceScore?: number;
	secondaryIntent?: RealEstateIntent;
	entityTypes?: string[];
}

/** Tool result type */
export interface ToolResult {
	tool_call_id: string;
	output: string;
	is_error?: boolean;
}

interface BaseContentBlock {
	id?: string; // Optional ID for some block types
	index?: number; // Position index from Claude
}

export interface TextBlock extends BaseContentBlock {
	type: 'text';
	text: string;
}

export interface ToolUseBlock extends BaseContentBlock {
	type: 'tool_use';
	id: string; // Tool call ID is required for tool_use
	name: string;
	input: any;
	// --- Fields added during processing/streaming, not directly from initial API block ---
	status?:
		| 'starting'
		| 'in_progress'
		| 'ready'
		| 'complete'
		| 'error'
		| 'input_complete'
		| 'ready_for_execution';
	output?: string; // Result might be attached later
	toolResult?: ToolResult;
	updateSequence?: number;
	position?: number; // Calculated position in text
	partialInputString?: string;
	sequence?: number; // Sequence if multiple tools
	contentBlockId?: string; // Usually same as id
	partialInputChunk?: string;
	accumulatedInput?: string;
	iteration?: number;
	// ----------------------------------------------------------------------------------
}

export interface ToolResultBlock extends BaseContentBlock {
	type: 'tool_result';
	tool_use_id: string;
	content: string;
	is_error?: boolean;
}

export interface ThinkingBlock extends BaseContentBlock {
	type: 'thinking';
	thinking: string;
	signature: string;
}

export interface RedactedThinkingBlock extends BaseContentBlock {
	type: 'redacted_thinking';
	redacted_thinking: string;
	signature: string;
	data: any; // Added to match RedactedThinkingBlockParam
}

// Union type for all possible content blocks
export type ContentBlock =
	| TextBlock
	| ToolUseBlock
	| ThinkingBlock
	| RedactedThinkingBlock;

/** AI response type with positioned tool calls */
export interface AIResponse {
	responseText: string;
	uiControlJSON: string | null;
	// REMOVED: toolCallPositions single-source-of-truth is canonicalBlocks
	// toolCallPositions?: ToolCallPosition[];
	// NEW: provider stream request id used to detect iteration boundaries
	streamProviderRequestId?: string;
}

/** Thread response type with positioned tool calls */
export interface ThreadResponse {
	responseText: string;
	uiControlCommands: any[] | null;
	toolResults?: ToolResult[]; // Changed from any[]
	knowledgeGathered?: boolean; // Keep boolean flags
	homesGathered?: boolean; // Keep boolean flags
	thinkingUsed?: boolean;
	thinkingTokens?: number;
	parallelToolsUsed?: boolean;
	knowledgeToolResults?: number; // Count or details? Adjust as needed
	thinkingToolResults?: number;
	thinkingBudget?: number;
	thinkingTime?: number;
	thinkingError?: string;
	thinkingErrorMessage?: string;
	thinkingErrorType?: string;
	thinkingErrorCode?: string;
	propertyResultsCount?: number;
	webSearchResultsCount?: number;
}

// Message type with enhanced position tracking for tool calls
export interface Message {
	id: string;
	chatId: string;
	text: string;
	isBot: boolean;
	status?: string; // Or use MessageStatus enum if defined elsewhere
	createdAt: string;
	updatedAt: string;
	attachments?: MessageAttachment[];
	toolCalls?: ClaudeToolCall[]; // Use corrected ClaudeToolCall type
	// REMOVED: toolCallPositions; canonicalBlocks is the source of truth
	// toolCallPositions?: ToolCallPosition[];
	streamSequence?: number;
	lastSequence?: number;
	toolCallSequences?: Record<string, number>;
	thinkingSignature?: string; // Ensure this exists if used
	thinkingContent?: string; // Ensure this exists if used
	// NEW: Claude 4 thinking features
	thinkingSummary?: string;
	encryptedThinking?: string;
	hasEncryptedThinking?: boolean;
	interleavedThinking?: boolean; // Flag for interleaved thinking mode

	// NEW: Claude 4 enhanced capabilities
	parallelToolsUsed?: boolean;
	parallelToolCount?: number;
	maxOutputTokens?: number; // Track if using extended output

	[key: string]: any; // Keep for flexibility if other fields are added dynamically
}

/**
 * Type guard for property listing attachments
 */
export function isListingAttachment(
	attachment: MessageAttachment,
): attachment is ListingAttachment {
	if (!attachment) return false;
	return (
		attachment.type === 'listing' &&
		Object.prototype.hasOwnProperty.call(attachment, 'house') &&
		typeof (attachment as any).house === 'object' &&
		(attachment as any).house !== null
	);
}

/**
 * Enhanced type guard for file attachments
 * More flexible to handle various file attachment formats
 */
export function isFileAttachment(
	attachment: MessageAttachment,
): attachment is FileAttachment {
	if (!attachment || attachment.type !== 'file') return false;
	return (
		typeof attachment.id === 'string' &&
		typeof attachment.documentId === 'string' && // Enforce documentId
		(attachment.mimeType || attachment.name) !== undefined
	);
}

/**
 * Type guard for link attachments
 */
export function isLinkAttachment(
	attachment: MessageAttachment,
): attachment is LinkAttachment {
	if (!attachment) return false;
	return (
		attachment.type === 'link' &&
		Object.prototype.hasOwnProperty.call(attachment, 'url') &&
		typeof (attachment as any).url === 'string'
	);
}

/**
 * Check if attachment is a PDF file
 */
export function isPDFAttachment(attachment: MessageAttachment): boolean {
	if (!isFileAttachment(attachment)) return false;

	// Check mime type first if available
	if (attachment.mimeType === 'application/pdf') return true;

	// Otherwise check file name extension
	return (
		typeof attachment.name === 'string' &&
		attachment.name.toLowerCase().endsWith('.pdf')
	);
}

/**
 * Check if attachment is an image file
 */
export function isImageAttachment(attachment: MessageAttachment): boolean {
	if (!isFileAttachment(attachment)) return false;

	// Check mime type first if available
	if (attachment.mimeType && attachment.mimeType.startsWith('image/'))
		return true;

	// Otherwise check file name extension
	if (typeof attachment.name === 'string') {
		const name = attachment.name.toLowerCase();
		return (
			name.endsWith('.jpg') ||
			name.endsWith('.jpeg') ||
			name.endsWith('.png') ||
			name.endsWith('.gif') ||
			name.endsWith('.svg')
		);
	}

	return false;
}

/**
 * Check if attachment is an Excel file (XLS, XLSX, CSV)
 */
export function isExcelAttachment(attachment: MessageAttachment): boolean {
	if (!isFileAttachment(attachment)) return false;

	// Check mime type first if available
	if (attachment.mimeType) {
		return [
			'application/vnd.ms-excel',
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'application/vnd.oasis.opendocument.spreadsheet',
			'text/csv',
		].includes(attachment.mimeType);
	}

	// Otherwise check file name extension
	if (typeof attachment.name === 'string') {
		const name = attachment.name.toLowerCase();
		return (
			name.endsWith('.xls') ||
			name.endsWith('.xlsx') ||
			name.endsWith('.csv')
		);
	}

	return false;
}

// Enhanced attachment summary for context tracking
export interface AttachmentSummary {
	id: string;
	messageId: string;
	description: string;
	type: string;
	name: string;
	mimeType?: string;
	timestamp: number;
}

/**
 * Compatible message format for Claude and our internal system
 */
export interface ChatCompletionMessageParam {
	role: 'user' | 'assistant' | 'system' | 'tool';
	content: string | object | null; // allow structured content (tool blocks)
	name?: string;
	tool_call_id?: string;
	tool_calls?: any[];
}

/**
 * Claude message format required by the API
 */
export interface ClaudeMessage {
	role: 'user' | 'assistant';
	content: string;
}

// Enhanced WebSocket update interfaces with position tracking
export interface MessageChunk {
	chatId: string;
	messageId: string;
	chunk: string;
	fullText: string;
	sequence: number;
	lastSequence?: number;
	timestamp: number;
	position?: number; // Position in the overall message
}

export interface ToolCallUpdate {
	chatId: string;
	messageId: string;
	toolCall: ClaudeToolCall & { position?: number }; // Add position to toolCall
	toolCalls: (ClaudeToolCall & { position?: number })[]; // Add position to all toolCalls
	status: string;
	timestamp: number;
	toolMarkers?: number[];
	streamSequence?: number;
	toolCallSequences?: Record<string, number>;
	// REMOVED: toolCallPositions from updates
	// toolCallPositions?: ToolCallPosition[];
}

export interface MessageUpdate {
	chatId: string;
	messageId: string;
	status: string;
	text?: string;
	uiControls?: any;
	toolResults?: any[];
	errorMessage?: string;
	complete?: boolean;
	timestamp: number;
	toolName?: string;
	toolDescription?: string;
	toolMarkers?: number[];
	streamSequence?: number;
	lastSequence?: number;
	toolCallSequences?: Record<string, number>;
	// REMOVED: toolCallPositions from updates
	// toolCallPositions?: ToolCallPosition[];
	contextInfo?: {
		message: string;
		icon: string;
		toolName?: string;
		toolAction?: string;
	};
	isInterleavedThinking?: boolean; // Add this property
}
