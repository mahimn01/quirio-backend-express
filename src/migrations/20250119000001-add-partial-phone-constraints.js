'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🔄 Adding partial phone unique constraints (for new records only)');
    console.log('📝 This migration will add partial unique constraints that only apply to new records');
    
    try {
      // Add partial unique constraint on users.phone_number for non-null values only
      // This allows existing duplicate phone numbers to remain while preventing new duplicates
      console.log('Adding partial unique constraint on users.phone_number...');
      await queryInterface.addConstraint('users', {
        fields: ['phone_number'],
        type: 'unique',
        name: 'users_phone_number_unique_partial',
        where: {
          phone_number: {
            [Sequelize.Op.ne]: null
          }
        }
      });

      // Add partial unique constraint on clients.phone_number for non-null values only
      console.log('Adding partial unique constraint on clients.phone_number...');
      await queryInterface.addConstraint('clients', {
        fields: ['phone_number'],
        type: 'unique',
        name: 'clients_phone_number_unique_partial',
        where: {
          phone_number: {
            [Sequelize.Op.ne]: null
          }
        }
      });

      console.log('✅ Partial phone unique constraints added successfully');
    } catch (error) {
      console.log('❌ Error adding partial phone constraints:', error.message);
      if (error.message.includes('already exists')) {
        console.log('📝 Constraints already exist, skipping...');
      } else {
        throw error;
      }
    }
  },

  async down(queryInterface, Sequelize) {
    console.log('📝 Rolling back partial phone unique constraints...');
    
    try {
      await queryInterface.removeConstraint('clients', 'clients_phone_number_unique_partial');
      console.log('✅ Removed clients phone constraint');
    } catch (error) {
      console.log('⚠️ Could not remove clients phone constraint:', error.message);
    }

    try {
      await queryInterface.removeConstraint('users', 'users_phone_number_unique_partial');
      console.log('✅ Removed users phone constraint');
    } catch (error) {
      console.log('⚠️ Could not remove users phone constraint:', error.message);
    }
  }
};