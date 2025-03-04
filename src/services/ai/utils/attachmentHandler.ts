/**
 * @file Attachment Handler for Claude API
 * Handles conversion of attachments to Claude-compatible format
 * Updated to extract document IDs from URLs
 */

import fs from 'fs';
import path from 'path';
import { MessageAttachment } from '../types';
import {
	isFileAttachment,
	isListingAttachment,
	isLinkAttachment,
} from '../types';
import fileStorage from '../../../lib/fileStorage';
import logger from '../../../lib/logger';
import excelService from '../../document/excelService';
import db from '../../../models';
import { v4 as uuidv4, validate as isUUID } from 'uuid';
import glob from 'glob';

// Define MIME type mappings centrally to avoid duplication
const MIME_TYPE_MAP: Record<string, string> = {
	PDF: 'application/pdf',
	pdf: 'application/pdf',
	Image: 'image/jpeg',
	image: 'image/jpeg',
	jpeg: 'image/jpeg',
	jpg: 'image/jpeg',
	png: 'image/png',
	gif: 'image/gif',
	excel: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	xls: 'application/vnd.ms-excel',
	csv: 'text/csv',
	'.pdf': 'application/pdf',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.xls': 'application/vnd.ms-excel',
	'.xlsx':
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	'.csv': 'text/csv',
};

// Define Excel MIME types
const EXCEL_MIME_TYPES = [
	'application/vnd.ms-excel',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	'application/vnd.oasis.opendocument.spreadsheet',
	'text/csv',
];

// Define file size limits
const FILE_SIZE_LIMITS = {
	PDF: 30 * 1024 * 1024, // 30MB
	EXCEL: 15 * 1024 * 1024, // 15MB
	IMAGE: 5 * 1024 * 1024, // 5MB
};

// Define common file extensions to try
const COMMON_EXTENSIONS = [
	'.pdf',
	'.jpg',
	'.jpeg',
	'.png',
	'.xlsx',
	'.xls',
	'.csv',
];

/**
 * Optimized utility to convert attachments to Claude-compatible content blocks
 * @param attachments - Array of message attachments
 * @returns Array of content blocks for Claude API
 */
