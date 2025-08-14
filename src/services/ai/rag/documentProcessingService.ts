// services/rag/documentProcessingService.ts
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import { OpenAI } from 'openai';
import * as cheerio from 'cheerio';
import logger from '../../../lib/logger';
import vectorDatabaseService, {
	DocumentMetadata,
	VectorRecord,
} from './vectorDatabaseService';
import metadataEnhancementService from './metadataEnhancementService';
// CRITICAL FIX 1: Use the correct import from @llamaindex/cloud/reader
// The 'llamaindex' import was incorrect
import { LlamaParseReader } from '@llamaindex/cloud/reader';
// Alternative: If migrating to newer package
// import { LlamaParse } from 'llama-cloud-services';

// Define LlamaParse result types
interface LlamaParseResult {
	text: string;
	metadata?: {
		filename?: string;
		pages?: number;
		[key: string]: any;
	};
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
 * Enhanced with LlamaParse for superior document parsing
 */
class DocumentProcessingService {
	private openai: OpenAI;
	private chunkingConfig: ChunkingConfig;
	private metadataEnhancementEnabled: boolean;
		private llamaParse?: LlamaParseReader;
		private llamaParseResultType: 'text' | 'markdown' = 'markdown';
		private llamaParseSplitByPage = true;
		private llamaParseOcr: string | undefined; // e.g., 'always' | 'auto'
		private llamaBaseUrl?: string; // resolved base URL used for LlamaParse
		private llamaRegion?: string;  // resolved region hint
	private llamaApiKeys: string[];
	private currentKeyIndex: number;
	private fallbackToPdfJs: boolean;
	private fallbackToBasicParsing: boolean;
	private minExtractedChars: number;

	constructor() {
		// Get API keys from environment
		const openaiApiKey = process.env.OPENAI_API_KEY;
		if (!openaiApiKey) {
			throw new Error('OPENAI_API_KEY environment variable is required');
		}

		// Initialize API clients
		this.openai = new OpenAI({ apiKey: openaiApiKey });

		// CRITICAL FIX 2: Proper API key handling
		// Priority: LLAMA_CLOUD_API_KEY is the standard variable name
		const rawKeys = [
			process.env.LLAMA_CLOUD_API_KEY || '',
			process.env.LLAMA_CLOUD_API_KEY_1 || '',
			process.env.LLAMA_CLOUD_API_KEY_2 || '',
			process.env.LLAMA_CLOUD_API_KEY_3 || '',
			// Secondary: Check for LLAMAPARSE_API_KEY as fallback
			process.env.LLAMAPARSE_API_KEY || '',
			process.env.LLAMAPARSE_API_KEY_1 || '',
			process.env.LLAMAPARSE_API_KEY_2 || '',
			process.env.LLAMAPARSE_API_KEY_3 || '',
		];
		this.llamaApiKeys = Array.from(new Set(rawKeys.filter(k => k.length > 0)));
		
		this.currentKeyIndex = 0;
		
		if (this.llamaApiKeys.length === 0) {
			logger.warn('No LLAMA_CLOUD_API_KEY values found, LlamaParse will not be available');
		} else {
			logger.info(`LlamaParse configured with ${this.llamaApiKeys.length} API key(s)`);
			// Initialize with first key
			this.initializeLlamaParseWithCurrentKey();
		}
		
		this.fallbackToPdfJs = process.env.FALLBACK_TO_PDFJS !== 'false';
		this.fallbackToBasicParsing =
			process.env.FALLBACK_TO_BASIC_PARSING !== 'false';

		// Minimum characters required for a document to be considered valid (configurable)
		this.minExtractedChars = parseInt(process.env.MIN_RAG_TEXT_CHARS || '100', 10);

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
				`LlamaParse: ${this.llamaApiKeys.length > 0 ? `configured with ${this.llamaApiKeys.length} key(s)` : 'not configured'}`,
			);
			// Read optional LlamaParse tuning from env
			this.llamaParseResultType = (process.env.LLAMAPARSE_RESULT_TYPE as any) === 'text' ? 'text' : 'markdown';
			this.llamaParseSplitByPage = (process.env.LLAMAPARSE_SPLIT_BY_PAGE || 'true').toLowerCase() !== 'false';
			this.llamaParseOcr = process.env.LLAMAPARSE_OCR?.trim() || undefined;
			logger.info(`LlamaParse options: resultType=${this.llamaParseResultType}, splitByPage=${this.llamaParseSplitByPage}, ocr=${this.llamaParseOcr ?? 'default'}`);
		logger.info(`Min extracted chars threshold: ${this.minExtractedChars}`);
		logger.info(
			`Fallbacks: PDF.js=${this.fallbackToPdfJs ? 'enabled' : 'disabled'}, Basic=${this.fallbackToBasicParsing ? 'enabled' : 'disabled'}`,
		);
	}

