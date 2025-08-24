/**
 * @file userDocumentsToolDefinition.ts
 * Enterprise-Level User Documents Management System
 * Consolidated tools for comprehensive document operations with vector database integration
 * --- VERSION: 2025-07-31 - ENTERPRISE CONSOLIDATED IMPLEMENTATION ---
 */

import logger from '../../../lib/logger';
import db from '../../../models';
import { Document } from '../../../models/document.model';
import DocumentParseCache from '../../../models/documentParseCache.model';
import { Op } from 'sequelize';
// RAG dependencies removed for raw, cache-first operations
import SimpleLRU from '../../ai/cache/simpleLru';
// import { RealEstateIntent } from '../types'; // No longer required here
import fileStorage from '../../../lib/fileStorage';
import * as fs from 'fs/promises';
import * as path from 'path';
import pdfService from '../../document/pdfService';
import excelService from '../../document/excelService';
import PDFParser from 'pdf-parse';
import * as ExcelJS from 'exceljs';
import systemDocumentLoadingState from '../../systemDocumentLoadingState';
// RAG status checks removed; raw content path is authoritative
import { createSystemMaintenanceError, createDocumentProcessingError, safeStatusCheck } from './standardErrorResponses';
// Add robust Word parsing
import mammoth from 'mammoth';
import WordExtractor from 'word-extractor';

// ENTERPRISE INTEGRATIONS
import documentParseCacheService from '../cache/documentParseCacheService';
import llamaAttachmentParsingService from '../attachments/LlamaAttachmentParsing';

/**
 * ENTERPRISE-LEVEL ENHANCEMENTS
 */

// Performance metrics tracking
interface PerformanceMetrics {
	requestCount: number;
	averageResponseTime: number;
	errorCount: number;
	lastError?: string;
	lastErrorTime?: Date;
}

// Rate limiting and circuit breaker
class EnterpriseRateLimiter {
	private requests: Map<string, number[]> = new Map();
	private readonly windowMs: number = 60000; // 1 minute window
	private readonly maxRequests: number = parseInt(process.env.USER_DOCS_RATE_LIMIT || '100');

	isAllowed(userId: string): boolean {
		const now = Date.now();
		const userRequests = this.requests.get(userId) || [];
		
		// Clean old requests outside the window
		const validRequests = userRequests.filter(time => now - time < this.windowMs);
		
		if (validRequests.length >= this.maxRequests) {
			return false;
		}
		
		// Add current request
		validRequests.push(now);
		this.requests.set(userId, validRequests);
		
		// Clean up old user data periodically
		if (Math.random() < 0.01) { // 1% chance to clean up
			this.cleanupOldData(now);
		}
		
		return true;
	}

	private cleanupOldData(now: number) {
		for (const [userId, requests] of this.requests.entries()) {
			const validRequests = requests.filter(time => now - time < this.windowMs);
			if (validRequests.length === 0) {
				this.requests.delete(userId);
			} else {
				this.requests.set(userId, validRequests);
			}
		}
	}

	getRemainingRequests(userId: string): number {
		const now = Date.now();
		const userRequests = this.requests.get(userId) || [];
		const validRequests = userRequests.filter(time => now - time < this.windowMs);
		return Math.max(0, this.maxRequests - validRequests.length);
	}
}

// Circuit breaker for external dependencies
class CircuitBreaker {
	private failures: number = 0;
	private lastFailureTime: number = 0;
	private readonly failureThreshold: number = parseInt(process.env.USER_DOCS_FAILURE_THRESHOLD || '5');
	private readonly timeoutMs: number = parseInt(process.env.USER_DOCS_CIRCUIT_TIMEOUT || '30000');
	private state: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';

	async execute<T>(operation: () => Promise<T>): Promise<T> {
		if (this.state === 'OPEN') {
			if (Date.now() - this.lastFailureTime > this.timeoutMs) {
				this.state = 'HALF_OPEN';
			} else {
				throw new Error('Circuit breaker is OPEN - service temporarily unavailable');
			}
		}

		try {
			const result = await operation();
			this.onSuccess();
			return result;
		} catch (error) {
			this.onFailure();
			throw error;
		}
	}

	private onSuccess() {
		this.failures = 0;
		this.state = 'CLOSED';
	}

	private onFailure() {
		this.failures++;
		this.lastFailureTime = Date.now();
		if (this.failures >= this.failureThreshold) {
			this.state = 'OPEN';
		}
	}

	getStatus() {
		return {
			state: this.state,
			failures: this.failures,
			lastFailureTime: this.lastFailureTime
		};
	}
}

// Enterprise monitoring and metrics
class EnterpriseMetricsCollector {
	private metrics: Map<string, PerformanceMetrics> = new Map();

	recordRequest(operation: string, responseTime: number, isError: boolean = false, errorMessage?: string) {
		const current = this.metrics.get(operation) || {
			requestCount: 0,
			averageResponseTime: 0,
			errorCount: 0
		};

		current.requestCount++;
		current.averageResponseTime = ((current.averageResponseTime * (current.requestCount - 1)) + responseTime) / current.requestCount;
		
		if (isError) {
			current.errorCount++;
			current.lastError = errorMessage;
			current.lastErrorTime = new Date();
		}

		this.metrics.set(operation, current);
	}

	getMetrics(): Record<string, PerformanceMetrics> {
		return Object.fromEntries(this.metrics);
	}

	getHealthStatus(): { status: 'healthy' | 'degraded' | 'unhealthy', details: any } {
		const allMetrics = Array.from(this.metrics.values());
		if (allMetrics.length === 0) {
			return { status: 'healthy', details: { message: 'No requests processed yet' } };
		}

		const totalRequests = allMetrics.reduce((sum, m) => sum + m.requestCount, 0);
		const totalErrors = allMetrics.reduce((sum, m) => sum + m.errorCount, 0);
		const errorRate = totalErrors / totalRequests;
		const avgResponseTime = allMetrics.reduce((sum, m) => sum + m.averageResponseTime, 0) / allMetrics.length;

		if (errorRate > 0.1 || avgResponseTime > 10000) { // 10% error rate or 10s avg response
			return { 
				status: 'unhealthy', 
				details: { errorRate, avgResponseTime, totalRequests, totalErrors } 
			};
		} else if (errorRate > 0.05 || avgResponseTime > 5000) { // 5% error rate or 5s avg response
			return { 
				status: 'degraded', 
				details: { errorRate, avgResponseTime, totalRequests, totalErrors } 
			};
		}

		return { 
			status: 'healthy', 
			details: { errorRate, avgResponseTime, totalRequests, totalErrors } 
		};
	}
}

// Global instances for enterprise features
const rateLimiter = new EnterpriseRateLimiter();
const circuitBreaker = new CircuitBreaker();
const metricsCollector = new EnterpriseMetricsCollector();

// Enhanced retry mechanism with exponential backoff
async function retryWithBackoff<T>(
	operation: () => Promise<T>,
	maxRetries: number = 3,
	baseDelayMs: number = 1000,
	operationName: string = 'operation'
): Promise<T> {
	let lastError: any;
	
	for (let attempt = 1; attempt <= maxRetries; attempt++) {
		try {
			return await operation();
		} catch (error) {
			lastError = error;
			
			if (attempt === maxRetries) {
				logger.error(`[USER_DOCS] ${operationName} failed after ${maxRetries} attempts:`, error);
				break;
			}
			
			const delay = baseDelayMs * Math.pow(2, attempt - 1) + Math.random() * 1000; // Add jitter
			logger.warn(`[USER_DOCS] ${operationName} attempt ${attempt} failed, retrying in ${delay}ms:`, error instanceof Error ? error.message : error);
			
			await new Promise(resolve => setTimeout(resolve, delay));
		}
	}
	
	throw lastError;
}

// Input validation and sanitization
function validateAndSanitizeInput(params: any, requiredFields: string[], maxStringLength: number = 1000): { isValid: boolean, errors: string[], sanitized: any } {
	const errors: string[] = [];
	const sanitized: any = {};
	
	// Check required fields
	for (const field of requiredFields) {
		if (!params[field]) {
			errors.push(`Required field '${field}' is missing`);
			continue;
		}
		sanitized[field] = params[field];
	}
	
	// Sanitize string fields
	for (const [key, value] of Object.entries(params)) {
		if (typeof value === 'string') {
			if (value.length > maxStringLength) {
				errors.push(`Field '${key}' exceeds maximum length of ${maxStringLength} characters`);
				continue;
			}
			// Basic XSS prevention
			sanitized[key] = value.replace(/<script[^>]*>.*?<\/script>/gi, '').trim();
		} else {
			sanitized[key] = value;
		}
	}
	
	return {
		isValid: errors.length === 0,
		errors,
		sanitized
	};
}

/**
 * USER DOCUMENTS MANAGEMENT SYSTEM - Consolidated Enterprise Implementation
 * Two main tools: User Documents (content/metadata operations) and User Documents Search (search operations)
 */

/**
 * PRIMARY TOOL: User Documents - Comprehensive document operations
 */