export async function convertAttachmentsToClaudeFormat(
	attachments: MessageAttachment[] = [],
): Promise<any[]> {
	// If no attachments, return empty array
	if (!attachments || attachments.length === 0) {
		return [];
	}

	logger.info(`Processing ${attachments.length} attachments for Claude API`);

	// Get upload directory once - cache for performance
	const uploadDir = await fileStorage.getUploadDirectory();

	// Process each attachment in parallel for efficiency
	const attachmentPromises = attachments.map(async (attachment, index) => {
		// Guard against null or undefined attachments
		if (!attachment) {
			logger.warn(
				`Attachment at index ${index} is null or undefined, skipping`,
			);
			return null;
		}

		try {
			// Extract document ID from URL if available
			const extractedDocId = extractDocumentIdFromUrl(
				(attachment as any)?.url,
			);

			// Log processing attempt with more detailed info
			logger.debug(
				`Processing attachment ${index + 1}/${attachments.length}: ${attachment.id} of type ${attachment.type}`,
				{
					attachmentId: attachment.id,
					attachmentType: attachment.type,
					url: (attachment as any)?.url,
					extractedDocId,
					name: (attachment as any)?.name,
					mimeType: normalizeMimeType((attachment as any)?.mimeType),
				},
			);

			// Handle different attachment types
			if (isFileAttachment(attachment)) {
				// Enhance attachment with extracted document ID
				const enhancedAttachment: MessageAttachment = {
					...attachment,
					type: 'file', // Explicitly set the correct type
					documentId: extractedDocId, // Add extracted ID
					mimeType: normalizeMimeType((attachment as any).mimeType), // Normalize mime type
				};
				// Process file attachment (PDF, images, Excel, etc.)
				return await processFileAttachment(
					enhancedAttachment,
					uploadDir,
				);
			} else if (isListingAttachment(attachment)) {
				// Convert listing to text content
				return processListingAttachment(attachment);
			} else if (isLinkAttachment(attachment)) {
				// Convert link to text content
				return processLinkAttachment(attachment);
			}

			// If unknown attachment type but has URL and looks like a file, try to process as file
			if (
				attachment.id &&
				((attachment as any).url ||
					(attachment as any).name ||
					extractedDocId)
			) {
				logger.info(
					`Attempting to process non-standard attachment as file: ${attachment.id}`,
				);

				// Create an enhanced attachment with extracted document ID
				const enhancedAttachment: MessageAttachment = {
					...attachment,
					type: 'file', // Set the correct literal type
					documentId: extractedDocId,
					mimeType: normalizeMimeType((attachment as any).mimeType),
					fileReference: extractedDocId || attachment.id,
					createdAt: attachment.createdAt || new Date().toISOString(), // Ensure createdAt is defined
				};

				return await processFileAttachment(
					enhancedAttachment,
					uploadDir,
				);
			}

			// Truly unknown attachment type - try to find most recent file as fallback
			logger.warn(
				`Unknown attachment type: ${(attachment as any).type || 'undefined'} for ID ${attachment.id}`,
			);

			// As last resort, try to find the most recent file
			try {
				const files = await fs.promises.readdir(uploadDir);

				if (files.length > 0) {
					// Get file stats for each file
					const fileStats = await Promise.all(
						files.map(async (file) => {
							const filePath = path.join(uploadDir, file);
							try {
								const stats = await fs.promises.stat(filePath);
								return { file, stats, path: filePath };
							} catch (e) {
								return null;
							}
						}),
					);

					// Filter out errors and directories, sort by creation time
					const sortedFiles = fileStats
						.filter(
							(f): f is NonNullable<typeof f> =>
								f !== null && f.stats.isFile(),
						)
						.sort((a, b) => b.stats.ctimeMs - a.stats.ctimeMs);

					if (sortedFiles.length > 0) {
						const recentFile = sortedFiles[0];
						const fileName = recentFile.file;
						const filePath = recentFile.path;
						const extension = path.extname(fileName);
						const mimeType = getMimeTypeFromExtension(extension);

						logger.info(
							`Using most recent file as fallback: ${fileName}`,
						);

						// Create temporary attachment
						const tempAttachment: MessageAttachment = {
							id: attachment.id,
							type: 'file', // Set the correct literal type
							name: fileName,
							fileReference: fileName,
							mimeType: mimeType,
							size: recentFile.stats.size,
							createdAt: new Date().toISOString(),
						};

						return await processFileByPath(
							filePath,
							mimeType,
							tempAttachment,
						);
					}
				}
			} catch (fallbackError) {
				logger.error('Error in fallback file search:', fallbackError);
			}

			return {
				type: 'text',
				text: `[Attachment: ${(attachment as any)?.name || attachment.id} - Cannot determine attachment type for processing]`,
			};
		} catch (error) {
			logger.error(
				`Error processing attachment (${attachment?.id || 'unknown'}):`,
				error,
			);
			// Return a text block explaining the error for this attachment
			return {
				type: 'text',
				text: `[Error processing attachment ${attachment?.id || 'unknown'}: ${error instanceof Error ? error.message : 'Unknown error'}]`,
			};
		}
	});

	// Wait for all attachments to be processed and filter out nulls
	const processedAttachments = (await Promise.all(attachmentPromises)).filter(
		(block) => block !== null,
	);

	logger.info(
		`Successfully processed ${processedAttachments.length} of ${attachments.length} attachments`,
	);

	return processedAttachments;
}

/**
 * Extract document ID from URL
 * Example URL: /api/files/9d16f850-11aa-4d04-9836-bdc356518722/download
 *
 * @param url URL string that may contain a document ID
 * @returns Extracted document ID or undefined
 */
function extractDocumentIdFromUrl(url?: string): string | undefined {
	if (!url) return undefined;

	// Match UUID pattern in the URL
	const uuidPattern =
		/\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i;
	const match = url.match(uuidPattern);

	if (match && match[1]) {
		logger.debug(`Extracted document ID from URL: ${match[1]}`);
		return match[1];
	}

	return undefined;
}

/**
 * Normalize generic MIME types to standard values
 *
 * @param mimeType Generic MIME type string (like "PDF" or "Image")
 * @returns Standard MIME type
 */
