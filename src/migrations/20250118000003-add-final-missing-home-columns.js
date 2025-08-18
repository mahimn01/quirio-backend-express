'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Get current table schema to check what columns exist
    const tableDescription = await queryInterface.describeTable('homes');
    
    // List of the remaining missing columns from Home model that aren't covered by previous migrations
    const columnsToAdd = [
      // Basic fields that might be missing from original schema
      { name: 'status', type: Sequelize.STRING, allowNull: true },
      { name: 'description', type: Sequelize.TEXT, allowNull: true },
      { name: 'lot_size', type: Sequelize.STRING, allowNull: true },
      { name: 'images', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'virtual_tour_link', type: Sequelize.STRING, allowNull: true },
      { name: 'special_features', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'garage', type: Sequelize.JSONB, allowNull: true },
      { name: 'heating_cooling', type: Sequelize.STRING, allowNull: true },
      
      // Additional owner demographic fields that might be missing
      { name: 'owner_age', type: Sequelize.INTEGER, allowNull: true },
      { name: 'owner_marital_status', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_marital_status_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_millionaire', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'owner_education', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_education_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_occupation', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_occupation_code', type: Sequelize.STRING, allowNull: true },
      
      // Additional financing fields that might be missing
      { name: 'current_estimated_balance', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'loan_term_months', type: Sequelize.INTEGER, allowNull: true },
      { name: 'financing_type', type: Sequelize.STRING, allowNull: true },
      { name: 'financing_type_code', type: Sequelize.STRING, allowNull: true },
      
      // MLS fields that might be missing
      { name: 'listing_number', type: Sequelize.STRING, allowNull: true },
      { name: 'sale_price_is_estimated', type: Sequelize.BOOLEAN, allowNull: true },
      
      // Additional building fields
      { name: 'garage_type', type: Sequelize.STRING, allowNull: true }
    ];

    console.log('🔍 Checking which columns need to be added...');
    
    let addedCount = 0;
    let skippedCount = 0;

    // Only add columns that don't already exist
    for (const column of columnsToAdd) {
      if (!tableDescription[column.name]) {
        console.log(`✅ Adding column: ${column.name}`);
        await queryInterface.addColumn('homes', column.name, {
          type: column.type,
          allowNull: column.allowNull,
        });
        addedCount++;
      } else {
        console.log(`⏭️  Column ${column.name} already exists, skipping`);
        skippedCount++;
      }
    }

    console.log(`\n📊 Migration Summary:`);
    console.log(`   Added: ${addedCount} columns`);
    console.log(`   Skipped: ${skippedCount} columns (already existed)`);
    console.log(`   Total checked: ${columnsToAdd.length} columns`);
    
    if (addedCount > 0) {
      console.log('\n✅ Successfully added final missing home columns');
    } else {
      console.log('\n🎉 All columns already exist - database schema is complete!');
    }
  },

  async down(queryInterface, Sequelize) {
    // Remove all the columns we added
    const columnsToRemove = [
      'status', 'description', 'lot_size', 'images', 'virtual_tour_link', 'special_features',
      'garage', 'heating_cooling', 'owner_age', 'owner_marital_status', 'owner_marital_status_code',
      'owner_millionaire', 'owner_education', 'owner_education_code', 'owner_occupation',
      'owner_occupation_code', 'current_estimated_balance', 'loan_term_months', 'financing_type',
      'financing_type_code', 'listing_number', 'sale_price_is_estimated', 'garage_type'
    ];

    console.log('🗑️  Removing columns added by this migration...');

    for (const column of columnsToRemove) {
      try {
        await queryInterface.removeColumn('homes', column);
        console.log(`✅ Removed column: ${column}`);
      } catch (error) {
        console.log(`⚠️  Column ${column} may not exist, skipping removal`);
      }
    }

    console.log('✅ Successfully removed final missing home columns');
  }
};