export const userDocumentsTool = {
	toolType: 'user_knowledge',
	function: {
		name: 'user_documents',
        description:
            'COMPREHENSIVE DOCUMENT OPERATIONS: Primary tool for all user document operations including content retrieval, metadata, listing, and basic document management. Uses raw file access with enterprise parse caching (LlamaParse + robust fallbacks) — no vector/RAG dependency. Supports full content extraction (up to 50k tokens), intelligent chunking, metadata retrieval, and fast listing.',
		parameters: {
			type: 'object',
			properties: {
				operation: {
					type: 'string',
					enum: ['list', 'get_content', 'get_info'],
					description: 'Type of operation to perform: list (show documents), get_content (retrieve full content), get_info (metadata and details).',
				},
				documentId: {
					type: 'string',
					description: 'Document ID for content/info operations. Required for get_content and get_info operations.',
				},
				// LIST operation parameters
				documentTypes: {
					type: 'array',
					items: { type: 'string' },
					description: 'Filter by document types for list operation (e.g., ["contract", "inspection"]).',
				},
				clientId: {
					type: 'string',
					description: 'Filter documents for specific client (list operation).',
				},
				homeId: {
					type: 'string',
					description: 'Filter documents for specific property (list operation).',
				},
				limit: {
					type: 'integer',
					description: 'Maximum documents to return (list operation, 1-100).',
					default: 50,
					minimum: 1,
					maximum: 100,
				},
				sortBy: {
					type: 'string',
					enum: ['name', 'date_newest', 'date_oldest', 'size', 'type'],
					description: 'Sort documents by specified field (list operation).',
					default: 'date_newest',
				},
				// CONTENT operation parameters
				chunkIndex: {
					type: 'integer',
					description: 'For large documents, specify which chunk to retrieve (0-based index). Leave empty for full document or first chunk.',
					minimum: 0,
				},
				sectionIndex: {
					type: 'integer',
					description: 'For very large documents (>100k chars), specify which section to retrieve (0-based index). When not specified, returns section overview for large documents.',
					minimum: 0,
				},
                retrievalMode: {
                    type: 'string',
                    enum: ['auto', 'raw_sections', 'raw_full', 'vector_chunks'],
                    description: 'Content retrieval method: auto (raw with caching), raw_sections (raw file sections), raw_full (complete raw file). vector_chunks is deprecated and will be treated as raw_sections.',
                    default: 'auto',
                },
				maxTokens: {
					type: 'integer',
					description: 'Maximum tokens to retrieve (up to 50,000). Automatically optimized based on content.',
					default: 50000,
					minimum: 1000,
					maximum: 50000,
				},
				contentFormat: {
					type: 'string',
					enum: ['raw', 'structured', 'summary'],
					description: 'Format for content retrieval. Raw for full text, structured for organized sections, summary for key points.',
					default: 'structured',
				},
				includeMetadata: {
					type: 'boolean',
					description: 'Include comprehensive document metadata with results.',
					default: true,
				},
				includeChunkInfo: {
					type: 'boolean',
					description: 'Include information about available chunks for large documents.',
					default: true,
				},
			},
			required: ['operation'],
		},
	},
};

/**
 * SEARCH TOOL: User Documents Search - Advanced search and discovery
 */
export const userDocumentsSearchTool = {
	toolType: 'user_knowledge',
	function: {
		name: 'user_documents_search',
        description:
            'ADVANCED DOCUMENT SEARCH: Specialized tool for searching within user documents using raw content access with enterprise parse cache. Supports full-text search and in-document find with regex/context windows. Semantic/RAG search is disabled in this mode.',
		parameters: {
			type: 'object',
			properties: {
                searchType: {
                    type: 'string',
                    enum: ['fulltext', 'find_in_document'],
                    description: 'Type of search: fulltext (keyword search across accessible content), find_in_document (search within specific document).',
                    default: 'fulltext',
                },
				query: {
					type: 'string',
					description: 'Search query or question. Required for all search types.',
				},
				// RAG and Semantic search parameters
				maxResults: {
					type: 'integer',
					description: 'Maximum number of results to return.',
					default: 10,
					minimum: 1,
					maximum: 50,
				},
				includeContext: {
					type: 'boolean',
					description: 'Include surrounding context for search results.',
					default: true,
				},
				// Find in document parameters
				documentId: {
					type: 'string',
					description: 'Document ID for find_in_document searches. Required when searchType is find_in_document.',
				},
				searchMode: {
					type: 'string',
					enum: ['exact', 'fuzzy', 'regex'],
					description: 'Search mode for find_in_document: exact (precise matches), fuzzy (approximate matches), regex (pattern matching).',
					default: 'fuzzy',
				},
				contextWindow: {
					type: 'integer',
					description: 'Number of characters to include around each match for context.',
					default: 500,
					minimum: 100,
					maximum: 2000,
				},
				caseSensitive: {
					type: 'boolean',
					description: 'Whether the search should be case sensitive.',
					default: false,
				},
				highlightMatches: {
					type: 'boolean',
					description: 'Include highlighted text showing exact matches.',
					default: true,
				},
				// Filtering parameters
				documentTypes: {
					type: 'array',
					items: { type: 'string' },
					description: 'Filter results by document types.',
				},
				clientId: {
					type: 'string',
					description: 'Filter results for specific client.',
				},
				homeId: {
					type: 'string',
					description: 'Filter results for specific property.',
				},
				dateRange: {
					type: 'object',
					properties: {
						start: { type: 'string', description: 'Start date (ISO format)' },
						end: { type: 'string', description: 'End date (ISO format)' }
					},
					description: 'Filter results by date range.',
				},
			},
			required: ['searchType', 'query'],
		},
	},
};

// Type definitions for handlers
interface UserDocumentsParams {
	operation: 'list' | 'get_content' | 'get_info';
	documentId?: string;
	documentTypes?: string[];
	clientId?: string;
	homeId?: string;
	limit?: number;
	sortBy?: string;
	chunkIndex?: number;
	sectionIndex?: number;
	retrievalMode?: 'auto' | 'vector_chunks' | 'raw_sections' | 'raw_full';
	maxTokens?: number;
	contentFormat?: 'raw' | 'structured' | 'summary';
	includeMetadata?: boolean;
	includeChunkInfo?: boolean;
}

interface UserDocumentsSearchParams {
	searchType: 'semantic' | 'fulltext' | 'find_in_document' | 'rag_query';
	query: string;
	maxResults?: number;
	includeContext?: boolean;
	documentId?: string;
	searchMode?: 'exact' | 'fuzzy' | 'regex';
	contextWindow?: number;
	caseSensitive?: boolean;
	highlightMatches?: boolean;
	documentTypes?: string[];
	clientId?: string;
	homeId?: string;
	dateRange?: { start: string; end: string };
}

/**
 * Create document sections for large documents
 */
function createDocumentSections(content: string): {
	sectionInfo: {
		sectionIndex: number;
		startChar: number;
		endChar: number;
		length: number;
		preview: string;
	}[];
	totalSections: number;
} {
	const MAX_SECTION_SIZE = 100000; // 100k characters per section
	const PREVIEW_LENGTH = 200; // Characters for section preview
	
	if (content.length <= MAX_SECTION_SIZE) {
		// Small document - single section
		return {
			sectionInfo: [{
				sectionIndex: 0,
				startChar: 0,
				endChar: content.length,
				length: content.length,
				preview: content.substring(0, Math.min(PREVIEW_LENGTH, content.length)) + 
						(content.length > PREVIEW_LENGTH ? '...' : '')
			}],
			totalSections: 1
		};
	}
	
	// Large document - create sections
	const sections = [];
	let currentStart = 0;
	let sectionIndex = 0;
	
	while (currentStart < content.length) {
		const proposedEnd = Math.min(currentStart + MAX_SECTION_SIZE, content.length);
		let actualEndChar = proposedEnd;
		
		// If this isn't the last section, try to find a natural break point
		if (proposedEnd < content.length) {
			// Look for natural break points within the last 1000 characters
			const searchStart = Math.max(currentStart, proposedEnd - 1000);
			const searchText = content.substring(searchStart, proposedEnd);
			
			// Look for paragraph breaks first
			const paragraphBreak = searchText.lastIndexOf('\n\n');
			if (paragraphBreak > 0) {
				actualEndChar = searchStart + paragraphBreak + 2;
			} else {
				// Look for sentence endings
				const sentenceBreaks = searchText.match(/[.!?]\s+/g);
				if (sentenceBreaks) {
					const lastSentenceMatch = [...searchText.matchAll(/[.!?]\s+/g)];
					if (lastSentenceMatch.length > 0) {
						const lastMatch = lastSentenceMatch[lastSentenceMatch.length - 1];
						actualEndChar = searchStart + lastMatch.index! + lastMatch[0].length;
					}
				}
			}
		}
		
		const sectionContent = content.substring(currentStart, actualEndChar);
		const preview = sectionContent.substring(0, PREVIEW_LENGTH).trim() + 
						(sectionContent.length > PREVIEW_LENGTH ? '...' : '');
		
		sections.push({
			sectionIndex,
			startChar: currentStart,
			endChar: actualEndChar,
			length: actualEndChar - currentStart,
			preview
		});
		
		currentStart = actualEndChar;
		sectionIndex++;
	}
	
	return {
		sectionInfo: sections,
		totalSections: sections.length
	};
}

