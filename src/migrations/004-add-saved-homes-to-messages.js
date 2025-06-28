// migrations/004-add-saved-homes-to-messages.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Add Saved Homes Fields to Messages');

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

    console.log('💾 Adding saved homes tracking fields...');

    // Add saved homes tracking fields
    await addColumnSafely('messages', 'saved_home_ids', {
      type: Sequelize.JSONB,
      defaultValue: [],
      allowNull: false,
      comment: 'Array of home IDs that were saved during this message'
    });

    await addColumnSafely('messages', 'has_saved_homes', {
      type: Sequelize.BOOLEAN,
      defaultValue: false,
      allowNull: false,
      comment: 'Flag indicating if any homes were saved in this message'
    });

    await addColumnSafely('messages', 'homes_saved_at', {
      type: Sequelize.DATE,
      allowNull: true,
      comment: 'Timestamp when homes were saved'
    });

    await addColumnSafely('messages', 'saved_homes_count', {
      type: Sequelize.INTEGER,
      defaultValue: 0,
      allowNull: false,
      comment: 'Number of homes saved in this message for quick stats'
    });

    console.log('📇 Creating indexes for saved homes...');

    // Create indexes for better performance
    await createIndexSafely('messages', ['has_saved_homes'], {
      name: 'idx_messages_has_saved_homes'
    });

    await createIndexSafely('messages', ['homes_saved_at'], {
      name: 'idx_messages_homes_saved_at'
    });

    await createIndexSafely('messages', ['saved_homes_count'], {
      name: 'idx_messages_saved_homes_count'
    });

    // GIN index for the JSONB array of home IDs
    await createIndexSafely('messages', ['saved_home_ids'], {
      using: 'GIN',
      name: 'idx_messages_saved_home_ids_gin'
    });

    console.log('🔄 Updating existing messages with default values...');

    // Update existing records with default values
    try {
      await queryInterface.sequelize.query(`
        UPDATE messages 
        SET 
          saved_home_ids = COALESCE(saved_home_ids, '[]'::jsonb),
          has_saved_homes = COALESCE(has_saved_homes, false),
          saved_homes_count = COALESCE(saved_homes_count, 0)
        WHERE saved_home_ids IS NULL OR has_saved_homes IS NULL OR saved_homes_count IS NULL
      `);
      console.log('✓ Updated existing messages with default saved homes values');
    } catch (error) {
      console.warn('Warning: Could not update existing messages:', error.message);
    }

    console.log('✅ Migration completed successfully: Add Saved Homes Fields to Messages');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Add Saved Homes Fields to Messages');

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

    console.log('📇 Removing saved homes indexes...');

    // Remove indexes
    const indexesToRemove = [
      'idx_messages_has_saved_homes',
      'idx_messages_homes_saved_at',
      'idx_messages_saved_homes_count',
      'idx_messages_saved_home_ids_gin'
    ];

    for (const indexName of indexesToRemove) {
      await removeIndexSafely(indexName);
    }

    console.log('🗑️ Removing saved homes columns...');

    // Remove columns in reverse order
    const columnsToRemove = [
      'saved_homes_count',
      'homes_saved_at', 
      'has_saved_homes',
      'saved_home_ids'
    ];

    for (const columnName of columnsToRemove) {
      await removeColumnSafely('messages', columnName);
    }

    console.log('✅ Rollback completed successfully: Add Saved Homes Fields to Messages');
  }
};