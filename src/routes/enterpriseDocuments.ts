import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { enterpriseCloudSystemDocumentService } from '../services/enterpriseCloudSystemDocumentService';
import logger from '../config/logger';
import auth, { AuthenticatedRequest } from '../middleware/auth';

const router = express.Router();

// Configure multer for document uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, '/tmp/uploads/');
    },
    filename: (req, file, cb) => {
        // Create unique filename with timestamp
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({
    storage: storage,
    limits: {
        fileSize: 50 * 1024 * 1024, // 50MB limit (handles large PDFs)
    },
    fileFilter: (req, file, cb) => {
        // Allow PDF, DOC, DOCX files
        const allowedTypes = [
            'application/pdf',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        ];
        
        if (allowedTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file type. Only PDF, DOC, and DOCX files are allowed.'));
        }
    }
});

/**
 * @swagger
 * /api/v1/enterprise-documents/upload:
 *   post:
 *     tags:
 *       - Enterprise Documents
 *     summary: Upload a new system document to cloud storage
 *     security:
 *       - BearerAuth: []
 *     consumes:
 *       - multipart/form-data
 *     parameters:
 *       - in: formData
 *         name: document
 *         type: file
 *         required: true
 *         description: Document file (PDF, DOC, DOCX)
 *       - in: formData
 *         name: category
 *         type: string
 *         required: false
 *         description: Document category (regulatory, market_report, form, etc.)
 *       - in: formData
 *         name: description
 *         type: string
 *         required: false
 *         description: Document description
 *     responses:
 *       200:
 *         description: Document uploaded and processed successfully
 *       400:
 *         description: Invalid file or request
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error
 */
router.post('/upload', auth, upload.single('document'), async (req: AuthenticatedRequest, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                success: false,
                error: 'No document file provided'
            });
        }

        const category = req.body.category || 'general';
        const description = req.body.description || '';

        logger.info('Processing document upload', {
            filename: req.file.originalname,
            size: req.file.size,
            category: category,
            uploadedBy: req.user?.userId
        });

        // Upload to cloud storage and process
        const result = await enterpriseCloudSystemDocumentService.uploadDocument(
            req.file.path,
            category
        );

        // Clean up temporary file
        try {
            await fs.unlink(req.file.path);
        } catch (cleanupError) {
            logger.warn('Failed to clean up temporary file:', cleanupError);
        }

        if (result.success) {
            res.json({
                success: true,
                message: 'Document uploaded and processed successfully',
                data: {
                    documentId: result.documentId,
                    cloudPath: result.cloudPath,
                    category: category,
                    originalName: req.file.originalname,
                    size: req.file.size
                }
            });
        } else {
            res.status(500).json({
                success: false,
                error: 'Failed to upload and process document'
            });
        }

    } catch (error) {
        logger.error('Document upload error:', error);
        res.status(500).json({
            success: false,
            error: 'Internal server error during document upload'
        });
    }
});

/**
 * @swagger
 * /api/v1/enterprise-documents/stats:
 *   get:
 *     tags:
 *       - Enterprise Documents
 *     summary: Get system documents processing statistics
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Processing statistics retrieved successfully
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error
 */
router.get('/stats', auth, async (req, res) => {
    try {
        const stats = await enterpriseCloudSystemDocumentService.getProcessingStats();
        
        if (stats) {
            res.json({
                success: true,
                data: stats
            });
        } else {
            res.status(500).json({
                success: false,
                error: 'Failed to retrieve processing statistics'
            });
        }
    } catch (error) {
        logger.error('Error retrieving document stats:', error);
        res.status(500).json({
            success: false,
            error: 'Internal server error'
        });
    }
});

/**
 * @swagger
 * /api/v1/enterprise-documents/reinitialize:
 *   post:
 *     tags:
 *       - Enterprise Documents
 *     summary: Reinitialize system documents from cloud storage
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Reinitialization started successfully
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Server error
 */
router.post('/reinitialize', auth, async (req: AuthenticatedRequest, res) => {
    try {
        logger.info('Manual system documents reinitialization requested', {
            requestedBy: req.user?.userId
        });

        // Run reinitialization in background
        enterpriseCloudSystemDocumentService.initializeSystemDocuments()
            .then(() => {
                logger.info('Manual reinitialization completed successfully');
            })
            .catch((error) => {
                logger.error('Manual reinitialization failed:', error);
            });

        res.json({
            success: true,
            message: 'System documents reinitialization started'
        });

    } catch (error) {
        logger.error('Error starting reinitialization:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to start reinitialization'
        });
    }
});

export default router;