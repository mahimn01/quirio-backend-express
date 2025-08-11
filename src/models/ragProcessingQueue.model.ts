import { DataTypes, Optional } from 'sequelize';
import { Table, Column, Model, PrimaryKey, Default, AllowNull, Index, CreatedAt, UpdatedAt } from 'sequelize-typescript';
import logger from '../lib/logger';

export interface RagProcessingQueueAttributes {
    id: string;
    documentId: string;
    documentType: 'regular' | 'system';
    operation: 'process' | 'remove' | 'reprocess';
    status: 'pending' | 'processing' | 'completed' | 'failed' | 'skipped';
    priority: number;
    retryCount: number;
    maxRetries: number;
    lastError?: string;
    processingStartedAt?: Date;
    processingCompletedAt?: Date;
    metadata?: Record<string, any>;
    createdAt: Date;
    updatedAt: Date;
}

export interface RagProcessingQueueCreationAttributes 
    extends Optional<RagProcessingQueueAttributes, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'priority' | 'retryCount' | 'maxRetries'> {}

@Table({
    tableName: 'rag_processing_queue',
    timestamps: true,
    underscored: true,
    indexes: [
        // Primary processing queue index
        {
            fields: ['status', 'priority', 'created_at'],
            name: 'idx_rag_queue_processing_order'
        },
        // Document lookup index
        {
            fields: ['document_id', 'document_type'],
            name: 'idx_rag_queue_document'
        },
        // Operation type index
        {
            fields: ['operation', 'status'],
            name: 'idx_rag_queue_operation_status'
        },
        // Cleanup index for completed items
        {
            fields: ['status', 'processing_completed_at'],
            name: 'idx_rag_queue_cleanup'
        }
    ]
})
export class RagProcessingQueue extends Model<RagProcessingQueueAttributes, RagProcessingQueueCreationAttributes> {
    @PrimaryKey
    @Default(DataTypes.UUIDV4)
    @Column(DataTypes.UUID)
    id!: string;

    @AllowNull(false)
    @Index
    @Column(DataTypes.STRING)
    documentId!: string;

    @AllowNull(false)
    @Column(DataTypes.ENUM('regular', 'system'))
    documentType!: 'regular' | 'system';

    @AllowNull(false)
    @Column(DataTypes.ENUM('process', 'remove', 'reprocess'))
    operation!: 'process' | 'remove' | 'reprocess';

    @AllowNull(false)
    @Default('pending')
    @Index
    @Column(DataTypes.ENUM('pending', 'processing', 'completed', 'failed', 'skipped'))
    status!: 'pending' | 'processing' | 'completed' | 'failed' | 'skipped';

    @AllowNull(false)
    @Default(5)
    @Index
    @Column(DataTypes.INTEGER)
    priority!: number;

    @AllowNull(false)
    @Default(0)
    @Column(DataTypes.INTEGER)
    retryCount!: number;

    @AllowNull(false)
    @Default(3)
    @Column(DataTypes.INTEGER)
    maxRetries!: number;

    @AllowNull(true)
    @Column(DataTypes.TEXT)
    lastError!: string;

    @AllowNull(true)
    @Column(DataTypes.DATE)
    processingStartedAt!: Date;

    @AllowNull(true)
    @Column(DataTypes.DATE)
    processingCompletedAt!: Date;

    @AllowNull(true)
    @Column(DataTypes.JSONB)
    metadata!: Record<string, any>;

    @CreatedAt
    @Column(DataTypes.DATE)
    createdAt!: Date;

    @UpdatedAt
    @Column(DataTypes.DATE)
    updatedAt!: Date;

    /**
     * Check if this queue item can be retried
     */
    canRetry(): boolean {
        return this.retryCount < this.maxRetries && this.status === 'failed';
    }

    /**
     * Mark as processing
     */
    async markAsProcessing(): Promise<void> {
        await this.update({
            status: 'processing',
            processingStartedAt: new Date()
        });
    }

    /**
     * Mark as completed
     */
    async markAsCompleted(): Promise<void> {
        await this.update({
            status: 'completed',
            processingCompletedAt: new Date()
        });
    }

    /**
     * Mark as failed with error
     */
    async markAsFailed(error: string): Promise<void> {
        await this.update({
            status: 'failed',
            lastError: error,
            retryCount: this.retryCount + 1,
            processingCompletedAt: new Date()
        });
    }

    /**
     * Reset for retry with duplicate prevention
     * Handles the unique constraint idx_rag_queue_unique_active (document_id, operation, status)
     */
    async resetForRetry(): Promise<void> {
        if (!this.canRetry()) {
            throw new Error('Cannot retry: max retries reached');
        }
        
        try {
            // Check if there's already a pending entry for this document
            const existingPending = await RagProcessingQueue.findOne({
                where: {
                    documentId: this.documentId,
                    operation: this.operation,
                    status: 'pending'
                }
            });
            
            if (existingPending && existingPending.id !== this.id) {
                // Another pending entry exists - remove this failed one instead of retrying
                logger.warn(`[RAG_RETRY_DEDUP] Removing duplicate failed entry for document ${this.documentId}`, {
                    duplicateId: this.id,
                    existingPendingId: existingPending.id,
                    documentId: this.documentId,
                    operation: this.operation
                });
                await this.destroy();
                return;
            }
            
            // Safe to update to pending status
            await this.update({
                status: 'pending',
                processingStartedAt: undefined,
                processingCompletedAt: undefined,
                retryCount: this.retryCount + 1
            });
            
        } catch (error) {
            if (error instanceof Error && error.message.includes('idx_rag_queue_unique_active')) {
                // Constraint violation - another process beat us to creating pending entry
                logger.warn(`[RAG_RETRY_CONSTRAINT] Removing duplicate entry due to unique constraint for document ${this.documentId}`, {
                    entryId: this.id,
                    documentId: this.documentId,
                    operation: this.operation,
                    error: error.message
                });
                await this.destroy();
                return;
            }
            throw error;
        }
    }
}