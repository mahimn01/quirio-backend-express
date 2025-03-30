// services/rag/documentRagIntegrationService.ts

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import logger from '../../../lib/logger';
import documentManagementService, {
	DocumentInfo,
} from './documentManagementService';
import documentProcessingService from './documentProcessingService';
import { Document } from '../../../models/document.model';
import fileStorage from '../../../lib/fileStorage';
import { DocumentMetadata } from './vectorDatabaseService';

// Simple in-memory queue implementation
class ProcessingQueue {
	private queue: (() => Promise<void>)[] = [];
	private isProcessing = false;
	private maxConcurrent = 2; // Process up to 2 documents simultaneously
	private currentProcessing = 0;

	async add(processor: () => Promise<void>): Promise<void> {
		this.queue.push(processor);

		if (!this.isProcessing) {
			this.processQueue();
		}
	}

	private async processQueue(): Promise<void> {
		if (
			this.queue.length === 0 ||
			this.currentProcessing >= this.maxConcurrent
		) {
			if (this.currentProcessing === 0) {
				this.isProcessing = false;
			}
			return;
		}

		this.isProcessing = true;
		this.currentProcessing++;
		const processor = this.queue.shift();

		try {
			if (processor) {
				await processor();
			} else {
				logger.warn('Processor was unexpectedly undefined in ProcessingQueue');
			}
		} catch (error) {
			logger.error('Error processing queue item:', error);
		} finally {
			this.currentProcessing--;
			// Continue processing the queue
			this.processQueue();
		}
	}
}

/**
 * Service to handle integration between the Document system and RAG system
 */
class DocumentRagIntegrationService {
	private processingQueue = new ProcessingQueue();

	/**
	 * Queue a document for RAG processing
	 * @param documentId The ID of the document to process
	 */
	// Update the queueDocumentForRagProcessing method to use the fallback-capable processor
	async queueDocumentForRagProcessing(documentId: string): Promise<void> {
		logger.info(`Queuing document ${documentId} for RAG processing`);

		await this.processingQueue.add(async () => {
			try {
				// Fetch the document to ensure we have the latest data
				const document = await Document.findOne({
					where: { id: documentId },
				});

				if (!document) {
					logger.warn(
						`Document ${documentId} not found, skipping RAG processing`,
					);
					return;
				}

				// Use the fallback-capable method
				await this.processDocumentForRagWithFallback(document);
			} catch (error) {
				logger.error(
					`Error processing queued document ${documentId} for RAG:`,
					error,
				);
			}
		});
	}

	/**
	 * Queue a document for RAG removal
	 * @param documentId The ID of the document to remove
	 */
	async queueDocumentForRagRemoval(documentId: string): Promise<void> {
		logger.info(`Queuing document ${documentId} for RAG removal`);

		await this.processingQueue.add(async () => {
			try {
				// Fetch the document to ensure we have the latest data
				const document = await Document.findOne({
					where: { id: documentId },
				});

				if (!document) {
					logger.warn(
						`Document ${documentId} not found for RAG removal`,
					);
					// Try to remove by ID anyway
					try {
						await documentManagementService.deleteDocument(
							documentId.toString(),
						);
						logger.info(
							`Removed document ${documentId} from RAG by ID`,
						);
					} catch (ragError) {
						logger.warn(
							`Error removing document ${documentId} from RAG by ID:`,
							ragError,
						);
					}
					return;
				}

				await this.removeDocumentFromRag(document);
			} catch (error) {
				logger.error(
					`Error processing queued document ${documentId} for RAG removal:`,
					error,
				);
			}
		});
	}