/**
 * Get specific section content from a document
 */
function getDocumentSection(content: string, sectionIndex: number): {
	sectionContent: string;
	sectionInfo: {
		sectionIndex: number;
		startChar: number;
		endChar: number;
		length: number;
		totalLength: number;
	};
	error?: string;
} {
	const sections = createDocumentSections(content);
	
	if (sectionIndex < 0 || sectionIndex >= sections.totalSections) {
		return {
			sectionContent: '',
			sectionInfo: {
				sectionIndex: -1,
				startChar: -1,
				endChar: -1,
				length: 0,
				totalLength: content.length
			},
			error: `Invalid section index ${sectionIndex}. Document has ${sections.totalSections} sections (0-${sections.totalSections - 1}).`
		};
	}
	
	const section = sections.sectionInfo[sectionIndex];
	const sectionContent = content.substring(section.startChar, section.endChar);
	
	return {
		sectionContent,
		sectionInfo: {
			sectionIndex: section.sectionIndex,
			startChar: section.startChar,
			endChar: section.endChar,
			length: section.length,
			totalLength: content.length
		}
	};
}

/**
 * ENTERPRISE ENHANCED: Read raw document content with LlamaParse caching + robust fallbacks
 * 
 * PRIORITY CHAIN:
 * 1. Check enterprise cache for previously parsed results (FASTEST)
 * 2. Use LlamaAttachmentParsing with images disabled (PRIMARY)
 * 3. Fall back to existing robust parsing methods (RELIABILITY)
 */
