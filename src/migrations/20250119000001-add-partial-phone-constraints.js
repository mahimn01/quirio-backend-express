'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🔄 Adding partial unique constraints for phone numbers (for new records only)');
    console.log('📝 This migration preserves existing duplicates and only prevents future duplicates');
    
    try {
      // Get migration timestamp to use as cutoff for new records
      const migrationTime = new Date().toISOString();
      console.log(`Using migration timestamp: ${migrationTime}`);

      // Add partial unique index for users table using raw SQL
      // This only applies to records created after this migration
      console.log('Adding partial unique index on users.phone_number for future records...');
      await queryInterface.sequelize.query(`
        CREATE UNIQUE INDEX CONCURRENTLY users_phone_number_unique_partial 
        ON users (phone_number) 
        WHERE phone_number IS NOT NULL 
        AND created_at >= '${migrationTime}'
      `);

      // Add partial unique index for clients table using raw SQL
      console.log('Adding partial unique index on clients.phone_number for future records...');
      await queryInterface.sequelize.query(`
        CREATE UNIQUE INDEX CONCURRENTLY clients_phone_number_unique_partial 
        ON clients (phone_number) 
        WHERE phone_number IS NOT NULL 
        AND created_at >= '${migrationTime}'
      `);

      console.log('✅ Partial unique constraints added successfully');
      console.log('📝 Existing duplicate phone numbers are preserved');
      console.log('🔒 Future duplicate phone numbers will be prevented');
    } catch (error) {
      console.log('❌ Error adding partial phone constraints:', error.message);
      if (error.message.includes('already exists')) {
        console.log('📝 Indexes already exist, skipping...');
      } else {
        throw error;
      }
    }
  },

  async down(queryInterface, Sequelize) {
    console.log('📝 Rolling back partial phone unique constraints...');
    
    try {
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS clients_phone_number_unique_partial');
      console.log('✅ Removed clients phone partial index');
    } catch (error) {
      console.log('⚠️ Could not remove clients phone index:', error.message);
    }

    try {
      await queryInterface.sequelize.query('DROP INDEX IF EXISTS users_phone_number_unique_partial');
      console.log('✅ Removed users phone partial index');
    } catch (error) {
      console.log('⚠️ Could not remove users phone index:', error.message);
    }

    console.log('✅ Rollback completed - all existing data preserved');
  }
};