	/**
	 * Refresh LlamaParse API keys from current process.env (after secrets load)
	 */
	public refreshLlamaParseKeys(): void {
		const previousCount = this.llamaApiKeys?.length || 0;
		const refreshedRaw = [
			process.env.LLAMA_CLOUD_API_KEY || '',
			process.env.LLAMA_CLOUD_API_KEY_1 || '',
			process.env.LLAMA_CLOUD_API_KEY_2 || '',
			process.env.LLAMA_CLOUD_API_KEY_3 || '',
			process.env.LLAMAPARSE_API_KEY || '',
			process.env.LLAMAPARSE_API_KEY_1 || '',
			process.env.LLAMAPARSE_API_KEY_2 || '',
			process.env.LLAMAPARSE_API_KEY_3 || '',
		];
		this.llamaApiKeys = Array.from(new Set(refreshedRaw.filter(k => k.length > 0)));
		if (this.llamaApiKeys.length === 0) {
			logger.warn('refreshLlamaParseKeys: No LLAMA_CLOUD_API_KEY* or LLAMAPARSE_API_KEY* values present');
			this.llamaParse = undefined;
			return;
		}
		if (this.currentKeyIndex >= this.llamaApiKeys.length) this.currentKeyIndex = 0;
		this.initializeLlamaParseWithCurrentKey();
		logger.info(`🔄 Refreshed LlamaParse API keys: now have ${this.llamaApiKeys.length} (was ${previousCount})`);
	}

	/**
	 * Initialize LlamaParse with current API key
	 */
		private initializeLlamaParseWithCurrentKey(): void {
		if (this.llamaApiKeys.length === 0) {
			return;
		}

		const currentKey = this.llamaApiKeys[this.currentKeyIndex];
		
		// CRITICAL FIX 3: Correct base URL handling
		// The correct URLs as per documentation:
		// US: https://api.cloud.llamaindex.ai
		// EU: https://api.cloud.eu.llamaindex.ai
		const region = (process.env.LLAMAPARSE_REGION || process.env.LLAMA_PARSE_REGION || '').toLowerCase();
		let baseUrl = 'https://api.cloud.llamaindex.ai'; // Default US endpoint
		
		if (region === 'eu' || region === 'europe') {
			baseUrl = 'https://api.cloud.eu.llamaindex.ai';
		}
		
		// Allow override if explicitly set
		if (process.env.LLAMAPARSE_BASE_URL?.trim()) {
			baseUrl = process.env.LLAMAPARSE_BASE_URL.trim();
		} else if (process.env.LLAMA_PARSE_BASE_URL?.trim()) {
			baseUrl = process.env.LLAMA_PARSE_BASE_URL.trim();
		}

		// Store for health reporting
		this.llamaBaseUrl = baseUrl;
		this.llamaRegion = region || 'us';

		try {
			// CRITICAL FIX 4: Correct LlamaParseReader initialization
			// Use proper options structure as per documentation
			this.llamaParse = new LlamaParseReader({
				apiKey: currentKey,
				resultType: this.llamaParseResultType, // "text" or "markdown"
				baseUrl: baseUrl,
				verbose: false,
				// Optional parameters that are documented:
				checkInterval: 1, // seconds
				maxTimeout: 2000, // seconds
				ignoreErrors: false, // We want to handle errors ourselves
				// Parsing options
				splitByPage: process.env.LLAMAPARSE_SPLIT_BY_PAGE !== 'false',
			});

			logger.debug(`Initialized LlamaParse with key ${this.currentKeyIndex + 1}/${this.llamaApiKeys.length} (baseUrl=${baseUrl}, region=${this.llamaRegion})`);
		} catch (error) {
			logger.error(`Failed to initialize LlamaParse: ${error instanceof Error ? error.message : String(error)}`);
			this.llamaParse = undefined;
		}
	}

	/**
	 * Rotate to the next API key when current one fails
	 */
	private rotateApiKey(): boolean {
		if (this.llamaApiKeys.length <= 1) {
			logger.warn('No additional LlamaParse API keys available for rotation');
			return false;
		}

		const prevIndex = this.currentKeyIndex;
		this.currentKeyIndex = (this.currentKeyIndex + 1) % this.llamaApiKeys.length;
		logger.warn(`Rotating LlamaParse API key ${prevIndex + 1} -> ${this.currentKeyIndex + 1}/${this.llamaApiKeys.length}`);
		this.initializeLlamaParseWithCurrentKey();
		return true;
	}

