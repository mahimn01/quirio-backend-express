// migrations/011-fix-chat-userid-uuid-type.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Fix Chat userId UUID type mismatch');

    // Helper function to check if column already has correct type
    async function checkColumnType(tableName, columnName) {
      try {
        const tableInfo = await queryInterface.describeTable(tableName);
        if (!tableInfo[columnName]) {
          return { exists: false, type: null };
        }
        
        const currentColumn = tableInfo[columnName];
        console.log(`- Current ${columnName} type: ${currentColumn.type}, allowNull=${currentColumn.allowNull}`);
        
        return { 
          exists: true, 
          type: currentColumn.type,
          allowNull: currentColumn.allowNull,
          isUUID: currentColumn.type === 'UUID'
        };
      } catch (error) {
        console.error(`Error checking column ${tableName}.${columnName}:`, error.message);
        return { exists: false, type: null };
      }
    }

    console.log('🔧 Fixing userId column type in chats table...');

    // Check current column state
    const columnInfo = await checkColumnType('chats', 'user_id');
    if (!columnInfo.exists) {
      console.log('❌ user_id column does not exist in chats table');
      return;
    }

    if (columnInfo.isUUID) {
      console.log('✅ user_id column is already UUID type, skipping migration');
      return;
    }

    // First, let's check for any problematic data
    console.log('🔍 Checking for problematic userId values...');

    try {
      // Check for invalid UUID strings and non-UUID values
      const [results] = await queryInterface.sequelize.query(`
        SELECT COUNT(*) as count, user_id
        FROM chats 
        WHERE user_id IS NOT NULL 
          AND user_id != 'system'
          AND user_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        GROUP BY user_id
        LIMIT 10
      `);

      if (results.length > 0) {
        console.log('⚠️  Found problematic userId values:');
        results.forEach(row => {
          console.log(`   - "${row.user_id}" (${row.count} records)`);
        });

        // Let's handle the 'system' case specially and any other non-UUID values
        console.log('🔄 Cleaning up problematic userId values...');

        // For 'system' user, we'll need to either create a proper UUID or set to NULL
        // Let's see if there's a system user in the users table
        const [systemUserCheck] = await queryInterface.sequelize.query(`
          SELECT id FROM users WHERE role = 'system' OR email LIKE '%system%' LIMIT 1
        `);

        let systemUserId = null;
        if (systemUserCheck.length > 0) {
          systemUserId = systemUserCheck[0].id;
          console.log(`- Found system user with UUID: ${systemUserId}`);
        } else {
          console.log('- No system user found, will set system chats to NULL');
        }

        // Update non-UUID user_id values
        if (systemUserId) {
          await queryInterface.sequelize.query(`
            UPDATE chats 
            SET user_id = :systemUserId
            WHERE user_id = 'system'
          `, {
            replacements: { systemUserId }
          });
          console.log('✓ Updated system chats to use proper system user UUID');
        } else {
          await queryInterface.sequelize.query(`
            UPDATE chats 
            SET user_id = NULL
            WHERE user_id = 'system'
          `);
          console.log('✓ Set system chats user_id to NULL (no system user found)');
        }

        // For any other non-UUID values, set to NULL
        await queryInterface.sequelize.query(`
          UPDATE chats 
          SET user_id = NULL
          WHERE user_id IS NOT NULL 
            AND user_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        `);
        console.log('✓ Set other invalid UUID user_id values to NULL');

      } else {
        console.log('✓ All userId values are already valid UUIDs');
      }
    } catch (error) {
      console.warn('Warning: Could not check/clean userId values:', error.message);
      // Continue with migration - PostgreSQL will enforce UUID format
    }

    console.log('🔄 Converting column type from VARCHAR to UUID with explicit casting...');
    
    try {
      // Step 1: Add a temporary UUID column
      await queryInterface.addColumn('chats', 'user_id_temp', {
        type: Sequelize.UUID,
        allowNull: true,
        comment: 'Temporary UUID column for conversion'
      });
      console.log('✓ Added temporary user_id_temp column');

      // Step 2: Copy valid UUID values to the temp column
      await queryInterface.sequelize.query(`
        UPDATE chats 
        SET user_id_temp = CAST(user_id AS UUID)
        WHERE user_id IS NOT NULL 
          AND user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      `);
      console.log('✓ Copied valid UUID values to temporary column');

      // Step 3: Drop the original column
      await queryInterface.removeColumn('chats', 'user_id');
      console.log('✓ Dropped original user_id column');

      // Step 4: Rename the temp column to user_id
      await queryInterface.renameColumn('chats', 'user_id_temp', 'user_id');
      console.log('✓ Renamed user_id_temp to user_id');

      // Step 5: Add comment to the new column
      await queryInterface.sequelize.query(`
        COMMENT ON COLUMN chats.user_id IS 'User ID as UUID - references users.id'
      `);
      console.log('✓ Added comment to new UUID user_id column');

    } catch (error) {
      console.error('Error during column type conversion:', error.message);
      
      // Cleanup: try to remove temp column if it exists
      try {
        await queryInterface.removeColumn('chats', 'user_id_temp');
        console.log('✓ Cleaned up temporary column');
      } catch (cleanupError) {
        console.warn('Warning: Could not clean up temporary column:', cleanupError.message);
      }
      
      throw error;
    }

    console.log('📊 Generating summary statistics...');

    try {
      // Get some statistics about the user data
      const [stats] = await queryInterface.sequelize.query(`
        SELECT 
          COUNT(*) as total_chats,
          COUNT(user_id) as chats_with_user_id,
          COUNT(*) - COUNT(user_id) as chats_without_user_id
        FROM chats
      `);

      const summary = stats[0];
      console.log(`📈 Summary after migration:`);
      console.log(`   - Total chats: ${summary.total_chats}`);
      console.log(`   - Chats with user ID: ${summary.chats_with_user_id}`);
      console.log(`   - Chats without user ID (NULL): ${summary.chats_without_user_id}`);
    } catch (error) {
      console.warn('Warning: Could not generate summary statistics:', error.message);
    }

    console.log('✅ Migration completed successfully: Fix Chat userId UUID type mismatch');
    console.log('   The operator error "character varying = uuid" should now be resolved');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Fix Chat userId UUID type mismatch');

    console.log('⚠️  WARNING: Rolling back this migration will change userId from UUID to VARCHAR');
    console.log('   This may cause data loss if UUID values cannot be converted to strings');

    console.log('🔧 Attempting to restore VARCHAR type for userId...');

    try {
      // Step 1: Add a temporary VARCHAR column
      await queryInterface.addColumn('chats', 'user_id_temp', {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'system',
        comment: 'Temporary VARCHAR column for rollback'
      });
      console.log('✓ Added temporary user_id_temp VARCHAR column');

      // Step 2: Copy UUID values as strings to the temp column
      await queryInterface.sequelize.query(`
        UPDATE chats 
        SET user_id_temp = COALESCE(CAST(user_id AS VARCHAR), 'system')
      `);
      console.log('✓ Copied UUID values as strings to temporary column');

      // Step 3: Drop the UUID column
      await queryInterface.removeColumn('chats', 'user_id');
      console.log('✓ Dropped UUID user_id column');

      // Step 4: Rename the temp column to user_id
      await queryInterface.renameColumn('chats', 'user_id_temp', 'user_id');
      console.log('✓ Renamed user_id_temp to user_id');

      // Step 5: Add comment to the restored column
      await queryInterface.sequelize.query(`
        COMMENT ON COLUMN chats.user_id IS 'User ID as string - restored from UUID'
      `);
      console.log('✓ Added comment to restored VARCHAR user_id column');

    } catch (error) {
      console.error('Error during rollback conversion:', error.message);
      
      // Cleanup: try to remove temp column if it exists
      try {
        await queryInterface.removeColumn('chats', 'user_id_temp');
        console.log('✓ Cleaned up temporary column during rollback');
      } catch (cleanupError) {
        console.warn('Warning: Could not clean up temporary column during rollback:', cleanupError.message);
      }
      
      throw error;
    }

    console.log('✅ Rollback completed successfully: Fix Chat userId UUID type mismatch');
    console.log('⚠️  Note: The original operator error may return after this rollback');
  }
};