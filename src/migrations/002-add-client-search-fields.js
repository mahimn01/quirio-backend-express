// migrations/002-add-client-search-fields.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Add Client Search Fields');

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

    // Add search_criteria column to clients table
    await addColumnSafely('clients', 'search_criteria', {
      type: Sequelize.JSONB,
      allowNull: true,
      defaultValue: null,
      comment: 'Client search criteria and preferences'
    });

    // Add home_search_stats column to clients table
    await addColumnSafely('clients', 'home_search_stats', {
      type: Sequelize.JSONB,
      allowNull: true,
      defaultValue: {
        totalHomesViewed: 0,
        totalHomesLiked: 0,
        averageViewingTime: 0,
        lastSearchDate: null,
        preferredPriceRange: { min: 0, max: 0 }
      },
      comment: 'Client home search statistics and metrics'
    });

    // Update existing clients to have the default home_search_stats if they don't have it
    try {
      const clientsWithoutStats = await queryInterface.sequelize.query(
        `UPDATE clients 
         SET home_search_stats = COALESCE(home_search_stats, '{
           "totalHomesViewed": 0,
           "totalHomesLiked": 0,
           "averageViewingTime": 0,
           "lastSearchDate": null,
           "preferredPriceRange": {"min": 0, "max": 0}
         }'::jsonb)
         WHERE home_search_stats IS NULL`,
        { type: Sequelize.QueryTypes.UPDATE }
      );
      console.log('✓ Updated existing clients with default home_search_stats');
    } catch (error) {
      console.warn('Warning: Could not update existing clients with default stats:', error.message);
    }

    // Add indexes for better query performance on the new JSONB fields
    await createIndexSafely('clients', ['search_criteria'], {
      using: 'GIN',
      name: 'idx_clients_search_criteria_gin'
    });

    await createIndexSafely('clients', ['home_search_stats'], {
      using: 'GIN', 
      name: 'idx_clients_home_search_stats_gin'
    });

    // Add functional index for last search date within home_search_stats
    try {
      await queryInterface.sequelize.query(`
        CREATE INDEX IF NOT EXISTS idx_clients_last_search_date 
        ON clients USING btree ((home_search_stats->>'lastSearchDate'))
      `);
      console.log('✓ Created functional index for lastSearchDate');
    } catch (error) {
      if (error.message.includes('already exists')) {
        console.log('- Functional index for lastSearchDate already exists, skipping');
      } else {
        console.warn('Warning: Could not create functional index for lastSearchDate:', error.message);
      }
    }

    // Add functional index for total homes viewed within home_search_stats
    try {
      await queryInterface.sequelize.query(`
        CREATE INDEX IF NOT EXISTS idx_clients_total_homes_viewed 
        ON clients USING btree (((home_search_stats->>'totalHomesViewed')::integer))
      `);
      console.log('✓ Created functional index for totalHomesViewed');
    } catch (error) {
      if (error.message.includes('already exists')) {
        console.log('- Functional index for totalHomesViewed already exists, skipping');
      } else {
        console.warn('Warning: Could not create functional index for totalHomesViewed:', error.message);
      }
    }

    console.log('✅ Migration completed successfully: Add Client Search Fields');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Remove Client Search Fields');

    // Helper function to safely remove columns
    async function removeColumnSafely(tableName, columnName) {
      try {
        // Check if column exists before trying to remove it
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
        await queryInterface.removeIndex('clients', indexName);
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

    // Remove functional indexes first
    try {
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS idx_clients_last_search_date');
      console.log('✓ Removed functional index for lastSearchDate');
    } catch (error) {
      console.warn('Warning: Could not remove functional index for lastSearchDate:', error.message);
    }

    try {
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS idx_clients_total_homes_viewed');
      console.log('✓ Removed functional index for totalHomesViewed');
    } catch (error) {
      console.warn('Warning: Could not remove functional index for totalHomesViewed:', error.message);
    }

    // Remove GIN indexes
    await removeIndexSafely('idx_clients_search_criteria_gin');
    await removeIndexSafely('idx_clients_home_search_stats_gin');

    // Remove the columns
    await removeColumnSafely('clients', 'home_search_stats');
    await removeColumnSafely('clients', 'search_criteria');

    console.log('✅ Rollback completed successfully: Remove Client Search Fields');
  }
};