async function readRawDocumentContent(document: any, sectionIndex?: number): Promise<{ 
	content: string; 
	method: string; 
	sections?: any[];
	totalSections?: number;
	isLargeDocument?: boolean;
	currentSection?: number;
	error?: string;
	cacheHit?: boolean;
	processingTime?: number;
}> {
	const startTime = Date.now();
	const requestId = `RAW_READ_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
	
	try {
		// Validate file reference early
		if (!document || !document.fileReference || typeof document.fileReference !== 'string') {
			return {
				content: '',
				method: 'error',
				error: 'Missing file reference for document; cannot resolve file path',
				processingTime: Date.now() - startTime,
			};
		}
		// Get file path (ensure local cache if remote storage)
		const filePath = await fileStorage.getLocalFilePath(document.fileReference);
		
		// Check if file exists
		try {
			await fs.access(filePath, fs.constants.F_OK);
		} catch (error) {
			return {
				content: '',
				method: 'error',
				error: `File not found: ${document.fileReference}`,
				processingTime: Date.now() - startTime
			};
		}

		// Read file buffer for cache integrity checking and parsing
		const fileBuffer = await fs.readFile(filePath);
		const fileExtension = path.extname(filePath).toLowerCase();

		logger.info(`[${requestId}] Processing document ${document.id} (${document.name}) via enterprise parsing chain`);

		// PHASE 1: CHECK ENTERPRISE CACHE FIRST
		const cachedResult = await documentParseCacheService.getCachedResult(document.id, fileBuffer);
		
		if (cachedResult && cachedResult.extractedText && cachedResult.isValid) {
			logger.info(`[${requestId}] CACHE HIT: Using cached result from ${cachedResult.parsingMethod}`, {
				hitCount: cachedResult.cacheHitCount,
				textLength: cachedResult.textLength,
				cacheAge: Math.floor((Date.now() - cachedResult.createdAt.getTime()) / (1000 * 60 * 60 * 24)) // days
			});

			// Handle section-specific retrieval for cached content
			const sections = createDocumentSections(cachedResult.extractedText);
			
			if (sectionIndex !== undefined) {
				const sectionResult = getDocumentSection(cachedResult.extractedText, sectionIndex);
				if (sectionResult.error) {
					return {
						content: '',
						method: 'error',
						error: sectionResult.error,
						sections: sections.sectionInfo,
						totalSections: sections.totalSections,
						isLargeDocument: sections.totalSections > 1,
						cacheHit: true,
						processingTime: Date.now() - startTime
					};
				}
				
				return {
					content: sectionResult.sectionContent,
					method: cachedResult.parsingMethod + '_cached_section',
					sections: sections.sectionInfo,
					totalSections: sections.totalSections,
					isLargeDocument: sections.totalSections > 1,
					currentSection: sectionIndex,
					cacheHit: true,
					processingTime: Date.now() - startTime
				};
			}
			
			// For large documents without specific section, return section overview
			if (sections.totalSections > 1) {
				const overview = `Document Overview (${sections.totalSections} sections, ${cachedResult.extractedText.length} total characters) [CACHED]
				
Available Sections:
${sections.sectionInfo.map(s => 
	`Section ${s.sectionIndex}: ${s.length} characters
	Preview: ${s.preview}`
).join('\n\n')}

[Use sectionIndex parameter to retrieve specific sections]`;
				
				return {
					content: overview,
					method: cachedResult.parsingMethod + '_cached_overview',
					sections: sections.sectionInfo,
					totalSections: sections.totalSections,
					isLargeDocument: true,
					cacheHit: true,
					processingTime: Date.now() - startTime
				};
			}
			
			// Small document - return full cached content
			return { 
				content: cachedResult.extractedText,
				method: cachedResult.parsingMethod + '_cached',
				sections: sections.sectionInfo,
				totalSections: sections.totalSections,
				isLargeDocument: false,
				cacheHit: true,
				processingTime: Date.now() - startTime
			};
		}

		// PHASE 2: PRIMARY PARSING WITH LLAMAATTACHMENTPARSING (IMAGES DISABLED)
		logger.info(`[${requestId}] Cache miss - attempting LlamaParse with images disabled`);
		
		let content = '';
		let method = 'unknown';
		let processingErrors: any[] = [];
		
		try {
			const llamaParseStartTime = Date.now();
			
			// Call LlamaAttachmentParsing with images disabled for user-docs tool
			// Create a MessageAttachment-compatible object for processing
            const attachmentForProcessing: any = {
				id: document.id,
				type: 'file',
				name: document.name,
				originalName: document.name,
				mimeType: document.mimetype || 'application/octet-stream',
                filePath: filePath, // Ensure parser can resolve
                fileReference: document.fileReference,
				size: fileBuffer.length,
				metadata: {
					source: 'user_docs_tool',
					userId: document.realtorId,
					documentId: document.id
				}
			};
			
            const llamaResult = await llamaAttachmentParsingService.processAttachmentsWithLlamaParse(
				[attachmentForProcessing], 
				{
					extractImages: false, // CRITICAL: Disable images for user-docs tool usage
					enableOcr: true,
					preferLibreOffice: false,
					optimizeForClaude: true
				}
			);

			const llamaProcessingTime = Date.now() - llamaParseStartTime;

            if (llamaResult && llamaResult.length > 0) {
				// Extract text content from processed attachments
				const textAttachments = llamaResult.filter((att: any) => att.type === 'text');
				
				if (textAttachments.length > 0) {
                    const nonFallbackTexts = textAttachments.filter((att: any) => att.metadata?.extractionMethod !== 'fallback');
                    if (nonFallbackTexts.length > 0) {
                        const chosen = nonFallbackTexts;
                        content = chosen.map((att: any) => att.content).join('\n\n');
                        method = 'llama_parse';
					
                        logger.info(`[${requestId}] LlamaParse SUCCESS: Extracted ${content.length} characters`, {
                            textAttachments: chosen.length,
                            processingTime: llamaProcessingTime
                        });

                        // Store in cache for future use
                        await documentParseCacheService.storeParsedResult({
                            documentId: document.id,
                            fileBuffer,
                            fileName: document.name,
                            mimeType: document.mimetype || 'application/octet-stream',
                            extractedText: content,
                            extractedImages: [], // Images disabled for user-docs
                            parsingMethod: 'llama_parse',
                            parsingVersion: '1.0',
                            processingTimeMs: llamaProcessingTime,
                            confidenceScore: 0.9, // High confidence for LlamaParse
                            processingErrors: []
                        });

                        logger.info(`[${requestId}] LlamaParse result cached for future requests`);
                    } else {
                        // Only fallback text from parser; leave content empty to trigger native fallbacks below
                        logger.warn(`[${requestId}] LlamaParse returned only fallback text; proceeding to native fallbacks`);
                    }
					
                } else {
					processingErrors.push('LlamaParse succeeded but no text content extracted');
					logger.warn(`[${requestId}] LlamaParse succeeded but no text content found`);
				}
			} else {
				processingErrors.push('LlamaParse failed: No results returned');
				logger.warn(`[${requestId}] LlamaParse failed: No results returned`);
			}
		} catch (llamaError: any) {
			processingErrors.push(`LlamaParse exception: ${llamaError.message}`);
			logger.warn(`[${requestId}] LlamaParse exception: ${llamaError.message}`);
		}

		// PHASE 3: ROBUST FALLBACK METHODS (EXISTING IMPLEMENTATIONS)
		if (!content || content.trim().length === 0) {
			logger.info(`[${requestId}] LlamaParse yielded no content - falling back to legacy parsing methods`);

			// Maintain all existing parsing logic as robust fallbacks
			if (fileExtension === '.pdf') {
				try {
					// Direct PDF parsing using pdf-parse
					const pdfData = await PDFParser(fileBuffer);
					content = pdfData.text;
					method = 'pdf_parse_fallback';
					logger.info(`[${requestId}] PDF fallback extraction: ${content.length} characters`);
				} catch (pdfError: any) {
					processingErrors.push(`PDF parsing failed: ${pdfError.message}`);
					content = `[PDF content extraction failed: ${pdfError.message}]`;
					method = 'pdf_error';
				}
			} else if (['.xlsx', '.xls'].includes(fileExtension)) {
				try {
					// Direct Excel parsing using ExcelJS
					const workbook = new ExcelJS.Workbook();
					await workbook.xlsx.readFile(filePath);
					let excelContent = '';
					
					workbook.eachSheet((worksheet, sheetIndex) => {
						excelContent += `\n--- Sheet ${sheetIndex}: ${worksheet.name} ---\n`;
						worksheet.eachRow((row, rowNumber) => {
							const rowValues = row.values as any[];
							if (rowValues && rowValues.length > 1) { // Skip empty rows
								const cellValues = rowValues.slice(1).map(cell => 
									cell?.toString?.() || ''
								).filter(val => val.trim());
								if (cellValues.length > 0) {
									excelContent += cellValues.join('\t') + '\n';
								}
							}
						});
					});
					
					content = excelContent;
					method = 'excel_js_fallback';
					logger.info(`[${requestId}] Excel fallback extraction: ${content.length} characters`);
				} catch (excelError: any) {
					processingErrors.push(`Excel parsing failed: ${excelError.message}`);
					content = `[Excel content extraction failed: ${excelError.message}]`;
					method = 'excel_error';
				}
			} else if (fileExtension === '.docx') {
				try {
					// Prefer mammoth for DOCX extraction
					const result = await mammoth.extractRawText({ path: filePath });
					content = (result && result.value) ? result.value : '';
					if (!content || !content.trim()) {
						// Fallback to HTML then strip tags if raw text empty
						const htmlRes = await mammoth.convertToHtml({ path: filePath });
						const html = htmlRes && (htmlRes as any).value ? (htmlRes as any).value : '';
						content = html
							.replace(/<\/?(script|style)[^>]*>/gi, ' ')
							.replace(/<br\s*\/?\s*>/gi, '\n')
							.replace(/<[^>]+>/g, ' ')
							.replace(/&nbsp;/g, ' ')
							.replace(/\s+/g, ' ')
							.trim();
					}
					method = 'mammoth_fallback';
					logger.info(`[${requestId}] DOCX mammoth fallback extraction: ${content.length} characters`);
				} catch (wordError: any) {
					processingErrors.push(`DOCX parsing failed: ${wordError.message}`);
					// Final fallback: attempt safe buffer decode (may still be noisy)
					try {
						const utf8 = fileBuffer.toString('utf8').replace(/[^\x20-\x7E\n\r\t]/g, '');
						content = utf8.substring(0, 20000); // cap
						method = 'word_fallback_utf8';
					} catch (bufErr: any) {
						content = `[Word document content extraction failed: ${wordError.message}]`;
						method = 'word_error';
					}
				}
			} else if (fileExtension === '.doc') {
				try {
					const extractor = new (WordExtractor as any)();
					const extracted = await extractor.extract(filePath);
					content = (extracted && extracted.getBody) ? extracted.getBody() : (extracted?.text || '');
					method = 'word_extractor_fallback';
					logger.info(`[${requestId}] DOC WordExtractor fallback extraction: ${content.length} characters`);
				} catch (docErr: any) {
					processingErrors.push(`DOC parsing failed: ${docErr.message}`);
					content = `[Legacy Word (.doc) extraction failed: ${docErr.message}]`;
					method = 'word_error';
				}
			} else {
				try {
					// For other text files, read as plain text
					content = fileBuffer.toString('utf8');
					method = 'fs_read_fallback';
					logger.info(`[${requestId}] Text file fallback extraction: ${content.length} characters`);
				} catch (textError: any) {
					processingErrors.push(`Text parsing failed: ${textError.message}`);
					content = `[Text extraction failed: ${textError.message}]`;
					method = 'text_error';
				}
			}

			// Cache fallback results if successful
			if (content && content.trim() && !method.endsWith('_error')) {
				const fallbackProcessingTime = Date.now() - startTime;
				await documentParseCacheService.storeParsedResult({
					documentId: document.id,
					fileBuffer,
					fileName: document.name,
					mimeType: document.mimetype || 'application/octet-stream',
					extractedText: content,
					extractedImages: [], // No images from fallback methods
					parsingMethod: method as any,
					parsingVersion: '1.0',
					processingTimeMs: fallbackProcessingTime,
					confidenceScore: 0.7, // Lower confidence for fallback methods
					processingErrors
				});
				
				logger.info(`[${requestId}] Fallback parsing result cached: method=${method}`);
			}
		}

		// Handle section-specific retrieval for parsed content
		const sections = createDocumentSections(content);
		const totalProcessingTime = Date.now() - startTime;
		
		if (sectionIndex !== undefined) {
			// Return specific section content
			const sectionResult = getDocumentSection(content, sectionIndex);
			if (sectionResult.error) {
				return {
					content: '',
					method: 'error',
					error: sectionResult.error,
					sections: sections.sectionInfo,
					totalSections: sections.totalSections,
					isLargeDocument: sections.totalSections > 1,
					cacheHit: false,
					processingTime: totalProcessingTime
				};
			}
			
			return {
				content: sectionResult.sectionContent,
				method: method + '_section',
				sections: sections.sectionInfo,
				totalSections: sections.totalSections,
				isLargeDocument: sections.totalSections > 1,
				currentSection: sectionIndex,
				cacheHit: false,
				processingTime: totalProcessingTime
			};
		}
		
		// For large documents without specific section, return section overview
		if (sections.totalSections > 1) {
			const overview = `Document Overview (${sections.totalSections} sections, ${content.length} total characters) [${method.toUpperCase()}]
			
Available Sections:
${sections.sectionInfo.map(s => 
	`Section ${s.sectionIndex}: ${s.length} characters
	Preview: ${s.preview}`
).join('\n\n')}

[Use sectionIndex parameter to retrieve specific sections]`;
			
			return {
				content: overview,
				method: method + '_overview',
				sections: sections.sectionInfo,
				totalSections: sections.totalSections,
				isLargeDocument: true,
				cacheHit: false,
				processingTime: totalProcessingTime
			};
		}
		
		// Small document - return full content
		return { 
			content, 
			method,
			sections: sections.sectionInfo,
			totalSections: sections.totalSections,
			isLargeDocument: false,
			cacheHit: false,
			processingTime: totalProcessingTime
		};

	} catch (error: any) {
		logger.error(`[${requestId}] Enterprise document parsing failed: ${error.message}`, error);
		
		return {
			content: '',
			method: 'error',
			error: `Enterprise document reading failed: ${error.message}`,
			processingTime: Date.now() - startTime,
			cacheHit: false
		};
	}
}

/**
 * Handler for the main User Documents tool - ENTERPRISE ENHANCED
 */
export async function handleUserDocuments(
	params: UserDocumentsParams,
	userId: string,
): Promise<string> {
	const requestId = `DOCS-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
	const startTime = Date.now();
	
	try {
		// Enterprise security and validation
		if (!userId) {
			metricsCollector.recordRequest('user_documents', Date.now() - startTime, true, 'Authentication required');
			return JSON.stringify({
				success: false,
				error: 'Authentication required',
				errorCode: 'AUTH_REQUIRED',
				requestId
			});
		}

		// Rate limiting
		if (!rateLimiter.isAllowed(userId)) {
			const remaining = rateLimiter.getRemainingRequests(userId);
			metricsCollector.recordRequest('user_documents', Date.now() - startTime, true, 'Rate limit exceeded');
			logger.warn(`[USER_DOCS:${requestId}] Rate limit exceeded for user ${userId}`);
			return JSON.stringify({
				success: false,
				error: 'Rate limit exceeded',
				errorCode: 'RATE_LIMIT_EXCEEDED',
				message: `Too many requests. Try again later. Remaining requests: ${remaining}`,
				retryAfter: 60,
				requestId
			});
		}

		// Input validation and sanitization
		const validation = validateAndSanitizeInput(params, ['operation'], 10000);
		if (!validation.isValid) {
			metricsCollector.recordRequest('user_documents', Date.now() - startTime, true, 'Invalid input');
			return JSON.stringify({
				success: false,
				error: 'Invalid input parameters',
				errorCode: 'INVALID_INPUT',
				details: validation.errors,
				requestId
			});
		}

		logger.info(`[USER_DOCS:${requestId}] Operation: ${params.operation}, User: ${userId}, Circuit: ${circuitBreaker.getStatus().state}`);
		
		// Circuit breaker protection
		const result = await circuitBreaker.execute(async () => {
			return await retryWithBackoff(async () => {
				return await executeUserDocumentsOperation(validation.sanitized, userId, requestId, startTime);
			}, 3, 1000, `user_documents_${params.operation}`);
		});

		// Record successful operation
		metricsCollector.recordRequest('user_documents', Date.now() - startTime, false);
		
		return result;

	} catch (error: any) {
		// Enhanced error handling with enterprise features
		const responseTime = Date.now() - startTime;
		const errorMessage = error instanceof Error ? error.message : String(error);
		
		metricsCollector.recordRequest('user_documents', responseTime, true, errorMessage);
		
		logger.error(`[USER_DOCS:${requestId}] Enterprise error handling:`, {
			error: errorMessage,
			responseTime,
			circuitBreakerStatus: circuitBreaker.getStatus(),
			params: { ...params, userId: '[REDACTED]' }
		});

		// Return structured error response
		return JSON.stringify({
			success: false,
			error: 'Operation failed',
			errorCode: 'OPERATION_FAILED',
			message: 'An error occurred while processing the document operation.',
			requestId,
			responseTime,
			retryRecommended: error.message?.includes('timeout') || error.message?.includes('unavailable'),
			supportReference: requestId
		});
	}
}