	/**
	 * Process a document for RAG when it's marked as RAG-enabled
	 * @param document The document to process
	 */
	async processDocumentForRag(document: Document): Promise<boolean> {
		try {
			logger.info(`Processing document ${document.id} for RAG`);

			// Skip if document is not RAG-enabled
			if (!document.isRagEnabled) {
				logger.info(
					`Document ${document.id} is not RAG-enabled, skipping RAG processing`,
				);
				return false;
			}

			// Update document to indicate RAG processing is in progress
			const inProgressMetadata = {
				...(document.ragMetadata || {}),
				ragProcessingStatus: 'processing',
				ragProcessingStarted: new Date().toISOString(),
			};

			await document.update({
				ragMetadata: inProgressMetadata,
			});

			logger.info(
				`Updated document ${document.id} with RAG processing status: processing`,
			);

			// Get the file path
			const uploadDir = await fileStorage.getUploadDirectory();
			const filePath = path.join(uploadDir, document.fileReference);

			// Check if file exists
			try {
				await fs.access(filePath, fs.constants.F_OK);
			} catch (error) {
				logger.error(
					`File not found for document ${document.id}: ${document.fileReference}`,
				);

				// Update document to indicate RAG processing failed
				const errorMetadata = {
					...inProgressMetadata,
					ragProcessingStatus: 'failed',
					ragProcessingError: 'File not found',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				return false;
			}

			// Prepare metadata for RAG - IMPORTANT: Now include access permissions
            const ragMetadata: DocumentMetadata = {
                documentId: document.id.toString(),
                title: document.name,
                source: 'file',
                documentType: this.mapDocumentType(document.documentType),
                lastUpdated: document.lastModifiedDate.toISOString(),
                // Include client and home information if available
                ...(document.clientId ? { clientId: document.clientId } : {}),
                ...(document.homeId ? { homeId: document.homeId } : {}),
                // Add realtorId who owns the document
                realtorId: document.realtorId,
                // Add access permissions to metadata
                accessPermissions: {
                    read: document.accessPermissions.read || [],
                    // No need to include write/delete permissions for RAG
                },
                // Add a flag to indicate if this is a system document (accessible to all)
                isSystemDocument: document.ragMetadata?.isSystemDocument === true,
            };

			// Add any custom metadata from the document
			if (
				document.ragMetadata &&
				typeof document.ragMetadata === 'object'
			) {
				// Filter out our internal tracking fields
				const customMetadata = { ...document.ragMetadata };
				delete customMetadata.ragProcessingStatus;
				delete customMetadata.ragProcessingStarted;
				delete customMetadata.ragProcessingCompleted;
				delete customMetadata.ragProcessingError;
				delete customMetadata.ragDocumentId;
				delete customMetadata.ragRemovedAt;

				// Add remaining custom metadata
				Object.assign(ragMetadata, customMetadata);
			}

			// Remove any existing document with this ID from RAG before creating a new one
			try {
				// Try to delete by document ID
				await documentManagementService.deleteDocument(
					document.id.toString(),
				);
				logger.info(
					`Removed existing document ${document.id} from RAG by document ID`,
				);

				// Also try to delete by RAG document ID if it exists
				const ragDocumentId = document.ragMetadata?.ragDocumentId;
				if (ragDocumentId) {
					await documentManagementService.deleteDocument(
						ragDocumentId,
					);
					logger.info(
						`Removed existing document ${document.id} from RAG by RAG document ID ${ragDocumentId}`,
					);
				}
			} catch (deleteError) {
				// Ignore errors, document might not exist in RAG
				logger.debug(
					`No existing document found in RAG for ${document.id}, or error removing:`,
					deleteError,
				);
			}

			// Create document in RAG system
			let documentInfo: DocumentInfo;

			try {
				documentInfo =
					await documentManagementService.createDocumentFromFile(
						filePath,
						ragMetadata,
					);
			} catch (processingError) {
				// If direct file processing fails, try to extract text first
				logger.warn(
					`Error processing document directly, attempting text extraction: ${processingError}`,
				);

				try {
					// Extract text from the document
					let extractedText: string;
					const fileExtension = path.extname(filePath).toLowerCase();

					if (fileExtension === '.pdf') {
						extractedText =
							await documentProcessingService.extractTextFromPdf(
								filePath,
							);
					} else if (
						fileExtension === '.html' ||
						fileExtension === '.htm'
					) {
						const html = await fs.readFile(filePath, 'utf-8');
						extractedText =
							documentProcessingService.extractTextFromHtmlString(
								html,
							);
					} else {
						extractedText = await fs.readFile(filePath, 'utf-8');
					}

					// Create document from extracted text
					documentInfo =
						await documentManagementService.createDocumentFromText(
							extractedText,
							ragMetadata,
						);
				} catch (extractionError) {
					logger.error(
						`Error extracting text from document: ${extractionError}`,
					);
					throw new Error(
						`Failed to process document: ${extractionError}`,
					);
				}
			}

			logger.info(
				`Successfully processed document ${document.id} for RAG, created RAG document ${documentInfo.id}`,
			);

			// Update RAG metadata with success information
			const successMetadata = {
				...inProgressMetadata,
				ragDocumentId: documentInfo.id,
				ragProcessingStatus: 'completed',
				ragProcessingCompleted: new Date().toISOString(),
			};

			// Update the document with the RAG document ID and status
			await document.update({
				ragMetadata: successMetadata,
			});

			logger.info(
				`Updated document ${document.id} with RAG document ID ${documentInfo.id} and status: completed`,
			);

			return true;
		} catch (error) {
			logger.error(
				`Error processing document ${document.id} for RAG:`,
				error,
			);

			// Update document to indicate RAG processing failed
			try {
				const errorMetadata = {
					...(document.ragMetadata || {}),
					ragProcessingError:
						error instanceof Error ? error.message : String(error),
					ragProcessingStatus: 'failed',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				logger.info(
					`Updated document ${document.id} with RAG processing error and status: failed`,
				);
			} catch (updateError) {
				logger.error(
					`Error updating document ${document.id} with RAG processing error:`,
					updateError,
				);
			}

			return false;
		}
	}

	/**
	 * Remove a document from RAG when it's no longer RAG-enabled or deleted
	 * @param document The document to remove from RAG
	 */
	async removeDocumentFromRag(document: Document): Promise<boolean> {
		try {
			logger.info(`Removing document ${document.id} from RAG`);

			// Check if document has RAG metadata with a RAG document ID
			const ragDocumentId = document.ragMetadata?.ragDocumentId;
			let removed = false;

			if (ragDocumentId) {
				// Try to delete by RAG document ID
				try {
					removed =
						await documentManagementService.deleteDocument(
							ragDocumentId,
						);
					logger.info(
						`${removed ? 'Successfully' : 'Failed to'} remove document ${document.id} from RAG by RAG document ID ${ragDocumentId}`,
					);
				} catch (error) {
					logger.error(
						`Error removing document ${document.id} from RAG by RAG document ID ${ragDocumentId}:`,
						error,
					);
				}
			}

			// If removal by RAG document ID failed or there was no RAG document ID, try by document ID
			if (!removed) {
				try {
					removed = await documentManagementService.deleteDocument(
						document.id.toString(),
					);
					logger.info(
						`${removed ? 'Successfully' : 'Failed to'} remove document ${document.id} from RAG by document ID`,
					);
				} catch (error) {
					logger.error(
						`Error removing document ${document.id} from RAG by document ID:`,
						error,
					);
				}
			}

			// If the document still exists (not being deleted), update its metadata
			if (document) {
				try {
					const updatedMetadata = {
						...(document.ragMetadata || {}),
						ragDocumentId: null,
						ragProcessingStatus: null,
						ragRemovedAt: new Date().toISOString(),
					};

					await document.update({
						ragMetadata: updatedMetadata,
					});

					logger.info(
						`Updated document ${document.id} to clear RAG metadata`,
					);
				} catch (updateError) {
					logger.error(
						`Error updating document ${document.id} to clear RAG metadata:`,
						updateError,
					);
				}
			}

			return removed;
		} catch (error) {
			logger.error(
				`Error removing document ${document.id} from RAG:`,
				error,
			);
			return false;
		}
	}

	/**
	 * Map document type to RAG document type
	 * @param documentType The document type from the Document system
	 * @returns The corresponding document type for the RAG system
	 */
	private mapDocumentType(documentType: string): string {
		// Map from document system document types to RAG system document types
		const typeMap: Record<string, string> = {
			contract: 'legal',
			listing: 'listing',
			market_report: 'market_report',
			renovation_plan: 'renovation',
			financing: 'financing',
			neighborhood_info: 'neighborhood',
			legal: 'legal',
		};

		return typeMap[documentType.toLowerCase()] || 'general';
	}

	/**
	 * Handle RAG processing with fallback for Qdrant errors
	 * @param document The document to process
	 */
	async processDocumentForRagWithFallback(
		document: Document,
	): Promise<boolean> {
		try {
			return await this.processDocumentForRag(document);
		} catch (error) {
			logger.error(
				`Error in primary RAG processing for document ${document.id}:`,
				error,
			);

			// Check if it's a Qdrant-specific error
			const isQdrantError =
				error instanceof Error &&
				(error.message.includes('Qdrant') ||
					error.stack?.includes('qdrant') ||
					error.message.includes('PayloadFieldSchema'));

			if (isQdrantError) {
				logger.info(
					`Attempting fallback processing for document ${document.id} due to Qdrant error`,
				);
				return await this.processDocumentWithFallback(document);
			}

			// For non-Qdrant errors, rethrow
			throw error;
		}
	}

	/**
	 * Process document with fallback approach that doesn't rely on vector DB
	 * This stores the document text in document metadata instead of vector DB
	 */
	private async processDocumentWithFallback(
		document: Document,
	): Promise<boolean> {
		try {
			logger.info(
				`Processing document ${document.id} using fallback approach`,
			);

			// Update document to indicate fallback processing is in progress
			const inProgressMetadata = {
				...(document.ragMetadata || {}),
				ragProcessingStatus: 'processing_fallback',
				ragProcessingStarted: new Date().toISOString(),
			};

			await document.update({
				ragMetadata: inProgressMetadata,
			});

			// Get the file path
			const uploadDir = await fileStorage.getUploadDirectory();
			const filePath = path.join(uploadDir, document.fileReference);

			// Check if file exists
			try {
				await fs.access(filePath, fs.constants.F_OK);
			} catch (error) {
				logger.error(
					`File not found for document ${document.id}: ${document.fileReference}`,
				);

				// Update document to indicate fallback processing failed
				const errorMetadata = {
					...inProgressMetadata,
					ragProcessingStatus: 'failed',
					ragProcessingError: 'File not found',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				return false;
			}

			// Extract text from the document
			let extractedText: string;
			try {
				const fileExtension = path.extname(filePath).toLowerCase();

				if (fileExtension === '.pdf') {
					extractedText =
						await documentProcessingService.extractTextFromPdf(
							filePath,
						);
				} else if (
					fileExtension === '.html' ||
					fileExtension === '.htm'
				) {
					const html = await fs.readFile(filePath, 'utf-8');
					extractedText =
						documentProcessingService.extractTextFromHtmlString(
							html,
						);
				} else {
					extractedText = await fs.readFile(filePath, 'utf-8');
				}

				logger.info(
					`Extracted ${extractedText.length} characters from ${filePath}`,
				);
			} catch (extractError) {
				logger.error(
					`Error extracting text from document ${document.id}:`,
					extractError,
				);

				// Update document to indicate fallback processing failed
				const errorMetadata = {
					...inProgressMetadata,
					ragProcessingStatus: 'failed',
					ragProcessingError: `Error extracting text: ${extractError instanceof Error ? extractError.message : String(extractError)}`,
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});

				return false;
			}

			// Split the text into chunks (smaller chunks for metadata storage)
			const chunkSize = 2000; // Smaller chunk size for metadata
			const chunks: string[] = [];

			for (let i = 0; i < extractedText.length; i += chunkSize) {
				chunks.push(extractedText.substring(i, i + chunkSize));
			}

			logger.info(
				`Split document into ${chunks.length} chunks for fallback storage`,
			);

			// Generate a unique ID for this RAG document (not using vector DB)
			const ragDocId = uuidv4();

			// Store the document metadata with text chunks embedded
			const successMetadata = {
				...inProgressMetadata,
				ragDocumentId: ragDocId,
				ragProcessingStatus: 'completed_fallback',
				ragProcessingMethod: 'metadata_storage',
				ragContentChunks: chunks,
				ragProcessingCompleted: new Date().toISOString(),
				ragContentSummary:
					extractedText.substring(0, 500) +
					(extractedText.length > 500 ? '...' : ''),
			};

			// Update the document with the chunks and status
			await document.update({
				ragMetadata: successMetadata,
			});

			logger.info(
				`Completed fallback processing for document ${document.id} with ragDocId ${ragDocId}`,
			);
			logger.info(
				`Stored ${chunks.length} text chunks in document metadata`,
			);

			return true;
		} catch (error) {
			logger.error(
				`Error in fallback processing for document ${document.id}:`,
				error,
			);

			// Update document to indicate fallback processing failed
			try {
				const errorMetadata = {
					...(document.ragMetadata || {}),
					ragProcessingError:
						error instanceof Error ? error.message : String(error),
					ragProcessingStatus: 'failed',
					ragProcessingCompleted: new Date().toISOString(),
				};

				await document.update({
					ragMetadata: errorMetadata,
				});
			} catch (updateError) {
				logger.error(
					`Error updating document ${document.id} metadata after fallback failure:`,
					updateError,
				);
			}

			return false;
		}
	}

	/**
	 * Check and repair RAG integration for existing documents
	 * Useful for maintenance and ensuring consistency
	 */
	async repairRagIntegration(): Promise<{
		processed: number;
		removed: number;
		failed: number;
	}> {
		logger.info('Starting RAG integration repair process');

		const stats = {
			processed: 0,
			removed: 0,
			failed: 0,
		};

		try {
			// Fetch all documents
			const documents = await Document.findAll();
			logger.info(
				`Found ${documents.length} documents to check for RAG integration`,
			);

			for (const document of documents) {
				try {
					if (document.isRagEnabled) {
						// Check if document needs processing
						const needsProcessing =
							!document.ragMetadata?.ragDocumentId ||
							document.ragMetadata?.ragProcessingStatus ===
								'failed';

						if (needsProcessing) {
							await this.queueDocumentForRagProcessing(
								document.id,
							);
							logger.info(
								`Queued document ${document.id} for RAG processing repair`,
							);
							stats.processed++;
						}
					} else if (document.ragMetadata?.ragDocumentId) {
						// Document has RAG ID but is not RAG-enabled, needs removal
						await this.queueDocumentForRagRemoval(document.id);
						logger.info(
							`Queued document ${document.id} for RAG removal repair`,
						);
						stats.removed++;
					}
				} catch (error) {
					logger.error(
						`Error repairing RAG integration for document ${document.id}:`,
						error,
					);
					stats.failed++;
				}
			}

			logger.info(
				`RAG integration repair completed: ${stats.processed} processed, ${stats.removed} removed, ${stats.failed} failed`,
			);
			return stats;
		} catch (error) {
			logger.error('Error in RAG integration repair process:', error);
			throw error;
		}
	}
}

export default new DocumentRagIntegrationService();
