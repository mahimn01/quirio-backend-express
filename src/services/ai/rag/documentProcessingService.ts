// services/rag/documentProcessingService.ts
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import { OpenAI } from 'openai';
import * as cheerio from 'cheerio';
import axios from 'axios';
import FormData from 'form-data';
import logger from '../../../lib/logger';
import vectorDatabaseService, {
	DocumentMetadata,
	VectorRecord,
} from './vectorDatabaseService';
import metadataEnhancementService from './metadataEnhancementService';

// Define Unstructured API types
interface UnstructuredElement {
	type: string;
	text: string;
	metadata: {
		filename?: string;
		filetype?: string;
		page_number?: number;
		parent_id?: string;
		[key: string]: any;
	};
	id?: string;
	coordinates?: {
		points: [number, number][];
		system: string;
	};
	element_id?: string;
}

/**
 * Configuration for document chunking
 */
interface ChunkingConfig {
	chunkSize: number;
	chunkOverlap: number;
	minChunkSize: number;
}

/**
 * Document processing service for RAG pipeline
 * Enhanced with Unstructured API for superior document parsing
 */
class DocumentProcessingService {
	private openai: OpenAI;
	private chunkingConfig: ChunkingConfig;
	private metadataEnhancementEnabled: boolean;
	private unstructuredApiKey: string;
	private unstructuredApiUrl: string;
	private fallbackToPdfJs: boolean;
	private fallbackToBasicParsing: boolean;

	constructor() {
		// Get API keys from environment
		const openaiApiKey = process.env.OPENAI_API_KEY;
		if (!openaiApiKey) {
			throw new Error('OPENAI_API_KEY environment variable is required');
		}

		// Initialize API clients
		this.openai = new OpenAI({ apiKey: openaiApiKey });

		// Unstructured API configuration
		this.unstructuredApiKey = process.env.UNSTRUCTURED_API_KEY || '';
		this.unstructuredApiUrl =
			process.env.UNSTRUCTURED_API_URL ||
			'https://api.unstructured.io/general/v0/general';
		this.fallbackToPdfJs = process.env.FALLBACK_TO_PDFJS !== 'false';
		this.fallbackToBasicParsing =
			process.env.FALLBACK_TO_BASIC_PARSING !== 'false';

		// Initialize chunking config
		this.chunkingConfig = {
			chunkSize: parseInt(process.env.CHUNK_SIZE || '1500', 10),
			chunkOverlap: parseInt(process.env.CHUNK_OVERLAP || '200', 10),
			minChunkSize: parseInt(process.env.MIN_CHUNK_SIZE || '50', 10),
		};

		// Initialize document processing with settings
		this.metadataEnhancementEnabled =
			process.env.ENABLE_METADATA_ENHANCEMENT !== 'false';

		logger.info('Document processing service initialized');
		logger.info(
			`Chunking config: size=${this.chunkingConfig.chunkSize}, overlap=${this.chunkingConfig.chunkOverlap}`,
		);
		logger.info(
			`Metadata enhancement: ${this.metadataEnhancementEnabled ? 'enabled' : 'disabled'}`,
		);
		logger.info(
			`Unstructured API: ${this.unstructuredApiKey ? 'configured' : 'not configured'}`,
		);
		logger.info(
			`Fallbacks: PDF.js=${this.fallbackToPdfJs ? 'enabled' : 'disabled'}, Basic=${this.fallbackToBasicParsing ? 'enabled' : 'disabled'}`,
		);
	}

