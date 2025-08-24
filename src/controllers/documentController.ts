import { Request, Response } from 'express';
import db from '../models';
import fileStorage from '../lib/fileStorage';
import fs from 'fs';
import path from 'path';
import {
	Document,
	DocumentAttributes,
	AccessPermissions,
} from '../models/document.model';
import { Op, QueryTypes } from 'sequelize';
import documentRagIntegrationService from '../services/ai/rag/documentRagIntegrationService-v2';
import ragDocumentStatusChecker from '../services/ragDocumentStatusChecker';
import documentParseCacheService from '../services/ai/cache/documentParseCacheService';
import llamaAttachmentParsingService from '../services/ai/attachments/LlamaAttachmentParsing';
import pdfService from '../services/document/pdfService';
import excelService from '../services/document/excelService';
import mammoth from 'mammoth';

// Extended document interface for processed results
interface ProcessedDocument extends DocumentAttributes {
	fileUrl?: string;
	fileExists?: boolean;
}

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
	};
	file?: Express.Multer.File;
}

// Helper function to check if a user is an admin
async function isUserAdmin(userId: string): Promise<boolean> {
	try {
		const user = await db.User.findOne({
			where: { id: userId },
		});

		return user?.role === 'admin' || user?.isAdmin === true;
	} catch (error) {
		console.error('Error checking admin status:', error);
		return false;
	}
}

