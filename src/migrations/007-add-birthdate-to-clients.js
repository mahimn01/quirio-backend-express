// migrations/007-add-birthdate-to-clients.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    try {
      console.log('🚀 Starting migration: Add birth_date to clients table');
      const tableName = 'clients';
      const columnName = 'birth_date';

      // 1. Check if the column already exists to make the migration re-runnable
      const tableInfo = await queryInterface.describeTable(tableName, { transaction });
      if (tableInfo[columnName]) {
        console.log(`- Column ${tableName}.${columnName} already exists, skipping.`);
        await transaction.commit();
        return;
      }

      // 2. Add the new 'birth_date' column
      console.log(`🔧 Adding column '${columnName}' to table '${tableName}'...`);
      await queryInterface.addColumn(
        tableName,
        columnName,
        {
          type: Sequelize.DATE,
          allowNull: true, // `birthDate` is optional in your model
          comment: 'The birth date of the client, used for demographic analysis and personalized communication.',
        },
        { transaction }
      );
      console.log(`✓ Column '${columnName}' added successfully.`);
      
      // 3. Optional: Add an index for performance if you plan to query by age ranges frequently
      console.log(`🔧 Adding index on '${columnName}' for improved query performance...`);
      await queryInterface.addIndex(
        tableName,
        [columnName],
        {
          name: `${tableName}_${columnName}_idx`,
          transaction,
        }
      );
      console.log(`✓ Index on '${columnName}' created successfully.`);

      // 4. Log summary statistics after the change
      console.log('📊 Verifying changes and generating summary...');
      const [results] = await queryInterface.sequelize.query(
        `SELECT COUNT(*) as total_clients FROM ${tableName}`,
        { transaction }
      );
      console.log(`📈 Summary:`);
      console.log(`   - Total clients: ${results[0].total_clients}`);
      console.log(`   - The '${columnName}' column is now available for all clients (initially as NULL).`);
      
      await transaction.commit();
      console.log('✅ Migration completed successfully: Add birth_date to clients');

    } catch (error) {
      console.error('❌ Migration failed:', error.message);
      await transaction.rollback();
      throw error;
    }
  },

  async down(queryInterface, Sequelize) {
    const transaction = await queryInterface.sequelize.transaction();
    try {
      console.log('🔄 Starting rollback: Add birth_date to clients table');
      const tableName = 'clients';
      const columnName = 'birth_date';

      // 1. Check if the column exists before trying to remove it
      const tableInfo = await queryInterface.describeTable(tableName, { transaction });
      if (!tableInfo[columnName]) {
        console.log(`- Column ${tableName}.${columnName} does not exist, skipping rollback.`);
        await transaction.commit();
        return;
      }

      // 2. Remove the index first
      console.log(`🔧 Removing index on '${columnName}'...`);
      await queryInterface.removeIndex(
        tableName,
        `${tableName}_${columnName}_idx`,
        { transaction }
      );
      console.log(`✓ Index on '${columnName}' removed successfully.`);

      // 3. Remove the 'birth_date' column
      console.log(`🔧 Removing column '${columnName}' from table '${tableName}'...`);
      await queryInterface.removeColumn(tableName, columnName, { transaction });
      console.log(`✓ Column '${columnName}' removed successfully.`);
      
      await transaction.commit();
      console.log('✅ Rollback completed successfully: Add birth_date to clients');

    } catch (error) {
      console.error('❌ Rollback failed:', error.message);
      await transaction.rollback();
      throw error;
    }
  }
};