/**
 * Core operation executor (extracted for enterprise wrapper)
 */
async function executeUserDocumentsOperation(
	params: UserDocumentsParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	// Check if system documents are still loading for operations that might use system knowledge (fail-safe)
	const statusError = await safeStatusCheck('User Documents', 'system-documents-check', async () => {
		if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
			const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
			const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
			return createSystemMaintenanceError('Document Operations', maintenanceMessage, params.operation, estimatedWaitTime);
		}
		return null;
	});

	if (statusError) {
		logger.info(`[USER_DOCS:${requestId}] System documents loading, returning standardized maintenance message`);
		return JSON.stringify(statusError);
	}

	switch (params.operation) {
		case 'list':
			return await handleListDocuments(params, userId, requestId, startTime);
		case 'get_content':
			return await handleGetDocumentContent(params, userId, requestId, startTime);
		case 'get_info':
			return await handleGetDocumentInfo(params, userId, requestId, startTime);
		default:
			return JSON.stringify({
				success: false,
				error: 'Invalid operation',
				errorCode: 'INVALID_OPERATION',
				message: 'Operation must be one of: list, get_content, get_info',
				requestId
			});
	}
}

/**
 * Handler for User Documents Search tool - ENTERPRISE ENHANCED
 */
export async function handleUserDocumentsSearch(
	params: UserDocumentsSearchParams,
	userId: string,
): Promise<string> {
	const requestId = `SEARCH-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
	const startTime = Date.now();
	
	try {
		// Enterprise security and validation
		if (!userId) {
			metricsCollector.recordRequest('user_documents_search', Date.now() - startTime, true, 'Authentication required');
			return JSON.stringify({
				success: false,
				error: 'Authentication required',
				errorCode: 'AUTH_REQUIRED',
				requestId
			});
		}

		// Rate limiting
		if (!rateLimiter.isAllowed(userId)) {
			const remaining = rateLimiter.getRemainingRequests(userId);
			metricsCollector.recordRequest('user_documents_search', Date.now() - startTime, true, 'Rate limit exceeded');
			logger.warn(`[DOC_SEARCH:${requestId}] Rate limit exceeded for user ${userId}`);
			return JSON.stringify({
				success: false,
				error: 'Rate limit exceeded',
				errorCode: 'RATE_LIMIT_EXCEEDED',
				message: `Too many requests. Try again later. Remaining requests: ${remaining}`,
				retryAfter: 60,
				requestId
			});
		}

		// Input validation and sanitization
		const validation = validateAndSanitizeInput(params, ['searchType', 'query'], 2000);
		if (!validation.isValid) {
			metricsCollector.recordRequest('user_documents_search', Date.now() - startTime, true, 'Invalid input');
			return JSON.stringify({
				success: false,
				error: 'Invalid input parameters',
				errorCode: 'INVALID_INPUT',
				details: validation.errors,
				requestId
			});
		}

		logger.info(`[DOC_SEARCH:${requestId}] Search type: ${params.searchType} | Query: "${params.query}" | User: ${userId} | Circuit: ${circuitBreaker.getStatus().state}`);
		
		// Circuit breaker protection
		const result = await circuitBreaker.execute(async () => {
			return await retryWithBackoff(async () => {
				return await executeUserDocumentsSearchOperation(validation.sanitized, userId, requestId, startTime);
			}, 3, 1000, `user_documents_search_${params.searchType}`);
		});

		// Record successful operation
		metricsCollector.recordRequest('user_documents_search', Date.now() - startTime, false);
		
		return result;

	} catch (error: any) {
		// Enhanced error handling with enterprise features
		const responseTime = Date.now() - startTime;
		const errorMessage = error instanceof Error ? error.message : String(error);
		
		metricsCollector.recordRequest('user_documents_search', responseTime, true, errorMessage);
		
		logger.error(`[DOC_SEARCH:${requestId}] Enterprise error handling:`, {
			error: errorMessage,
			responseTime,
			circuitBreakerStatus: circuitBreaker.getStatus(),
			params: { ...params, userId: '[REDACTED]' }
		});

		// Return structured error response
		return JSON.stringify({
			success: false,
			error: 'Search failed',
			errorCode: 'SEARCH_FAILED',
			message: 'An error occurred while searching documents.',
			requestId,
			responseTime,
			retryRecommended: error.message?.includes('timeout') || error.message?.includes('unavailable'),
			supportReference: requestId
		});
	}
}

/**
 * Core search operation executor (extracted for enterprise wrapper)
 */
async function executeUserDocumentsSearchOperation(
	params: UserDocumentsSearchParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	// Check if system documents are still loading for search operations (fail-safe)
	const statusError = await safeStatusCheck('User Documents Search', 'system-documents-check', async () => {
		if (systemDocumentLoadingState.isSystemDocumentsLoading()) {
			const maintenanceMessage = systemDocumentLoadingState.getMaintenanceMessage();
			const estimatedWaitTime = systemDocumentLoadingState.getEstimatedTimeRemainingMs();
			return createSystemMaintenanceError('Document Search', maintenanceMessage, params.searchType, estimatedWaitTime);
		}
		return null;
	});

	if (statusError) {
		logger.info(`[DOC_SEARCH:${requestId}] System documents loading, returning standardized maintenance message`);
		return JSON.stringify(statusError);
	}

	switch (params.searchType) {
		case 'semantic':
		case 'rag_query':
			return await handleSemanticSearch(params, userId, requestId, startTime);
		case 'fulltext':
			return await handleFullTextSearch(params, userId, requestId, startTime);
		case 'find_in_document':
			return await handleFindInDocument(params, userId, requestId, startTime);
		default:
			return JSON.stringify({
				success: false,
				error: 'Invalid search type',
				errorCode: 'INVALID_SEARCH_TYPE',
				message: 'Search type must be one of: semantic, fulltext, find_in_document, rag_query',
				requestId
			});
	}
}

/**
 * Export enterprise metrics for monitoring endpoints
 */
export function getEnterpriseMetrics() {
	return {
		metrics: metricsCollector.getMetrics(),
		healthStatus: metricsCollector.getHealthStatus(),
		circuitBreaker: circuitBreaker.getStatus(),
		rateLimiter: {
			windowMs: 60000,
			maxRequests: parseInt(process.env.USER_DOCS_RATE_LIMIT || '100')
		}
	};
}

/**
 * LIST DOCUMENTS HANDLER - ULTRA OPTIMIZED
 */
async function handleListDocuments(
	params: UserDocumentsParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	logger.info(`[LIST_DOCS:${requestId}] Listing documents for user: ${userId}`);

    // PERFORMANCE BOOST: Ultra-fast minimal query - only essential fields
    // Gate to AI-enabled documents only
    const whereConditions: any = {
        realtorId: userId,
        isRagEnabled: true,
    };

	if (params.documentTypes?.length) {
		whereConditions.documentType = { [Op.in]: params.documentTypes.slice(0, 5) }; // Limit filter complexity
	}

	if (params.clientId) {
		whereConditions.clientId = params.clientId;
	}

	if (params.homeId) {
		whereConditions.homeId = params.homeId;
	}

	// OPTIMIZATION: Simple sort orders only
	let order: any = [['uploadDate', 'DESC']];
	switch (params.sortBy) {
		case 'name':
			order = [['name', 'ASC']];
			break;
		case 'date_oldest':
			order = [['uploadDate', 'ASC']];
			break;
		case 'size':
			order = [['size', 'DESC']];
			break;
		case 'type':
			order = [['documentType', 'ASC']];
			break;
	}

	// ULTRA OPTIMIZATION: Minimal query with hard limits and selective attributes
	const safeLimit = Math.min(params.limit || 25, 50); // Reduced default from 50 to 25
    const documents = await Document.findAll({
		where: whereConditions,
		attributes: [
			'id', 'name', 'documentType', 'size', 'mimetype', 
            'uploadDate', 'lastModifiedDate', 'isRagEnabled',
            'clientId', 'homeId', 'ragMetadata'
		],
		// PERFORMANCE: Skip expensive joins - fetch separately if needed
		include: [],
		order,
		limit: safeLimit,
		// PERFORMANCE BOOST: Add database hints
		raw: false, // Keep Sequelize objects for easier handling
		logging: false, // Disable SQL logging for performance
	});

	// PERFORMANCE: Get client/home data in bulk if needed (optional optimization)
	let clientMap = new Map();
	let homeMap = new Map();
	
	if (documents.length > 0) {
		const clientIds = [...new Set(documents.map(d => d.clientId).filter((v): v is string => typeof v === 'string'))];
		const homeIds = [...new Set(documents.map(d => d.homeId).filter((v): v is string => typeof v === 'string'))];
		
		// Parallel fetch for better performance
		const [clients, homes] = await Promise.all([
			clientIds.length ? db.Client.findAll({
				where: { id: { [Op.in]: clientIds as string[] } },
				attributes: ['id', 'fullName'],
				logging: false
			}) : [],
			homeIds.length ? db.Home.findAll({
				where: { id: { [Op.in]: homeIds as string[] } },
				attributes: ['id', 'street', 'city', 'state'],
				logging: false
			}) : []
		]);
		
		clientMap = new Map(clients.map(c => [c.id, c]));
		homeMap = new Map(homes.map(h => [h.id, h]));
	}

	// OPTIMIZED: Faster formatting with minimal processing
	const formattedDocs = documents.map(doc => {
		const client = clientMap.get(doc.clientId);
		const home = homeMap.get(doc.homeId);
        return {
			documentId: doc.id,
			name: doc.name,
			documentType: doc.documentType,
			size: doc.size,
			mimetype: doc.mimetype,
			uploadDate: doc.uploadDate.toISOString(),
			lastModifiedDate: doc.lastModifiedDate.toISOString(),
			isRagEnabled: doc.isRagEnabled,
			client: client ? { id: client.id, name: client.fullName } : undefined,
			home: home ? {
				id: home.id,
				address: `${home.street || ''} ${home.city || ''} ${home.state || ''}`.trim()
			} : undefined,
            hasContent: true // Raw content can be parsed on-demand via cache/parsers
		};
	});

	// PERFORMANCE: Simplified summary calculation
	const result = {
		documents: formattedDocs,
		summary: {
			totalFound: formattedDocs.length,
			documentsWithContent: formattedDocs.reduce((count, d) => count + (d.hasContent ? 1 : 0), 0),
			documentTypes: [...new Set(formattedDocs.map(d => d.documentType))].slice(0, 10), // Limit for performance
			processingTimeMs: Date.now() - startTime,
		},
	};

	logger.info(`[LIST_DOCS:${requestId}] Found ${formattedDocs.length} documents | ${Date.now() - startTime}ms`);
	return JSON.stringify({
		success: true,
		result,
		requestId,
	});
}

/**
 * GET DOCUMENT CONTENT HANDLER - Fixed to properly query vector database
 */
async function handleGetDocumentContent(
	params: UserDocumentsParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	if (!params.documentId) {
		return JSON.stringify({
			success: false,
			error: 'Document ID required',
			message: 'Please provide a valid document ID for content retrieval.',
		});
	}

	logger.info(`[GET_CONTENT:${requestId}] Getting content for document: ${params.documentId}`);

	// First verify the document exists and user has access
	const document = await Document.findOne({
		where: {
			id: params.documentId,
			realtorId: userId,
		},
		include: [
			{
				model: db.Client,
				as: 'client',
				attributes: ['id', 'fullName'],
				required: false,
			},
			{
				model: db.Home,
				as: 'home',
				attributes: ['id', 'street', 'city', 'state'],
				required: false,
			},
		],
	});

	if (!document) {
		return JSON.stringify({
			success: false,
			error: 'Document not found',
			message: 'The requested document was not found or you do not have access to it.',
		});
	}

    // RAG gating removed: raw content path is authoritative for access

	// Determine retrieval strategy based on parameters
	const retrievalMode = params.retrievalMode || 'auto';
	let documentContent = '';
	let contentSource = '';
	let sectionInfo: any = undefined;
	let vectorChunksUsed = 0;
	
	logger.info(`[GET_CONTENT:${requestId}] Using retrieval mode: ${retrievalMode}, section: ${params.sectionIndex}`);

	// Handle different retrieval modes
    // Treat vector_chunks as raw_sections (deprecated)
    const effectiveMode = (retrievalMode === 'vector_chunks') ? 'raw_sections' : retrievalMode;

    if (effectiveMode === 'raw_full' || effectiveMode === 'raw_sections' || effectiveMode === 'auto') {
		// Direct raw file access
		logger.info(`[GET_CONTENT:${requestId}] Attempting raw document content extraction for ${params.documentId}`);
		const rawResult = await readRawDocumentContent(document, params.sectionIndex);
		
		if (rawResult.content && rawResult.content.trim() && !rawResult.error) {
			documentContent = rawResult.content;
			contentSource = `raw_${rawResult.method}`;
			sectionInfo = {
				sections: rawResult.sections,
				totalSections: rawResult.totalSections,
				isLargeDocument: rawResult.isLargeDocument,
				currentSection: rawResult.currentSection
			};
			logger.info(`[GET_CONTENT:${requestId}] Successfully extracted raw content using ${rawResult.method}`);
		} else {
			return JSON.stringify({
				success: false,
				error: 'Content not available',
				message: `Raw document content could not be accessed. ${rawResult.error || 'The document may not be readable or may be corrupted.'}`,
				suggestions: [
					'Check if the document file still exists on the server',
					'Verify the document format is supported',
					'Try using vector_chunks retrieval mode instead',
					'Contact support if the document should be available'
				],
				technicalDetails: {
					rawFileResult: rawResult.error || 'Extraction failed',
					retrievalMode: retrievalMode
				}
			});
		}
    } else {
        // Should not reach here; defaulted to raw path above
    }

	// Handle chunking if content is too large
	const maxTokens = Math.min(params.maxTokens || 50000, 50000);
	const maxChars = maxTokens * 4; // Rough approximation
	const totalChunks = Math.ceil(documentContent.length / maxChars);
	const currentChunk = Math.max(0, params.chunkIndex || 0);
	
	if (currentChunk >= totalChunks) {
		return JSON.stringify({
			success: false,
			error: 'Invalid chunk index',
			message: `Chunk ${currentChunk} does not exist. Document has ${totalChunks} chunks (0-${totalChunks - 1}).`,
			availableChunks: totalChunks,
		});
	}

	// Extract the requested chunk
	const startPos = currentChunk * maxChars;
	const endPos = Math.min(startPos + maxChars, documentContent.length);
	const chunkContent = documentContent.substring(startPos, endPos);

	// Apply content formatting
	let formattedContent = chunkContent;
	let structuredSections: any[] = [];

	if (params.contentFormat === 'structured') {
		// Try to identify document structure
		const sections = extractDocumentSections(chunkContent);
		if (sections.length > 0) {
			structuredSections = sections;
			formattedContent = sections.map((s: any) => `## ${s.title}\n${s.content}`).join('\n\n');
		}
	} else if (params.contentFormat === 'summary') {
		if (document.ragMetadata?.summary) {
			formattedContent = document.ragMetadata.summary;
		} else {
			// Create a simple summary from first few paragraphs
			const paragraphs = chunkContent.split('\n\n').filter(p => p.trim().length > 50);
			formattedContent = paragraphs.slice(0, 3).join('\n\n') + (paragraphs.length > 3 ? '\n\n[Content continues...]' : '');
		}
	}

	// Build result
	const result = {
		documentId: document.id,
		name: document.name,
		documentType: document.documentType,
		content: {
			text: formattedContent,
			format: params.contentFormat || 'structured',
			tokenCount: Math.ceil(formattedContent.length / 4),
			characterCount: formattedContent.length,
			...(structuredSections.length > 0 && { structuredSections }),
		},
		chunkInfo: params.includeChunkInfo ? {
			currentChunk,
			totalChunks,
			chunkSize: maxChars,
			isComplete: totalChunks === 1 || (currentChunk === totalChunks - 1),
			nextChunkAvailable: currentChunk < totalChunks - 1,
		} : undefined,
		sectionInfo: sectionInfo ? {
			sections: sectionInfo.sections,
			totalSections: sectionInfo.totalSections,
			isLargeDocument: sectionInfo.isLargeDocument,
			currentSection: sectionInfo.currentSection,
			retrievalMode: params.retrievalMode || 'auto',
		} : undefined,
		metadata: params.includeMetadata ? {
			documentId: document.id,
			name: document.name,
			documentType: document.documentType,
			size: document.size,
			mimetype: document.mimetype,
			uploadDate: document.uploadDate.toISOString(),
			lastModifiedDate: document.lastModifiedDate.toISOString(),
            isRagEnabled: document.isRagEnabled,
			client: document.client ? {
				id: document.client.id,
				name: document.client.fullName,
			} : undefined,
			home: document.home ? {
				id: document.home.id,
				address: `${document.home.street || ''} ${document.home.city || ''} ${document.home.state || ''}`.trim(),
			} : undefined,
            contentInfo: {
				contentSource: contentSource,
				retrievalMode: params.retrievalMode || 'auto',
				...(sectionInfo && { 
					totalSections: sectionInfo.totalSections,
					isLargeDocument: sectionInfo.isLargeDocument 
				})
			}
		} : undefined,
		processingDetails: {
			retrievalTime: Date.now() - startTime,
			contentSource: contentSource,
			retrievalMode: params.retrievalMode || 'auto',
			sectionRequested: params.sectionIndex,
			vectorChunksUsed: vectorChunksUsed,
		},
	};

	logger.info(`[GET_CONTENT:${requestId}] Retrieved ${formattedContent.length} chars | Chunk ${currentChunk}/${totalChunks} | ${Date.now() - startTime}ms`);
	return JSON.stringify({
		success: true,
		result,
		requestId,
	});
}