const documentController = {
	// Upload a new document
	async uploadDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			console.log('Request body:', req.body);
			console.log('Request file:', req.file);
			console.log('Request headers:', req.headers);

			const {
				name,
				documentType,
				clientId,
				homeId,
				isRagEnabled,
				isRagEnabledFlag, // Added to support explicit boolean conversion
				ragMetadata,
			} = req.body as {
				name: string;
				documentType: string;
				clientId?: string;
				homeId?: string;
				isRagEnabled?: string | boolean;
				isRagEnabledFlag?: string; // Added field
				ragMetadata?: string | Record<string, any>;
			};

			console.log('Parsed fields:', {
				name,
				documentType,
				clientId,
				homeId,
				isRagEnabled,
				isRagEnabledFlag,
			});

			if (!req.file) {
				console.log('No file uploaded');
				res.status(400).json({ error: 'No file uploaded' });
				return;
			}

			if (!name) {
				console.log('Name is missing');
				res.status(400).json({ error: '"name" is required' });
				return;
			}

			const fileInfo = await fileStorage.saveFile(req.file);
			console.log('Saved file info:', fileInfo);

			// Properly parse isRagEnabled value from various possible formats
			let parsedIsRagEnabled = false;

			if (
				isRagEnabled === true ||
				isRagEnabled === 'true' ||
				isRagEnabledFlag === '1'
			) {
				parsedIsRagEnabled = true;
			}

			console.log('Parsed isRagEnabled:', parsedIsRagEnabled);

			// Parse ragMetadata if it's a string
			let parsedRagMetadata = {};
			if (typeof ragMetadata === 'string') {
				try {
					parsedRagMetadata = JSON.parse(ragMetadata);
				} catch (e) {
					console.warn('Failed to parse ragMetadata JSON:', e);
				}
			} else if (ragMetadata) {
				parsedRagMetadata = ragMetadata;
			}

			console.log('Creating document with:', {
				name,
				documentType,
				clientId,
				homeId,
				realtorId: req.user.userId,
				size: fileInfo.size,
				isRagEnabled: parsedIsRagEnabled,
				ragMetadata: parsedRagMetadata,
			});

			const documentData: Omit<DocumentAttributes, 'id'> = {
				name,
				documentType,
				fileReference: fileInfo.filename,
				size: fileInfo.size,
				mimetype: fileInfo.mimetype,
				clientId: clientId || undefined,
				homeId: homeId || undefined,
				realtorId: req.user.userId,
				uploadDate: new Date(),
				lastModifiedDate: new Date(),
				accessPermissions: {
					read: [req.user.userId],
					write: [req.user.userId],
					delete: [req.user.userId],
				},
				isRagEnabled: parsedIsRagEnabled,
				ragMetadata: parsedRagMetadata,
			};

            const newDocument = await Document.create(documentData);

            // ENTERPRISE PARSE-ON-UPLOAD (non-blocking)
            (async () => {
                try {
                    const filePath = await fileStorage.getLocalFilePath(fileInfo.filename);
                    const fileBuffer = await fs.promises.readFile(filePath);
                    // Reuse any existing parse by file hash (across docs)
                    const existing = await documentParseCacheService.findAnyByFileHash(fileBuffer);
                    if (!existing) {
                        const attachments = [{
                            id: newDocument.id,
                            type: 'file',
                            name: newDocument.name,
                            originalName: newDocument.name,
                            mimeType: newDocument.mimetype || 'application/octet-stream',
                            filePath: filePath,
                            fileReference: fileInfo.filename,
                            size: fileInfo.size,
                        } as any];
                        const start = Date.now();
                        const parsed = await llamaAttachmentParsingService.processAttachmentsWithLlamaParse(attachments, {
                            extractImages: true,
                            enableOcr: true,
                            preferLibreOffice: false,
                        });
                        // Consolidate text and images
                        const textBlocks = parsed.filter(p => p.type === 'text' && p.content) as any[];
                        // Filter out fallback-only content
                        const realTextBlocks = textBlocks.filter(p => p.metadata?.extractionMethod !== 'fallback');
                        let text = (realTextBlocks.length > 0 ? realTextBlocks : textBlocks).map(p => p.content).join('\n\n');
                        const images = parsed.filter(p => p.type === 'image').map(img => ({
                            base64Data: img.base64Data,
                            mimeType: img.mimeType,
                            fileName: img.fileName,
                            size: img.fileSize,
                            metadata: img.metadata,
                        }));
                        // If Llama produced only fallback text or nothing, use native fallbacks
                        if (!text || /^\[Document: .* - Fallback processing\]/.test(text) || text.trim().length < 100) {
                            try {
                                const ext = (newDocument.name || '').toLowerCase();
                                if ((newDocument.mimetype || '').includes('pdf') || ext.endsWith('.pdf')) {
                                    const pdf = await pdfService.extractPDFContent(newDocument.id);
                                    text = pdf.text || '';
                                } else if ((newDocument.mimetype || '').includes('sheet') || ext.endsWith('.xlsx') || ext.endsWith('.xls') || ext.endsWith('.csv')) {
                                    const excel = await excelService.extractExcelContentById(newDocument.id);
                                    text = Object.values(excel.data).map(rows => rows.map(r => Object.values(r).join('\t')).join('\n')).join('\n\n');
                                } else if ((newDocument.mimetype || '').includes('word') || ext.endsWith('.docx')) {
                                    const mRes = await mammoth.extractRawText({ path: filePath });
                                    text = (mRes && (mRes as any).value) ? (mRes as any).value : '';
                                }
                            } catch (nativeErr) {
                                // ignore; leave text as-is
                            }
                        }
                        await documentParseCacheService.storeParsedResult({
                            documentId: newDocument.id,
                            fileBuffer,
                            fileName: newDocument.name,
                            mimeType: newDocument.mimetype || 'application/octet-stream',
                            extractedText: text,
                            extractedImages: images,
                            parsingMethod: 'llama_parse',
                            parsingVersion: '1.0',
                            processingTimeMs: Date.now() - start,
                            confidenceScore: 0.9,
                            processingErrors: [],
                        });
                    }
                } catch (e) {
                    console.warn('[UPLOAD_PARSE] Background parse failed:', e);
                }
            })();

            // Legacy: queue RAG if enabled (kept in place if you want to maintain RAG later)
            if (newDocument.isRagEnabled) {
                try {
                    await documentRagIntegrationService.queueDocumentForRagProcessing(newDocument.id);
                    console.log(`Queued document ${newDocument.id} for RAG processing`);
                } catch (ragError) {
                    console.warn(`Error queuing document ${newDocument.id} for RAG processing:`, ragError);
                }
            }

			console.log('Created document:', newDocument.toJSON());

			res.status(201).json({
				message: 'Document uploaded successfully',
				document: newDocument,
			});
		} catch (error) {
			console.error('Error uploading document:', error);
			res.status(500).json({
				error: 'An error occurred while uploading the document',
			});
		}
	},

	// Get all documents for a realtor
	async getDocumentsForRealtor(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			// Pagination params (defaults)
			const page = Math.max(1, parseInt((req.query.page as string) || '1', 10));
			const pageSize = Math.min(100, Math.max(1, parseInt((req.query.pageSize as string) || '50', 10)));
			const offset = (page - 1) * pageSize;

			console.log(`Fetching documents for realtor ID: ${req.user.userId} page=${page} pageSize=${pageSize}`);

			const { rows: documents, count: total } = await Document.findAndCountAll({
				where: { realtorId: req.user.userId },
				include: [
					{ model: db.Client, as: 'client', attributes: ['id', 'fullName'] },
					{ model: db.Home, as: 'home', attributes: ['id', 'street', 'city', 'state'] },
				],
				limit: pageSize,
				offset,
				order: [['uploadDate', 'DESC']],
				distinct: true,
			});

			console.log(`Found ${documents.length} docs (total=${total}) for realtor`);

			const processedDocuments: ProcessedDocument[] = await Promise.all(
				documents.map(async (document) => {
					const docJson = document.toJSON() as ProcessedDocument;
					docJson.fileUrl = await fileStorage.getFileUrl(document.fileReference);
					docJson.fileExists = await fileStorage.fileExists(document.fileReference);
					return docJson;
				})
			);

			res.json({
				page,
				pageSize,
				total,
				pages: Math.ceil(total / pageSize),
				documents: processedDocuments,
			});
		} catch (error) {
			console.error('Error fetching documents:', error);
			res.status(500).json({
				error: 'An error occurred while fetching documents',
			});
		}
	},

	// Get a specific document
	async getDocument(req: AuthenticatedRequest, res: Response): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const document = await Document.findOne({
				where: { id: req.params.documentId },
				include: [
					{
						model: db.Client,
						as: 'client',
						attributes: ['id', 'fullName'],
					},
					{
						model: db.Home,
						as: 'home',
						attributes: ['id', 'street', 'city', 'state'],
					},
					{
						model: db.User,
						as: 'realtor',
						attributes: ['id', 'fullName'],
					},
				],
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has read permission
			if (!document.accessPermissions.read.includes(req.user.userId)) {
				res.status(403).json({
					error: 'You do not have permission to view this document',
				});
				return;
			}

			// Verify the file actually exists
			const fileExists = await fileStorage.fileExists(document.fileReference);

			const fileUrl = await fileStorage.getFileUrl(
				document.fileReference,
			);

			const responseData: ProcessedDocument = {
				...document.toJSON(),
				fileUrl,
				fileExists,
			};

			res.json(responseData);
		} catch (error) {
			console.error('Error fetching document:', error);
			res.status(500).json({
				error: 'An error occurred while fetching the document',
			});
		}
	},

	// Update document information
	async updateDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const {
				name,
				documentType,
				clientId,
				homeId,
				isRagEnabled,
				ragMetadata,
			} = req.body as {
				name?: string;
				documentType?: string;
				clientId?: string;
				homeId?: string;
				isRagEnabled?: boolean;
				ragMetadata?: Record<string, any>;
			};

			const document = await Document.findOne({
				where: { id: req.params.documentId },
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has write permission
			if (!document.accessPermissions.write.includes(req.user.userId)) {
				res.status(403).json({
					error: 'You do not have permission to update this document',
				});
				return;
			}

			// Only update fields that are provided
			const updateFields: Partial<Omit<DocumentAttributes, 'id'>> = {};
			if (name !== undefined) updateFields.name = name;
			if (documentType !== undefined)
				updateFields.documentType = documentType;
			if (clientId !== undefined) updateFields.clientId = clientId;
			if (homeId !== undefined) updateFields.homeId = homeId;
			if (isRagEnabled !== undefined)
				updateFields.isRagEnabled = isRagEnabled;
			if (ragMetadata !== undefined)
				updateFields.ragMetadata = ragMetadata;
			updateFields.lastModifiedDate = new Date();

			await document.update(updateFields);

			// INTEGRATION POINT 2
			// Handle RAG integration after document update
			if (
				isRagEnabled !== undefined &&
				document.isRagEnabled !== isRagEnabled
			) {
				try {
					if (isRagEnabled) {
						// Document was enabled for RAG, queue it for processing
						await documentRagIntegrationService.queueDocumentForRagProcessing(
							document.id,
						);
						console.log(
							`Queued document ${document.id} for RAG processing after update`,
						);
					} else {
						// Document was disabled for RAG, queue it for removal
						await documentRagIntegrationService.queueDocumentForRagRemoval(
							document.id,
						);
						console.log(
							`Queued document ${document.id} for RAG removal after update`,
						);
					}
				} catch (ragError) {
					console.warn(
						`Error handling RAG integration after document update:`,
						ragError,
					);
					// Don't fail the update if RAG processing fails
				}
			}

			res.json({
				message: 'Document updated successfully',
				document,
			});
		} catch (error) {
			console.error('Error updating document:', error);
			res.status(500).json({
				error: 'An error occurred while updating the document',
			});
		}
	},

	// Delete a document
	async deleteDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const document = await Document.findOne({
				where: { id: req.params.documentId },
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has delete permission
			if (!document.accessPermissions.delete.includes(req.user.userId)) {
				res.status(403).json({
					error: 'You do not have permission to delete this document',
				});
				return;
			}

			// Try to delete the file but don't fail if file is missing
			try {
				await fileStorage.deleteFile(document.fileReference);
				console.log(
					`File ${document.fileReference} deleted successfully`,
				);
			} catch (fileError) {
				// If file doesn't exist, just log and continue
				console.warn(
					`Could not delete file ${document.fileReference}:`,
					fileError instanceof Error ? fileError.message : fileError,
				);
			}

			// INTEGRATION POINT 3 (Relaxed): Attempt to remove from RAG asynchronously, never block deletion
			if (document.isRagEnabled) {
				(async () => {
					try {
						await documentRagIntegrationService.queueDocumentForRagRemoval(document.id);
						console.log(`Queued document ${document.id} for RAG removal (non-blocking)`);
					} catch (ragError) {
						console.warn(`Could not queue RAG removal for ${document.id} (continuing deletion):`, ragError);
					}
				})();
			}

			// Delete the document record
			await document.destroy();
			console.log(`Document record ${document.id} deleted successfully`);

			res.json({ message: 'Document deleted successfully' });
		} catch (error) {
			console.error('Error deleting document:', error);
			res.status(500).json({
				error: 'An error occurred while deleting the document',
			});
		}
	},

	// Direct file download
	async downloadDocumentFile(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			console.log(
				`Processing download request for document: ${req.params.documentId}`,
			);

			// Find the document (robust UUID string comparison like view handler)
			const document = await Document.findOne({
				where: {
					id: {
						[Op.eq]: req.params.documentId.toString(),
					},
				},
			});

			if (!document) {
				console.error(`Document not found: ${req.params.documentId}`);
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has read permission
			if (!document.accessPermissions.read.includes(req.user.userId)) {
				console.error(
					`User ${req.user.userId} does not have permission to access document ${document.id}`,
				);
				res.status(403).json({
					error: 'You do not have permission to access this file',
				});
				return;
			}

			// Get the file path
			// Check file exists via storage provider
			const exists = await fileStorage.fileExists(document.fileReference);
			if (!exists) {
				console.error(`File not found in storage: ${document.fileReference}`);
				res.status(404).json({ error: 'File not found on server' });
				return;
			}

			// Set content type
			const contentType = document.mimetype || 'application/octet-stream';
			res.setHeader('Content-Type', contentType);

			// Prefer inline for images/PDFs to behave nicer in previews
			if (
				contentType === 'application/pdf' ||
				contentType.startsWith('image/')
			) {
				res.setHeader('Content-Disposition', 'inline');
			} else {
				// Set filename for download for other types
				res.setHeader(
					'Content-Disposition',
					`attachment; filename="${encodeURIComponent(document.name)}"`,
				);
			}

			// Set Cache-Control to prevent caching issues
			res.setHeader(
				'Cache-Control',
				'no-cache, no-store, must-revalidate',
			);
			res.setHeader('Pragma', 'no-cache');
			res.setHeader('Expires', '0');

			// Stream the file directly from storage
			const fileStream = await fileStorage.openReadStream(document.fileReference);

			// Handle errors during streaming
			(fileStream as any).on('error', (err: unknown) => {
				console.error(
					`Error streaming file ${document.fileReference}:`,
					err,
				);
				// Only send error if headers haven't been sent yet
				if (!res.headersSent) {
					res.status(500).json({
						error: 'Error reading file from storage',
					});
				}
			});

			// Pipe the file directly to the response
			fileStream.pipe(res);
		} catch (error) {
			console.error('Error processing file download:', error);
			res.status(500).json({
				error: 'An error occurred while processing download request',
			});
		}
	},

	// Update document permissions
	async updateDocumentPermissions(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { accessPermissions } = req.body as {
				accessPermissions: AccessPermissions;
			};

			const document = await Document.findOne({
				where: { id: req.params.documentId },
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has write permission
			if (!document.accessPermissions.write.includes(req.user.userId)) {
				res.status(403).json({
					error: 'You do not have permission to update this document',
				});
				return;
			}

			await document.update({ accessPermissions });

			res.json({
				message: 'Document permissions updated successfully',
				document,
			});
		} catch (error) {
			console.error('Error updating document permissions:', error);
			res.status(500).json({
				error: 'An error occurred while updating document permissions',
			});
		}
	},

	// Get documents for a specific client
	async getDocumentsForClient(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		console.log('Fetching documents for Client:', req.params.clientId);
		try {
			const documents = await Document.findAll({
				where: { clientId: req.params.clientId },
				include: [
					{
						model: db.Client,
						as: 'client',
						attributes: ['id', 'fullName'],
					},
					{
						model: db.Home,
						as: 'home',
						attributes: ['id', 'street', 'city', 'state'],
					},
				],
			});

			console.log('Query parameters:', {
				clientId: req.params.clientId,
				includeModels: ['Client', 'Home'],
			});
			console.log('Documents found:', documents.length);

			// Process documents to add URLs
			const processedDocuments: ProcessedDocument[] = await Promise.all(
				documents.map(async (doc) => {
					const processedDoc = doc.toJSON() as ProcessedDocument;
					processedDoc.fileUrl = await fileStorage.getFileUrl(
						doc.fileReference,
					);
					return processedDoc;
				}),
			);

			res.json(processedDocuments);
		} catch (error) {
			console.error('Error fetching documents for client:', error);
			res.status(500).json({
				error: 'An error occurred while fetching documents for the client',
			});
		}
	},

	// Get documents for a specific home
	async getDocumentsForHome(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		console.log('Fetching documents for Home:', req.params.homeId);

		try {
			const documents = await Document.findAll({
				where: { homeId: req.params.homeId },
				include: [
					{
						model: db.Client,
						as: 'client',
						attributes: ['id', 'fullName'],
					},
					{
						model: db.Home,
						as: 'home',
						attributes: ['id', 'street', 'city', 'state'],
					},
				],
			});

			console.log('Documents found:', documents.length);

			// Process documents to add URLs
			const processedDocuments: ProcessedDocument[] = await Promise.all(
				documents.map(async (doc) => {
					const processedDoc = doc.toJSON() as ProcessedDocument;
					processedDoc.fileUrl = await fileStorage.getFileUrl(
						doc.fileReference,
					);
					return processedDoc;
				}),
			);

			res.json(processedDocuments);
		} catch (error) {
			console.error('Error fetching documents for home:', error);
			res.status(500).json({
				error: 'An error occurred while fetching documents for the home',
			});
		}
	},

	async getDocumentsForUser(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		console.log('Fetching documents for User:', req.params.userId);

		try {
			const documents = await Document.findAll({
				where: { realtorId: req.params.userId },
				include: [
					{
						model: db.Client,
						as: 'client',
						attributes: ['id', 'fullName'],
					},
					{
						model: db.Home,
						as: 'home',
						attributes: ['id', 'street', 'city', 'state'],
					},
				],
			});

			console.log('Documents found:', documents.length);

			// Pagination support
			const page = parseInt(req.query.page as string) || 1;
			const pageSize = parseInt(req.query.pageSize as string) || 20;
			const { files: userFileRefs, total: totalFiles } = await fileStorage.listUserUploadFiles(page, pageSize);
			const userFiles = new Set(userFileRefs);
			// Only include documents that are in the current page of user files
			const pagedDocuments = documents.filter(doc => userFiles.has(doc.fileReference));
			const processedDocuments: ProcessedDocument[] = await Promise.all(pagedDocuments.map(async (doc) => {
				const processedDoc = doc.toJSON() as ProcessedDocument;
				processedDoc.fileUrl = userFiles.has(doc.fileReference)
					? await fileStorage.getFileUrl(doc.fileReference)
					: undefined;
				processedDoc.fileExists = userFiles.has(doc.fileReference);
				return processedDoc;
			}));

			res.json({ files: processedDocuments, total: totalFiles, page, pageSize });
		} catch (error) {
			console.error('Error fetching documents for user:', error);
			res.status(500).json({
				error: 'An error occurred while fetching documents for the user',
			});
		}
	},

	// In your documentController.ts

	async viewDocumentFile(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			console.log(
				`Processing view request for document: ${req.params.documentId}`,
			);

			// Use raw query to bypass UUID validation
			const document = await Document.findOne({
				where: {
					id: {
						[Op.eq]: req.params.documentId.toString(),
					},
				},
				// Use literal to cast the comparison
				type: QueryTypes.SELECT,
			});

			if (!document) {
				console.error(`Document not found: ${req.params.documentId}`);
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has read permission
			if (!document.accessPermissions.read.includes(req.user.userId)) {
				console.error(
					`User ${req.user.userId} does not have permission to access document ${document.id}`,
				);
				res.status(403).json({
					error: 'You do not have permission to access this file',
				});
				return;
			}

			// Check file exists via storage provider
			const exists = await fileStorage.fileExists(document.fileReference);
			if (!exists) {
				console.error(`File not found in storage: ${document.fileReference}`);
				res.status(404).json({ error: 'File not found on server' });
				return;
			}

			// Set content type
			const contentType = document.mimetype || 'application/octet-stream';
			res.setHeader('Content-Type', contentType);

			// Set content disposition based on file type
			if (
				contentType === 'application/pdf' ||
				contentType.startsWith('image/')
			) {
				res.setHeader('Content-Disposition', 'inline');
			} else {
				res.setHeader(
					'Content-Disposition',
					`attachment; filename="${encodeURIComponent(document.name)}"`,
				);
			}

			// Set caching headers
			res.setHeader('Cache-Control', 'public, max-age=3600');
			res.setHeader('X-Content-Type-Options', 'nosniff');

			// Get file info for content length
			const info = await fileStorage.getFileInfo(document.fileReference);
			if (info?.size) {
				res.setHeader('Content-Length', info.size);
			}

			// Stream the file
			const fileStream = await fileStorage.openReadStream(document.fileReference);

			(fileStream as any).on('error', (err: unknown) => {
				console.error(
					`Error streaming file ${document.fileReference}:`,
					err,
				);
				if (!res.headersSent) {
					res.status(500).json({
						error: 'Error reading file from storage',
					});
				}
			});

			fileStream.pipe(res);
		} catch (error) {
			console.error('Error processing file view:', error);
			res.status(500).json({
				error: 'An error occurred while processing view request',
			});
		}
	},

	// Get all RAG-enabled documents
	async getRagDocuments(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const documents = await Document.findAll({
				where: {
					realtorId: req.user.userId,
					isRagEnabled: true,
				},
				include: [
					{
						model: db.Client,
						as: 'client',
						attributes: ['id', 'fullName'],
					},
					{
						model: db.Home,
						as: 'home',
						attributes: ['id', 'street', 'city', 'state'],
					},
				],
			});

			// Process documents to add URLs and verify files exist
			const processedDocuments: ProcessedDocument[] = await Promise.all(
				documents.map(async (document) => {
					const docJson = document.toJSON() as ProcessedDocument;

					// Add file URL
					docJson.fileUrl = await fileStorage.getFileUrl(
						document.fileReference,
					);

					// Verify file exists via storage provider
					docJson.fileExists = await fileStorage.fileExists(document.fileReference);

					return docJson;
				}),
			);

			res.json(processedDocuments);
		} catch (error) {
			console.error('Error fetching RAG documents:', error);
			res.status(500).json({
				error: 'An error occurred while fetching RAG documents',
			});
		}
	},

	// Enable RAG for a specific document
	async enableRagForDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const { ragMetadata } = req.body as {
				ragMetadata?: Record<string, any>;
			};

			const document = await Document.findOne({
				where: { id: req.params.documentId },
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has write permission
			if (!document.accessPermissions.write.includes(req.user.userId)) {
				res.status(403).json({
					error: 'You do not have permission to update this document',
				});
				return;
			}

			// Update RAG fields
			await document.update({
				isRagEnabled: true,
				ragMetadata: ragMetadata || {},
				lastModifiedDate: new Date(),
			});

			// INTEGRATION POINT 4
			// Queue document for RAG processing
			try {
				// Process document for RAG
				await documentRagIntegrationService.queueDocumentForRagProcessing(
					document.id,
				);
				console.log(
					`Queued document ${document.id} for RAG processing after enablement`,
				);
			} catch (ragError) {
				console.warn(
					`Error queuing document ${document.id} for RAG processing after enablement:`,
					ragError,
				);
				// Don't fail the operation if RAG processing fails
			}

			res.json({
				message: 'Document enabled for RAG successfully',
				document,
			});
		} catch (error) {
			console.error('Error enabling RAG for document:', error);
			res.status(500).json({
				error: 'An error occurred while enabling RAG for the document',
			});
		}
	},

	// Disable RAG for a specific document
	async disableRagForDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const document = await Document.findOne({
				where: { id: req.params.documentId },
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has write permission
			if (!document.accessPermissions.write.includes(req.user.userId)) {
				res.status(403).json({
					error: 'You do not have permission to update this document',
				});
				return;
			}

			// Update RAG fields
			await document.update({
				isRagEnabled: false,
				lastModifiedDate: new Date(),
			});

			// INTEGRATION POINT 5
			// Remove document from RAG system
			try {
				// Remove document from RAG system
				await documentRagIntegrationService.queueDocumentForRagRemoval(
					document.id,
				);
				console.log(
					`Queued document ${document.id} for RAG removal after disablement`,
				);
			} catch (ragError) {
				console.warn(
					`Error queuing document ${document.id} for RAG removal after disablement:`,
					ragError,
				);
				// Don't fail the operation if RAG removal fails
			}

			res.json({
				message: 'Document disabled for RAG successfully',
				document,
			});
		} catch (error) {
			console.error('Error disabling RAG for document:', error);
			res.status(500).json({
				error: 'An error occurred while disabling RAG for the document',
			});
		}
	},

	// Get RAG status for a specific document
	async getRagStatus(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			const document = await Document.findOne({
				where: { id: req.params.documentId },
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Check if the user has read permission
			if (!document.accessPermissions.read.includes(req.user.userId)) {
				res.status(403).json({
					error: 'You do not have permission to view this document',
				});
				return;
			}

			// Get detailed RAG processing status
			let ragProcessingStatus = null;
			if (document.isRagEnabled) {
				try {
					ragProcessingStatus = await ragDocumentStatusChecker.checkDocumentRagStatus(document.id);
				} catch (statusError) {
					console.warn(`Error checking RAG status for document ${document.id}:`, statusError);
					// Continue without detailed status if there's an error
				}
			}

			const responseData: any = {
				isRagEnabled: document.isRagEnabled,
				ragMetadata: document.ragMetadata || {},
				documentId: document.id,
				documentName: document.name,
			};

			// Add detailed processing status if available
			if (ragProcessingStatus) {
				responseData.processingStatus = {
					status: ragProcessingStatus.status,
					message: ragProcessingStatus.message,
					details: ragProcessingStatus.details
				};

				// Add user-friendly status messages based on processing state
				switch (ragProcessingStatus.status) {
					case 'in_queue':
						responseData.userMessage = ragProcessingStatus.message;
						responseData.canUseForRAG = false;
						break;
					case 'processed':
						responseData.userMessage = 'Document is ready for RAG operations';
						responseData.canUseForRAG = true;
						break;
					case 'error':
						responseData.userMessage = ragProcessingStatus.message;
						responseData.canUseForRAG = false;
						break;
					case 'not_in_rag':
						responseData.userMessage = 'Document is not available in RAG system yet';
						responseData.canUseForRAG = false;
						break;
				}
			} else if (document.isRagEnabled) {
				// RAG enabled but no detailed status available
				responseData.userMessage = 'RAG is enabled for this document';
				responseData.canUseForRAG = true;
			} else {
				// RAG not enabled
				responseData.userMessage = 'RAG is not enabled for this document';
				responseData.canUseForRAG = false;
			}

			res.json(responseData);
		} catch (error) {
			console.error('Error getting RAG status:', error);
			res.status(500).json({
				error: 'An error occurred while getting RAG status',
			});
		}
	},

	/**
	 * Mark a document as a system document (accessible to all users in RAG)
	 */
	async markDocumentAsSystemDocument(
		req: AuthenticatedRequest,
		res: Response,
	): Promise<void> {
		try {
			if (!req.user) {
				res.status(401).json({ error: 'Unauthorized' });
				return;
			}

			// Only allow admins to mark documents as system documents
			const isAdmin = await isUserAdmin(req.user.userId);
			if (!isAdmin) {
				res.status(403).json({
					error: 'Only administrators can mark documents as system documents',
				});
				return;
			}

			const document = await Document.findOne({
				where: { id: req.params.documentId },
			});

			if (!document) {
				res.status(404).json({ error: 'Document not found' });
				return;
			}

			// Update document to mark it as a system document
			await document.update({
				ragMetadata: {
					...(document.ragMetadata || {}),
					isSystemDocument: true,
				},
				lastModifiedDate: new Date(),
			});

			// Re-process for RAG if enabled
			if (document.isRagEnabled) {
				try {
					await documentRagIntegrationService.queueDocumentForRagProcessing(
						document.id,
					);
					console.log(
						`Queued system document ${document.id} for RAG processing`,
					);
				} catch (ragError) {
					console.warn(
						`Error queuing system document ${document.id} for RAG processing:`,
						ragError,
					);
				}
			}

			res.json({
				message: 'Document marked as system document successfully',
				document,
			});
		} catch (error) {
			console.error('Error marking document as system document:', error);
			res.status(500).json({
				error: 'An error occurred while marking document as system document',
			});
		}
	},
};

export default documentController;