function normalizeMimeType(mimeType?: string): string {
	if (!mimeType) return 'application/octet-stream';

	// If already a proper MIME type, return as is
	if (mimeType.includes('/')) return mimeType;

	// Convert generic types to standard MIME types
	return MIME_TYPE_MAP[mimeType] || 'application/octet-stream';
}

/**
 * Get MIME type from file extension
 */
function getMimeTypeFromExtension(extension: string): string {
	return MIME_TYPE_MAP[extension.toLowerCase()] || 'application/octet-stream';
}

/**
 * Detect MIME type from filename
 */
function getMimeTypeFromFilename(filename: string): string {
	if (!filename) return 'application/octet-stream';
	const extension = path.extname(filename).toLowerCase();
	return getMimeTypeFromExtension(extension);
}

/**
 * Get file extension from MIME type
 * @param mimeType - MIME type string
 * @returns File extension with dot
 */
function getExtensionFromMimeType(mimeType: string): string {
	// Reverse lookup in the MIME_TYPE_MAP
	for (const [ext, mime] of Object.entries(MIME_TYPE_MAP)) {
		if (mime === mimeType && ext.startsWith('.')) {
			return ext;
		}
	}
	return '';
}

/**
 * Check if MIME type is an Excel format
 * @param mimeType - MIME type to check
 * @returns Boolean indicating if it's an Excel file
 */
function isExcelFile(mimeType: string): boolean {
	return EXCEL_MIME_TYPES.includes(mimeType);
}

/**
 * Efficiently process a file attachment (PDF, image, Excel, etc.)
 * Enhanced for Multer support and better file lookup
 *
 * @param attachment - File attachment object
 * @param uploadDir - The upload directory path
 * @returns Claude-compatible content block
 */
async function processFileAttachment(
	attachment: MessageAttachment,
	uploadDir: string,
): Promise<any | null> {
	try {
		// Ensure attachment is defined
		if (!attachment) {
			throw new Error('Attachment is null or undefined');
		}

		// Get file info directly from the attachment with safety checks
		const fileName = (attachment as any)?.name || `file-${attachment.id}`;
		const fileReference =
			(attachment as any)?.fileReference || attachment.id;
		const mimeType =
			normalizeMimeType((attachment as any)?.mimeType) ||
			getMimeTypeFromFilename(fileName);

		// Get document ID either from the enhanced attachment or by extracting from URL
		const documentId =
			(attachment as any)?.documentId ||
			extractDocumentIdFromUrl((attachment as any)?.url);

		logger.debug(
			`Processing file attachment: ${fileName} (${mimeType}), ref: ${fileReference}, docId: ${documentId || 'none'}`,
			{
				attachmentId: attachment.id,
				fileName,
				fileReference,
				mimeType,
				documentId,
			},
		);

		// Find the file using a series of lookup strategies
		const filePath = await findFilePath(uploadDir, {
			documentId,
			fileReference,
			attachmentId: attachment.id,
			fileName,
			mimeType,
		});

		if (filePath) {
			return await processFileByPath(
				filePath,
				getMimeTypeFromExtension(path.extname(filePath)) || mimeType,
				attachment,
			);
		}

		// If no file was found after trying all paths
		logger.warn(
			`File not found for attachment ${attachment.id} after trying multiple paths`,
		);
		return {
			type: 'text',
			text: `[Attachment: ${fileName} - File not found on server after trying multiple paths]`,
		};
	} catch (error) {
		logger.error(`Error processing file attachment:`, error);
		return {
			type: 'text',
			text: `[Error processing file attachment: ${error instanceof Error ? error.message : 'Unknown error'}]`,
		};
	}
}

/**
 * Find a file path using multiple lookup strategies
 *
 * @param uploadDir - Upload directory to search in
 * @param options - Search parameters
 * @returns File path if found, null otherwise
 */
/**
 * Find a file path using multiple lookup strategies
 *
 * @param uploadDir - Upload directory to search in
 * @param options - Search parameters
 * @returns File path if found, null otherwise
 */