/**
 * GET DOCUMENT INFO HANDLER - Get comprehensive document metadata
 */
async function handleGetDocumentInfo(
	params: UserDocumentsParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	if (!params.documentId) {
		return JSON.stringify({
			success: false,
			error: 'Document ID required',
			message: 'Please provide a valid document ID for info retrieval.',
		});
	}

	logger.info(`[GET_INFO:${requestId}] Getting info for document: ${params.documentId}`);

	const document = await Document.findOne({
		where: {
			id: params.documentId,
			realtorId: userId,
		},
		include: [
			{
				model: db.Client,
				as: 'client',
				attributes: ['id', 'fullName', 'email'],
				required: false,
			},
			{
				model: db.Home,
				as: 'home',
				attributes: ['id', 'street', 'city', 'state', 'zipCode'],
				required: false,
			},
		],
	});

	if (!document) {
		return JSON.stringify({
			success: false,
			error: 'Document not found',
			message: 'The requested document was not found or you do not have access to it.',
		});
	}

    // Vector/RAG info removed from info endpoint; provide cache-based capability info
    const vectorInfo: any = {
        totalChunks: 0,
        processingStatus: 'disabled',
    };

	const result = {
		documentInfo: {
			documentId: document.id,
			name: document.name,
			documentType: document.documentType,
			size: document.size,
			mimetype: document.mimetype,
			uploadDate: document.uploadDate.toISOString(),
			lastModifiedDate: document.lastModifiedDate.toISOString(),
			isRagEnabled: document.isRagEnabled,
			accessLevel: 'owner' as const,
		},
		associations: {
			client: document.client ? {
				id: document.client.id,
				name: document.client.fullName,
				email: document.client.email,
			} : undefined,
			home: document.home ? {
				id: document.home.id,
				address: `${document.home.street || ''} ${document.home.city || ''} ${document.home.state || ''}`.trim(),
				city: document.home.city,
				state: document.home.state,
				zipCode: document.home.zipCode,
			} : undefined,
		},
		processingInfo: {
            ragMetadata: {},
            vectorDatabase: vectorInfo,
		},
		capabilities: {
            canGetContent: true,
            canSearch: true,
            estimatedContentLength: undefined,
		},
		processingTime: Date.now() - startTime,
	};

	logger.info(`[GET_INFO:${requestId}] Retrieved info for document ${params.documentId} | ${Date.now() - startTime}ms`);
	return JSON.stringify({
		success: true,
		result,
		requestId,
	});
}