	/**
	 * Process a document file with the Unstructured API and comprehensive fallbacks
	 * @param filePath Path to the document file
	 * @param metadata Document metadata
	 */
	async processFile(
		filePath: string,
		metadata: DocumentMetadata,
		options: {
			isSystemDocument?: boolean;
			enableEnhancedMetadata?: boolean;
		} = {},
	): Promise<void> {
		try {
			logger.info(
				`Processing file: ${filePath} for document ${metadata.documentId}`,
			);

			// Get file stats to check size
			const stats = await fs.stat(filePath);
			const fileSize = stats.size;

			// Determine file type
			const extension = path.extname(filePath).toLowerCase();
			const fileType = this.getFileTypeFromExtension(extension);

			// Add file type to metadata
			metadata.fileType = fileType;

			// Extract text from the file
			let text: string;
			let extractionMethod: string;

			// Skip Unstructured API for very large files (>10MB) to avoid timeouts
			const isLargeFile = fileSize > 10 * 1024 * 1024; // >10MB

			// Try Unstructured API first if configured and file is not too large
			if (this.unstructuredApiKey && !isLargeFile) {
				try {
					logger.info(
						`Attempting to extract text using Unstructured API for ${path.basename(filePath)}`,
					);
					const extractionResult =
						await this.extractWithUnstructuredApi(
							filePath,
							fileType,
						);
					text = extractionResult.text;
					metadata.extractionMetadata = extractionResult.metadata;
					extractionMethod = 'unstructured_api';
					logger.info(
						`Successfully extracted ${text.length} characters using Unstructured API`,
					);
				} catch (unstructuredError) {
					logger.warn(
						`Unstructured API extraction failed: ${unstructuredError instanceof Error ? unstructuredError.message : String(unstructuredError)}`,
					);

					// Fall back to other methods
					const fallbackResult =
						await this.extractWithFallbackMethods(
							filePath,
							extension,
						);
					text = fallbackResult.text;
					extractionMethod = fallbackResult.method;
				}
			} else {
				// Skip Unstructured API due to size or not configured
				if (isLargeFile) {
					logger.info(
						`Skipping Unstructured API for large file (${fileSize} bytes), using fallback methods`,
					);
				}

				// Use fallback methods directly
				const fallbackResult = await this.extractWithFallbackMethods(
					filePath,
					extension,
				);
				text = fallbackResult.text;
				extractionMethod = fallbackResult.method;
			}

			// Ensure we have some text content
			if (!text || text.trim().length === 0) {
				logger.warn(
					`No text extracted from file ${path.basename(filePath)}, using placeholder text`,
				);
				text = `[This document appears to be empty or could not be processed properly]`;
				extractionMethod = 'placeholder';
			}

			logger.info(
				`Extracted ${text.length} characters from ${path.basename(filePath)} using ${extractionMethod}`,
			);

			// Add extraction method to metadata
			metadata.extractionMethod = extractionMethod;

			// Process the extracted text
			await this.processText(text, metadata, options);
		} catch (error) {
			logger.error(`Error processing file ${filePath}:`, error);

			// Create minimal document with error information
			try {
				const errorText = `[Error processing document: ${error instanceof Error ? error.message : String(error)}. This document may need manual review.]`;
				await this.processText(
					errorText,
					{
						...metadata,
						contentError: true,
						errorMessage:
							error instanceof Error
								? error.message
								: String(error),
						extractionMethod: 'error',
					} as any,
					options,
				);
			} catch (processingError) {
				logger.error(
					`Failed to create error document entry: ${processingError instanceof Error ? processingError.message : String(processingError)}`,
				);
			}

			throw error;
		}
	}

