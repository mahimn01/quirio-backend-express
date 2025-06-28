// migrations/005-add-listing-date-to-homes.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Add listing_date Column to Homes');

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

    console.log('📅 Adding listing_date column to homes table...');

    // Add the missing listing_date column
    await addColumnSafely('homes', 'listing_date', {
      type: Sequelize.DATE,
      allowNull: false,
      defaultValue: Sequelize.NOW,
      comment: 'Date when the property was listed (required for MLS data)'
    });

    console.log('📇 Creating index for listing_date...');

    // Create index for better performance on listing date queries
    await createIndexSafely('homes', ['listing_date'], {
      name: 'idx_homes_listing_date'
    });

    console.log('🔄 Updating existing homes with listing_date values...');

    // Update existing records - use original_listing_date if available, otherwise current timestamp
    try {
      await queryInterface.sequelize.query(`
        UPDATE homes 
        SET listing_date = COALESCE(original_listing_date, CURRENT_TIMESTAMP)
        WHERE listing_date IS NULL OR listing_date = '1970-01-01'::date
      `);
      console.log('✓ Updated existing homes with listing_date values from original_listing_date or current timestamp');
    } catch (error) {
      console.warn('Warning: Could not update existing homes with listing_date:', error.message);
      
      // Fallback: just set all to current timestamp
      try {
        await queryInterface.sequelize.query(`
          UPDATE homes 
          SET listing_date = CURRENT_TIMESTAMP
          WHERE listing_date IS NULL
        `);
        console.log('✓ Fallback: Updated existing homes with current timestamp for listing_date');
      } catch (fallbackError) {
        console.error('Error in fallback update:', fallbackError.message);
        throw fallbackError;
      }
    }

    // Optional: Add a composite index for listing date with other commonly queried fields
    console.log('📇 Creating composite indexes...');
    
    await createIndexSafely('homes', ['listing_date', 'mls_status'], {
      name: 'idx_homes_listing_date_mls_status'
    });

    await createIndexSafely('homes', ['city', 'state', 'listing_date'], {
      name: 'idx_homes_location_listing_date'
    });

    console.log('✅ Migration completed successfully: Add listing_date Column to Homes');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Add listing_date Column to Homes');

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
        await queryInterface.removeIndex('homes', indexName);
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

    console.log('📇 Removing listing_date indexes...');

    // Remove indexes first
    const indexesToRemove = [
      'idx_homes_listing_date',
      'idx_homes_listing_date_mls_status',
      'idx_homes_location_listing_date'
    ];

    for (const indexName of indexesToRemove) {
      await removeIndexSafely(indexName);
    }

    console.log('🗑️ Removing listing_date column...');

    // Remove the listing_date column
    await removeColumnSafely('homes', 'listing_date');

    console.log('✅ Rollback completed successfully: Add listing_date Column to Homes');
  }
};