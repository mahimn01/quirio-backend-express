'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('property_tax_histories', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false
      },
      
      // Foreign key to homes table
      home_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'homes',
          key: 'id'
        },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      
      // Tax year
      tax_year: {
        type: Sequelize.INTEGER,
        allowNull: false
      },
      
      // Tax amount for that year
      tax_amount: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true
      },
      
      // Metadata
      data_source: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: 'BatchData'
      },
      
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW
      },
      
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW
      }
    });
    
    // Add unique constraint to prevent duplicate year records for same property
    await queryInterface.addConstraint('property_tax_histories', {
      fields: ['home_id', 'tax_year'],
      type: 'unique',
      name: 'unique_home_tax_year'
    });
    
    // Add indexes for efficient querying
    await queryInterface.addIndex('property_tax_histories', ['home_id']);
    await queryInterface.addIndex('property_tax_histories', ['tax_year']);
    await queryInterface.addIndex('property_tax_histories', ['tax_amount']);
    await queryInterface.addIndex('property_tax_histories', ['home_id', 'tax_year']);
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable('property_tax_histories');
  }
};