'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      console.log('🏠 Adding new property requirement fields to clients table...');
      
      // Add new columns for property requirements
      await queryInterface.addColumn('clients', 'desired_garage_spaces', {
        type: Sequelize.DOUBLE,
        allowNull: true,
        comment: 'Number of desired garage spaces for the client'
      }, { transaction });

      await queryInterface.addColumn('clients', 'desired_stories', {
        type: Sequelize.DOUBLE,
        allowNull: true,
        comment: 'Number of desired stories/floors for the client'
      }, { transaction });

      await queryInterface.addColumn('clients', 'desired_living_area_min', {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        comment: 'Minimum desired living area in square feet'
      }, { transaction });

      await queryInterface.addColumn('clients', 'desired_living_area_max', {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: true,
        comment: 'Maximum desired living area in square feet'
      }, { transaction });

      await queryInterface.addColumn('clients', 'desired_lot_size_min', {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: true,
        comment: 'Minimum desired lot size in square feet'
      }, { transaction });

      await queryInterface.addColumn('clients', 'desired_lot_size_max', {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: true,
        comment: 'Maximum desired lot size in square feet'
      }, { transaction });

      // Add indexes for the new range fields to optimize queries
      await queryInterface.addIndex('clients', ['desired_living_area_min', 'desired_living_area_max'], {
        name: 'idx_clients_living_area_range',
        transaction
      });

      await queryInterface.addIndex('clients', ['desired_lot_size_min', 'desired_lot_size_max'], {
        name: 'idx_clients_lot_size_range',
        transaction
      });

      await queryInterface.addIndex('clients', ['desired_garage_spaces'], {
        name: 'idx_clients_garage_spaces',
        transaction
      });

      await queryInterface.addIndex('clients', ['desired_stories'], {
        name: 'idx_clients_stories',
        transaction
      });

      await transaction.commit();
      console.log('✅ Successfully added client property requirement fields');

    } catch (error) {
      await transaction.rollback();
      console.error('❌ Failed to add client property requirement fields:', error);
      throw error;
    }
  },

  down: async (queryInterface, Sequelize) => {
    const transaction = await queryInterface.sequelize.transaction();
    
    try {
      console.log('🔄 Removing client property requirement fields...');
      
      // Remove indexes first
      await queryInterface.removeIndex('clients', 'idx_clients_living_area_range', { transaction });
      await queryInterface.removeIndex('clients', 'idx_clients_lot_size_range', { transaction });
      await queryInterface.removeIndex('clients', 'idx_clients_garage_spaces', { transaction });
      await queryInterface.removeIndex('clients', 'idx_clients_stories', { transaction });

      // Remove columns
      await queryInterface.removeColumn('clients', 'desired_garage_spaces', { transaction });
      await queryInterface.removeColumn('clients', 'desired_stories', { transaction });
      await queryInterface.removeColumn('clients', 'desired_living_area_min', { transaction });
      await queryInterface.removeColumn('clients', 'desired_living_area_max', { transaction });
      await queryInterface.removeColumn('clients', 'desired_lot_size_min', { transaction });
      await queryInterface.removeColumn('clients', 'desired_lot_size_max', { transaction });

      await transaction.commit();
      console.log('✅ Successfully removed client property requirement fields');

    } catch (error) {
      await transaction.rollback();
      console.error('❌ Failed to remove client property requirement fields:', error);
      throw error;
    }
  }
};