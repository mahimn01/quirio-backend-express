// services/ragDocumentStatusChecker.ts
// Checks the RAG processing status of individual documents

import logger from '../lib/logger';
import { RagProcessingQueue } from '../models/ragProcessingQueue.model';
import vectorDatabaseService from './ai/rag/vectorDatabaseService';

export interface RagDocumentStatus {
    status: 'in_queue' | 'processed' | 'not_in_rag' | 'error';
    message: string;
    details?: {
        queueStatus?: 'pending' | 'processing';
        retryCount?: number;
        lastError?: string;
        vectorCount?: number;
    };
}

/**
 * ENTERPRISE RAG DOCUMENT STATUS CHECKER
 * 
 * Provides granular status checking for individual documents in the RAG system
 * Used to give precise error messages when documents are accessed
 */
class RagDocumentStatusChecker {

    /**
     * Check comprehensive RAG status for a specific document
     */
    async checkDocumentRagStatus(documentId: string): Promise<RagDocumentStatus> {
        try {
            // First, check if document is in processing queue
            const queueEntry = await RagProcessingQueue.findOne({
                where: {
                    documentId,
                    status: ['pending', 'processing']
                },
                order: [['createdAt', 'DESC']]
            });

            if (queueEntry) {
                const queueTime = Math.ceil((Date.now() - queueEntry.createdAt.getTime()) / 60000);
                const details = {
                    queueStatus: queueEntry.status as 'pending' | 'processing',
                    retryCount: queueEntry.retryCount
                };

                if (queueEntry.status === 'processing') {
                    return {
                        status: 'in_queue',
                        message: `RAG document is currently being processed (started ${queueTime} minutes ago). Please wait a few moments.`,
                        details
                    };
                } else {
                    const position = await this.getQueuePosition(documentId);
                    return {
                        status: 'in_queue',
                        message: `RAG document is in queue (position ${position}, queued ${queueTime} minutes ago). Processing will begin shortly.`,
                        details
                    };
                }
            }

            // Check if document has been processed (vectors exist)
            const vectorsExist = await this.checkVectorsExist(documentId);
            if (vectorsExist) {
                const vectorCount = await this.getVectorCount(documentId);
                return {
                    status: 'processed',
                    message: 'Document has been successfully processed for RAG.',
                    details: { vectorCount }
                };
            }

            // Check if there was a recent failed processing attempt
            const failedEntry = await RagProcessingQueue.findOne({
                where: {
                    documentId,
                    status: 'failed'
                },
                order: [['updatedAt', 'DESC']]
            });

            if (failedEntry && failedEntry.retryCount >= failedEntry.maxRetries) {
                return {
                    status: 'error',
                    message: `Document RAG processing failed after ${failedEntry.retryCount} attempts. Please contact support.`,
                    details: {
                        retryCount: failedEntry.retryCount,
                        lastError: failedEntry.lastError || 'Unknown error'
                    }
                };
            }

            // Document is not in RAG system at all
            return {
                status: 'not_in_rag',
                message: 'Document is not in RAG yet. The document may need to be indexed first, or RAG processing may not be enabled for this document type.'
            };

        } catch (error) {
            logger.error(`Error checking RAG status for document ${documentId}:`, error);
            return {
                status: 'error',
                message: 'Unable to determine document RAG status. Please try again later.'
            };
        }
    }

    /**
     * Check if vectors exist for a document
     */
    private async checkVectorsExist(documentId: string): Promise<boolean> {
        try {
            // Support both legacy and namespaced metadata key layouts
            // Primary: metadata.documentId stored as field 'metadata.documentId' in Qdrant filter usage via vectorDatabaseService helpers
            // Some inserts may have used metadata.originalDocumentId only (especially doc-level vectors)
            const primaryCount = await vectorDatabaseService.countByFilter({
                should: [
                    { key: 'metadata.documentId', match: { value: documentId } },
                    { key: 'metadata.originalDocumentId', match: { value: documentId } },
                ],
            });
            return primaryCount > 0;
        } catch (error) {
            logger.warn(`Could not check vector existence for document ${documentId}:`, error);
            return false;
        }
    }

    /**
     * Get vector count for a document
     */
    private async getVectorCount(documentId: string): Promise<number> {
        try {
            return await vectorDatabaseService.countByFilter({
                must: [{ key: 'documentId', match: { value: documentId } }]
            });
        } catch (error) {
            logger.warn(`Could not get vector count for document ${documentId}:`, error);
            return 0;
        }
    }

    /**
     * Get approximate position in queue
     */
    private async getQueuePosition(documentId: string): Promise<number> {
        try {
            const targetEntry = await RagProcessingQueue.findOne({
                where: { documentId, status: 'pending' }
            });

            if (!targetEntry) return 1;

            const position = await RagProcessingQueue.count({
                where: {
                    status: 'pending',
                    priority: { $gte: targetEntry.priority },
                    createdAt: { $lte: targetEntry.createdAt }
                }
            });

            return Math.max(1, position);
        } catch (error) {
            logger.warn(`Could not determine queue position for document ${documentId}:`, error);
            return 1;
        }
    }

    /**
     * Quick check if document can be used for RAG operations
     */
    async isDocumentReadyForRag(documentId: string): Promise<boolean> {
        try {
            const status = await this.checkDocumentRagStatus(documentId);
            return status.status === 'processed';
        } catch (error) {
            logger.error(`Error checking if document ${documentId} is ready for RAG:`, error);
            return false;
        }
    }

    /**
     * Get user-friendly error message for RAG operations
     */
    async getRagErrorMessage(documentId: string): Promise<string | null> {
        try {
            const status = await this.checkDocumentRagStatus(documentId);
            
            if (status.status === 'processed') {
                return null; // No error, document is ready
            }
            
            return status.message;
        } catch (error) {
            return 'Unable to access document for RAG operations. Please try again later.';
        }
    }

    /**
     * Batch check multiple documents
     */
    async checkMultipleDocuments(documentIds: string[]): Promise<Map<string, RagDocumentStatus>> {
        const results = new Map<string, RagDocumentStatus>();
        
        // Process in batches to avoid overwhelming the database
        const batchSize = 10;
        for (let i = 0; i < documentIds.length; i += batchSize) {
            const batch = documentIds.slice(i, i + batchSize);
            const promises = batch.map(async (documentId) => {
                const status = await this.checkDocumentRagStatus(documentId);
                results.set(documentId, status);
            });
            
            await Promise.allSettled(promises);
        }
        
        return results;
    }
}

// Create singleton instance
const ragDocumentStatusChecker = new RagDocumentStatusChecker();

export default ragDocumentStatusChecker;