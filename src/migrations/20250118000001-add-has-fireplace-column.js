'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Check if column exists before adding it
    const tableDescription = await queryInterface.describeTable('homes');
    
    if (!tableDescription.has_fireplace) {
      await queryInterface.addColumn('homes', 'has_fireplace', {
        type: Sequelize.BOOLEAN,
        allowNull: true,
      });
      console.log('✅ Successfully added has_fireplace column to homes table');
    } else {
      console.log('ℹ️ has_fireplace column already exists in homes table');
    }
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.removeColumn('homes', 'has_fireplace');
    console.log('✅ Successfully removed has_fireplace column from homes table');
  }
};