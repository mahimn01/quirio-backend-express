'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('deed_histories', {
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
      
      // Transaction parties
      buyers: {
        type: Sequelize.ARRAY(Sequelize.STRING),
        allowNull: true
      },
      
      sellers: {
        type: Sequelize.ARRAY(Sequelize.STRING),
        allowNull: true
      },
      
      // Transaction details
      sale_date: {
        type: Sequelize.DATE,
        allowNull: true
      },
      
      sale_price: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: true
      },
      
      // Document information
      document_type: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      document_type_code: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      document_number: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      // Recording information
      recording_date: {
        type: Sequelize.DATE,
        allowNull: true
      },
      
      recording_book: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      recording_page: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      // Transaction classification
      transaction_id: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      transaction_type: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      transaction_type_code: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      // Transaction flags
      new_construction: {
        type: Sequelize.BOOLEAN,
        allowNull: true
      },
      
      resale: {
        type: Sequelize.BOOLEAN,
        allowNull: true
      },
      
      inter_family: {
        type: Sequelize.BOOLEAN,
        allowNull: true
      },
      
      foreclosure: {
        type: Sequelize.BOOLEAN,
        allowNull: true
      },
      
      reo_sale: {
        type: Sequelize.BOOLEAN,
        allowNull: true
      },
      
      // Mailing address for this transaction
      mailing_address_street: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      mailing_address_city: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      mailing_address_state: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      mailing_address_zip: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      mailing_address_hash: {
        type: Sequelize.STRING,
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
    
    // Add indexes for efficient querying
    await queryInterface.addIndex('deed_histories', ['home_id']);
    await queryInterface.addIndex('deed_histories', ['sale_date']);
    await queryInterface.addIndex('deed_histories', ['transaction_type']);
    await queryInterface.addIndex('deed_histories', ['document_type']);
    await queryInterface.addIndex('deed_histories', ['new_construction']);
    await queryInterface.addIndex('deed_histories', ['foreclosure']);
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable('deed_histories');
  }
};