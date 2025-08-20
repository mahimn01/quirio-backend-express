'use strict';

/**
 * Migration to fix the message count system
 * 1. Create database triggers to automatically update message_count
 * 2. Fix existing incorrect message counts 
 * 3. Add database constraints to keep data consistent
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      console.log('🔧 Starting message count system fix...');
      
      // Step 1: Create function to update message count
      await queryInterface.sequelize.query(`
        CREATE OR REPLACE FUNCTION update_chat_message_count()
        RETURNS TRIGGER AS $$
        BEGIN
          -- Update the message count for the affected chat
          UPDATE chats 
          SET message_count = (
            SELECT COUNT(*) 
            FROM messages 
            WHERE messages.chat_id = COALESCE(NEW.chat_id, OLD.chat_id)
          ),
          updated_at = NOW()
          WHERE id = COALESCE(NEW.chat_id, OLD.chat_id);
          
          RETURN COALESCE(NEW, OLD);
        END;
        $$ LANGUAGE plpgsql;
      `, { transaction });
      
      console.log('✅ Created update_chat_message_count function');
      
      // Step 2: Create triggers for INSERT, UPDATE, DELETE on messages
      await queryInterface.sequelize.query(`
        DROP TRIGGER IF EXISTS message_count_trigger_insert ON messages;
        CREATE TRIGGER message_count_trigger_insert
          AFTER INSERT ON messages
          FOR EACH ROW
          EXECUTE FUNCTION update_chat_message_count();
      `, { transaction });
      
      await queryInterface.sequelize.query(`
        DROP TRIGGER IF EXISTS message_count_trigger_update ON messages;
        CREATE TRIGGER message_count_trigger_update
          AFTER UPDATE OF chat_id ON messages
          FOR EACH ROW
          WHEN (OLD.chat_id IS DISTINCT FROM NEW.chat_id)
          EXECUTE FUNCTION update_chat_message_count();
      `, { transaction });
      
      await queryInterface.sequelize.query(`
        DROP TRIGGER IF EXISTS message_count_trigger_delete ON messages;
        CREATE TRIGGER message_count_trigger_delete
          AFTER DELETE ON messages
          FOR EACH ROW
          EXECUTE FUNCTION update_chat_message_count();
      `, { transaction });
      
      console.log('✅ Created database triggers for automatic message count updates');
      
      // Step 3: Fix all existing incorrect message counts
      console.log('🔄 Fixing existing incorrect message counts...');
      
      const [results] = await queryInterface.sequelize.query(`
        UPDATE chats 
        SET message_count = subquery.actual_count,
            updated_at = NOW()
        FROM (
          SELECT c.id, COUNT(m.id) as actual_count
          FROM chats c
          LEFT JOIN messages m ON c.id = m.chat_id
          GROUP BY c.id
        ) AS subquery
        WHERE chats.id = subquery.id
        AND chats.message_count != subquery.actual_count
        RETURNING chats.id, chats.message_count;
      `, { transaction });
      
      console.log(`✅ Fixed message counts for ${results.length} chats`);
      
      // Step 4: Add validation to ensure message_count is never negative
      await queryInterface.sequelize.query(`
        ALTER TABLE chats 
        ADD CONSTRAINT chats_message_count_non_negative 
        CHECK (message_count >= 0);
      `, { transaction });
      
      console.log('✅ Added constraint to prevent negative message counts');
      
      // Step 5: Update the updated_at timestamp for all affected chats
      await queryInterface.sequelize.query(`
        UPDATE chats SET updated_at = NOW() WHERE id IN (
          SELECT DISTINCT chat_id FROM messages
        );
      `, { transaction });
      
      await transaction.commit();
      
      console.log('🎉 Message count system fix completed successfully!');
      console.log('💡 Message counts will now be automatically maintained by database triggers');
      
    } catch (error) {
      await transaction.rollback();
      console.error('💥 Migration failed:', error);
      throw error;
    }
  },

  async down(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      console.log('🔄 Rolling back message count system changes...');
      
      // Remove triggers
      await queryInterface.sequelize.query(`
        DROP TRIGGER IF EXISTS message_count_trigger_insert ON messages;
        DROP TRIGGER IF EXISTS message_count_trigger_update ON messages;
        DROP TRIGGER IF EXISTS message_count_trigger_delete ON messages;
      `, { transaction });
      
      // Remove function
      await queryInterface.sequelize.query(`
        DROP FUNCTION IF EXISTS update_chat_message_count();
      `, { transaction });
      
      // Remove constraint
      await queryInterface.sequelize.query(`
        ALTER TABLE chats DROP CONSTRAINT IF EXISTS chats_message_count_non_negative;
      `, { transaction });
      
      await transaction.commit();
      console.log('✅ Rollback completed');
      
    } catch (error) {
      await transaction.rollback();
      console.error('💥 Rollback failed:', error);
      throw error;
    }
  }
};