	/**
	 * Extract text from a file using the Unstructured API
	 * @param filePath Path to the file
	 * @param fileType Type of the file
	 * @returns Extracted text and metadata
	 */
	private async extractWithUnstructuredApi(
		filePath: string,
		fileType: string,
	): Promise<{ text: string; metadata: any }> {
		try {
			logger.info(
				`Extracting content from ${filePath} using Unstructured API`,
			);

			// Read the file
			const fileData = await fs.readFile(filePath);
			const fileSize = fileData.length;

			// Adjust timeout based on file size
			let timeout = 180000; // Default 3 minutes
			if (fileSize > 5 * 1024 * 1024) {
				// > 5MB
				timeout = 300000; // 5 minutes
			}

			// Create form data
			const formData = new FormData();

			// Files must be added with proper filename
			const filename = path.basename(filePath);
			formData.append('files', Buffer.from(fileData), {
				filename,
				contentType: this.getMimeTypeForFile(fileType),
			});

			// Add simplified parameters
			formData.append('strategy', 'auto');

			// Log request details
			logger.debug(`Unstructured API request details:
	  - File: ${filename}
	  - File Type: ${fileType}
	  - File Size: ${fileData.length} bytes
	  - MIME Type: ${this.getMimeTypeForFile(fileType)}
	  - API URL: ${this.unstructuredApiUrl}
	  - Using API Key: ${this.unstructuredApiKey ? 'Yes' : 'No'}
	  - Timeout: ${timeout}ms`);

			// Make the API request with improved error handling and adjusted timeout
			try {
				const response = await axios.post(
					this.unstructuredApiUrl,
					formData,
					{
						headers: {
							...formData.getHeaders(),
							accept: 'application/json',
							'unstructured-api-key': this.unstructuredApiKey,
						},
						maxBodyLength: Infinity,
						timeout: timeout, // Use adjusted timeout
					},
				);

				// Process the response
				const elements = response.data;

				if (!Array.isArray(elements) || elements.length === 0) {
					logger.warn(
						'Unstructured API returned empty or invalid response format',
					);
					throw new Error('Invalid response from Unstructured API');
				}

				// Log success
				logger.info(
					`Unstructured API successfully processed file, returned ${elements.length} elements`,
				);

				// Extract metadata for the document
				const extractionMetadata =
					this.processUnstructuredMetadata(elements);

				// Combine elements in a structured way
				const textContent = this.combineUnstructuredElements(elements);

				return {
					text: textContent,
					metadata: extractionMetadata,
				};
			} catch (apiError: any) {
				// Enhanced error logging for API errors
				logger.error(`Unstructured API error: ${apiError.message}`);

				// If we have a response, log more details
				if (apiError.response) {
					logger.error(
						`API Response Status: ${apiError.response.status}`,
					);
					logger.error(
						`API Response Data: ${JSON.stringify(apiError.response.data || {})}`,
					);

					// For 422 errors, provide more specific information
					if (apiError.response.status === 422) {
						logger.error(
							'Unstructured API 422 Error: Unprocessable Entity - The request was well-formed but contains invalid parameters',
						);
						logger.error(
							'This could be due to unsupported file type, corrupted file, or invalid parameter combinations',
						);
					}
				}

				throw new Error(
					`Unstructured API extraction failed: ${apiError.message}`,
				);
			}
		} catch (error) {
			logger.error(
				`Error using Unstructured API: ${error instanceof Error ? error.message : String(error)}`,
			);
			throw new Error(
				`Unstructured API extraction failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	/**
	 * Process metadata from Unstructured API elements
	 */
	private processUnstructuredMetadata(elements: UnstructuredElement[]): any {
		// Extract useful metadata from the elements
		const metadata: any = {
			elementTypes: {},
			pageCount: 0,
			tables: 0,
			formFields: 0,
			images: 0,
			textSections: 0,
		};

		// Get page count
		const pages = new Set<number>();

		// Process each element
		elements.forEach((element) => {
			// Count element types
			metadata.elementTypes[element.type] =
				(metadata.elementTypes[element.type] || 0) + 1;

			// Track page numbers
			if (element.metadata?.page_number) {
				pages.add(element.metadata.page_number);
			}

			// Count specific element types
			if (element.type === 'Table') {
				metadata.tables++;
			} else if (element.type === 'FormField') {
				metadata.formFields++;
			} else if (element.type === 'Image' || element.type === 'Figure') {
				metadata.images++;
			} else if (
				element.type.includes('Text') ||
				element.type === 'NarrativeText' ||
				element.type === 'Title'
			) {
				metadata.textSections++;
			}
		});

		metadata.pageCount = pages.size;

		return metadata;
	}

	/**
	 * Combine elements from Unstructured API into coherent text
	 */
	private combineUnstructuredElements(
		elements: UnstructuredElement[],
	): string {
		// Sort elements by page number and position
		elements.sort((a, b) => {
			// First sort by page number
			const pageA = a.metadata?.page_number || 0;
			const pageB = b.metadata?.page_number || 0;

			if (pageA !== pageB) {
				return pageA - pageB;
			}

			// If on same page, sort by vertical position if available
			if (a.coordinates?.points && b.coordinates?.points) {
				return a.coordinates.points[0][1] - b.coordinates.points[0][1];
			}

			return 0;
		});

		// Combine elements based on type for better structuring
		let combinedText = '';
		let currentPage = 0;

		elements.forEach((element) => {
			// Handle page breaks
			const elementPage = element.metadata?.page_number || 0;
			if (elementPage > currentPage) {
				combinedText += '\n\n----- Page ' + elementPage + ' -----\n\n';
				currentPage = elementPage;
			}

			// Format based on element type
			switch (element.type) {
				case 'Title':
					combinedText += `\n## ${element.text.trim()}\n\n`;
					break;
				case 'Table':
					combinedText += `\nTABLE:\n${element.text.trim()}\n\n`;
					break;
				case 'ListItem':
					combinedText += `• ${element.text.trim()}\n`;
					break;
				case 'FormField':
					combinedText += `FORM FIELD: ${element.text.trim()}\n`;
					break;
				case 'Image':
				case 'Figure':
					if (element.text && element.text.trim().length > 0) {
						combinedText += `[IMAGE: ${element.text.trim()}]\n\n`;
					}
					break;
				case 'Header':
					combinedText += `\n### ${element.text.trim()}\n\n`;
					break;
				case 'Footer':
					combinedText += `\n[Footer: ${element.text.trim()}]\n`;
					break;
				case 'NarrativeText':
				case 'Text':
				case 'Paragraph':
					combinedText += `${element.text.trim()}\n\n`;
					break;
				default:
					// If unknown type, just add the text
					if (element.text && element.text.trim().length > 0) {
						combinedText += `${element.text.trim()}\n\n`;
					}
			}
		});