/**
 * SEMANTIC/RAG SEARCH HANDLER
 */
// Semantic/RAG search disabled; function retained to guard against accidental calls
async function handleSemanticSearch(
    params: UserDocumentsSearchParams,
    userId: string,
    requestId: string,
    startTime: number
): Promise<string> {
    logger.info(`[SEMANTIC_SEARCH_DISABLED:${requestId}] Query: "${params.query}"`);
    return JSON.stringify({
        success: true,
        result: {
            searchResults: [],
            searchSummary: {
                query: params.query,
                totalResults: 0,
                documentsFound: 0,
                searchMethod: 'semantic_disabled',
                averageScore: null
            },
            processingTime: Date.now() - startTime
        },
        requestId
    });
}

/**
 * FULL TEXT SEARCH HANDLER
 */
async function handleFullTextSearch(
	params: UserDocumentsSearchParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	logger.info(`[FULLTEXT_SEARCH:${requestId}] Query: "${params.query}"`);
	const timing: Record<string, number> = { start: Date.now() };

	// Guard against NaN or invalid maxResults
	const requestedMax = params.maxResults && params.maxResults > 0 ? params.maxResults : 10;
	const maxResults = Math.min(requestedMax, 50);

    // Build a raw-content based full-text search over user's accessible documents
    const terms = params.query.split(/\s+/).filter(t => t.length > 0).slice(0, 5);

    // Fetch candidate documents (limit for performance)
    const candidateDocs = await Document.findAll({
        where: {
            realtorId: userId,
            isRagEnabled: true,
            ...(params.documentTypes?.length ? { documentType: { [Op.in]: params.documentTypes.slice(0, 5) } } : {}),
        },
        attributes: ['id', 'name', 'documentType', 'mimetype', 'size', 'fileReference'],
        order: [['uploadDate', 'DESC']],
        limit: Math.min(100, (params.maxResults || 10) * 5),
        logging: false,
    });

    // For each candidate, obtain raw content via cache/parsers (short-circuit on failures)
    const evaluated: Array<{
        doc: any;
        content: string;
        score: number;
    }> = [];

    for (const doc of candidateDocs) {
        try {
            // Skip if no file reference
            if (!doc.fileReference) {
                logger.warn(`[FULLTEXT_SEARCH:${requestId}] Skipping document ${doc.id} due to missing fileReference`);
                continue;
            }
            const raw = await readRawDocumentContent(doc);
            const text = raw.content || '';
            if (!text) continue;
            const textLower = text.toLowerCase();
            const queryLower = params.query.toLowerCase();
            let termHits = 0;
            for (const term of terms) {
                if (textLower.includes(term.toLowerCase())) termHits++;
            }
            const score = terms.length > 0 ? termHits / terms.length : (textLower.includes(queryLower) ? 1 : 0);
            if (score > 0 || textLower.includes(queryLower)) {
                evaluated.push({ doc, content: text, score });
            }
        } catch {
            // skip problematic docs
        }
        if (evaluated.length >= maxResults * 3) break; // stop early when enough candidates
    }

    // Sort and slice
    evaluated.sort((a, b) => b.score - a.score);
    const top = evaluated.slice(0, maxResults);

    const searchResultsTop = top.map(entry => ({
        content: params.highlightMatches ? entry.content.replace(new RegExp(escapeRegExp(params.query), 'gi'), `**${params.query}**`) : entry.content,
        score: entry.score,
        metadata: {
            documentId: entry.doc.id,
            documentName: entry.doc.name,
            documentType: entry.doc.documentType,
        },
    }));

    const documentIds = top.map(e => e.doc.id);

	let documents: any[] = [];
	if (documentIds.length) {
		documents = await Document.findAll({
			where: { id: { [Op.in]: documentIds }, realtorId: userId },
			include: [
				{ model: db.Client, as: 'client', attributes: ['id', 'fullName'], required: false },
				{ model: db.Home, as: 'home', attributes: ['id', 'street', 'city', 'state'], required: false },
			],
		});
	}
	const docMap = new Map(documents.map(doc => [doc.id, doc]));

    const searchResults = searchResultsTop;

	const result = {
		searchResults,
        searchSummary: {
            query: params.query,
            totalResults: searchResults.length,
            documentsFound: documentIds.length,
            searchMethod: 'raw_fulltext',
            termsUsed: terms,
        },
        processingTime: Date.now() - startTime,
	};

	logger.info(`[FULLTEXT_SEARCH:${requestId}] Found ${searchResults.length} results | ${result.processingTime}ms`);
	return JSON.stringify({ success: true, result, requestId });
}

/**
 * FIND IN DOCUMENT HANDLER
 */
// In-memory LRU cache for per-document raw content and combined vector content
// Limits memory usage and accelerates repeated find_in_document calls
const documentContentCache = new SimpleLRU<string>({ maxEntries: 200, ttlMs: 5 * 60 * 1000 }); // 5 minutes

