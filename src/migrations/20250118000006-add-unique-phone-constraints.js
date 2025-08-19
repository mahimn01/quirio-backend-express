'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Add unique constraint to users.phone_number
    try {
      await queryInterface.addConstraint('users', {
        fields: ['phone_number'],
        type: 'unique',
        name: 'users_phone_number_unique'
      });
      console.log('✅ Added unique constraint to users.phone_number');
    } catch (error) {
      console.log('⚠️ Constraint users_phone_number_unique might already exist:', error.message);
    }

    // Add unique constraint to clients.phone_number  
    try {
      await queryInterface.addConstraint('clients', {
        fields: ['phone_number'],
        type: 'unique',
        name: 'clients_phone_number_unique'
      });
      console.log('✅ Added unique constraint to clients.phone_number');
    } catch (error) {
      console.log('⚠️ Constraint clients_phone_number_unique might already exist:', error.message);
    }
  },

  async down(queryInterface, Sequelize) {
    // Remove unique constraint from users.phone_number
    try {
      await queryInterface.removeConstraint('users', 'users_phone_number_unique');
      console.log('✅ Removed unique constraint from users.phone_number');
    } catch (error) {
      console.log('⚠️ Could not remove users_phone_number_unique constraint:', error.message);
    }

    // Remove unique constraint from clients.phone_number
    try {
      await queryInterface.removeConstraint('clients', 'clients_phone_number_unique');
      console.log('✅ Removed unique constraint from clients.phone_number');
    } catch (error) {
      console.log('⚠️ Could not remove clients_phone_number_unique constraint:', error.message);
    }
  }
};