	// Provide minimal health snapshot for LlamaParse config
	public llamaHealth() {
		return {
			configuredKeys: this.llamaApiKeys.length,
			currentKeyIndex: this.currentKeyIndex,
			options: {
				resultType: this.llamaParseResultType,
				splitByPage: this.llamaParseSplitByPage,
				ocr: this.llamaParseOcr ?? null,
			},
			endpoint: this.llamaBaseUrl || null,
			region: this.llamaRegion || null,
		};
	}

	/**
	 * Attempt LlamaParse with key rotation on failure
	 */
	private async attemptLlamaParseWithRotation(filePath: string): Promise<{ text: string; metadata: any }> {
		let lastError: Error | null = null;
		const originalKeyIndex = this.currentKeyIndex;
		
		// Try all available keys
		for (const _ of this.llamaApiKeys) {
			try {
				logger.info(`Attempting LlamaParse with key ${this.currentKeyIndex + 1}/${this.llamaApiKeys.length}`);
				return await this.extractWithLlamaParseInternal(filePath);
			} catch (error) {
				lastError = error instanceof Error ? error : new Error(String(error));
				logger.warn(`LlamaParse failed with key ${this.currentKeyIndex + 1}: ${lastError.message}`);
				
				// CRITICAL FIX 5: Better error detection
				const errorMessage = lastError.message.toLowerCase();
				const isAuthError = 
					errorMessage.includes('unauthorized') ||
					errorMessage.includes('forbidden') ||
					errorMessage.includes('invalid authentication token') ||
					errorMessage.includes('invalid token') ||
					errorMessage.includes('authentication') ||
					errorMessage.includes('401') ||
					errorMessage.includes('403');
				
				const isRateLimit = 
					errorMessage.includes('rate limit') ||
					errorMessage.includes('quota') ||
					errorMessage.includes('429');
				
				const isNetworkError = 
					errorMessage.includes('fetch failed') ||
					errorMessage.includes('network') ||
					errorMessage.includes('econnrefused') ||
					errorMessage.includes('timeout');

				if (isAuthError || isRateLimit) {
					if (!this.rotateApiKey()) {
						break; // No more keys to try
					}
				} else if (isNetworkError) {
					// For network errors, maybe try a different region/endpoint
					logger.warn('Network error detected, consider using a different region');
					break;
				} else {
					// Non-recoverable error, don't rotate keys
					break;
				}
			}
		}
		
		// Reset to original key index if all failed
		this.currentKeyIndex = originalKeyIndex;
		this.initializeLlamaParseWithCurrentKey();
		
		throw lastError || new Error('All LlamaParse API keys failed');
	}

	/**
	 * Process a document file with LlamaParse and comprehensive fallbacks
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

			// Skip LlamaParse for very large files (>5MB) to avoid timeouts and connection errors
			const isLargeFile = fileSize > 5 * 1024 * 1024; // >5MB (reduced from 10MB)

			// Try LlamaParse first if configured and file is not too large
			if (this.llamaParse && !isLargeFile) {
				try {
					logger.info(
						`Attempting to extract text using LlamaParse for ${path.basename(filePath)}`,
					);
					const extractionResult = await this.extractWithLlamaParse(filePath);
					text = extractionResult.text;
					metadata.extractionMetadata = extractionResult.metadata;
					extractionMethod = 'llamaparse';
					logger.info(
						`Successfully extracted ${text.length} characters using LlamaParse`,
					);
				} catch (llamaParseError) {
					logger.warn(
						`LlamaParse extraction failed: ${llamaParseError instanceof Error ? llamaParseError.message : String(llamaParseError)}`,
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
				// Skip LlamaParse due to size or not configured
				if (isLargeFile) {
					logger.info(
						`Skipping LlamaParse for large file (${fileSize} bytes), using fallback methods`,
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
	 * Extract text from a file using LlamaParse with API key rotation
	 * @param filePath Path to the file
	 * @returns Extracted text and metadata
	 */
	private async extractWithLlamaParse(
		filePath: string,
	): Promise<{ text: string; metadata: any }> {
		return await this.attemptLlamaParseWithRotation(filePath);
	}

