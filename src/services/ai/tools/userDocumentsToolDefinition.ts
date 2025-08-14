/**
 * @file userDocumentsToolDefinition.ts
 * Enterprise-Level User Documents Management System
 * Consolidated tools for comprehensive document operations with vector database integration
 * --- VERSION: 2025-07-31 - ENTERPRISE CONSOLIDATED IMPLEMENTATION ---
 */

import logger from '../../../lib/logger';
import db from '../../../models';
import { Document } from '../../../models/document.model';
import { Op } from 'sequelize';
import retrievalService from '../rag/retrievalService';
import vectorDatabaseService from '../rag/vectorDatabaseService';
import SimpleLRU from '../../ai/cache/simpleLru';
import { RealEstateIntent } from '../types';
import fileStorage from '../../../lib/fileStorage';
import * as fs from 'fs/promises';
import * as path from 'path';
import pdfService from '../../document/pdfService';
import excelService from '../../document/excelService';
import PDFParser from 'pdf-parse';
import * as ExcelJS from 'exceljs';
import systemDocumentLoadingState from '../../systemDocumentLoadingState';
import ragDocumentStatusChecker from '../../ragDocumentStatusChecker';
import { createSystemMaintenanceError, createDocumentProcessingError, safeStatusCheck } from './standardErrorResponses';
// Add robust Word parsing
import mammoth from 'mammoth';
import WordExtractor from 'word-extractor';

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
			'COMPREHENSIVE DOCUMENT OPERATIONS: Primary tool for all user document operations including content retrieval, metadata, listing, and basic document management. Supports full document content extraction (up to 50k tokens), intelligent chunking, metadata retrieval, and document listing with enterprise-level performance using vector database.',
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
					enum: ['auto', 'vector_chunks', 'raw_sections', 'raw_full'],
					description: 'Content retrieval method: auto (intelligent selection), vector_chunks (from vector DB), raw_sections (raw file sections), raw_full (complete raw file).',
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
			'ADVANCED DOCUMENT SEARCH: Specialized tool for searching within user documents using multiple search methods including RAG semantic search, full-text search, and document navigation. Supports finding specific content, semantic queries, and comprehensive document discovery.',
		parameters: {
			type: 'object',
			properties: {
				searchType: {
					type: 'string',
					enum: ['semantic', 'fulltext', 'find_in_document', 'rag_query'],
					description: 'Type of search: semantic (AI-powered meaning search), fulltext (keyword search), find_in_document (search within specific document), rag_query (comprehensive RAG search).',
					default: 'semantic',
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
 * Helper function to read raw document content as fallback when vector database doesn't have content
 */
async function readRawDocumentContent(document: any, sectionIndex?: number): Promise<{ 
	content: string; 
	method: string; 
	sections?: any[];
	totalSections?: number;
	isLargeDocument?: boolean;
	currentSection?: number;
	error?: string;
}> {
	try {
		// Get file path (ensure local cache if remote storage)
		const filePath = await fileStorage.getLocalFilePath(document.fileReference);
		
			// Check if file exists
			try {
				await fs.access(filePath, fs.constants.F_OK);
			} catch (error) {
				return {
					content: '',
					method: 'error',
					error: `File not found: ${document.fileReference}`
				};
			}

		const fileExtension = path.extname(filePath).toLowerCase();
		let content = '';
		let method = 'raw';

		// Extract content based on file type
		if (fileExtension === '.pdf') {
			try {
				// Direct PDF parsing using pdf-parse
				const buffer = await fs.readFile(filePath);
				const pdfData = await PDFParser(buffer);
				content = pdfData.text;
				method = 'pdf_extraction';
			} catch (pdfError) {
				// Fallback to basic read
				content = `[PDF content extraction failed: ${pdfError instanceof Error ? pdfError.message : 'Unknown error'}]`;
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
				method = 'excel_extraction';
			} catch (excelError) {
				content = `[Excel content extraction failed: ${excelError instanceof Error ? excelError.message : 'Unknown error'}]`;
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
				method = 'word_mammoth';
			} catch (wordError) {
				// Final fallback: attempt safe buffer decode (may still be noisy)
				try {
					const buffer = await fs.readFile(filePath);
					const utf8 = buffer.toString('utf8').replace(/[^\x20-\x7E\n\r\t]/g, '');
					content = utf8.substring(0, 20000); // cap
					method = 'word_fallback_utf8';
				} catch (bufErr) {
					content = `[Word document content extraction failed: ${wordError instanceof Error ? wordError.message : 'Unknown error'}]`;
					method = 'word_error';
				}
			}
		} else if (fileExtension === '.doc') {
			try {
				const extractor = new (WordExtractor as any)();
				const extracted = await extractor.extract(filePath);
				content = (extracted && extracted.getBody) ? extracted.getBody() : (extracted?.text || '');
				method = 'word_extractor';
			} catch (docErr) {
				content = `[Legacy Word (.doc) extraction failed: ${docErr instanceof Error ? docErr.message : 'Unknown error'}]`;
				method = 'word_error';
			}
		} else {
			try {
				// For other text files, read as plain text
				content = await fs.readFile(filePath, 'utf8');
				method = 'text_file';
			} catch (textError) {
				content = `[Text extraction failed: ${textError instanceof Error ? textError.message : 'Unknown error'}]`;
				method = 'text_error';
			}
		}

		// Handle section-specific retrieval for large documents
		const sections = createDocumentSections(content);
		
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
					isLargeDocument: sections.totalSections > 1
				};
			}
			
			return {
				content: sectionResult.sectionContent,
				method: method + '_section',
				sections: sections.sectionInfo,
				totalSections: sections.totalSections,
				isLargeDocument: sections.totalSections > 1,
				currentSection: sectionIndex
			};
		}
		
		// For large documents without specific section, return section overview
		if (sections.totalSections > 1) {
			const overview = `Document Overview (${sections.totalSections} sections, ${content.length} total characters)
			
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
				isLargeDocument: true
			};
		}
		
		// Small document - return full content
		return { 
			content, 
			method,
			sections: sections.sectionInfo,
			totalSections: sections.totalSections,
			isLargeDocument: false
		};

	} catch (error) {
		return {
			content: '',
			method: 'error',
			error: `Raw document reading failed: ${error instanceof Error ? error.message : 'Unknown error'}`
		};
	}
}

/**
 * Handler for the main User Documents tool
 */
export async function handleUserDocuments(
	params: UserDocumentsParams,
	userId: string,
): Promise<string> {
	const requestId = `DOCS-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
	logger.info(`[USER_DOCS:${requestId}] Operation: ${params.operation}`);
	
	try {
		if (!userId) {
			return JSON.stringify({
				success: false,
				error: 'Authentication required',
			});
		}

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

		const startTime = Date.now();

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
					message: 'Operation must be one of: list, get_content, get_info',
				});
		}

	} catch (error) {
		logger.error(`[USER_DOCS:${requestId}] Error:`, error);
		return JSON.stringify({
			success: false,
			error: 'Operation failed',
			message: 'An error occurred while processing the document operation.',
		});
	}
}