async function findFilePath(
	uploadDir: string,
	options: {
		documentId?: string;
		fileReference?: string;
		attachmentId?: string;
		fileName?: string;
		mimeType?: string;
	},
): Promise<string | null> {
	const { documentId, fileReference, attachmentId, fileName, mimeType } =
		options;

	// Store all attempted paths for better logging
	const attemptedPaths: string[] = [];

	// 1. First try checking if we have a document ID we can use
	if (documentId && isUUID(documentId)) {
		try {
			const Document = db.Document;
			if (Document) {
				const document = await Document.findByPk(documentId);
				if (document) {
					// Found document in database
					const docPath = path.join(
						uploadDir,
						document.fileReference,
					);
					attemptedPaths.push(docPath);
					try {
						await fs.promises.access(docPath, fs.constants.F_OK);
						logger.debug(
							`Found file via document lookup: ${docPath}`,
						);
						return docPath;
					} catch (err) {
						logger.debug(
							`Document found but file not accessible: ${docPath}`,
						);
						// Continue to try other methods
					}
				}
			}
		} catch (err) {
			logger.debug(`Error looking up document by ID: ${documentId}`, err);
			// Continue to try other methods
		}
	}

	// 2. Check if the document ID itself is a file reference (without database lookup)
	if (documentId) {
		const docIdPath = path.join(uploadDir, documentId);
		attemptedPaths.push(docIdPath);
		try {
			await fs.promises.access(docIdPath, fs.constants.F_OK);
			logger.debug(
				`Found file using document ID as filename: ${docIdPath}`,
			);
			return docIdPath;
		} catch (err) {
			logger.debug(
				`File not found using document ID as filename: ${docIdPath}`,
			);

			// FIX: Check if documentId already has an extension
			const hasExtension =
				documentId.includes('.') && /\.[a-zA-Z0-9]+$/.test(documentId);

			if (!hasExtension) {
				// Try common extensions if the ID doesn't already have one
				for (const ext of COMMON_EXTENSIONS) {
					const extPath = path.join(uploadDir, `${documentId}${ext}`);
					attemptedPaths.push(extPath);
					try {
						await fs.promises.access(extPath, fs.constants.F_OK);
						logger.debug(
							`Found file using document ID with extension: ${extPath}`,
						);
						return extPath;
					} catch {
						// Continue to next extension
					}
				}
			} else {
				// If documentId has extension but file not found, try removing extension and trying others
				const baseName = documentId.substring(
					0,
					documentId.lastIndexOf('.'),
				);
				logger.debug(`Trying with base name: ${baseName}`);

				for (const ext of COMMON_EXTENSIONS) {
					if (documentId.toLowerCase().endsWith(ext)) continue; // Skip the current extension
					const alternateExtPath = path.join(
						uploadDir,
						`${baseName}${ext}`,
					);
					attemptedPaths.push(alternateExtPath);
					try {
						await fs.promises.access(
							alternateExtPath,
							fs.constants.F_OK,
						);
						logger.debug(
							`Found file using alternate extension: ${alternateExtPath}`,
						);
						return alternateExtPath;
					} catch {
						// Continue to next extension
					}
				}
			}
		}
	}

	// 3. Check if the attachment has a valid fileReference directly
	if (fileReference) {
		const directPath = path.join(uploadDir, fileReference);
		attemptedPaths.push(directPath);
		try {
			await fs.promises.access(directPath, fs.constants.F_OK);
			logger.debug(
				`Found file directly using fileReference: ${directPath}`,
			);
			return directPath;
		} catch (err) {
			logger.debug(
				`File not found using direct fileReference: ${directPath}`,
			);
			// Continue to other methods
		}
	}

	// 4. Check if there's a file with the attachment ID as name
	if (attachmentId) {
		const idPath = path.join(uploadDir, attachmentId);
		attemptedPaths.push(idPath);
		try {
			await fs.promises.access(idPath, fs.constants.F_OK);
			logger.debug(
				`Found file using attachment ID as filename: ${idPath}`,
			);
			return idPath;
		} catch (err) {
			logger.debug(
				`File not found using attachment ID as filename: ${idPath}`,
			);
			// Continue to other methods
		}
	}

	// 5. Try to use the filename directly if provided
	if (fileName) {
		const fileNamePath = path.join(uploadDir, path.basename(fileName));
		attemptedPaths.push(fileNamePath);
		try {
			await fs.promises.access(fileNamePath, fs.constants.F_OK);
			logger.debug(`Found file using attachment name: ${fileNamePath}`);
			return fileNamePath;
		} catch (err) {
			logger.debug(
				`File not found using attachment name: ${fileNamePath}`,
			);
			// Continue to other methods
		}
	}

	// 6. Look for files similar to the attachment name
	if (fileName) {
		const baseName = path.basename(fileName, path.extname(fileName));
		const similarNamePattern = path.join(uploadDir, `*${baseName}*`);

		try {
			const similarFiles = glob.sync(similarNamePattern);

			if (similarFiles.length > 0) {
				logger.debug(
					`Found ${similarFiles.length} files with similar name to ${baseName}`,
				);

				// Sort by creation time (newest first)
				const fileStats = await Promise.all(
					similarFiles.map(async (file) => {
						try {
							const stats = await fs.promises.stat(file);
							return { file, stats };
						} catch (e) {
							return null;
						}
					}),
				);

				const sortedFiles = fileStats
					.filter((f): f is NonNullable<typeof f> => f !== null)
					.sort((a, b) => b.stats.ctimeMs - a.stats.ctimeMs);

				if (sortedFiles.length > 0) {
					const recentFile = sortedFiles[0];
					logger.debug(
						`Found file with similar name: ${recentFile.file}`,
					);
					return recentFile.file;
				}
			}
		} catch (globErr) {
			logger.debug(`Error finding files with similar name: ${globErr}`);
		}
	}

	// 7. Try to find files that match the mime type specifically
	// This is particularly useful for Excel files
	if (mimeType) {
		const extensions = getExtensionsForMimeType(mimeType);

		if (extensions.length > 0) {
			logger.debug(
				`Looking for files with extensions: ${extensions.join(', ')}`,
			);

			for (const ext of extensions) {
				const pattern = path.join(uploadDir, `*${ext}`);
				try {
					const matchingFiles = glob.sync(pattern);

					if (matchingFiles.length > 0) {
						logger.debug(
							`Found ${matchingFiles.length} files with extension ${ext}`,
						);

						// Sort by modification time (newest first)
						const fileStats = await Promise.all(
							matchingFiles.map(async (file) => {
								try {
									const stats = await fs.promises.stat(file);
									return { file, stats };
								} catch (e) {
									return null;
								}
							}),
						);

						const sortedFiles = fileStats
							.filter(
								(f): f is NonNullable<typeof f> => f !== null,
							)
							.sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);

						if (sortedFiles.length > 0) {
							const recentFile = sortedFiles[0].file;
							logger.debug(
								`Using most recent ${ext} file: ${recentFile}`,
							);
							return recentFile;
						}
					}
				} catch (globErr) {
					logger.debug(
						`Error searching for ${ext} files: ${globErr}`,
					);
				}
			}
		}
	}

	// 8. As a last resort, find any recently created file
	try {
		const allFiles = await fs.promises.readdir(uploadDir);

		// Get stats for all files
		const fileStats = await Promise.all(
			allFiles.map(async (file) => {
				const filePath = path.join(uploadDir, file);
				try {
					const stats = await fs.promises.stat(filePath);
					if (stats.isFile()) {
						const ext = path.extname(file).toLowerCase();
						const detectedMime = getMimeTypeFromExtension(ext);

						// Group MIME types (e.g., image/*, application/pdf, excel files)
						let mimeMatches = false;

						if (mimeType) {
							mimeMatches =
								(detectedMime.startsWith('image/') &&
									mimeType.startsWith('image/')) ||
								(detectedMime === 'application/pdf' &&
									mimeType === 'application/pdf') ||
								(isExcelFile(detectedMime) &&
									isExcelFile(mimeType));
						}

						return {
							file,
							filePath,
							stats,
							mimeType: detectedMime,
							mimeMatches,
							ext,
						};
					}
				} catch (e) {
					// Ignore errors
				}
				return null;
			}),
		);

		// Filter for Excel files specifically if that's what we're looking for
		if (mimeType && isExcelFile(mimeType)) {
			const excelFiles = fileStats
				.filter(
					(f): f is NonNullable<typeof f> =>
						f !== null &&
						(f.ext === '.xlsx' ||
							f.ext === '.xls' ||
							f.ext === '.csv'),
				)
				.sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);

			if (excelFiles.length > 0) {
				logger.debug(
					`Found Excel file as fallback: ${excelFiles[0].file}`,
				);
				return excelFiles[0].filePath;
			}
		}

		// Filter out nulls, only include mime type matches, sort by creation time
		const matchingFiles = fileStats
			.filter(
				(f): f is NonNullable<typeof f> => f !== null && f.mimeMatches,
			)
			.sort((a, b) => b.stats.mtimeMs - a.stats.mtimeMs);

		if (matchingFiles.length > 0 && matchingFiles[0]) {
			const bestMatch = matchingFiles[0];
			logger.debug(
				`Found matching recent file by MIME type: ${bestMatch.file}`,
			);
			return bestMatch.filePath;
		}

		// If no MIME match, just get the most recent file
		const recentFiles = fileStats
			.filter((f): f is NonNullable<typeof f> => f !== null)
			.sort((a, b) => b.stats.mtimeMs - a.stats.ctimeMs);

		if (recentFiles.length > 0 && recentFiles[0]) {
			const mostRecent = recentFiles[0];
			logger.debug(
				`Using most recent file as fallback: ${mostRecent.file}`,
			);
			return mostRecent.filePath;
		}
	} catch (lastResortErr) {
		logger.debug(`Error in last resort file search: ${lastResortErr}`);
	}

	// Log all attempted paths for debugging
	logger.debug(`Attempted paths: ${attemptedPaths.join(', ')}`);

	return null;
}