	/**
	 * Internal LlamaParse extraction method (single attempt)
	 * @param filePath Path to the file
	 * @returns Extracted text and metadata
	 */
		private async extractWithLlamaParseInternal(
		filePath: string,
	): Promise<{ text: string; metadata: any }> {
		try {
			logger.info(
				`Extracting content from ${filePath} using LlamaParse`,
			);

			const filename = path.basename(filePath);
			const fileStats = await fs.stat(filePath);
			
			logger.debug(`LlamaParse request details:
	  - File: ${filename}
	  - File Size: ${fileStats.size} bytes
	  - Current API Key: ${this.currentKeyIndex + 1}/${this.llamaApiKeys.length}
	  - Base URL: ${this.llamaBaseUrl}
	  - Region: ${this.llamaRegion}`);

			// CRITICAL FIX 6: Proper error handling and timeout
			const documents = await Promise.race([
				this.llamaParse!.loadData(filePath),
				new Promise((_, reject) => 
					setTimeout(() => reject(new Error('LlamaParse timeout after 30 seconds')), 30000)
				)
			]) as any[];

			if (!documents || documents.length === 0) {
						logger.warn('LlamaParse returned empty result');
						// Try a single alternate configuration (toggle resultType) before failing
						const altType = this.llamaParseResultType === 'markdown' ? 'text' : 'markdown';
						logger.info(`Retrying LlamaParse once with alternate resultType=${altType}`);
						const originalType = this.llamaParseResultType;
						this.llamaParseResultType = altType as any;
						this.initializeLlamaParseWithCurrentKey();
						const altDocs = await Promise.race([
							this.llamaParse!.loadData(filePath),
							new Promise((_, reject) => 
								setTimeout(() => reject(new Error('LlamaParse timeout after 30 seconds')), 30000)
							)
						]) as any[];
						// Restore original configuration for subsequent calls
						this.llamaParseResultType = originalType;
						this.initializeLlamaParseWithCurrentKey();
						if (!altDocs || altDocs.length === 0) {
							throw new Error('No documents returned from LlamaParse');
						}
						// Use alternate docs
						const altTextContent = altDocs.map((doc: any) => doc.getText()).join('\n\n');
						return {
							text: altTextContent,
							metadata: {
								pages: altDocs.length,
								filename: path.basename(filePath),
								extractionMethod: 'llamaparse',
								totalCharacters: altTextContent.length,
								documentsProcessed: altDocs.length,
								altResultTypeUsed: altType,
							},
						};
			}

			// Extract text from documents
			// LlamaParseReader returns Document objects with getText() method
			const textContent = documents.map((doc: any) => {
				if (typeof doc.getText === 'function') {
					return doc.getText();
				} else if (doc.text) {
					return doc.text;
				} else {
					logger.warn('Document has no text content');
					return '';
				}
			}).join('\n\n');

			if (!textContent || textContent.trim().length === 0) {
				logger.warn('LlamaParse extracted empty text');
				throw new Error('Empty text extracted from LlamaParse');
			}

			// Create metadata
			const extractionMetadata = {
				pages: documents.length,
				filename: filename,
				extractionMethod: 'llamaparse',
				totalCharacters: textContent.length,
				documentsProcessed: documents.length,
				baseUrl: this.llamaBaseUrl,
				region: this.llamaRegion,
			};

			logger.info(
				`LlamaParse successfully processed file: ${documents.length} documents, ${textContent.length} characters`,
			);

			return {
				text: textContent,
				metadata: extractionMetadata,
			};

		} catch (error) {
			const errorMessage = error instanceof Error ? error.message : String(error);
			logger.error(`Error using LlamaParse: ${errorMessage}`);
			
			// Enhanced error diagnostics
			if (errorMessage.includes('fetch failed')) {
				logger.error('LlamaParse network error - check API endpoint, network connectivity, or service availability');
				logger.error(`Current base URL: ${this.llamaBaseUrl}`);
			} else if (errorMessage.includes('timeout')) {
				logger.error('LlamaParse timeout - document may be too large or service overloaded');
			} else if (errorMessage.includes('401') || errorMessage.includes('Unauthorized')) {
				logger.error('LlamaParse authentication failed - check API key validity');
				logger.error('Ensure you are using LLAMA_CLOUD_API_KEY environment variable');
			} else if (errorMessage.includes('Invalid authentication token')) {
				logger.error('Invalid authentication token - This often means:');
				logger.error('1. Using wrong API key type (LlamaCloud vs LlamaParse)');
				logger.error('2. Wrong base URL for your API key region');
				logger.error('3. Expired or revoked API key');
				logger.error(`Current base URL: ${this.llamaBaseUrl}, Region: ${this.llamaRegion}`);
			} else if (errorMessage.includes('429') || errorMessage.includes('rate limit')) {
				logger.error('LlamaParse rate limit exceeded - consider using API key rotation or waiting');
			}
			
			throw new Error(`LlamaParse extraction failed: ${errorMessage}`);
		}
	}

