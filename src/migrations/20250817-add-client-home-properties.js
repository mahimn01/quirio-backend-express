'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // Add new client home-related properties
    // These can be either UUIDs (if referencing homes in our system) or address strings (if external)
    await queryInterface.addColumn('clients', 'home_being_sold', {
      type: Sequelize.TEXT, // Use TEXT to allow both UUIDs and longer address strings
      allowNull: true,
      comment: 'Can be UUID referencing homes table or address string for external properties'
    });

    await queryInterface.addColumn('clients', 'current_home', {
      type: Sequelize.TEXT, // Use TEXT to allow both UUIDs and longer address strings
      allowNull: true,
      comment: 'Can be UUID referencing homes table or address string for external properties'
    });

    await queryInterface.addColumn('clients', 'is_selling_current_home', {
      type: Sequelize.BOOLEAN,
      allowNull: true,
      defaultValue: null // Explicitly allow null for when it's not applicable
    });

    // Add indexes for efficient querying
    await queryInterface.addIndex('clients', ['home_being_sold']);
    await queryInterface.addIndex('clients', ['current_home']);
    await queryInterface.addIndex('clients', ['is_selling_current_home']);
    
    // Add composite index for complex queries involving both home fields
    await queryInterface.addIndex('clients', ['home_being_sold', 'current_home']);
    
    // Add index for clients who are selling their current home
    await queryInterface.addIndex('clients', ['is_selling_current_home', 'client_type']);
  },

  down: async (queryInterface, Sequelize) => {
    // Remove indexes first
    await queryInterface.removeIndex('clients', ['is_selling_current_home', 'client_type']);
    await queryInterface.removeIndex('clients', ['home_being_sold', 'current_home']);
    await queryInterface.removeIndex('clients', ['is_selling_current_home']);
    await queryInterface.removeIndex('clients', ['current_home']);
    await queryInterface.removeIndex('clients', ['home_being_sold']);
    
    // Remove columns
    await queryInterface.removeColumn('clients', 'is_selling_current_home');
    await queryInterface.removeColumn('clients', 'current_home');
    await queryInterface.removeColumn('clients', 'home_being_sold');
  }
};