/**
 * Handler for User Documents Search tool
 */
export async function handleUserDocumentsSearch(
	params: UserDocumentsSearchParams,
	userId: string,
): Promise<string> {
	const requestId = `SEARCH-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`;
	logger.info(`[DOC_SEARCH:${requestId}] Search type: ${params.searchType} | Query: "${params.query}"`);
	
	try {
		if (!userId) {
			return JSON.stringify({
				success: false,
				error: 'Authentication required',
			});
		}

		if (!params.query) {
			return JSON.stringify({
				success: false,
				error: 'Search query required',
				message: 'Please provide a search query.',
			});
		}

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

		const startTime = Date.now();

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
					message: 'Search type must be one of: semantic, fulltext, find_in_document, rag_query',
				});
		}

	} catch (error) {
		logger.error(`[DOC_SEARCH:${requestId}] Error:`, error);
		return JSON.stringify({
			success: false,
			error: 'Search failed',
			message: 'An error occurred while searching documents.',
		});
	}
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
			hasContent: !!(doc.ragMetadata?.processedContent)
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

	// Check RAG processing status for the specific document (fail-safe)
	if (document.isRagEnabled) {
		const ragStatusError = await safeStatusCheck('Document Content Access', 'rag-status-check', async () => {
			const ragStatus = await ragDocumentStatusChecker.checkDocumentRagStatus(document.id);
			
			if (ragStatus.status !== 'processed') {
				logger.info(`[GET_CONTENT:${requestId}] Document ${params.documentId} RAG status: ${ragStatus.status}`);
				return createDocumentProcessingError(document.id, document.name, ragStatus, 'document content access');
			}
			return null;
		});

		if (ragStatusError) {
			return JSON.stringify(ragStatusError);
		}
	}

	// Determine retrieval strategy based on parameters
	const retrievalMode = params.retrievalMode || 'auto';
	let documentContent = '';
	let contentSource = '';
	let sectionInfo: any = undefined;
	let vectorChunksUsed = 0;
	
	logger.info(`[GET_CONTENT:${requestId}] Using retrieval mode: ${retrievalMode}, section: ${params.sectionIndex}`);

	// Handle different retrieval modes
	if (retrievalMode === 'raw_full' || retrievalMode === 'raw_sections') {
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
	} else if (retrievalMode === 'vector_chunks') {
		// Force vector database retrieval
		const filter = {
			should: [
				{
					must: [
						{ key: 'metadata.documentId', match: { value: params.documentId } },
						{
							should: [
								{ key: 'metadata.isSystemDocument', match: { value: true } },
								{ key: 'metadata.realtorId', match: { value: userId } },
								{ key: 'metadata.accessPermissions.read', match: { any: [userId] } }
							]
						}
					]
				},
				{
					must: [
						{ key: 'metadata.originalDocumentId', match: { value: params.documentId } },
						{
							should: [
								{ key: 'metadata.isSystemDocument', match: { value: true } },
								{ key: 'metadata.realtorId', match: { value: userId } },
								{ key: 'metadata.accessPermissions.read', match: { any: [userId] } }
							]
						}
					]
				}
			]
		};

		logger.info(`[GET_CONTENT:${requestId}] Querying vector database with filter for document: ${params.documentId}`);
		const vecTimeoutMs = Number(process.env.DOC_SEARCH_VECTOR_TIMEOUT_MS || 1200);
		const vectorPromise = vectorDatabaseService.filterSearch(filter, Math.min(25, Number(process.env.DOC_VECTOR_MAX_CHUNKS || 25)));
		const timeoutPromise = new Promise<any[]>(resolve => setTimeout(() => resolve([]), vecTimeoutMs));
		const vectorChunks = await Promise.race([vectorPromise, timeoutPromise]);
		logger.info(`[GET_CONTENT:${requestId}] Vector database returned ${vectorChunks.length} chunks (timeout ${vecTimeoutMs}ms)`);

		if (vectorChunks && vectorChunks.length > 0) {
			// Sort chunks by chunk index
			vectorChunks.sort((a, b) => {
				const indexA = a.metadata?.chunkIndex || 0;
				const indexB = b.metadata?.chunkIndex || 0;
				return indexA - indexB;
			});

			// Combine all chunk content
			documentContent = vectorChunks.map(chunk => chunk.content).join('\n\n');
			contentSource = 'vector_database';
			vectorChunksUsed = vectorChunks.length;
			logger.info(`[GET_CONTENT:${requestId}] Retrieved ${vectorChunks.length} chunks totaling ${documentContent.length} characters`);
		} else {
			return JSON.stringify({
				success: false,
				error: 'Vector content not available',
				message: 'This document has not been processed for vector database storage yet.',
				suggestions: [
					'Check if the document is enabled for RAG processing',
					'Wait for RAG processing to complete',
					'Try using raw_sections or raw_full retrieval mode',
					'Ensure the document was uploaded successfully'
				]
			});
		}
	} else {
		// Auto mode - try vector database first, fallback to raw
		const filter = {
			should: [
				{
					must: [
						{ key: 'metadata.documentId', match: { value: params.documentId } },
						{
							should: [
								{ key: 'metadata.isSystemDocument', match: { value: true } },
								{ key: 'metadata.realtorId', match: { value: userId } },
								{ key: 'metadata.accessPermissions.read', match: { any: [userId] } }
							]
						}
					]
				},
				{
					must: [
						{ key: 'metadata.originalDocumentId', match: { value: params.documentId } },
						{
							should: [
								{ key: 'metadata.isSystemDocument', match: { value: true } },
								{ key: 'metadata.realtorId', match: { value: userId } },
								{ key: 'metadata.accessPermissions.read', match: { any: [userId] } }
							]
						}
					]
				}
			]
		};

		logger.info(`[GET_CONTENT:${requestId}] Auto mode: Trying vector database first for document: ${params.documentId}`);
		// Add strict timeout to prevent long stalls
		const vecTimeoutMs = Number(process.env.DOC_SEARCH_VECTOR_TIMEOUT_MS || 1200);
		const vectorPromise = vectorDatabaseService.filterSearch(filter, Math.min(25, Number(process.env.DOC_VECTOR_MAX_CHUNKS || 25)));
		const timeoutPromise = new Promise<any[]>(resolve => setTimeout(() => resolve([]), vecTimeoutMs));
		const vectorChunks = await Promise.race([vectorPromise, timeoutPromise]);
		logger.info(`[GET_CONTENT:${requestId}] Vector database returned ${vectorChunks.length} chunks (timeout ${vecTimeoutMs}ms)`);

		if (vectorChunks && vectorChunks.length > 0) {
			// Sort chunks by chunk index
			vectorChunks.sort((a, b) => {
				const indexA = a.metadata?.chunkIndex || 0;
				const indexB = b.metadata?.chunkIndex || 0;
				return indexA - indexB;
			});

			// Combine all chunk content
			documentContent = vectorChunks.map(chunk => chunk.content).join('\n\n');
			contentSource = 'vector_database';
			vectorChunksUsed = vectorChunks.length;
			logger.info(`[GET_CONTENT:${requestId}] Retrieved ${vectorChunks.length} chunks totaling ${documentContent.length} characters`);
		} else {
			// Fallback to RAG metadata if available
			if (document.ragMetadata?.processedContent) {
				documentContent = document.ragMetadata.processedContent;
				contentSource = 'ragMetadata';
				logger.info(`[GET_CONTENT:${requestId}] Using RAG metadata fallback`);
			} else if (document.ragMetadata?.summary) {
				documentContent = `Document Summary:\n\n${document.ragMetadata.summary}\n\n[Note: Full content is not available. This document may need to be reprocessed for complete content extraction.]`;
				contentSource = 'summary_fallback';
				logger.warn(`[GET_CONTENT:${requestId}] Only summary available for document ${params.documentId}`);
			} else {
				// FINAL FALLBACK: Try to read raw document content directly
				logger.info(`[GET_CONTENT:${requestId}] Auto mode: Falling back to raw document content extraction for ${params.documentId}`);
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
					// Complete failure - no content available anywhere
					return JSON.stringify({
						success: false,
						error: 'Content not available',
						message: `This document content could not be accessed. ${rawResult.error || 'The document may not have been processed for AI access yet.'}`,
						suggestions: [
							'Check if the document file still exists on the server',
							'Ensure the document is enabled for RAG processing',
							'Try re-uploading the document if the issue persists',
							'Contact support if the document should be available'
						],
						technicalDetails: {
							vectorDatabaseResult: 'No content found',
							ragMetadataResult: 'No processed content',
							rawFileResult: rawResult.error || 'Extraction failed'
						}
					});
				}
			}
		}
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

	// Get vector database info
	const filter = {
		should: [
			{ key: 'metadata.documentId', match: { value: params.documentId } },
			{ key: 'metadata.originalDocumentId', match: { value: params.documentId } }
		]
	};

	const vectorResults = await vectorDatabaseService.filterSearch(filter, 10);
	
	let vectorInfo: any = {
		totalChunks: 0,
		processingStatus: 'not_processed',
	};

	if (vectorResults && vectorResults.length > 0) {
		const firstResult = vectorResults[0].metadata;
		vectorInfo = {
			totalChunks: vectorResults.length,
			processingStatus: 'processed',
			extractionMethod: firstResult.extractionMethod || 'unknown',
			keywords: firstResult.keywords || [],
			topics: firstResult.topics || [],
			summary: firstResult.summary,
			enhanced: firstResult.enhanced || {},
		};
	}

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
			ragMetadata: document.ragMetadata || {},
			vectorDatabase: vectorInfo,
		},
		capabilities: {
			canGetContent: vectorInfo.totalChunks > 0 || !!document.ragMetadata?.processedContent,
			canSearch: vectorInfo.totalChunks > 0,
			estimatedContentLength: vectorInfo.totalChunks * 1000, // rough estimate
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
async function handleSemanticSearch(
	params: UserDocumentsSearchParams,
	userId: string,
	requestId: string,
	startTime: number
): Promise<string> {
	logger.info(`[SEMANTIC_SEARCH:${requestId}] Query: "${params.query}"`);

	try {
		// Use the existing RAG retrieval service for semantic search
		const ragResults = await retrievalService.retrieveRelevantContent(
			params.query,
			'document_search' as RealEstateIntent,
			{
				limit: params.maxResults || 10,
				userId: userId,
				includeMetadata: true,
			}
		);

		// Extract unique document IDs
		const documentIds = [...new Set(ragResults.map((r: any) => 
			r.metadata.documentId || r.metadata.originalDocumentId
		).filter(Boolean))] as string[];

		// Get document metadata
		const documents = await Document.findAll({
			where: {
				id: { [Op.in]: documentIds },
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

		// Create document lookup
		const docMap = new Map(documents.map(doc => [doc.id, doc]));

		// Format results
		const searchResults = ragResults.map((result: any) => {
			const docId = result.metadata.documentId || result.metadata.originalDocumentId;
			const document = docMap.get(docId!);

			return {
				content: result.content,
				score: result.score,
				metadata: {
					documentId: docId,
					documentName: document?.name || 'Unknown Document',
					documentType: document?.documentType || 'unknown',
					chunkIndex: result.metadata.chunkIndex || 0,
					keywords: result.metadata.keywords || [],
					topics: result.metadata.topics || [],
					client: document?.client ? {
						id: document.client.id,
						name: document.client.fullName,
					} : undefined,
					home: document?.home ? {
						id: document.home.id,
						address: `${document.home.street || ''} ${document.home.city || ''} ${document.home.state || ''}`.trim(),
					} : undefined,
				},
				context: params.includeContext ? {
					surrounding: result.content,
					relevantSections: result.metadata.enhanced?.relevantSections || [],
				} : undefined,
			};
		});

		const result = {
			searchResults,
			searchSummary: {
				query: params.query,
				totalResults: searchResults.length,
				documentsFound: documentIds.length,
				searchMethod: 'semantic_rag',
				averageScore: searchResults.reduce((acc: number, r: any) => acc + r.score, 0) / searchResults.length,
			},
			processingTime: Date.now() - startTime,
		};

		logger.info(`[SEMANTIC_SEARCH:${requestId}] Found ${searchResults.length} results across ${documentIds.length} documents | ${Date.now() - startTime}ms`);
		return JSON.stringify({
			success: true,
			result,
			requestId,
		});

	} catch (error) {
		logger.error(`[SEMANTIC_SEARCH:${requestId}] Error:`, error);
		return JSON.stringify({
			success: false,
			error: 'Semantic search failed',
			message: 'An error occurred during semantic search. Please try again.',
		});
	}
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

	// Build base permission filter (server-side text filtering now possible if content indexed)
	const permissionCondition = {
		should: [
			{ key: 'metadata.isSystemDocument', match: { value: true } },
			{ key: 'metadata.realtorId', match: { value: userId } },
			{ key: 'metadata.accessPermissions.read', match: { any: [userId] } }
		]
	};

	const filter: any = { must: [permissionCondition] };
	if (params.documentTypes?.length) {
		filter.must.push({ should: params.documentTypes.map(type => ({ key: 'metadata.documentType', match: { value: type } })) });
	}

	// Server-side text filtering using query terms (split for multi-term support)
	const terms = params.query.split(/\s+/).filter(t => t.length > 0).slice(0, 5);
	if (terms.length > 0) {
		filter.must.push({ should: terms.map(t => ({ key: 'content', match: { text: t } })) });
	}

	const preliminaryLimit = Math.min(maxResults * 2, 40);
	timing.preFilterSearch = Date.now();
	// Enforce a short timeout to avoid long stalls
	const ftTimeoutMs = Number(process.env.DOC_FULLTEXT_VECTOR_TIMEOUT_MS || 1000);
	let vectorChunks = await Promise.race([
		vectorDatabaseService.filterSearch(filter, preliminaryLimit),
		new Promise<any[]>(resolve => setTimeout(() => resolve([]), ftTimeoutMs))
	]);
	timing.postFilterSearch = Date.now();

	// If zero results and we had multi terms, relax to single OR term by removing term filter and using raw fallback
	if (vectorChunks.length === 0 && terms.length > 1) {
		logger.debug(`[FULLTEXT_SEARCH:${requestId}] No results with multi-term filter, relaxing constraints`);
		const relaxedFilter: any = { must: [permissionCondition] };
		// Use only the longest term for relaxed search
		const longest = terms.sort((a,b)=>b.length-a.length)[0];
		relaxedFilter.must.push({ should: [{ key: 'content', match: { text: longest } }] });
		vectorChunks = await vectorDatabaseService.filterSearch(relaxedFilter, preliminaryLimit);
	}

	// Final fallback: if still zero, attempt simple semantic retrieval (cheap) and then filter client-side
	if (vectorChunks.length === 0) {
		logger.debug(`[FULLTEXT_SEARCH:${requestId}] Still zero after relaxation, fallback to semantic-lite retrieval`);
		try {
			const semanticFallback = await retrievalService.retrieveRelevantContent(params.query, 'document_search' as RealEstateIntent, { limit: 8, rerank: false, userId });
			vectorChunks = semanticFallback.map(r => ({ content: r.content, score: r.score, metadata: r.metadata, id: r.metadata.documentId || r.metadata.originalDocumentId || '' }));
		} catch (e) {
			logger.warn(`[FULLTEXT_SEARCH:${requestId}] Semantic fallback failed: ${e instanceof Error ? e.message : 'unknown error'}`);
		}
	}

	// Client-side scoring: simple frequency score for query terms
	const queryLower = params.query.toLowerCase();
	const scored = vectorChunks.map(chunk => {
		const textLower = chunk.content.toLowerCase();
		let termHits = 0;
		for (const term of terms) {
			if (textLower.includes(term.toLowerCase())) termHits++;
		}
		// Basic score: proportion of terms matched + length bonus truncated
		const score = terms.length > 0 ? termHits / terms.length : (textLower.includes(queryLower) ? 1 : 0);
		return { ...chunk, _score: score };
	});

	// Filter & sort
	const matchingChunks = scored
		.filter(c => c._score > 0 || c.content.toLowerCase().includes(queryLower))
		.sort((a,b)=> b._score - a._score)
		.slice(0, maxResults);

	// Collect doc IDs
	const documentIds = [...new Set(matchingChunks.map(chunk => chunk.metadata.documentId || chunk.metadata.originalDocumentId).filter(Boolean))] as string[];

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

	const searchResults = matchingChunks.map(chunk => {
		const docId = chunk.metadata.documentId || chunk.metadata.originalDocumentId;
		const document = docMap.get(docId!);
		let highlightedContent = chunk.content;
		if (params.highlightMatches) {
			const regex = new RegExp(escapeRegExp(params.query), 'gi');
			highlightedContent = highlightedContent.replace(regex, `**${params.query}**`);
		}
		return {
			content: highlightedContent,
			originalContent: chunk.content,
			score: chunk._score || 0,
			metadata: {
				documentId: docId,
				documentName: document?.name || 'Unknown Document',
				documentType: document?.documentType || 'unknown',
				chunkIndex: chunk.metadata.chunkIndex || 0,
				client: document?.client ? { id: document.client.id, name: document.client.fullName } : undefined,
				home: document?.home ? { id: document.home.id, address: `${document.home.street || ''} ${document.home.city || ''} ${document.home.state || ''}`.trim() } : undefined,
			},
		};
	});

	const result = {
		searchResults,
		searchSummary: {
			query: params.query,
			totalResults: searchResults.length,
			documentsFound: documentIds.length,
			searchMethod: 'fulltext_filtered',
			serverCandidateChunks: vectorChunks.length,
			termsUsed: terms,
			fallbackUsed: vectorChunks.length === 0 ? 'semantic' : (matchingChunks.length === 0 ? 'relaxed-filter' : undefined)
		},
		processingTime: Date.now() - startTime,
		phases: {
			filterSearchMs: timing.postFilterSearch - timing.preFilterSearch,
			totalMs: Date.now() - timing.start,
		}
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

// Try cache first (vector-combined content)
	const cacheKeyVector = `vector:${params.documentId}`;
	const cachedDocContent = documentContentCache.get(cacheKeyVector);

	// Get document content from vector database
	const filter = {
		should: [
			{ key: 'metadata.documentId', match: { value: params.documentId } },
			{ key: 'metadata.originalDocumentId', match: { value: params.documentId } }
		]
	};

	let vectorChunks: any[] = [];
	if (!cachedDocContent) {
		// Per-request degrade mode: time the vector query, bail out early if slow
		const vectorStart = Date.now();
		const vectorPromise = vectorDatabaseService.filterSearch(filter, 50);
		const timeoutMs = Number(process.env.DOC_SEARCH_VECTOR_TIMEOUT_MS || 1200);
		const timeoutPromise = new Promise<[]>(resolve => setTimeout(() => resolve([]), timeoutMs));
		vectorChunks = await Promise.race([vectorPromise, timeoutPromise]);
		const vectorDuration = Date.now() - vectorStart;
		if (vectorDuration > timeoutMs) {
			logger.warn(`[FIND_IN_DOC:${requestId}] Degrade mode: vector DB exceeded ${timeoutMs}ms (${vectorDuration}ms). Falling back.`);
		}
	}
	
	if (!vectorChunks || vectorChunks.length === 0) {
		// FALLBACK: Try to search in raw document content
		logger.info(`[FIND_IN_DOC:${requestId}] Vector content not available, attempting raw document search for ${params.documentId}`);
		// Check raw cache first
		const cacheKeyRaw = `raw:${params.documentId}`;
		const rawCached = documentContentCache.get(cacheKeyRaw);
		let rawResult: any = { content: rawCached, method: 'cache' };
		if (!rawCached) {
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
	}

	// Combine content from all chunks
	if (!cachedDocContent) {
		vectorChunks.sort((a, b) => {
			const indexA = a.metadata?.chunkIndex || 0;
			const indexB = b.metadata?.chunkIndex || 0;
			return indexA - indexB;
		});
	}

const documentContent = cachedDocContent || vectorChunks.map(chunk => chunk.content).join('\n\n');
	// Cache the combined content for subsequent searches
	if (!cachedDocContent && documentContent && documentContent.length > 0) {
		documentContentCache.set(cacheKeyVector, documentContent);
	}

	// Perform search based on search mode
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
		documentId: document.id,
		documentName: document.name,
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