	/**
	 * Extract text using fallback methods when LlamaParse fails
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
	 * Extract text from PDF with LlamaParse-first approach (proper method)
	 * This should be used instead of extractTextFromPdf() to get better results
	 */
	async extractTextFromPdfWithLlamaParse(filePath: string): Promise<string> {
		try {
			// Get file stats to check size
			const stats = await fs.stat(filePath);
			const fileSize = stats.size;
			const extension = path.extname(filePath).toLowerCase();

			// Skip LlamaParse for very large files (>5MB) to avoid timeouts
			const isLargeFile = fileSize > 5 * 1024 * 1024;

			// Try LlamaParse first if configured and file is not too large
			if (this.llamaParse && !isLargeFile) {
				try {
					logger.info(
						`Attempting to extract text using LlamaParse for ${path.basename(filePath)}`,
					);
					const extractionResult = await this.extractWithLlamaParse(filePath);
					const text = extractionResult.text;
					logger.info(
						`Successfully extracted ${text.length} characters using LlamaParse`,
					);
					return text;
				} catch (llamaParseError) {
					logger.warn(
						`LlamaParse extraction failed: ${llamaParseError instanceof Error ? llamaParseError.message : String(llamaParseError)}`,
					);
					// Fall back to other methods below
				}
			} else if (isLargeFile) {
				logger.info(
					`Skipping LlamaParse for large file (${fileSize} bytes), using fallback methods`,
				);
			}

			// Use fallback methods
			const fallbackResult = await this.extractWithFallbackMethods(filePath, extension);
			return fallbackResult.text;

		} catch (error) {
			logger.error(
				`Failed to extract text from PDF ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
			);
			// Fall back to the old method as last resort
			return await this.extractTextFromPdf(filePath);
		}
	}

	/**
	 * Alternative method to extract text from a PDF file (fallback only - use extractTextFromPdfWithLlamaParse instead)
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
					await fs.unlink(textFilePath).catch((err) => {
						logger.debug(`Failed to remove temp file ${textFilePath}: ${err instanceof Error ? err.message : String(err)}`);
					});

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

			// For URLs, we'll use standard web scraping since LlamaParse works with files
			logger.info(`Processing URL with standard web scraping: ${url}`);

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
			const chunks = this.splitTextIntoChunks(text, metadata);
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

			// Insert vectors in optimal batches for performance
			const batchSize = 50; // Larger batch size for better performance
			let successfulBatches = 0;
			let failedBatches = 0;
			const batchErrors: string[] = [];
			
			for (let i = 0; i < vectors.length; i += batchSize) {
				const batch = vectors.slice(
					i,
					Math.min(i + batchSize, vectors.length),
				);
				const batchNumber = Math.floor(i / batchSize) + 1;
				const totalBatches = Math.ceil(vectors.length / batchSize);
				
				try {
					logger.info(
						`Inserting batch ${batchNumber}/${totalBatches} (${batch.length} vectors)`,
					);
					await vectorDatabaseService.insertVectors(batch);
					logger.info(
						`Successfully inserted batch ${batchNumber}`,
					);
					successfulBatches++;
				} catch (batchError) {
					const errorMessage = batchError instanceof Error ? batchError.message : String(batchError);
					logger.error(
						`Error inserting batch ${batchNumber}:`,
						batchError,
					);
					failedBatches++;
					batchErrors.push(`Batch ${batchNumber}: ${errorMessage}`);
					
					// If this is a critical error (like vector database connection issues),
					// don't continue with remaining batches
					if (errorMessage.includes('connection') || 
						errorMessage.includes('unauthorized') || 
						errorMessage.includes('authentication') ||
						errorMessage.includes('network') ||
						failedBatches > totalBatches / 2) { // If more than half the batches fail
						logger.error(
							`Critical vector database error or too many failed batches (${failedBatches}/${totalBatches}), stopping insertion process`,
						);
						throw new Error(
							`Vector database insertion failed after ${failedBatches} failed batches. Last error: ${errorMessage}`
						);
					}
				}
			}
			
			// Report final insertion results
			logger.info(
				`Vector insertion completed: ${successfulBatches} successful batches, ${failedBatches} failed batches out of ${Math.ceil(vectors.length / batchSize)} total`,
			);
			
			if (failedBatches > 0) {
				logger.warn(
					`Some vector insertions failed. Failed batch errors: ${batchErrors.join('; ')}`,
				);
				
				// If all batches failed, this is a critical error
				if (successfulBatches === 0) {
					throw new Error(
						`All vector database insertions failed. Errors: ${batchErrors.join('; ')}`
					);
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
	private splitTextIntoChunks(text: string, metadata?: DocumentMetadata): string[] {
		const { chunkSize, chunkOverlap } = this.chunkingConfig;

		// If text is smaller than chunk size, return as single chunk
		if (text.length <= chunkSize) {
			return [text];
		}

		// Check if this is a TREC form and use clause-based chunking
		if (this.isTrecFormDocument(text, metadata)) {
			logger.info('Detected TREC form document, using clause-based chunking');
			return this.splitTrecFormIntoClauses(text, chunkSize, chunkOverlap);
		}

		// Try to split on semantic boundaries (paragraphs, then sentences)
		return this.splitOnSemanticBoundaries(text, chunkSize, chunkOverlap);
	}

	/**
	 * Enhanced TREC form detection with comprehensive pattern recognition
	 */
	private isTrecFormDocument(text: string, metadata?: DocumentMetadata): boolean {
		logger.debug('Checking if document is a TREC form');
		
		// Check metadata first with enhanced patterns
		if (metadata?.title) {
			const title = metadata.title.toLowerCase();
			if (
				title.includes('trec') ||
				title.includes('form') ||
				/\d{2}-\d{2}/.test(metadata.title) || // Pattern like "20-14"
				title.includes('residential contract') ||
				title.includes('seller disclosure') ||
				title.includes('listing agreement') ||
				title.includes('texas real estate commission')
			) {
				logger.debug('TREC form detected via metadata title');
				return true;
			}
		}

		// Enhanced document content patterns for TREC form indicators
		const trecFormPatterns = [
			// Official TREC form numbers and identifiers
			/TREC\s+NO\.?\s*\d{2}-\d{2}/i,
			/TREC\s+FORM\s+\d{2}-\d{2}/i,
			/FORM\s+\d{2}-\d{2}/i,
			
			// Texas Real Estate Commission references
			/TEXAS\s+REAL\s+ESTATE\s+COMMISSION/i,
			/PROMULGATED\s+BY\s+THE\s+TEXAS\s+REAL\s+ESTATE\s+COMMISSION/i,
			/APPROVED\s+BY\s+THE\s+TEXAS\s+REAL\s+ESTATE\s+COMMISSION/i,
			
			// Specific TREC form titles (most common forms)
			/ONE\s+TO\s+FOUR\s+FAMILY\s+RESIDENTIAL\s+CONTRACT/i,
			/RESIDENTIAL\s+REAL\s+ESTATE\s+LISTING\s+AGREEMENT/i,
			/UNIMPROVED\s+PROPERTY\s+CONTRACT/i,
			/FARM\s+AND\s+RANCH\s+CONTRACT/i,
			/OPTION\s+TO\s+PURCHASE\s+REAL\s+ESTATE/i,
			/ADDENDUM\s+FOR\s+SELLER'S\s+DISCLOSURE/i,
			/SELLER'S\s+DISCLOSURE\s+NOTICE/i,
			/BUYER'S\s+WALK-THROUGH\s+CONFIRMATION/i,
			/AMENDMENT\s+TO\s+CONTRACT/i,
			/NOTICE\s+OF\s+BUYER'S\s+TERMINATION/i,
			/PROPERTY\s+CONDITION\s+ADDENDUM/i,
			/ENVIRONMENTAL\s+ASSESSMENT/i,
			/FINANCING\s+ADDENDUM/i,
			/INSPECTION\s+AND\s+FEASIBILITY\s+ADDENDUM/i,
			
			// Legal structure indicators
			/THIS\s+IS\s+A\s+LEGALLY\s+BINDING\s+CONTRACT/i,
			/EARNEST\s+MONEY\s+CONTRACT/i,
			/EFFECTIVE\s+DATE\s+OF\s+CONTRACT/i,
			
			// Common TREC form section headers
			/PARTIES:\s*Seller/i,
			/PROPERTY:\s*The\s+land/i,
			/SALES\s+PRICE/i,
			/FINANCING:\s*Cash/i,
			/TITLE\s+POLICY\s+AND\s+SURVEY/i,
			/PROPERTY\s+CONDITION/i,
			/CLOSING\s+AND\s+POSSESSION/i,
			/SPECIAL\s+PROVISIONS/i,
			/DEFAULT/i,
			/MEDIATION/i,
			/ATTORNEY'S\s+FEES/i,
			/ESCROW/i,
			/REPRESENTATIONS/i,
			/AGREEMENT\s+OF\s+PARTIES/i,
			/CONSULT\s+AN\s+ATTORNEY/i,
		];

		const isMatched = trecFormPatterns.some(pattern => pattern.test(text));
		if (isMatched) {
			logger.debug('TREC form detected via content patterns');
		}
		
		return isMatched;
	}

	/**
	 * Enhanced TREC form clause-based chunking with intelligent segmentation
	 */
	private splitTrecFormIntoClauses(text: string, chunkSize: number, chunkOverlap: number): string[] {
		logger.info('Performing enhanced TREC form clause-based chunking');
		const chunks: string[] = [];
		
		// Enhanced TREC form section patterns with hierarchical recognition
		const clausePatterns = [
			// Main numbered sections (highest priority)
			/^\s*\d+\.\s+[A-Z][A-Z\s]*[.:]?\s*$/gm,
			
			// Lettered subsections within numbered sections
			/^\s*[A-Z]\.\s+[A-Z][^.]*[.:]?\s*$/gm,
			
			// Sub-lettered sections (a., b., c., etc.)
			/^\s*[a-z]\.\s+[A-Z][^.]*[.:]?\s*$/gm,
			
			// Roman numeral sections
			/^\s*[IVX]+\.\s+[A-Z][^.]*[.:]?\s*$/gm,
			
			// Major section headers in ALL CAPS with colons
			/^[A-Z][A-Z\s]{3,}:\s*$/gm,
			
			// Standard TREC form sections (specific to real estate contracts)
			/^(PARTIES|PROPERTY|SALES\s+PRICE|FINANCING|EARNEST\s+MONEY|TITLE\s+POLICY\s+AND\s+SURVEY|PROPERTY\s+CONDITION|INSPECTIONS?|SELLER'S\s+DISCLOSURES?|BROKERS?|CLOSING\s+AND\s+POSSESSION|SPECIAL\s+PROVISIONS?|SETTLEMENT\s+AND\s+OTHER\s+EXPENSES|PRORATIONS|CASUALTY\s+LOSS|DEFAULT|MEDIATION|ATTORNEY'S\s+FEES|ESCROW|REPRESENTATIONS|FEDERAL\s+TAX|AGREEMENT\s+OF\s+PARTIES|CONSULT\s+AN\s+ATTORNEY|ADDENDA?|ATTACHMENTS?):\s*$/gmi,
			
			// Financing-related clauses
			/^(THIRD\s+PARTY\s+FINANCING|SELLER\s+FINANCING|ASSUMPTION|LOAN\s+CONDITIONS?|VA\s+FINANCING|FHA\s+FINANCING|CONVENTIONAL\s+FINANCING):\s*$/gmi,
			
			// Property condition and inspection clauses
			/^(ENVIRONMENTAL\s+MATTERS?|INSPECTIONS?\s+AND\s+FEASIBILITY|PROPERTY\s+CONDITIONS?|LEAD\s+BASED\s+PAINT|ASBESTOS|RADON|MOLD|STRUCTURAL\s+INSPECTION):\s*$/gmi,
			
			// Closing and settlement clauses
			/^(CLOSING\s+PROCEDURES?|POSSESSION|TEMPORARY\s+LEASE|PRORATIONS?|SETTLEMENT\s+CHARGES|DEED|WARRANTIES?):\s*$/gmi,
			
			// Legal and procedural clauses
			/^(DEFAULT\s+PROCEDURES?|REMEDIES|DISPUTE\s+RESOLUTION|MEDIATION\s+PROCEDURES?|ARBITRATION|ATTORNEY'S\s+FEES|NOTICES?|TIME\s+IS\s+OF\s+THE\s+ESSENCE):\s*$/gmi,
			
			// Disclosure and representation clauses
			/^(SELLER'S\s+DISCLOSURES?|BUYER'S\s+REPRESENTATIONS?|BROKER'S\s+DISCLOSURES?|SQUARE\s+FOOTAGE|UTILITY\s+DISTRICTS?|MEMBERSHIP\s+IN\s+PROPERTY\s+OWNERS?\s+ASSOCIATION):\s*$/gmi,
			
			// Addenda and amendments
			/^(ADDENDUM\s+FOR|AMENDMENT\s+TO|NOTICE\s+OF|TERMINATION\s+OF|EXTENSION\s+OF).*:\s*$/gmi,
			
			// Signature and execution sections
			/^(BUYER|SELLER|LISTING\s+BROKER|OTHER\s+BROKER|OPTION\s+FEE\s+RECEIPT|EARNEST\s+MONEY\s+RECEIPT):\s*$/gmi,
		];

		// Find all clause boundaries with enhanced detection
		const clauseBoundaries: { index: number; text: string; type: string; priority: number }[] = [];
		
		clausePatterns.forEach((pattern, patternIndex) => {
			// Reset regex global flag
			pattern.lastIndex = 0;
			let match;
			while ((match = pattern.exec(text)) !== null) {
				// Assign priority based on pattern type (lower index = higher priority)
				let priority = patternIndex;
				if (patternIndex <= 4) priority = 1; // High priority for main structural patterns
				else if (patternIndex <= 6) priority = 2; // Medium priority for standard sections
				else priority = 3; // Lower priority for specific subsections
				
				clauseBoundaries.push({
					index: match.index,
					text: match[0].trim(),
					type: `pattern_${patternIndex}`,
					priority: priority
				});
				
				// Avoid infinite loops with global regex
				if (!pattern.global) break;
			}
		});

		// Sort boundaries by position, then by priority
		clauseBoundaries.sort((a, b) => {
			if (a.index !== b.index) return a.index - b.index;
			return a.priority - b.priority; // Higher priority (lower number) first
		});

		// Remove duplicate boundaries (same position, keep highest priority)
		const uniqueBoundaries = [];
		for (let i = 0; i < clauseBoundaries.length; i++) {
			const current = clauseBoundaries[i];
			const next = clauseBoundaries[i + 1];
			
			// Skip if next boundary is very close (within 10 characters) and has lower priority
			if (next && Math.abs(next.index - current.index) <= 10 && next.priority > current.priority) {
				continue;
			}
			uniqueBoundaries.push(current);
		}

		if (uniqueBoundaries.length === 0) {
			logger.info('No TREC clauses detected, falling back to semantic chunking');
			return this.splitOnSemanticBoundaries(text, chunkSize, chunkOverlap);
		}

		logger.info(`Found ${uniqueBoundaries.length} TREC form clause boundaries`);

		// Enhanced clause extraction with context preservation
		let currentClause = '';
		let lastBoundaryIndex = 0;
		let clauseContext = ''; // Track current section context

		for (let i = 0; i < uniqueBoundaries.length; i++) {
			const boundary = uniqueBoundaries[i];
			const nextBoundary = uniqueBoundaries[i + 1];
			
			// Update context if this is a major section boundary
			if (boundary.priority === 1) {
				clauseContext = boundary.text;
			}
			
			// Extract text from last boundary to current boundary (content before current section)
			if (boundary.index > lastBoundaryIndex) {
				const precedingText = text.substring(lastBoundaryIndex, boundary.index).trim();
				if (precedingText) {
					// Include preceding text with current clause if it fits
					const potentialAddition = (currentClause ? '\n\n' : '') + precedingText;
					if (currentClause.length + potentialAddition.length < chunkSize) {
						currentClause += potentialAddition;
					} else if (precedingText.length >= this.chunkingConfig.minChunkSize) {
						// Preceding text is large enough to be its own chunk
						if (currentClause.trim()) {
							chunks.push(this.enhanceChunkWithContext(currentClause.trim(), clauseContext));
						}
						currentClause = precedingText;
					}
				}
			}

			// Extract clause content (from current boundary to next boundary)
			const clauseEnd = nextBoundary ? nextBoundary.index : text.length;
			const clauseContent = text.substring(boundary.index, clauseEnd).trim();
			
			// Enhanced context preservation: include section header in chunk
			const contextualContent = boundary.priority === 1 ? 
				`${boundary.text}\n\n${clauseContent}` : clauseContent;
			
			if (currentClause.length + contextualContent.length + 2 <= chunkSize) {
				// Clause fits in current chunk
				currentClause += (currentClause ? '\n\n' : '') + contextualContent;
			} else {
				// Clause doesn't fit, finalize current chunk and start new one
				if (currentClause.trim()) {
					chunks.push(this.enhanceChunkWithContext(currentClause.trim(), clauseContext));
				}
				
				// Handle oversized clauses by splitting them semantically while preserving structure
				if (contextualContent.length > chunkSize) {
					const subChunks = this.splitOnSemanticBoundaries(contextualContent, chunkSize, chunkOverlap);
					// Add context to each sub-chunk
					for (let j = 0; j < subChunks.length - 1; j++) {
						chunks.push(this.enhanceChunkWithContext(subChunks[j], clauseContext));
					}
					// Start next chunk with the last sub-chunk (provides overlap)
					currentClause = subChunks[subChunks.length - 1] || '';
				} else {
					currentClause = contextualContent;
				}
			}

			lastBoundaryIndex = clauseEnd;
		}

		// Add final clause if exists
		if (currentClause.trim()) {
			chunks.push(this.enhanceChunkWithContext(currentClause.trim(), clauseContext));
		}

		// Filter out chunks that are too small, but keep contextually important ones
		const filteredChunks = chunks.filter(chunk => {
			// Keep chunks that are large enough OR contain important keywords
			return chunk.length >= this.chunkingConfig.minChunkSize || 
				   /^(PARTIES|PROPERTY|SALES\s+PRICE|FINANCING|CLOSING|DEFAULT|TREC\s+NO\.?)/i.test(chunk);
		});
		
		logger.info(`Enhanced TREC form split into ${filteredChunks.length} context-aware clause-based chunks`);
		return filteredChunks.length > 0 ? filteredChunks : [text]; // Fallback to original text if no valid chunks
	}

	/**
	 * Enhance chunk with contextual information for better retrieval
	 */
	private enhanceChunkWithContext(chunk: string, context: string): string {
		if (!context || chunk.toLowerCase().includes(context.toLowerCase())) {
			return chunk;
		}
		// Prepend context to chunk for better searchability, but keep it subtle
		return `[${context}]\n\n${chunk}`;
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
