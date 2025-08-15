'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('mortgage_histories', {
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
      
      // Loan details
      loan_amount: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: true
      },
      
      interest_rate: {
        type: Sequelize.DECIMAL(5, 2),
        allowNull: true
      },
      
      loan_term_months: {
        type: Sequelize.INTEGER,
        allowNull: true
      },
      
      loan_type: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      loan_type_code: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      // Parties involved
      borrowers: {
        type: Sequelize.ARRAY(Sequelize.STRING),
        allowNull: true
      },
      
      lender_name: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      // Important dates
      sale_date: {
        type: Sequelize.DATE,
        allowNull: true
      },
      
      due_date: {
        type: Sequelize.DATE,
        allowNull: true
      },
      
      recording_date: {
        type: Sequelize.DATE,
        allowNull: true
      },
      
      // Recording information
      book_number: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      page_number: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      document_number: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      // Financing details
      financing_type: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      financing_type_code: {
        type: Sequelize.STRING,
        allowNull: true
      },
      
      // Loan term (from open lien data if available)
      loan_term: {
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
    await queryInterface.addIndex('mortgage_histories', ['home_id']);
    await queryInterface.addIndex('mortgage_histories', ['sale_date']);
    await queryInterface.addIndex('mortgage_histories', ['recording_date']);
    await queryInterface.addIndex('mortgage_histories', ['lender_name']);
    await queryInterface.addIndex('mortgage_histories', ['loan_type']);
    await queryInterface.addIndex('mortgage_histories', ['interest_rate']);
    await queryInterface.addIndex('mortgage_histories', ['loan_amount']);
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.dropTable('mortgage_histories');
  }
};