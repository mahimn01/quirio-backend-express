// migrations/006-fix-listing-agent-id-constraint.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Fix listing_agent_id constraint in Homes');

    // Helper function to safely modify column constraints
    async function modifyColumnSafely(tableName, columnName, columnDefinition) {
      try {
        // Check if column exists and get its current definition
        const tableInfo = await queryInterface.describeTable(tableName);
        if (!tableInfo[columnName]) {
          console.log(`- Column ${tableName}.${columnName} does not exist, skipping`);
          return;
        }

        // Check current constraint
        const currentColumn = tableInfo[columnName];
        console.log(`- Current ${columnName} constraint: allowNull=${currentColumn.allowNull}`);

        if (currentColumn.allowNull === true) {
          console.log(`- Column ${tableName}.${columnName} already allows NULL, skipping`);
          return;
        }

        await queryInterface.changeColumn(tableName, columnName, columnDefinition);
        console.log(`✓ Modified column ${tableName}.${columnName} to allow NULL`);
      } catch (error) {
        console.error(`Error modifying column ${tableName}.${columnName}:`, error.message);
        throw error;
      }
    }

    console.log('🔧 Fixing listing_agent_id constraint in homes table...');

    // Remove NOT NULL constraint from listing_agent_id
    await modifyColumnSafely('homes', 'listing_agent_id', {
      type: Sequelize.UUID,
      allowNull: true, // This is the key fix - allow NULL values
      comment: 'Optional listing agent ID - many properties (especially off-market) do not have listing agents'
    });

    console.log('🔄 Updating any existing problematic records...');

    try {
      // Check if there are any records with empty string or invalid UUIDs in listing_agent_id
      const [results] = await queryInterface.sequelize.query(`
        SELECT COUNT(*) as count 
        FROM homes 
        WHERE listing_agent_id = '' 
           OR (listing_agent_id IS NOT NULL AND listing_agent_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
      `);

      const problematicCount = results[0]?.count || 0;
      console.log(`- Found ${problematicCount} records with problematic listing_agent_id values`);

      if (problematicCount > 0) {
        // Set empty strings and invalid UUIDs to NULL
        await queryInterface.sequelize.query(`
          UPDATE homes 
          SET listing_agent_id = NULL
          WHERE listing_agent_id = '' 
             OR (listing_agent_id IS NOT NULL AND listing_agent_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
        `);
        console.log(`✓ Cleaned up ${problematicCount} problematic listing_agent_id records`);
      }
    } catch (error) {
      console.warn('Warning: Could not clean up existing listing_agent_id records:', error.message);
      // Don't throw here - the main constraint fix is more important
    }

    console.log('📊 Generating summary statistics...');

    try {
      // Get some statistics about the listing agent data
      const [stats] = await queryInterface.sequelize.query(`
        SELECT 
          COUNT(*) as total_homes,
          COUNT(listing_agent_id) as homes_with_agent_id,
          COUNT(listing_agent_name) as homes_with_agent_name,
          COUNT(*) - COUNT(listing_agent_id) as homes_without_agent_id
        FROM homes
      `);

      const summary = stats[0];
      console.log(`📈 Summary after migration:`);
      console.log(`   - Total homes: ${summary.total_homes}`);
      console.log(`   - Homes with listing agent ID: ${summary.homes_with_agent_id}`);
      console.log(`   - Homes with listing agent name: ${summary.homes_with_agent_name}`);
      console.log(`   - Homes without agent ID (now properly NULL): ${summary.homes_without_agent_id}`);
    } catch (error) {
      console.warn('Warning: Could not generate summary statistics:', error.message);
    }

    console.log('✅ Migration completed successfully: Fix listing_agent_id constraint in Homes');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Fix listing_agent_id constraint in Homes');

    console.log('⚠️  WARNING: Rolling back this migration will restore NOT NULL constraint on listing_agent_id');
    console.log('   This may fail if there are NULL values in the column');

    // Helper function to safely restore column constraints
    async function restoreColumnSafely(tableName, columnName, columnDefinition) {
      try {
        // Check current state
        const tableInfo = await queryInterface.describeTable(tableName);
        if (!tableInfo[columnName]) {
          console.log(`- Column ${tableName}.${columnName} does not exist, skipping`);
          return;
        }

        // Check for NULL values first
        const [nullCount] = await queryInterface.sequelize.query(`
          SELECT COUNT(*) as count FROM ${tableName} WHERE ${columnName} IS NULL
        `);

        const nullRecords = nullCount[0]?.count || 0;
        if (nullRecords > 0) {
          console.log(`⚠️  Found ${nullRecords} records with NULL ${columnName}`);
          console.log('   You must handle these records before rolling back');
          throw new Error(`Cannot restore NOT NULL constraint: ${nullRecords} records have NULL ${columnName}`);
        }

        await queryInterface.changeColumn(tableName, columnName, columnDefinition);
        console.log(`✓ Restored NOT NULL constraint on ${tableName}.${columnName}`);
      } catch (error) {
        console.error(`Error restoring column ${tableName}.${columnName}:`, error.message);
        throw error;
      }
    }

    console.log('🔧 Attempting to restore NOT NULL constraint...');

    // Attempt to restore NOT NULL constraint (will fail if there are NULL values)
    await restoreColumnSafely('homes', 'listing_agent_id', {
      type: Sequelize.UUID,
      allowNull: false, // Restore NOT NULL constraint
      comment: 'Listing agent ID - restored to NOT NULL constraint'
    });

    console.log('✅ Rollback completed successfully: Fix listing_agent_id constraint in Homes');
    console.log('⚠️  Note: If rollback failed due to NULL values, you need to populate listing_agent_id before rolling back');
  }
};