/**
 * Get file extensions for a MIME type
 * Useful for finding files by MIME type
 */
function getExtensionsForMimeType(mimeType: string): string[] {
	const extensions: string[] = [];

	// Check for Excel file types
	if (mimeType === 'application/vnd.ms-excel') {
		extensions.push('.xls');
	} else if (
		mimeType ===
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
	) {
		extensions.push('.xlsx');
	} else if (mimeType === 'text/csv') {
		extensions.push('.csv');
	} else if (isExcelFile(mimeType)) {
		// If it's any Excel type, check all Excel extensions
		extensions.push('.xlsx', '.xls', '.csv');
	} else {
		// For other MIME types, do a reverse lookup
		for (const [ext, mime] of Object.entries(MIME_TYPE_MAP)) {
			if (mime === mimeType && ext.startsWith('.')) {
				extensions.push(ext);
			}
		}
	}

	return extensions;
}

/**
 * Process file by direct file path and mime type
 * With support for Excel files
 *
 * @param filePath - Path to the file
 * @param mimeType - MIME type of the file
 * @param attachment - Original attachment data
 * @returns Claude-compatible content block
 */
async function processFileByPath(
	filePath: string,
	mimeType: string,
	attachment: MessageAttachment,
): Promise<any> {
	try {
		// Ensure attachment is defined
		if (!attachment) {
			throw new Error('Attachment is null or undefined');
		}

		// Get stats about the file
		const stats = await fs.promises.stat(filePath);
		const fileName = (attachment as any)?.name || `file-${attachment.id}`;

		// Log file size for monitoring
		logger.debug(`Reading file: ${filePath} (${stats.size} bytes)`);

		// Process based on mime type
		if (mimeType === 'application/pdf') {
			return await processPdfFile(filePath, stats.size, fileName);
		} else if (isExcelFile(mimeType)) {
			return await processExcelFile(
				filePath,
				stats.size,
				fileName,
				mimeType,
			);
		} else if (mimeType.startsWith('image/')) {
			return await processImageFile(filePath, mimeType, fileName);
		} else {
			// Try to determine mime type from file extension if current type is generic
			if (mimeType === 'application/octet-stream') {
				const extension = path.extname(filePath).toLowerCase();
				const detectedMimeType = getMimeTypeFromExtension(extension);

				if (detectedMimeType !== 'application/octet-stream') {
					logger.debug(
						`Detected MIME type from extension: ${detectedMimeType}`,
					);
					return await processFileByPath(
						filePath,
						detectedMimeType,
						attachment,
					);
				}
			}

			// For other types, provide a description
			logger.warn(
				`File type not directly supported by Claude API: ${mimeType}`,
			);
			return {
				type: 'text',
				text: `[Attached file: ${fileName} (${mimeType}) - This file type cannot be directly processed by the AI]`,
			};
		}
	} catch (error) {
		logger.error(`Error processing file by path: ${filePath}`, error);
		throw error;
	}
}

