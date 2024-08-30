import { Request, Response } from 'express';
import db from '../models';
import fileStorage from '../lib/fileStorage';
import {
	Document,
	DocumentAttributes,
	AccessPermissions,
} from '../models/document.model';

interface AuthenticatedRequest extends Request {
	user?: {
		userId: string;
	};
	file?: Express.Multer.File;
}

// interface DocumentCreationAttributes extends Omit<DocumentAttributes, 'id'> {}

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

			const { name, documentType, clientId, homeId } = req.body as {
				name: string;
				documentType: string;
				clientId?: string;
				homeId?: string;
			};

			console.log('Parsed fields:', {
				name,
				documentType,
				clientId,
				homeId,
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

			console.log('Creating document with:', {
				name,
				documentType,
				clientId,
				homeId,
				realtorId: req.user.userId,
			});
			const documentData: Omit<DocumentAttributes, 'id'> = {
				name,
				documentType,
				fileReference: fileInfo.filename,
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
			};

			const newDocument = await Document.create(documentData);
			console.log('Created document:', newDocument.toJSON());

			// Immediately check if the document can be retrieved
			const checkDocument = await Document.findOne({
				where: { id: newDocument.id },
			});
			console.log(
				'Immediate document check:',
				checkDocument ? checkDocument.toJSON() : 'Not found',
			);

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

			const documents = await Document.findAll({
				where: { realtorId: req.user.userId },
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

			res.json(documents);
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

			const fileUrl = await fileStorage.getFileUrl(
				document.fileReference,
			);

			res.json({
				...document.toJSON(),
				fileUrl,
			});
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

			const { name, documentType, clientId, homeId } = req.body as {
				name?: string;
				documentType?: string;
				clientId?: string;
				homeId?: string;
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
			updateFields.lastModifiedDate = new Date();

			await document.update(updateFields);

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

			await fileStorage.deleteFile(document.fileReference);
			await document.destroy();

			res.json({ message: 'Document deleted successfully' });
		} catch (error) {
			console.error('Error deleting document:', error);
			res.status(500).json({
				error: 'An error occurred while deleting the document',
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
			console.log('Documents:', JSON.stringify(documents, null, 2));

			// Log all documents in the database
			const allDocuments = await Document.findAll();
			console.log('Total documents in database:', allDocuments.length);
			console.log(
				'All documents:',
				JSON.stringify(allDocuments, null, 2),
			);

			res.json(documents);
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
			res.json(documents);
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
			res.json(documents);
		} catch (error) {
			console.error('Error fetching documents for user:', error);
			res.status(500).json({
				error: 'An error occurred while fetching documents for the user',
			});
		}
	},
};

export default documentController;
