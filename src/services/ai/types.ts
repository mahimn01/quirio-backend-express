/**
 * @file AI Service Type Definitions
 */

import type { MessageAttachment as ModelMessageAttachment } from '../../models/message.model';

export type MessageAttachment = ModelMessageAttachment;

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

/** File attachment */
export interface FileAttachment extends MessageAttachment {
    type: 'file';
    id: string;
    name?: string;
    mimeType?: string;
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
}

/** Tool result type */
export interface ToolResult {
    tool_call_id: string;
    output: string;
}

/** AI response type */
export interface AIResponse {
    responseText: string;
    uiControlJSON: string | null;
}

/** Thread response type */
export interface ThreadResponse {
    responseText: string;
    uiControlCommands: any[] | null;
}

/**
 * Type guard for property listing attachments
 */
export function isListingAttachment(attachment: MessageAttachment): attachment is ListingAttachment {
    if (!attachment) return false;
    return attachment.type === 'listing' &&
        Object.prototype.hasOwnProperty.call(attachment, 'house') &&
        typeof (attachment as any).house === 'object' &&
        (attachment as any).house !== null;
}

/**
 * Type guard for file attachments
 */
export function isFileAttachment(attachment: MessageAttachment): attachment is FileAttachment {
    return attachment.type === 'file';
}

/**
 * Type guard for link attachments
 */
export function isLinkAttachment(attachment: MessageAttachment): attachment is LinkAttachment {
    return attachment.type === 'link' && Object.prototype.hasOwnProperty.call(attachment, 'url');
}

/**
 * OpenAI Chat completion message parameter
 */
export interface ChatCompletionMessageParam {
    role: 'user' | 'assistant' | 'system' | 'tool';
    content: string | null;
    name?: string;
    tool_call_id?: string;
    tool_calls?: any[];
}