/**
 * Process a PDF file for Claude API with cache control
 * @param filePath - Path to the PDF file
 * @param fileSize - Size of the file in bytes
 * @param fileName - Name of the file
 * @returns Claude-compatible PDF content block
 */
async function processPdfFile(
	filePath: string,
	fileSize: number,
	fileName: string,
): Promise<any> {
	// Check if file is too large (Claude has 32MB limit)
	if (fileSize > FILE_SIZE_LIMITS.PDF) {
		logger.warn(`PDF file too large for Claude API: ${fileSize} bytes`);
		return {
			type: 'text',
			text: `[Attached PDF "${fileName}" is too large (${Math.round(fileSize / (1024 * 1024))}MB) to be processed directly. Maximum size is 30MB.]`,
		};
	}

	try {
		// Read the file as a Buffer
		const fileBuffer = await fs.promises.readFile(filePath);

		// Convert to base64
		const base64Data = fileBuffer.toString('base64');

		// Return as Claude document content block with cache control for better performance
		return {
			type: 'document',
			source: {
				type: 'base64',
				media_type: 'application/pdf',
				data: base64Data,
			},
			cache_control: { type: 'ephemeral' }, // Enable caching for better performance
		};
	} catch (error) {
		logger.error(`Error reading PDF file: ${filePath}`, error);
		throw new Error(
			`Failed to read PDF file: ${error instanceof Error ? error.message : 'Unknown error'}`,
		);
	}
}

