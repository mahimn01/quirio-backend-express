'use strict';

/**
 * @file 009-add-cancellation-request-fields.js
 * Migration to add cancellation request tracking fields to prevent race conditions
 * in stream cancellation
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Add Cancellation Request Fields to Messages');

    // Helper function to safely add columns
    async function addColumnSafely(tableName, columnName, columnDefinition) {
      try {
        const tableDescription = await queryInterface.describeTable(tableName);
        
        if (!tableDescription[columnName]) {
          console.log(`➕ Adding column ${columnName} to ${tableName}...`);
          await queryInterface.addColumn(tableName, columnName, columnDefinition);
          console.log(`✅ Successfully added column ${columnName} to ${tableName}`);
        } else {
          console.log(`⏭️  Column ${columnName} already exists in ${tableName}, skipping`);
        }
      } catch (error) {
        console.error(`❌ Error adding column ${columnName} to ${tableName}:`, error.message);
        throw error;
      }
    }

    console.log('💾 Adding cancellation request tracking fields...');

    // Add cancellation request tracking fields to prevent race conditions
    await addColumnSafely('messages', 'cancellation_requested', {
      type: Sequelize.BOOLEAN,
      allowNull: true,
      defaultValue: false,
      comment: 'Flag to track if cancellation has been requested (prevents race conditions)'
    });

    await addColumnSafely('messages', 'cancellation_requested_at', {
      type: Sequelize.DATE,
      allowNull: true,
      comment: 'Timestamp when cancellation was first requested'
    });

    await addColumnSafely('messages', 'cancellation_request_id', {
      type: Sequelize.STRING,
      allowNull: true,
      comment: 'Request ID of the cancellation request for tracking'
    });

    // Add index for efficient cancellation queries
    try {
      console.log('📊 Adding index for cancellation queries...');
      await queryInterface.addIndex('messages', ['cancellation_requested', 'status'], {
        name: 'idx_messages_cancellation_status',
        where: {
          cancellation_requested: true
        }
      });
      console.log('✅ Successfully added cancellation index');
    } catch (indexError) {
      if (indexError.message.includes('already exists')) {
        console.log('⏭️  Cancellation index already exists, skipping');
      } else {
        console.error('❌ Error adding cancellation index:', indexError.message);
        throw indexError;
      }
    }

    console.log('✅ Migration completed successfully: Add Cancellation Request Fields to Messages');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Add Cancellation Request Fields to Messages');

    // Helper function to safely remove columns
    async function removeColumnSafely(tableName, columnName) {
      try {
        const tableDescription = await queryInterface.describeTable(tableName);
        
        if (tableDescription[columnName]) {
          console.log(`➖ Removing column ${columnName} from ${tableName}...`);
          await queryInterface.removeColumn(tableName, columnName);
          console.log(`✅ Successfully removed column ${columnName} from ${tableName}`);
        } else {
          console.log(`⏭️  Column ${columnName} doesn't exist in ${tableName}, skipping`);
        }
      } catch (error) {
        console.error(`❌ Error removing column ${columnName} from ${tableName}:`, error.message);
        throw error;
      }
    }

    // Remove index first
    try {
      console.log('📊 Removing cancellation index...');
      await queryInterface.removeIndex('messages', 'idx_messages_cancellation_status');
      console.log('✅ Successfully removed cancellation index');
    } catch (indexError) {
      if (indexError.message.includes('does not exist')) {
        console.log('⏭️  Cancellation index doesn\'t exist, skipping');
      } else {
        console.error('❌ Error removing cancellation index:', indexError.message);
        // Don't throw - continue with column removal
      }
    }

    // Remove columns
    await removeColumnSafely('messages', 'cancellation_request_id');
    await removeColumnSafely('messages', 'cancellation_requested_at');
    await removeColumnSafely('messages', 'cancellation_requested');

    console.log('✅ Rollback completed successfully: Add Cancellation Request Fields to Messages');
  }
};