'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🔄 Adding partial unique constraints for phone numbers...');
    console.log('📝 This will allow existing duplicates but prevent new ones');
    
    // For PostgreSQL, we can create a partial unique index that excludes existing duplicates
    // by using a WHERE clause that only applies to records created after a certain date
    
    const cutoffDate = new Date().toISOString();
    console.log(`📅 Cutoff date: ${cutoffDate}`);
    
    // Add partial unique constraint to users table (no CONCURRENTLY to avoid transaction issues)
    try {
      await queryInterface.sequelize.query(`
        CREATE UNIQUE INDEX users_phone_number_unique_new 
        ON users (phone_number) 
        WHERE phone_number IS NOT NULL 
        AND phone_number != '' 
        AND created_at >= '${cutoffDate}';
      `);
      
      console.log('✅ Added partial unique constraint to users.phone_number');
    } catch (error) {
      if (error.message.includes('already exists')) {
        console.log('ℹ️  Users phone constraint already exists');
      } else {
        throw error;
      }
    }
    
    // Add partial unique constraint to clients table
    try {
      await queryInterface.sequelize.query(`
        CREATE UNIQUE INDEX clients_phone_number_unique_new 
        ON clients (phone_number) 
        WHERE phone_number IS NOT NULL 
        AND phone_number != '' 
        AND created_at >= '${cutoffDate}';
      `);
      
      console.log('✅ Added partial unique constraint to clients.phone_number');
    } catch (error) {
      if (error.message.includes('already exists')) {
        console.log('ℹ️  Clients phone constraint already exists');
      } else {
        throw error;
      }
    }
    
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      
      // Also add application-level unique validation by adding a trigger function
      // This ensures the constraint is enforced even for records that bypass the index
      console.log('🔧 Adding trigger-based validation for comprehensive coverage...');
      
      // Create a function that checks for duplicates but allows existing ones
      await queryInterface.sequelize.query(`
        CREATE OR REPLACE FUNCTION check_phone_uniqueness() 
        RETURNS TRIGGER AS $$
        DECLARE
          existing_count INTEGER;
          cutoff_timestamp TIMESTAMP := '${cutoffDate}';
        BEGIN
          -- Only check for records being inserted/updated after the cutoff date
          IF NEW.phone_number IS NOT NULL AND NEW.phone_number != '' THEN
            -- Check if this phone number already exists in newer records
            IF TG_TABLE_NAME = 'users' THEN
              SELECT COUNT(*) INTO existing_count 
              FROM users 
              WHERE phone_number = NEW.phone_number 
              AND id != NEW.id 
              AND created_at >= cutoff_timestamp;
            ELSIF TG_TABLE_NAME = 'clients' THEN
              SELECT COUNT(*) INTO existing_count 
              FROM clients 
              WHERE phone_number = NEW.phone_number 
              AND id != NEW.id 
              AND created_at >= cutoff_timestamp;
            END IF;
            
            IF existing_count > 0 THEN
              RAISE EXCEPTION 'Phone number % already exists in %', NEW.phone_number, TG_TABLE_NAME;
            END IF;
          END IF;
          
          RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
      `, { transaction });
      
      // Create triggers for both tables
      await queryInterface.sequelize.query(`
        DROP TRIGGER IF EXISTS users_phone_uniqueness_check ON users;
        CREATE TRIGGER users_phone_uniqueness_check
          BEFORE INSERT OR UPDATE ON users
          FOR EACH ROW EXECUTE FUNCTION check_phone_uniqueness();
      `, { transaction });
      
      await queryInterface.sequelize.query(`
        DROP TRIGGER IF EXISTS clients_phone_uniqueness_check ON clients;
        CREATE TRIGGER clients_phone_uniqueness_check
          BEFORE INSERT OR UPDATE ON clients
          FOR EACH ROW EXECUTE FUNCTION check_phone_uniqueness();
      `, { transaction });
      
      await transaction.commit();
      console.log('🎉 Partial unique constraints migration completed successfully!');
      console.log('📋 Summary:');
      console.log('  - Existing duplicate phone numbers are preserved');
      console.log('  - New records will enforce phone number uniqueness');
      console.log('  - Both index-based and trigger-based validation active');
      
    } catch (error) {
      await transaction.rollback();
      console.error('❌ Migration failed:', error.message);
      throw error;
    }
  },

  async down(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      console.log('🔄 Rolling back partial unique constraints...');
      
      // Remove triggers
      await queryInterface.sequelize.query(`
        DROP TRIGGER IF EXISTS users_phone_uniqueness_check ON users;
        DROP TRIGGER IF EXISTS clients_phone_uniqueness_check ON clients;
      `, { transaction });
      
      // Remove function
      await queryInterface.sequelize.query(`
        DROP FUNCTION IF EXISTS check_phone_uniqueness();
      `, { transaction });
      
      // Remove partial indexes
      try {
        await queryInterface.sequelize.query(`
          DROP INDEX IF EXISTS users_phone_number_unique_new;
        `, { transaction });
        console.log('✅ Removed users partial unique index');
      } catch (error) {
        console.log('⚠️ Could not remove users index:', error.message);
      }
      
      try {
        await queryInterface.sequelize.query(`
          DROP INDEX IF EXISTS clients_phone_number_unique_new;
        `, { transaction });
        console.log('✅ Removed clients partial unique index');
      } catch (error) {
        console.log('⚠️ Could not remove clients index:', error.message);
      }
      
      await transaction.commit();
      console.log('🎉 Rollback completed successfully!');
      
    } catch (error) {
      await transaction.rollback();
      console.error('❌ Rollback failed:', error.message);
      throw error;
    }
  }
};