/**
 * Process an Excel file for Claude API
 * Converts Excel data to text representation
 *
 * @param filePath - Path to the Excel file
 * @param fileSize - Size of the file in bytes
 * @param fileName - Name of the file
 * @param mimeType - MIME type of the file
 * @returns Claude-compatible text content block
 */
async function processExcelFile(
	filePath: string,
	fileSize: number,
	fileName: string,
	mimeType: string,
): Promise<any> {
	// Check if file is too large (using a reasonable limit)
	if (fileSize > FILE_SIZE_LIMITS.EXCEL) {
		logger.warn(`Excel file too large for processing: ${fileSize} bytes`);
		return {
			type: 'text',
			text: `[Attached Excel file "${fileName}" is too large (${Math.round(fileSize / (1024 * 1024))}MB) to be processed directly. Maximum size is 15MB.]`,
		};
	}

	try {
		// Use the Excel service to extract content
		const excelData = await excelService.extractExcelContent(
			filePath,
			mimeType,
			{
				fileName,
				fileSize,
			},
		);

		// Format the Excel data as text
		let formattedContent = `# Excel File: ${fileName}\n\n`;

		// Add sheet information
		formattedContent += `## File contains ${excelData.sheets.length} sheets: ${excelData.sheets.join(', ')}\n\n`;

		// For each sheet, add a section with table data
		for (const sheetName of excelData.sheets) {
			const sheetData = excelData.data[sheetName];

			if (!sheetData || !sheetData.length) {
				formattedContent += `### Sheet: ${sheetName}\n*Empty or no data*\n\n`;
				continue;
			}

			formattedContent += `### Sheet: ${sheetName}\n`;

			// Add table headers if available
			if (sheetData.length > 0) {
				const headers = Object.keys(sheetData[0]);
				formattedContent += `| ${headers.join(' | ')} |\n`;
				formattedContent += `| ${headers.map(() => '---').join(' | ')} |\n`;

				// Add rows (limit to 100 rows to prevent too much text)
				const maxRows = Math.min(sheetData.length, 100);
				for (let i = 0; i < maxRows; i++) {
					const rowValues = headers.map((header) => {
						const value = sheetData[i][header];
						return value === null || value === undefined
							? ''
							: String(value);
					});
					formattedContent += `| ${rowValues.join(' | ')} |\n`;
				}

				// If there are more rows, indicate that
				if (sheetData.length > maxRows) {
					formattedContent += `\n*...and ${sheetData.length - maxRows} more rows*\n`;
				}

				formattedContent += '\n';
			} else {
				formattedContent += `*No data in this sheet*\n\n`;
			}
		}

		// Add summary information
		formattedContent += `## Summary\n`;
		formattedContent += `- File: ${fileName}\n`;
		formattedContent += `- Size: ${Math.round(fileSize / 1024)} KB\n`;
		formattedContent += `- Sheets: ${excelData.sheets.length}\n`;
		formattedContent += `- Total rows: ${Object.values(excelData.data).reduce((sum, sheetData) => sum + (sheetData?.length || 0), 0)}\n`;

		// Return as Claude text content block
		return {
			type: 'text',
			text: formattedContent,
		};
	} catch (error) {
		logger.error(`Error processing Excel file: ${filePath}`, error);

		// Return a basic error message as text
		return {
			type: 'text',
			text: `[Error processing Excel file "${fileName}": ${error instanceof Error ? error.message : 'Unknown error'}]`,
		};
	}
}

