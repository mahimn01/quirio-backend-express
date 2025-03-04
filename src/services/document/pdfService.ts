import fs from 'fs';
import PDFParser from 'pdf-parse';
import path from 'path';
import { Op } from 'sequelize';
import fileStorage from '../../lib/fileStorage';
import db from '../../models';
import logger from '../../lib/logger';

interface PDFMetadata {
	title?: string;
	author?: string;
	subject?: string;
	keywords?: string;
	creator?: string;
	producer?: string;
	creationDate?: Date;
	modificationDate?: Date;
	pageCount: number;
}

interface PDFContent {
	text: string;
	metadata: PDFMetadata;
	fileInfo: {
		name: string;
		size: number;
		mimetype: string;
		id: string;
	};
}

class PDFService {
	/**
	 * Extract text and metadata from a PDF document
	 * @param documentId ID of the document to process
	 * @returns PDF content and metadata
	 */
	async extractPDFContent(documentId: string): Promise<PDFContent> {
		try {
			// Import Document model dynamically to avoid circular dependencies
			const Document = db.Document;

			if (!Document) {
				throw new Error('Document model not found');
			}

			// Use Op.eq to safely handle different ID formats
			const document = await Document.findOne({
				where: {
					id: {
						[Op.eq]: documentId
					}
				}
			});

			if (!document) {
				throw new Error(`Document with ID ${documentId} not found`);
			}

			// Check if it's a PDF
			if (document.mimetype !== 'application/pdf') {
				throw new Error(`Document with ID ${documentId} is not a PDF (mimetype: ${document.mimetype})`);
			}

			// Get the file path
			const uploadDir = await fileStorage.getUploadDirectory();
			const filePath = path.join(uploadDir, document.fileReference);

			// Check if file exists
			try {
				await fs.promises.access(filePath, fs.constants.F_OK);
			} catch (error) {
				throw new Error(`File for document ${documentId} not found on server`);
			}

			// Log file processing
			logger.debug(`Processing PDF file: ${filePath}`);

			// Read the PDF file
			const dataBuffer = fs.readFileSync(filePath);
			const data = await PDFParser(dataBuffer);

			// Extract metadata
			const metadata: PDFMetadata = {
				title: data.info?.Title,
				author: data.info?.Author,
				subject: data.info?.Subject,
				keywords: data.info?.Keywords,
				creator: data.info?.Creator,
				producer: data.info?.Producer,
				creationDate: data.info?.CreationDate ? new Date(data.info.CreationDate) : undefined,
				modificationDate: data.info?.ModDate ? new Date(data.info.ModDate) : undefined,
				pageCount: data.numpages || 0
			};

			return {
				text: data.text,
				metadata,
				fileInfo: {
					name: document.name,
					size: document.size,
					mimetype: document.mimetype,
					id: document.id
				}
			};
		} catch (error) {
			logger.error('Error extracting PDF content:', error);
			throw error;
		}
	}

	/**
	 * Get a summary of a PDF document (first 1000 characters)
	 * @param documentId ID of the document to summarize
	 * @returns PDF summary
	 */
	async getPDFSummary(documentId: string): Promise<{
		summary: string;
		metadata: PDFMetadata;
		fileInfo: { name: string; size: number; mimetype: string; id: string; };
	}> {
		try {
			const pdfContent = await this.extractPDFContent(documentId);

			// Create a summary (first 1000 characters)
			const summary = pdfContent.text.slice(0, 1000) +
				(pdfContent.text.length > 1000 ? '...' : '');

			return {
				summary,
				metadata: pdfContent.metadata,
				fileInfo: pdfContent.fileInfo
			};
		} catch (error) {
			logger.error('Error getting PDF summary:', error);
			throw error;
		}
	}

	/**
	 * Count the number of pages in a PDF
	 * @param documentId ID of the document
	 * @returns Number of pages
	 */
	async getPDFPageCount(documentId: string): Promise<number> {
		try {
			const pdfContent = await this.extractPDFContent(documentId);
			return pdfContent.metadata.pageCount;
		} catch (error) {
			logger.error('Error getting PDF page count:', error);
			throw error;
		}
	}
}

export default new PDFService();