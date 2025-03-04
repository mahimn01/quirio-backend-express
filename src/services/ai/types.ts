/**
 * @file AI Service Type Definitions
 * Updated for Anthropic Claude API with enhanced file handling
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

/** File attachment with enhanced properties */
export interface FileAttachment extends MessageAttachment {
    type: 'file';
    id: string;
    name: string;
    fileReference?: string;
    mimeType: string;
    size?: number;
    documentId?: string;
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
 * Enhanced type guard for file attachments
 * More flexible to handle various file attachment formats
 */
export function isFileAttachment(attachment: MessageAttachment): attachment is FileAttachment {
    if (!attachment) return false;
    
    if (attachment.type === 'file') {
        // Basic check for required file properties
        return typeof attachment.id === 'string';
    }
    
    // Handle legacy or inconsistent attachments that have file-like properties
    // but may not strictly conform to the FileAttachment interface
    const fileAttachmentKeys = ['mimeType', 'fileReference', 'name', 'documentId', 'size'];
    const hasFileProperties = fileAttachmentKeys.some(key => 
        Object.prototype.hasOwnProperty.call(attachment, key) && 
        (attachment as any)[key] !== undefined &&
        (attachment as any)[key] !== null
    );
    
    // Check for specific file properties that indicate it's actually a file
    const fileExtensionPattern = /\.(pdf|docx?|xlsx?|csv|jpg|jpeg|png|gif)$/i;
    const nameHasFileExtension = typeof (attachment as any).name === 'string' && 
                               fileExtensionPattern.test((attachment as any).name);
    
    const mimeTypeIndicatesFile = typeof (attachment as any).mimeType === 'string' && (
        (attachment as any).mimeType.startsWith('application/') ||
        (attachment as any).mimeType.startsWith('image/') ||
        (attachment as any).mimeType.startsWith('text/')
    );
    
    return hasFileProperties || nameHasFileExtension || mimeTypeIndicatesFile;
}

/**
 * Type guard for link attachments
 */
export function isLinkAttachment(attachment: MessageAttachment): attachment is LinkAttachment {
    if (!attachment) return false;
    return attachment.type === 'link' && 
           Object.prototype.hasOwnProperty.call(attachment, 'url') &&
           typeof (attachment as any).url === 'string';
}

/**
 * Check if attachment is a PDF file
 */
export function isPDFAttachment(attachment: MessageAttachment): boolean {
    if (!isFileAttachment(attachment)) return false;
    
    // Check mime type first if available
    if (attachment.mimeType === 'application/pdf') return true;
    
    // Otherwise check file name extension
    return typeof attachment.name === 'string' && 
           attachment.name.toLowerCase().endsWith('.pdf');
}

/**
 * Check if attachment is an image file
 */
export function isImageAttachment(attachment: MessageAttachment): boolean {
    if (!isFileAttachment(attachment)) return false;
    
    // Check mime type first if available
    if (attachment.mimeType && attachment.mimeType.startsWith('image/')) return true;
    
    // Otherwise check file name extension
    if (typeof attachment.name === 'string') {
        const name = attachment.name.toLowerCase();
        return name.endsWith('.jpg') || 
               name.endsWith('.jpeg') || 
               name.endsWith('.png') || 
               name.endsWith('.gif') || 
               name.endsWith('.svg');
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
            'text/csv'
        ].includes(attachment.mimeType);
    }
    
    // Otherwise check file name extension
    if (typeof attachment.name === 'string') {
        const name = attachment.name.toLowerCase();
        return name.endsWith('.xls') || 
               name.endsWith('.xlsx') || 
               name.endsWith('.csv');
    }
    
    return false;
}

/**
 * Compatible message format for Claude and our internal system
 */
export interface ChatCompletionMessageParam {
    role: 'user' | 'assistant' | 'system' | 'tool';
    content: string | null;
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