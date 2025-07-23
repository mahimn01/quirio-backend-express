// migrations/009-add-error-tracking-to-messages.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Add Error Tracking Fields to Messages');

    // Helper function to safely add columns
    async function addColumnSafely(tableName, columnName, columnDefinition) {
      try {
        // Check if column already exists
        const tableInfo = await queryInterface.describeTable(tableName);
        if (tableInfo[columnName]) {
          console.log(`- Column ${tableName}.${columnName} already exists, skipping`);
          return;
        }

        await queryInterface.addColumn(tableName, columnName, columnDefinition);
        console.log(`✓ Added column ${tableName}.${columnName}`);
      } catch (error) {
        if (error.message.includes('already exists') || error.message.includes('duplicate column name')) {
          console.log(`- Column ${tableName}.${columnName} already exists, skipping`);
        } else {
          console.error(`Error adding column ${tableName}.${columnName}:`, error.message);
          throw error;
        }
      }
    }

    // Helper function to safely create indexes
    async function createIndexSafely(tableName, columns, options = {}) {
      try {
        await queryInterface.addIndex(tableName, columns, options);
        console.log(`✓ Created index on ${tableName}(${columns.join(', ')})`);
      } catch (error) {
        if (error.message.includes('already exists')) {
          console.log(`- Index on ${tableName}(${columns.join(', ')}) already exists, skipping`);
        } else {
          console.error(`Error creating index on ${tableName}:`, error.message);
          throw error;
        }
      }
    }

    console.log('💾 Adding error tracking fields...');

    // Add error tracking fields for comprehensive AI error handling
    await addColumnSafely('messages', 'error_type', {
      type: Sequelize.ENUM(
        'rate_limit',
        'context_limit', 
        'service_overload',
        'tool_iterations',
        'network',
        'authentication',
        'unknown'
      ),
      allowNull: true,
      comment: 'Type of error that occurred during AI processing'
    });

    await addColumnSafely('messages', 'error_code', {
      type: Sequelize.STRING,
      allowNull: true,
      comment: 'Specific error code for detailed error classification'
    });

    await addColumnSafely('messages', 'ai_error_message', {
      type: Sequelize.TEXT,
      allowNull: true,
      comment: 'Detailed error message for AI-related errors'
    });

    await addColumnSafely('messages', 'error_context', {
      type: Sequelize.JSONB,
      allowNull: true,
      defaultValue: null,
      comment: 'Additional context information about the error'
    });

    await addColumnSafely('messages', 'error_occurred_at', {
      type: Sequelize.DATE,
      allowNull: true,
      comment: 'Timestamp when the error occurred'
    });

    await addColumnSafely('messages', 'retry_count', {
      type: Sequelize.INTEGER,
      allowNull: true,
      defaultValue: 0,
      comment: 'Number of retry attempts for this message'
    });

    await addColumnSafely('messages', 'is_retryable', {
      type: Sequelize.BOOLEAN,
      allowNull: true,
      defaultValue: false,
      comment: 'Whether this error can be retried'
    });

    await addColumnSafely('messages', 'last_retry_at', {
      type: Sequelize.DATE,
      allowNull: true,
      comment: 'Timestamp of the last retry attempt'
    });

    await addColumnSafely('messages', 'error_resolved_at', {
      type: Sequelize.DATE,
      allowNull: true,
      comment: 'Timestamp when the error was resolved'
    });

    console.log('📇 Creating indexes for error tracking fields...');

    // Create indexes for efficient error querying and monitoring
    await createIndexSafely('messages', ['error_type'], {
      name: 'idx_messages_error_type'
    });

    await createIndexSafely('messages', ['error_code'], {
      name: 'idx_messages_error_code'
    });

    await createIndexSafely('messages', ['error_occurred_at'], {
      name: 'idx_messages_error_occurred_at'
    });

    await createIndexSafely('messages', ['retry_count'], {
      name: 'idx_messages_retry_count'
    });

    await createIndexSafely('messages', ['is_retryable'], {
      name: 'idx_messages_is_retryable'
    });

    // Composite indexes for error analysis and monitoring
    await createIndexSafely('messages', ['error_type', 'error_occurred_at'], {
      name: 'idx_messages_error_type_occurred_at'
    });

    await createIndexSafely('messages', ['status', 'error_type'], {
      name: 'idx_messages_status_error_type'
    });

    await createIndexSafely('messages', ['chat_id', 'error_type'], {
      name: 'idx_messages_chat_id_error_type'
    });

    // Index for finding retryable errors
    await createIndexSafely('messages', ['is_retryable', 'retry_count', 'last_retry_at'], {
      name: 'idx_messages_retryable_errors'
    });

    console.log('🔄 Updating existing error messages...');

    // Update existing messages that have error_message to use the new error tracking fields
    try {
      await queryInterface.sequelize.query(`
        UPDATE messages 
        SET 
          error_type = 'unknown',
          ai_error_message = error_message,
          error_occurred_at = updated_at,
          retry_count = 0,
          is_retryable = false
        WHERE error_message IS NOT NULL 
          AND error_message != ''
          AND error_type IS NULL
      `);
      console.log('✓ Migrated existing error messages to new error tracking fields');
    } catch (error) {
      console.warn('Warning: Could not migrate existing error messages:', error.message);
    }

    console.log('✅ Migration completed successfully: Add Error Tracking Fields to Messages');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Add Error Tracking Fields to Messages');

    // Helper function to safely remove columns
    async function removeColumnSafely(tableName, columnName) {
      try {
        const tableInfo = await queryInterface.describeTable(tableName);
        if (!tableInfo[columnName]) {
          console.log(`- Column ${tableName}.${columnName} doesn't exist, skipping removal`);
          return;
        }

        await queryInterface.removeColumn(tableName, columnName);
        console.log(`✓ Removed column ${tableName}.${columnName}`);
      } catch (error) {
        if (error.message.includes('does not exist')) {
          console.log(`- Column ${tableName}.${columnName} doesn't exist, skipping removal`);
        } else {
          console.error(`Error removing column ${tableName}.${columnName}:`, error.message);
          throw error;
        }
      }
    }

    // Helper function to safely remove indexes
    async function removeIndexSafely(indexName) {
      try {
        await queryInterface.removeIndex('messages', indexName);
        console.log(`✓ Removed index ${indexName}`);
      } catch (error) {
        if (error.message.includes('does not exist')) {
          console.log(`- Index ${indexName} doesn't exist, skipping removal`);
        } else {
          console.error(`Error removing index ${indexName}:`, error.message);
          throw error;
        }
      }
    }

    console.log('📇 Removing error tracking indexes...');

    // Remove indexes
    const indexesToRemove = [
      'idx_messages_error_type',
      'idx_messages_error_code',
      'idx_messages_error_occurred_at',
      'idx_messages_retry_count',
      'idx_messages_is_retryable',
      'idx_messages_error_type_occurred_at',
      'idx_messages_status_error_type',
      'idx_messages_chat_id_error_type',
      'idx_messages_retryable_errors'
    ];

    for (const indexName of indexesToRemove) {
      await removeIndexSafely(indexName);
    }

    console.log('🗑️ Removing error tracking columns...');

    // Remove columns in reverse order
    const columnsToRemove = [
      'error_resolved_at',
      'last_retry_at',
      'is_retryable',
      'retry_count',
      'error_occurred_at',
      'error_context',
      'ai_error_message',
      'error_code',
      'error_type'
    ];

    for (const columnName of columnsToRemove) {
      await removeColumnSafely('messages', columnName);
    }

    // Remove the ENUM type for error_type
    try {
      await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_messages_error_type"');
      console.log('✓ Removed error_type ENUM type');
    } catch (error) {
      console.warn('Warning: Could not remove error_type ENUM type:', error.message);
    }

    console.log('✅ Rollback completed successfully: Add Error Tracking Fields to Messages');
  }
};