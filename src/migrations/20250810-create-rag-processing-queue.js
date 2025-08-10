'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('rag_processing_queue', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false
      },
      document_id: {
        type: Sequelize.STRING,
        allowNull: false,
        comment: 'ID of the document to be processed'
      },
      document_type: {
        type: Sequelize.ENUM('regular', 'system'),
        allowNull: false,
        comment: 'Type of document (regular or system)'
      },
      operation: {
        type: Sequelize.ENUM('process', 'remove', 'reprocess'),
        allowNull: false,
        comment: 'Operation to perform on the document'
      },
      status: {
        type: Sequelize.ENUM('pending', 'processing', 'completed', 'failed', 'skipped'),
        allowNull: false,
        defaultValue: 'pending',
        comment: 'Current processing status'
      },
      priority: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 5,
        comment: 'Processing priority (higher numbers = higher priority)'
      },
      retry_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
        comment: 'Number of retry attempts'
      },
      max_retries: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 3,
        comment: 'Maximum number of retries allowed'
      },
      last_error: {
        type: Sequelize.TEXT,
        allowNull: true,
        comment: 'Last error message if processing failed'
      },
      processing_started_at: {
        type: Sequelize.DATE,
        allowNull: true,
        comment: 'When processing was started'
      },
      processing_completed_at: {
        type: Sequelize.DATE,
        allowNull: true,
        comment: 'When processing was completed'
      },
      metadata: {
        type: Sequelize.JSONB,
        allowNull: true,
        comment: 'Additional metadata for the processing task'
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW
      }
    });

    // Create indexes for optimal query performance
    await queryInterface.addIndex('rag_processing_queue', 
      ['status', 'priority', 'created_at'], 
      { 
        name: 'idx_rag_queue_processing_order',
        comment: 'Index for processing queue ordering'
      }
    );

    await queryInterface.addIndex('rag_processing_queue', 
      ['document_id', 'document_type'], 
      { 
        name: 'idx_rag_queue_document',
        comment: 'Index for document lookup'
      }
    );

    await queryInterface.addIndex('rag_processing_queue', 
      ['operation', 'status'], 
      { 
        name: 'idx_rag_queue_operation_status',
        comment: 'Index for operation and status queries'
      }
    );

    await queryInterface.addIndex('rag_processing_queue', 
      ['status', 'processing_completed_at'], 
      { 
        name: 'idx_rag_queue_cleanup',
        comment: 'Index for cleanup operations'
      }
    );

    // Add unique constraint to prevent duplicate queue entries
    await queryInterface.addIndex('rag_processing_queue', 
      ['document_id', 'operation', 'status'], 
      { 
        unique: true,
        name: 'idx_rag_queue_unique_active',
        where: {
          status: ['pending', 'processing']
        },
        comment: 'Ensure no duplicate active operations for the same document'
      }
    );
  },

  async down(queryInterface, Sequelize) {
    // Remove indexes
    await queryInterface.removeIndex('rag_processing_queue', 'idx_rag_queue_processing_order');
    await queryInterface.removeIndex('rag_processing_queue', 'idx_rag_queue_document');
    await queryInterface.removeIndex('rag_processing_queue', 'idx_rag_queue_operation_status');
    await queryInterface.removeIndex('rag_processing_queue', 'idx_rag_queue_cleanup');
    await queryInterface.removeIndex('rag_processing_queue', 'idx_rag_queue_unique_active');
    
    // Drop table
    await queryInterface.dropTable('rag_processing_queue');
  }
};