async function handleFindInDocument(
	params: UserDocumentsSearchParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	if (!params.documentId) {
		return JSON.stringify({
			success: false,
			error: 'Document ID required',
			message: 'Document ID is required for find_in_document searches.',
		});
	}

	logger.info(`[FIND_IN_DOC:${requestId}] Searching "${params.query}" in document ${params.documentId}`);

	// Verify document access
	const document = await Document.findOne({
		where: {
			id: params.documentId,
			realtorId: userId,
		},
	});

	if (!document) {
		return JSON.stringify({
			success: false,
			error: 'Document not found',
			message: 'The requested document was not found or you do not have access to it.',
		});
	}

    // Try raw cache first
    const cacheKeyRaw = `raw:${params.documentId}`;
    const cachedDocContent = documentContentCache.get(cacheKeyRaw);
    let rawResult: any = { content: cachedDocContent, method: 'cache' };
    if (!cachedDocContent) {
        rawResult = await readRawDocumentContent(document);
        if (rawResult.content && rawResult.content.trim()) {
            documentContentCache.set(cacheKeyRaw, rawResult.content);
        }
    }
		
    if (rawResult.content && rawResult.content.trim() && !rawResult.error) {
			// Use raw content for search
			const documentContent = rawResult.content;
			const matches: any[] = [];
			const contextWindow = params.contextWindow || 500;
			const maxResults = Math.min(params.maxResults || 10, 50);
			const caseSensitive = params.caseSensitive || false;
			
			try {
				if (params.searchMode === 'regex') {
					const regexFlags = caseSensitive ? 'g' : 'gi';
					const regex = new RegExp(params.query, regexFlags);
					let match;
					let matchCount = 0;
					
					while ((match = regex.exec(documentContent)) !== null && matchCount < maxResults) {
						const start = Math.max(0, match.index - contextWindow);
						const end = Math.min(documentContent.length, match.index + match[0].length + contextWindow);
						const context = documentContent.substring(start, end);
						
						matches.push({
							match: match[0],
							position: match.index,
							context: params.highlightMatches ? 
								context.replace(new RegExp(match[0], regexFlags), `**${match[0]}**`) : 
								context,
							highlighted: params.highlightMatches ? 
								context.replace(new RegExp(match[0], regexFlags), `**${match[0]}**`) : 
								null
						});
						
						matchCount++;
						if (regex.lastIndex === match.index) regex.lastIndex++;
					}
				} else {
					// Exact or fuzzy search
					const searchFlags = caseSensitive ? 'g' : 'gi';
					const searchRegex = new RegExp(params.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), searchFlags);
					let match;
					let matchCount = 0;
					
					while ((match = searchRegex.exec(documentContent)) !== null && matchCount < maxResults) {
						const start = Math.max(0, match.index - contextWindow);
						const end = Math.min(documentContent.length, match.index + match[0].length + contextWindow);
						const context = documentContent.substring(start, end);
						
						matches.push({
							match: match[0],
							position: match.index,
							context: params.highlightMatches ? 
								context.replace(searchRegex, `**${match[0]}**`) : 
								context,
							highlighted: params.highlightMatches ? 
								context.replace(searchRegex, `**${match[0]}**`) : 
								null
						});
						
						matchCount++;
						if (searchRegex.lastIndex === match.index) searchRegex.lastIndex++;
					}
				}
				
				return JSON.stringify({
					success: true,
					result: {
						documentId: params.documentId,
						documentName: document.name,
						query: params.query,
						searchMode: params.searchMode,
						matches,
						searchStats: {
							totalMatches: matches.length,
							searchMethod: `find_in_document_${params.searchMode}_raw_${rawResult.method}`,
							contentSource: 'raw_document',
							documentLength: documentContent.length
						}
					}
				});
				
			} catch (searchError) {
				logger.error(`[FIND_IN_DOC:${requestId}] Raw search error:`, searchError);
				return JSON.stringify({
					success: false,
					error: 'Search failed',
					message: `Search operation failed: ${searchError instanceof Error ? searchError.message : 'Unknown error'}`
				});
			}
        } else {
            // Complete failure
            return JSON.stringify({
                success: false,
                error: 'Content not available',
                message: `Cannot search within this document as content is not available. ${rawResult.error || 'Document may not be processed yet.'}`,
            });
        }

    // Perform search based on search mode using raw content
    const documentContent = rawResult.content;
	const matches: any[] = [];
	const contextWindow = params.contextWindow || 500;
	const maxResults = Math.min(params.maxResults || 10, 50);
	const caseSensitive = params.caseSensitive || false;

	try {
		if (params.searchMode === 'exact') {
			const regex = new RegExp(escapeRegExp(params.query), caseSensitive ? 'g' : 'gi');
			let match;
			while ((match = regex.exec(documentContent)) !== null && matches.length < maxResults) {
				const matchStart = match.index;
				const contextStart = Math.max(0, matchStart - contextWindow);
				const contextEnd = Math.min(documentContent.length, matchStart + params.query.length + contextWindow);
				const context = documentContent.substring(contextStart, contextEnd);
				
				matches.push({
					match: match[0],
					position: matchStart,
					context: context,
					highlighted: params.highlightMatches ? context.replace(regex, `**${match[0]}**`) : undefined,
				});
				
				if (!regex.global) break;
			}
		} else if (params.searchMode === 'regex') {
			const regex = new RegExp(params.query, caseSensitive ? 'g' : 'gi');
			let match;
			while ((match = regex.exec(documentContent)) !== null && matches.length < maxResults) {
				const matchStart = match.index;
				const contextStart = Math.max(0, matchStart - contextWindow);
				const contextEnd = Math.min(documentContent.length, matchStart + match[0].length + contextWindow);
				const context = documentContent.substring(contextStart, contextEnd);
				
				matches.push({
					match: match[0],
					position: matchStart,
					context: context,
					highlighted: params.highlightMatches ? context.replace(regex, `**${match[0]}**`) : undefined,
				});
				
				if (!regex.global) break;
			}
		} else { // fuzzy search
			const searchTerms = params.query.toLowerCase().split(/\s+/);
			const sentences = documentContent.split(/[.!?]\s+/);
			
			for (let i = 0; i < sentences.length && matches.length < maxResults; i++) {
				const sentence = sentences[i];
				const sentenceLower = caseSensitive ? sentence : sentence.toLowerCase();
				
				const termMatches = searchTerms.filter(term => 
					sentenceLower.includes(caseSensitive ? term : term.toLowerCase())
				).length;
				
				if (termMatches > 0) {
					const relevanceScore = termMatches / searchTerms.length;
					const startPos = documentContent.indexOf(sentence);
					
					matches.push({
						match: sentence,
						position: startPos,
						context: sentence,
						relevanceScore,
						highlighted: params.highlightMatches ? highlightSearchTerms(sentence, searchTerms, caseSensitive) : undefined,
					});
				}
			}
			
			// Sort fuzzy matches by relevance
			matches.sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0));
		}
	} catch (searchError) {
		return JSON.stringify({
			success: false,
			error: 'Invalid search pattern',
			message: 'The search query contains invalid syntax for the selected search mode.',
		});
	}

    const result = {
        documentId: document!.id,
        documentName: document!.name,
		searchQuery: params.query,
		searchMode: params.searchMode || 'fuzzy',
		matches: matches.slice(0, maxResults),
		searchStats: {
			totalMatches: matches.length,
			returnedMatches: Math.min(matches.length, maxResults),
			searchTime: Date.now() - startTime,
			documentLength: documentContent.length,
			searchMethod: `find_in_document_${params.searchMode}`,
		},
	};

	logger.info(`[FIND_IN_DOC:${requestId}] Found ${matches.length} matches | ${Date.now() - startTime}ms`);
	return JSON.stringify({
		success: true,
		result,
		requestId,
	});
}

/**
 * UTILITY FUNCTIONS
 */

/**
 * Extract document sections for structured formatting
 */
function extractDocumentSections(content: string): any[] {
	const sections: any[] = [];
	const lines = content.split('\n');
	let currentSection: any = null;
	
	let i = 0;
	for (const rawLine of lines) {
		const line = rawLine.trim();
		
		// Check if line looks like a header
		if (line.match(/^[A-Z][A-Z\s]{2,}:?$/) || line.match(/^\d+\.\s+[A-Z]/)) {
			// Save previous section
			if (currentSection) {
				sections.push(currentSection);
			}
			
			// Start new section
			currentSection = {
				title: line,
				content: '',
				startPosition: content.indexOf(line),
				endPosition: content.length,
			};
		} else if (currentSection && line.length > 0) {
			currentSection.content += (currentSection.content ? '\n' : '') + line;
		}
		i++;
	}
	
	// Add final section
	if (currentSection) {
		sections.push(currentSection);
	}
	
	return sections;
}

/**
 * Escape special regex characters
 */
function escapeRegExp(string: string): string {
	return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Highlight search terms in text
 */
function highlightSearchTerms(text: string, searchTerms: string[], caseSensitive: boolean = false): string {
	let highlightedText = text;
	
	for (const term of searchTerms) {
		const flags = caseSensitive ? 'g' : 'gi';
		const regex = new RegExp(escapeRegExp(term), flags);
		highlightedText = highlightedText.replace(regex, `**${term}**`);
	}
	
	return highlightedText;
}