/**
 * Process an image file for Claude API
 * @param filePath - Path to the image file
 * @param mimeType - MIME type of the image
 * @param fileName - Name of the file
 * @returns Claude-compatible image content block
 */
async function processImageFile(
	filePath: string,
	mimeType: string,
	fileName: string,
): Promise<any> {
	try {
		// Read the file as a Buffer
		const fileBuffer = await fs.promises.readFile(filePath);
		const fileSize = fileBuffer.length;

		// Check file size (Claude has limits for images)
		if (fileSize > FILE_SIZE_LIMITS.IMAGE) {
			logger.warn(
				`Image file too large for Claude API: ${fileSize} bytes`,
			);
			return {
				type: 'text',
				text: `[Attached image "${fileName}" is too large (${Math.round(fileSize / (1024 * 1024))}MB) to be processed directly. Maximum size is 5MB.]`,
			};
		}

		// Convert to base64
		const base64Data = fileBuffer.toString('base64');

		// Return as Claude image content block
		return {
			type: 'image',
			source: {
				type: 'base64',
				media_type: mimeType,
				data: base64Data,
			},
		};
	} catch (error) {
		logger.error(`Error reading image file: ${filePath}`, error);
		throw new Error(
			`Failed to read image file: ${error instanceof Error ? error.message : 'Unknown error'}`,
		);
	}
}

/**
 * Process a property listing attachment
 * @param attachment - Listing attachment
 * @returns Claude-compatible text content block
 */
function processListingAttachment(attachment: MessageAttachment): any {
	if (!attachment || !isListingAttachment(attachment)) return null;

	try {
		const house = attachment.house;

		// Guard against undefined house
		if (!house) {
			return {
				type: 'text',
				text: '[Property Listing: House information missing]',
			};
		}

		// Format the listing information as a text block
		const listingText = `
Property Listing Information:
- Address: ${house.street || 'N/A'}, ${house.city || 'N/A'}, ${house.state || 'N/A'} ${house.zipCode || 'N/A'}
- Price: $${(house.price || 0).toLocaleString()}
- Size: ${house.squareFootage || 'N/A'} sq ft
- Bedrooms: ${house.bedrooms || 'N/A'}
- Bathrooms: ${house.bathrooms || 'N/A'}
- Year Built: ${house.yearBuilt || 'N/A'}
- Property Type: ${house.propertyType || 'N/A'}
- Status: ${house.status || 'N/A'}
${house.description ? `\nDescription: ${house.description}` : ''}
    `.trim();

		return {
			type: 'text',
			text: listingText,
		};
	} catch (error) {
		logger.error(`Error processing property listing:`, error);
		return {
			type: 'text',
			text: `[Error processing property listing: ${error instanceof Error ? error.message : 'Unknown error'}]`,
		};
	}
}

/**
 * Process a link attachment
 * @param attachment - Link attachment
 * @returns Claude-compatible text content block
 */
function processLinkAttachment(attachment: MessageAttachment): any {
	if (!attachment || !isLinkAttachment(attachment)) return null;

	try {
		// Format the link as a text block
		return {
			type: 'text',
			text: `Link: ${attachment.url || 'URL missing'}${attachment.title ? ` - ${attachment.title}` : ''}`,
		};
	} catch (error) {
		logger.error(`Error processing link:`, error);
		return {
			type: 'text',
			text: `[Error processing link: ${error instanceof Error ? error.message : 'Unknown error'}]`,
		};
	}
}
