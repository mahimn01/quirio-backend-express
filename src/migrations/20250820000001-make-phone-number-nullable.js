'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('📝 Making phone_number column nullable in both users and clients tables...');
    
    try {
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

      // Re-add the partial unique indexes for non-null phone numbers
      // First check if the indexes exist and drop them if they do
      try {
        await queryInterface.sequelize.query(`
          DROP INDEX IF EXISTS users_phone_number_unique_partial
        `);
        console.log('✅ Dropped existing users partial index if it existed');
      } catch (error) {
        console.log('ℹ️ No existing users partial index to drop');
      }

      try {
        await queryInterface.sequelize.query(`
          DROP INDEX IF EXISTS clients_phone_number_unique_partial
        `);
        console.log('✅ Dropped existing clients partial index if it existed');
      } catch (error) {
        console.log('ℹ️ No existing clients partial index to drop');
      }

      // Create the partial unique indexes for non-null phone numbers
      await queryInterface.sequelize.query(`
        CREATE UNIQUE INDEX users_phone_number_unique_partial 
        ON users (phone_number) 
        WHERE phone_number IS NOT NULL
      `);
      console.log('✅ Created partial unique index for users non-null phone numbers');

      await queryInterface.sequelize.query(`
        CREATE UNIQUE INDEX clients_phone_number_unique_partial 
        ON clients (phone_number) 
        WHERE phone_number IS NOT NULL
      `);
      console.log('✅ Created partial unique index for clients non-null phone numbers');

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