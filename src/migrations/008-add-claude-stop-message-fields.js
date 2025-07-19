// migrations/008-add-claude-stop-message-fields.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Add Claude 4 Stop Message Fields to Messages');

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

    console.log('💾 Adding Claude 4 stop message tracking fields...');

    // Add request tracking fields for Claude 4 stop message functionality
    await addColumnSafely('messages', 'request_id', {
      type: Sequelize.STRING,
      allowNull: true,
      comment: 'Claude API request ID for stream management and cancellation'
    });

    await addColumnSafely('messages', 'claude_message_id', {
      type: Sequelize.STRING,
      allowNull: true,
      comment: 'Claude\'s internal message ID for API stop requests'
    });

    await addColumnSafely('messages', 'cancellation_reason', {
      type: Sequelize.STRING,
      allowNull: true,
      comment: 'Reason why the message was cancelled (user, timeout, error, etc.)'
    });

    await addColumnSafely('messages', 'cancelled_at', {
      type: Sequelize.DATE,
      allowNull: true,
      comment: 'Timestamp when the message was cancelled'
    });

    console.log('📇 Creating indexes for Claude stop message fields...');

    // Create indexes for better performance on stop message operations
    await createIndexSafely('messages', ['request_id'], {
      name: 'idx_messages_request_id'
    });

    await createIndexSafely('messages', ['claude_message_id'], {
      name: 'idx_messages_claude_message_id'
    });

    await createIndexSafely('messages', ['cancelled_at'], {
      name: 'idx_messages_cancelled_at'
    });

    // Composite index for finding messages by request_id and status for cancellation operations
    await createIndexSafely('messages', ['request_id', 'status'], {
      name: 'idx_messages_request_id_status'
    });

    console.log('🔄 Updating existing messages with default values...');

    // Update existing records with default values (all fields are nullable, so no defaults needed)
    try {
      await queryInterface.sequelize.query(`
        UPDATE messages 
        SET 
          request_id = NULL,
          claude_message_id = NULL,
          cancellation_reason = NULL,
          cancelled_at = NULL
        WHERE request_id IS NOT NULL OR claude_message_id IS NOT NULL 
           OR cancellation_reason IS NOT NULL OR cancelled_at IS NOT NULL
      `);
      console.log('✓ Ensured existing messages have proper null values for new fields');
    } catch (error) {
      console.warn('Warning: Could not update existing messages:', error.message);
    }

    console.log('✅ Migration completed successfully: Add Claude 4 Stop Message Fields to Messages');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Add Claude 4 Stop Message Fields to Messages');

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

    console.log('📇 Removing Claude stop message indexes...');

    // Remove indexes
    const indexesToRemove = [
      'idx_messages_request_id',
      'idx_messages_claude_message_id',
      'idx_messages_cancelled_at',
      'idx_messages_request_id_status'
    ];

    for (const indexName of indexesToRemove) {
      await removeIndexSafely(indexName);
    }

    console.log('🗑️ Removing Claude stop message columns...');

    // Remove columns in reverse order
    const columnsToRemove = [
      'cancelled_at',
      'cancellation_reason',
      'claude_message_id',
      'request_id'
    ];

    for (const columnName of columnsToRemove) {
      await removeColumnSafely('messages', columnName);
    }

    console.log('✅ Rollback completed successfully: Add Claude 4 Stop Message Fields to Messages');
  }
};