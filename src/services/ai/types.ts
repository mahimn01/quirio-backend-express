/**
 * @file AI Service Type Definitions
 * Updated for Anthropic Claude API with position tracking for tool calls
 */

import type { MessageAttachment as ModelMessageAttachment } from '../../models/message.model';

export type MessageAttachment = ModelMessageAttachment;

// 1. Add ThinkingProgress interface definition
export interface ThinkingProgress {
	progress: number;
	status: 'thinking_started' | 'thinking_in_progress' | 'thinking_block_complete' | 'thinking_complete' | 'error';
	totalChars?: number;
	completedBlocks?: number;
	error?: string;
	signature?: string;
  }

// 2. Update ClaudeToolCall status to include 'complete' and 'error'
export interface ClaudeToolCall {
	id: string;
	name: string;
	input: any;
	type: 'tool_use' | 'thinking' | 'tool_use_update' | 'tool_use_complete';
	status: 'starting' | 'in_progress' | 'ready' | 'complete' | 'error' | 'ready_for_execution';
	output?: string;
	toolResult?: ToolResult;
	toolCallId?: string; // Added for tracking tool call ID
	toolCallUpdate?: ToolCallPosition; // Added for tracking tool call update
	toolCallComplete?: ToolCallPosition; // Added for tracking tool call completion
	toolCallError?: ToolCallPosition; // Added for tracking tool call error
	toolCallPositions?: ToolCallPosition[]; // Added for tracking all tool call positions
	position?: number; // Added for tracking position in the message
	sequence?: number; // Added for tracking sequence of tool calls
	contentBlockId?: string; // Added for tracking content block ID
	partialInputChunk?: string; // Added for tracking partial input chunk
	accumulatedInput?: string; // Added for tracking accumulated input
	iteration?: number; // Added for tracking iteration number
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
	content: Array<{ type: 'text'; text: string; id: string } | ClaudeToolCall>;
	model: string;
	role: 'assistant';
	type: 'message';
	usage: {
		input_tokens: number;
		output_tokens: number;
	};
	stop_reason?: string; // Added for tracking stop reason
	stop_sequence?: number; // Added for tracking stop sequence
}

// Enhanced tool call information with position tracking
export interface ToolCallPosition {
	id: string;
	name: string;
	position: number;
	placeholder: string;
	iteration?: number; // Added for tracking iteration number
}

// 3. Update StreamingOptions to include thinking-related callbacks
export interface StreamingOptions {
	onStart?: () => void;
    onChunk?: (chunk: string, fullText: string, isFollowUp?: boolean, position?: number, requestId?: string) => void;
	onToolCall?: (toolCall: ClaudeToolCall) => void;
	onToolCallUpdate?: (toolCall: ClaudeToolCall) => void;
	onToolCallComplete?: (toolCall: ClaudeToolCall) => void;
	onComplete?: (fullMessage: any) => void;
	onFollowUpStart?: () => void;
	onFollowUpComplete?: (fullMessage: any) => void;
	onSignatureUpdate?: (blockId: string, signature: string) => void;
	onError?: (error: any) => void;
	phase?: 'knowledge' | 'response'; // Added phase tracking
	messageId?: string; // Optional message ID for tracking in the streaming process
	enableExtendedThinking?: boolean; // Whether to enable Claude's extended thinking
	thinkingBudget?: number; // Budget for extended thinking in tokens

	// Add the missing callbacks for thinking functionality
	onThinkingProgress?: (progress: ThinkingProgress) => void;
	onThinkingChunk?: (chunk: string, fullThinking: string, signature?: string) => void;

	onContentBlock?: any;
	toolExecutionHandler?: (toolCall: ClaudeToolCall) => Promise<ToolResult>;
	iterationNumber?: number; // Added for tracking iteration number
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

/** AI response type with positioned tool calls */
export interface AIResponse {
	responseText: string;
	uiControlJSON: string | null;
	toolCallPositions?: ToolCallPosition[]; // Added for tracking tool call positions
}

/** Thread response type with positioned tool calls */
export interface ThreadResponse {
	parallelToolsUsed: any;
	responseText: string;
	uiControlCommands: any[] | null;
	toolCallPositions?: ToolCallPosition[]; // Added for tracking tool call positionsanyany
	thinkingUsed?: boolean; // Added to indicate if thinking was used
	knowledgeGathered?: any;
	toolResults?: any[];
	knowledgeToolResults?: number;
	thinkingToolResults?: number;
	thinkingBudget?: number;
	thinkingTime?: number;
	thinkingError?: string;
	thinkingErrorMessage?: string;
	thinkingErrorType?: string;
	thinkingErrorCode?: string;
	thinkingTokens?: number;
	homesGathered?: boolean;
	propertyResultsCount?: number;
	webSearchResultsCount?: number;
}

// Message type with enhanced position tracking for tool calls
export interface Message {
	id: string;
	chatId: string;
	text: string;
	isBot: boolean;
	status?: string;
	createdAt: string;
	updatedAt: string;
	attachments?: MessageAttachment[];
	toolCalls?: ClaudeToolCall[];
	toolCallPositions?: ToolCallPosition[]; // Added for tracking tool call positions
	streamSequence?: number;
	lastSequence?: number;
	toolCallSequences?: Record<string, number>;
	[key: string]: any;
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
	toolCallPositions?: ToolCallPosition[]; // Track all tool call positions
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
	toolCallPositions?: ToolCallPosition[]; // Track all tool call positions
	contextInfo?: {
		message: string;
		icon: string;
		toolName?: string;
		toolAction?: string;
	};
}