		return combinedText.trim();
	}

	/**
	 * Get the appropriate Unstructured API strategy for a file type
	 */
	private getUnstructuredStrategy(fileType: string): string {
		switch (fileType) {
			case 'pdf':
				return 'hi_res';
			case 'excel':
			case 'spreadsheet':
				return 'fast';
			case 'word':
			case 'powerpoint':
			case 'document':
			case 'presentation':
				return 'auto';
			default:
				return 'auto';
		}
	}

	/**
	 * Extract text using fallback methods when Unstructured API fails
	 */
	private async extractWithFallbackMethods(
		filePath: string,
		extension: string,
	): Promise<{ text: string; method: string }> {
		// Try different methods based on file type
		const fileType = this.getFileTypeFromExtension(extension);

		// PDF files
		if (fileType === 'pdf' && this.fallbackToPdfJs) {
			try {
				logger.info(
					`Attempting to extract text from PDF using PDF.js: ${path.basename(filePath)}`,
				);
				const text = await this.extractTextFromPdf(filePath);
				return { text, method: 'pdfjs' };
			} catch (pdfError) {
				logger.warn(
					`PDF.js extraction failed: ${pdfError instanceof Error ? pdfError.message : String(pdfError)}`,
				);
			}
		}

		// HTML files
		if (fileType === 'html') {
			try {
				logger.info(
					`Extracting text from HTML file: ${path.basename(filePath)}`,
				);
				const html = await fs.readFile(filePath, 'utf-8');
				const text = this.extractTextFromHtmlString(html);
				return { text, method: 'cheerio' };
			} catch (htmlError) {
				logger.warn(
					`HTML extraction failed: ${htmlError instanceof Error ? htmlError.message : String(htmlError)}`,
				);
			}
		}

		// Try basic plain text reading for other file types
		if (this.fallbackToBasicParsing) {
			try {
				logger.info(
					`Attempting to read file as plain text: ${path.basename(filePath)}`,
				);
				const text = await fs.readFile(filePath, 'utf-8');
				return { text, method: 'plain_text' };
			} catch (textError) {
				logger.warn(
					`Plain text reading failed: ${textError instanceof Error ? textError.message : String(textError)}`,
				);
			}
		}

		// If all methods fail, return an empty string
		logger.error(
			`All extraction methods failed for ${path.basename(filePath)}`,
		);
		return { text: '', method: 'failed' };
	}

	/**
	 * Map file extension to file type
	 */
	private getFileTypeFromExtension(extension: string): string {
		switch (extension.toLowerCase()) {
			case '.pdf':
				return 'pdf';
			case '.doc':
			case '.docx':
			case '.odt':
			case '.rtf':
				return 'word';
			case '.xls':
			case '.xlsx':
			case '.ods':
			case '.csv':
				return 'excel';
			case '.ppt':
			case '.pptx':
			case '.odp':
				return 'powerpoint';
			case '.html':
			case '.htm':
				return 'html';
			case '.txt':
			case '.md':
				return 'text';
			case '.json':
				return 'json';
			case '.jpg':
			case '.jpeg':
			case '.png':
			case '.gif':
			case '.bmp':
			case '.tiff':
				return 'image';
			default:
				return 'unknown';
		}
	}

	/**
	 * Get MIME type for file
	 */
	private getMimeTypeForFile(fileType: string): string {
		switch (fileType) {
			case 'pdf':
				return 'application/pdf';
			case 'word':
				return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
			case 'excel':
				return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
			case 'powerpoint':
				return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
			case 'html':
				return 'text/html';
			case 'text':
				return 'text/plain';
			case 'json':
				return 'application/json';
			case 'image':
				return 'image/jpeg';
			default:
				return 'application/octet-stream';
		}
	}

	/**
	 * Alternative method to extract text from a PDF file
	 */
	async extractTextFromPdf(filePath: string): Promise<string> {
		try {
			logger.info(
				`Using alternative method to extract text from PDF: ${filePath}`,
			);

			// Use pdf-parse package
			try {
				const pdfParse = await import('pdf-parse');
				const dataBuffer = await fs.readFile(filePath);
				const data = await pdfParse.default(dataBuffer);
				logger.info(
					`Extracted ${data.text.length} characters using pdf-parse`,
				);
				return data.text;
			} catch (pdfParseError) {
				logger.warn(
					`pdf-parse extraction failed, trying fallback method: ${pdfParseError}`,
				);

				// Try external process if available (pdftotext)
				try {
					const { exec } = await import('child_process');
					const util = await import('util');
					const execPromise = util.promisify(exec);

					// Create temporary text file path
					const textFilePath = `${filePath}.txt`;

					// Run pdftotext if it's installed
					await execPromise(
						`pdftotext "${filePath}" "${textFilePath}"`,
					);

					// Read the resulting text file
					const text = await fs.readFile(textFilePath, 'utf-8');

					// Clean up
					await fs.unlink(textFilePath).catch(() => {});

					logger.info(
						`Extracted ${text.length} characters using pdftotext`,
					);
					return text;
				} catch (execError) {
					logger.warn(`Command-line extraction failed: ${execError}`);
					throw new Error(
						'PDF extraction failed: No working extraction method available',
					);
				}
			}
		} catch (error) {
			logger.error(
				`All PDF extraction methods failed for ${filePath}:`,
				error,
			);
			throw error;
		}
	}

	/**
	 * Extract text from HTML string
	 */
	extractTextFromHtmlString(html: string): string {
		try {
			logger.info(
				`Extracting text from HTML (${html.length} characters)`,
			);

			// Load HTML with cheerio
			const $ = cheerio.load(html);

			// Remove script and style elements
			$('script, style, meta, link, noscript').remove();

			// Extract structured content
			let structuredText = '';

			// Get title
			const title = $('title').text().trim();
			if (title) {
				structuredText += `# ${title}\n\n`;
			}

			// Get headings in order of importance
			$('h1, h2, h3, h4, h5, h6').each((i, el) => {
				const tag = el.tagName.toLowerCase();
				const level = parseInt(tag.substring(1));
				const prefix = '#'.repeat(level);
				structuredText += `${prefix} ${$(el).text().trim()}\n\n`;
			});

			// Get paragraphs
			$('p').each((i, el) => {
				structuredText += `${$(el).text().trim()}\n\n`;
			});

			// Get list items
			$('ul li, ol li').each((i, el) => {
				structuredText += `• ${$(el).text().trim()}\n`;
			});

			// Get table data
			$('table').each((i, table) => {
				structuredText += `\nTABLE:\n`;
				$(table)
					.find('tr')
					.each((j, row) => {
						const rowText: string[] = [];
						$(row)
							.find('th, td')
							.each((k, cell) => {
								rowText.push($(cell).text().trim());
							});
						structuredText += `${rowText.join(' | ')}\n`;
					});
				structuredText += '\n';
			});

			// If structured extraction produced content, use it
			if (structuredText.trim().length > 0) {
				logger.info(
					`Extracted ${structuredText.length} characters as structured HTML content`,
				);
				return structuredText;
			}

			// Otherwise fall back to basic text extraction
			const text = $('body')
				.text()
				.trim()
				.replace(/\s+/g, ' ')
				.replace(/\n+/g, '\n')
				.trim();

			logger.info(
				`Extracted ${text.length} characters from HTML using basic extraction`,
			);
			return text;
		} catch (error) {
			logger.error('Error extracting text from HTML:', error);
			throw error;
		}
	}

	/**
	 * Process a URL
	 */
	async processUrl(url: string, metadata: DocumentMetadata): Promise<void> {
		try {
			logger.info(
				`Processing URL: ${url} for document ${metadata.documentId}`,
			);

			// Add URL processing method
			metadata.source = 'url';
			metadata.sourceUrl = url;

			// Try Unstructured API if configured (it handles URLs directly)
			if (this.unstructuredApiKey) {
				try {
					logger.info(
						`Attempting to process URL with Unstructured API: ${url}`,
					);

					// Create form data
					const formData = new FormData();
					formData.append('urls', url);
					formData.append('strategy', 'auto');
					formData.append('include_page_breaks', 'true');
					formData.append('extract_image_block_types', 'auto');

					// Make the API request
					const response = await axios.post(
						this.unstructuredApiUrl,
						formData,
						{
							headers: {
								...formData.getHeaders(),
								accept: 'application/json',
								'unstructured-api-key': this.unstructuredApiKey,
							},
							maxBodyLength: Infinity,
							timeout: 120000, // 2 minute timeout
						},
					);

					// Process the response
					const elements: UnstructuredElement[] = response.data;

					// Extract metadata for the document
					metadata.extractionMetadata =
						this.processUnstructuredMetadata(elements);

					// Combine elements in a structured way
					const text = this.combineUnstructuredElements(elements);

					// Process the text
					metadata.extractionMethod = 'unstructured_api_url';
					await this.processText(text, metadata, {
						isSystemDocument: false,
					});
					return;
				} catch (unstructuredError) {
					logger.warn(
						`Unstructured API URL processing failed: ${unstructuredError instanceof Error ? unstructuredError.message : String(unstructuredError)}`,
					);
					// Fall back to standard URL fetching
				}
			}

			// Standard URL fetching
			const response = await fetch(url);

			if (!response.ok) {
				throw new Error(
					`Failed to fetch URL: ${response.status} ${response.statusText}`,
				);
			}

			const contentType = response.headers.get('content-type') || '';
			let text: string;

			if (contentType.includes('text/html')) {
				const html = await response.text();
				text = this.extractTextFromHtmlString(html);
				metadata.extractionMethod = 'html_parser';
			} else {
				text = await response.text();
				metadata.extractionMethod = 'text_fetch';
			}

			logger.info(`Extracted ${text.length} characters from URL ${url}`);

			// Process the text
			await this.processText(text, metadata);
		} catch (error) {
			logger.error(`Error processing URL ${url}:`, error);

			// Create error document
			try {
				const errorText = `[Error processing URL: ${url}. Error: ${error instanceof Error ? error.message : String(error)}. This document may need manual review.]`;
				await this.processText(
					errorText,
					{
						...metadata,
						contentError: true,
						errorMessage:
							error instanceof Error
								? error.message
								: String(error),
						extractionMethod: 'error',
					} as any,
					{ isSystemDocument: false },
				);
			} catch (processingError) {
				logger.error(
					`Failed to create error document entry: ${processingError instanceof Error ? processingError.message : String(processingError)}`,
				);
			}

			throw error;
		}
	}

	/**
	 * Process text content with fixed vector ID format for Qdrant
	 * @param text Text content to process
	 * @param metadata Document metadata
	 */
	async processText(
		text: string,
		metadata: DocumentMetadata,
		options: {
			isSystemDocument?: boolean;
			enableEnhancedMetadata?: boolean;
		} = {},
	): Promise<void> {
		try {
			logger.info(
				`Processing text for document ${metadata.documentId} (${text.length} characters)`,
			);

			// Generate document-level embeddings for the full text if not too long
			if (text.length <= 15000) {
				logger.info(
					'Generating document-level embedding for full text',
				);
				const fullTextEmbedding = await this.generateEmbeddings(text);

				// Create document-level vector with UUID
				// Use crypto.randomUUID() to generate a valid UUID for Qdrant
				const fullDocId = crypto.randomUUID();

				// Store document-level vector with proper UUID
				const documentVector: VectorRecord = {
					id: fullDocId, // Use UUID instead of string with hyphens
					vector: fullTextEmbedding,
					payload: {
						content: text.substring(0, 8000),
						metadata: {
							...metadata,
							chunkIndex: -1,
							isFullDocument: true,
							originalDocumentId: metadata.documentId, // Store original ID in metadata
						} as any,
					},
				};

				await vectorDatabaseService.insertVectors([documentVector]);
				logger.info(
					`Inserted document-level vector for ${metadata.documentId} with vector ID ${fullDocId}`,
				);
			}

			// Enhance metadata if enabled
			let enhancedMetadata = { ...metadata };

			const {
				isSystemDocument = false,
				enableEnhancedMetadata = this.metadataEnhancementEnabled,
			} = options;

			if (enableEnhancedMetadata) {
				logger.info(
					`Enhancing metadata for ${isSystemDocument ? 'system ' : ''}document ${metadata.documentId}`,
				);
				try {
					const enhancement =
						await metadataEnhancementService.enhanceMetadata(
							text,
							metadata,
							isSystemDocument,
						);
					enhancedMetadata =
						metadataEnhancementService.mergeEnhancedMetadata(
							metadata,
							enhancement,
						);
					logger.info(
						`Successfully enhanced metadata for ${isSystemDocument ? 'system ' : ''}document ${metadata.documentId}`,
					);
				} catch (error) {
					logger.error(
						`Error enhancing metadata for ${isSystemDocument ? 'system ' : ''}document ${metadata.documentId}:`,
						error,
					);
					// Continue with original metadata if enhancement fails
				}
			}

			// Split text into chunks
			const chunks = this.splitTextIntoChunks(text);
			logger.info(`Split text into ${chunks.length} chunks`);

			// Process each chunk
			const vectors: VectorRecord[] = [];

			for (let i = 0; i < chunks.length; i++) {
				const chunk = chunks[i];

				// Skip empty or too small chunks
				if (chunk.length < this.chunkingConfig.minChunkSize) {
					logger.debug(
						`Skipping chunk ${i} (too small): ${chunk.length} characters`,
					);
					continue;
				}

				// Generate embedding for chunk
				const embedding = await this.generateEmbeddings(chunk);

				// Generate chunk context
				const chunkContext = this.generateChunkContext(chunks, i);

				// Create a proper UUID for each vector instead of document-index format
				const vectorId = crypto.randomUUID();

				// Create vector record with proper UUID
				const vector: VectorRecord = {
					id: vectorId, // Use UUID format for Qdrant
					vector: embedding,
					payload: {
						content: chunk,
						metadata: {
							...enhancedMetadata,
							chunkIndex: i,
							chunkContext,
							originalDocumentId: metadata.documentId, // Store original ID in metadata
							vectorId, // Store the vector ID in metadata for reference
						} as any,
					},
				};

				vectors.push(vector);
				logger.debug(
					`Processed chunk ${i}, length: ${chunk.length} characters, vector ID: ${vectorId}`,
				);
			}

			// Insert vectors in smaller batches to reduce load
			const batchSize = 10; // Smaller batch size for better error handling
			for (let i = 0; i < vectors.length; i += batchSize) {
				const batch = vectors.slice(
					i,
					Math.min(i + batchSize, vectors.length),
				);
				try {
					logger.info(
						`Inserting batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(vectors.length / batchSize)} (${batch.length} vectors)`,
					);
					await vectorDatabaseService.insertVectors(batch);
					logger.info(
						`Successfully inserted batch ${Math.floor(i / batchSize) + 1}`,
					);
				} catch (batchError) {
					logger.error(
						`Error inserting batch ${Math.floor(i / batchSize) + 1}:`,
						batchError,
					);
					// Continue with next batch instead of failing completely
				}
			}

			logger.info(
				`Completed text processing for document ${metadata.documentId} with ${vectors.length} vector chunks`,
			);
		} catch (error) {
			logger.error(
				`Error processing text for document ${metadata.documentId}:`,
				error,
			);
			throw error;
		}
	}

	/**
	 * Generate context information for a chunk
	 */
	private generateChunkContext(
		chunks: string[],
		currentIndex: number,
	): string {
		const totalChunks = chunks.length;

		// Generate context information
		const chunkLocation =
			totalChunks === 1
				? 'full document'
				: currentIndex === 0
					? 'beginning of document'
					: currentIndex === totalChunks - 1
						? 'end of document'
						: `middle of document (part ${currentIndex + 1} of ${totalChunks})`;

		return chunkLocation;
	}

	/**
	 * Split text into chunks with overlap
	 */
	private splitTextIntoChunks(text: string): string[] {
		const { chunkSize, chunkOverlap } = this.chunkingConfig;

		// If text is smaller than chunk size, return as single chunk
		if (text.length <= chunkSize) {
			return [text];
		}

		// Try to split on semantic boundaries (paragraphs, then sentences)
		return this.splitOnSemanticBoundaries(text, chunkSize, chunkOverlap);
	}

	/**
	 * Split text on semantic boundaries like paragraphs and sentences
	 */
	private splitOnSemanticBoundaries(
		text: string,
		chunkSize: number,
		chunkOverlap: number,
	): string[] {
		// If small enough, return as is
		if (text.length <= chunkSize) {
			return [text];
		}

		const chunks: string[] = [];

		// First try splitting by paragraphs
		const paragraphs = text.split(/\n\s*\n/);

		let currentChunk = '';

		for (const paragraph of paragraphs) {
			// If adding this paragraph would exceed chunk size
			if (
				currentChunk.length + paragraph.length + 2 > chunkSize &&
				currentChunk.length > 0
			) {
				// Store current chunk and start a new one with overlap
				chunks.push(currentChunk);

				// Calculate overlap
				const overlapStart = Math.max(
					0,
					currentChunk.length - chunkOverlap,
				);
				currentChunk = currentChunk.substring(overlapStart);
			}

			// Add paragraph to current chunk
			if (currentChunk.length > 0) {
				currentChunk += '\n\n';
			}
			currentChunk += paragraph;
		}

		// Add final chunk if not empty
		if (currentChunk.length > 0) {
			chunks.push(currentChunk);
		}

		// If any chunks still exceed the limit, split by sentences
		const finalChunks: string[] = [];

		for (const chunk of chunks) {
			if (chunk.length <= chunkSize) {
				finalChunks.push(chunk);
				continue;
			}

			// Split large chunks by sentences
			const sentences = chunk.split(/(?<=[.!?])\s+/);
			let sentenceChunk = '';

			for (const sentence of sentences) {
				// If adding this sentence would exceed chunk size
				if (
					sentenceChunk.length + sentence.length + 1 > chunkSize &&
					sentenceChunk.length > 0
				) {
					// Store current chunk and start a new one with overlap
					finalChunks.push(sentenceChunk);

					// Calculate overlap
					const overlapStart = Math.max(
						0,
						sentenceChunk.length - chunkOverlap,
					);
					sentenceChunk = sentenceChunk.substring(overlapStart);
				}

				// Add sentence to current chunk
				if (sentenceChunk.length > 0 && !sentenceChunk.endsWith(' ')) {
					sentenceChunk += ' ';
				}
				sentenceChunk += sentence;
			}

			// Add final sentence chunk if not empty
			if (sentenceChunk.length > 0) {
				finalChunks.push(sentenceChunk);
			}
		}

		// If we didn't end up with any chunks or some chunks are still too large,
		// fall back to character-based chunking
		if (
			finalChunks.length === 0 ||
			finalChunks.some((c) => c.length > chunkSize)
		) {
			return this.splitByCharacters(text, chunkSize, chunkOverlap);
		}

		return finalChunks;
	}

	/**
	 * Split text by characters (fallback method)
	 */
	private splitByCharacters(
		text: string,
		chunkSize: number,
		chunkOverlap: number,
	): string[] {
		const chunks: string[] = [];
		const step = chunkSize - chunkOverlap;

		for (let i = 0; i < text.length; i += step) {
			chunks.push(
				text.substring(i, Math.min(i + chunkSize, text.length)),
			);
		}

		return chunks;
	}

	/**
	 * Generate query embeddings
	 */
	async generateQueryEmbeddings(query: string): Promise<number[]> {
		try {
			return this.generateEmbeddings(query);
		} catch (error) {
			logger.error('Error generating query embeddings:', error);
			throw error;
		}
	}

	/**
	 * Generate embeddings for text
	 */
	private async generateEmbeddings(text: string): Promise<number[]> {
		try {
			// Prepare text by cleaning and truncating if needed
			const cleanText = text
				.replace(/\s+/g, ' ')
				.trim()
				.substring(0, 8191); // OpenAI embeddings have a token limit

			// Generate embeddings using OpenAI
			const response = await this.openai.embeddings.create({
				model: 'text-embedding-3-small',
				input: cleanText,
				encoding_format: 'float',
			});

			// Extract embedding
			const embedding = response.data[0].embedding;

			return embedding;
		} catch (error) {
			logger.error('Error generating embeddings:', error);
			throw error;
		}
	}

	/**
	 * Delete document vectors from vector database
	 */
	async deleteDocument(documentId: string): Promise<void> {
		try {
			logger.info(`Deleting document vectors for ${documentId}`);
			await vectorDatabaseService.deleteDocumentVectors(documentId);
			logger.info(
				`Successfully deleted document vectors for ${documentId}`,
			);
		} catch (error) {
			logger.error(`Error deleting document ${documentId}:`, error);
			throw error;
		}
	}
}

export default new DocumentProcessingService();
