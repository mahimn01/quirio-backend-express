'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('📝 Making phone_number column nullable in both users and clients tables...');
    
    try {
      // First, clean up any existing problematic data
      console.log('🧹 Cleaning up existing phone number data...');
      
      // Clean users table - set obviously invalid phone numbers to NULL
      await queryInterface.sequelize.query(`
        UPDATE users 
        SET phone_number = NULL 
        WHERE phone_number IS NOT NULL 
        AND (
          LENGTH(phone_number) < 5 OR 
          LENGTH(phone_number) > 20 OR
          phone_number = '' OR
          phone_number ~ '^\\s*$'
        )
      `);
      console.log('✅ Cleaned up invalid phone numbers in users table');

      // Clean clients table - set obviously invalid phone numbers to NULL
      await queryInterface.sequelize.query(`
        UPDATE clients 
        SET phone_number = NULL 
        WHERE phone_number IS NOT NULL 
        AND (
          LENGTH(phone_number) < 5 OR 
          LENGTH(phone_number) > 20 OR
          phone_number = '' OR
          phone_number ~ '^\\s*$'
        )
      `);
      console.log('✅ Cleaned up invalid phone numbers in clients table');

      // Handle duplicates in users table - keep the oldest record, nullify others
      await queryInterface.sequelize.query(`
        UPDATE users 
        SET phone_number = NULL 
        WHERE id IN (
          SELECT u2.id 
          FROM users u1, users u2 
          WHERE u1.phone_number = u2.phone_number 
          AND u1.phone_number IS NOT NULL 
          AND u1.created_at < u2.created_at
        )
      `);
      console.log('✅ Resolved duplicate phone numbers in users table');

      // Handle duplicates in clients table - keep the oldest record, nullify others
      await queryInterface.sequelize.query(`
        UPDATE clients 
        SET phone_number = NULL 
        WHERE id IN (
          SELECT c2.id 
          FROM clients c1, clients c2 
          WHERE c1.phone_number = c2.phone_number 
          AND c1.phone_number IS NOT NULL 
          AND c1.created_at < c2.created_at
        )
      `);
      console.log('✅ Resolved duplicate phone numbers in clients table');

      // Make phone_number nullable in users table
      await queryInterface.changeColumn('users', 'phone_number', {
        type: Sequelize.STRING,
        allowNull: true,
        unique: false, // Remove unique constraint temporarily
      });
      console.log('✅ Made users.phone_number nullable');

      // Make phone_number nullable in clients table
      await queryInterface.changeColumn('clients', 'phone_number', {
        type: Sequelize.STRING,
        allowNull: true,
        unique: false, // Remove unique constraint temporarily
      });
      console.log('✅ Made clients.phone_number nullable');

      // Drop existing indexes if they exist
      try {
        await queryInterface.sequelize.query(`DROP INDEX IF EXISTS users_phone_number_unique_partial`);
        console.log('✅ Dropped existing users partial index if it existed');
      } catch (error) {
        console.log('ℹ️ No existing users partial index to drop');
      }

      try {
        await queryInterface.sequelize.query(`DROP INDEX IF EXISTS clients_phone_number_unique_partial`);
        console.log('✅ Dropped existing clients partial index if it existed');
      } catch (error) {
        console.log('ℹ️ No existing clients partial index to drop');
      }

      // Create the partial unique indexes for non-null phone numbers
      // Use CONCURRENTLY for safer index creation in production
      try {
        await queryInterface.sequelize.query(`
          CREATE UNIQUE INDEX CONCURRENTLY users_phone_number_unique_partial 
          ON users (phone_number) 
          WHERE phone_number IS NOT NULL AND phone_number != ''
        `);
        console.log('✅ Created partial unique index for users non-null phone numbers');
      } catch (error) {
        console.log('⚠️ Could not create CONCURRENTLY index for users, trying without CONCURRENTLY...');
        await queryInterface.sequelize.query(`
          CREATE UNIQUE INDEX users_phone_number_unique_partial 
          ON users (phone_number) 
          WHERE phone_number IS NOT NULL AND phone_number != ''
        `);
        console.log('✅ Created partial unique index for users non-null phone numbers');
      }

      try {
        await queryInterface.sequelize.query(`
          CREATE UNIQUE INDEX CONCURRENTLY clients_phone_number_unique_partial 
          ON clients (phone_number) 
          WHERE phone_number IS NOT NULL AND phone_number != ''
        `);
        console.log('✅ Created partial unique index for clients non-null phone numbers');
      } catch (error) {
        console.log('⚠️ Could not create CONCURRENTLY index for clients, trying without CONCURRENTLY...');
        await queryInterface.sequelize.query(`
          CREATE UNIQUE INDEX clients_phone_number_unique_partial 
          ON clients (phone_number) 
          WHERE phone_number IS NOT NULL AND phone_number != ''
        `);
        console.log('✅ Created partial unique index for clients non-null phone numbers');
      }

    } catch (error) {
      console.error('❌ Failed to make phone_number nullable:', error);
      throw error;
    }
  },

  async down(queryInterface, Sequelize) {
    console.log('📝 Rolling back phone_number nullable change...');
    
    try {
      // Drop the partial unique indexes
      await queryInterface.sequelize.query(`
        DROP INDEX IF EXISTS users_phone_number_unique_partial
      `);
      console.log('✅ Dropped users partial unique index');

      await queryInterface.sequelize.query(`
        DROP INDEX IF EXISTS clients_phone_number_unique_partial
      `);
      console.log('✅ Dropped clients partial unique index');

      // Make phone_number NOT NULL again (this might fail if there are null values)
      await queryInterface.changeColumn('users', 'phone_number', {
        type: Sequelize.STRING,
        allowNull: false,
      });
      console.log('✅ Made users.phone_number NOT NULL again');

      await queryInterface.changeColumn('clients', 'phone_number', {
        type: Sequelize.STRING,
        allowNull: false,
      });
      console.log('✅ Made clients.phone_number NOT NULL again');

    } catch (error) {
      console.error('❌ Failed to rollback phone_number change:', error);
      throw error;
    }
  }
};