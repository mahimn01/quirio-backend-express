'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Get current table schema to check what columns exist
    const tableDescription = await queryInterface.describeTable('homes');
    
    // List of potentially missing columns based on the Home model
    const columnsToAdd = [
      { name: 'porch', type: Sequelize.STRING, allowNull: true },
      { name: 'floor_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'porch_details', type: Sequelize.STRING, allowNull: true },
      { name: 'porch_code', type: Sequelize.STRING, allowNull: true },
      { name: 'patio_details', type: Sequelize.STRING, allowNull: true },
      { name: 'patio_code', type: Sequelize.STRING, allowNull: true },
      { name: 'style_code', type: Sequelize.STRING, allowNull: true },
      { name: 'foundation_code', type: Sequelize.STRING, allowNull: true },
      { name: 'heat_source_code', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_cover_code', type: Sequelize.STRING, allowNull: true },
      { name: 'exterior_walls_code', type: Sequelize.STRING, allowNull: true },
      { name: 'air_conditioning_source_code', type: Sequelize.STRING, allowNull: true },
      { name: 'total_building_area_code', type: Sequelize.STRING, allowNull: true },
      { name: 'total_building_area_code_description', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_type_code', type: Sequelize.STRING, allowNull: true },
      { name: 'building_quality_code', type: Sequelize.STRING, allowNull: true },
      { name: 'construction_type_code', type: Sequelize.STRING, allowNull: true },
      { name: 'building_condition_code', type: Sequelize.STRING, allowNull: true },
      { name: 'residential_unit_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'living_area_square_feet', type: Sequelize.INTEGER, allowNull: true },
      { name: 'ground_floor_area_square_feet', type: Sequelize.INTEGER, allowNull: true },
      { name: 'total_building_area_square_feet', type: Sequelize.INTEGER, allowNull: true },
      { name: 'calculated_bathroom_count', type: Sequelize.DECIMAL(3, 1), allowNull: true },
      { name: 'garage_type', type: Sequelize.STRING, allowNull: true },
      { name: 'garage_square_feet', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'garage_parking_space_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'garage_code', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_type', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_cover', type: Sequelize.STRING, allowNull: true },
      { name: 'heat_source', type: Sequelize.STRING, allowNull: true },
      { name: 'air_conditioning_source', type: Sequelize.STRING, allowNull: true },
    ];

    // Only add columns that don't already exist
    for (const column of columnsToAdd) {
      if (!tableDescription[column.name]) {
        console.log(`Adding column: ${column.name}`);
        await queryInterface.addColumn('homes', column.name, {
          type: column.type,
          allowNull: column.allowNull,
        });
      } else {
        console.log(`Column ${column.name} already exists, skipping`);
      }
    }

    console.log('✅ Successfully added missing home columns');
  },

  async down(queryInterface, Sequelize) {
    // Remove all the columns we added
    const columnsToRemove = [
      'porch', 'floor_count', 'porch_details', 'porch_code', 'patio_details', 'patio_code',
      'style_code', 'foundation_code', 'heat_source_code', 'roof_cover_code', 'exterior_walls_code',
      'air_conditioning_source_code', 'total_building_area_code', 'total_building_area_code_description',
      'roof_type_code', 'building_quality_code', 'construction_type_code', 'building_condition_code',
      'residential_unit_count', 'living_area_square_feet', 'ground_floor_area_square_feet',
      'total_building_area_square_feet', 'calculated_bathroom_count', 'garage_type', 'garage_square_feet',
      'garage_parking_space_count', 'garage_code', 'roof_type', 'roof_cover', 'heat_source', 'air_conditioning_source'
    ];

    for (const column of columnsToRemove) {
      try {
        await queryInterface.removeColumn('homes', column);
      } catch (error) {
        console.log(`Column ${column} may not exist, skipping removal`);
      }
    }

    console.log('✅ Successfully removed missing home columns');
  }
};