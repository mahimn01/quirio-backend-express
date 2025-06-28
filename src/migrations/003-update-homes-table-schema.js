// migrations/003-update-homes-table-schema.js
'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🚀 Starting migration: Update Homes Table Schema');

    // Helper function to safely add columns
    async function addColumnSafely(tableName, columnName, columnDefinition) {
      try {
        // Check if column already exists
        const tableInfo = await queryInterface.describeTable(tableName);
        if (tableInfo[columnName]) {
          console.log(`- Column ${tableName}.${columnName} already exists, skipping`);
          return;
        }

        await queryInterface.addColumn(tableName, columnName, columnDefinition);
        console.log(`✓ Added column ${tableName}.${columnName}`);
      } catch (error) {
        if (error.message.includes('already exists') || error.message.includes('duplicate column name')) {
          console.log(`- Column ${tableName}.${columnName} already exists, skipping`);
        } else {
          console.error(`Error adding column ${tableName}.${columnName}:`, error.message);
          throw error;
        }
      }
    }

    // Helper function to safely create indexes
    async function createIndexSafely(tableName, columns, options = {}) {
      try {
        await queryInterface.addIndex(tableName, columns, options);
        console.log(`✓ Created index on ${tableName}(${columns.join(', ')})`);
      } catch (error) {
        if (error.message.includes('already exists')) {
          console.log(`- Index on ${tableName}(${columns.join(', ')}) already exists, skipping`);
        } else {
          console.error(`Error creating index on ${tableName}:`, error.message);
          throw error;
        }
      }
    }

    // Helper function to safely modify columns
    async function modifyColumnSafely(tableName, columnName, columnDefinition) {
      try {
        await queryInterface.changeColumn(tableName, columnName, columnDefinition);
        console.log(`✓ Modified column ${tableName}.${columnName}`);
      } catch (error) {
        console.warn(`Warning: Could not modify column ${tableName}.${columnName}:`, error.message);
      }
    }

    console.log('📝 Adding new API and metadata columns...');

    // API and metadata columns
    await addColumnSafely('homes', 'api_id', {
      type: Sequelize.STRING,
      allowNull: true,
      comment: 'External API identifier for property'
    });

    await addColumnSafely('homes', 'data_source', {
      type: Sequelize.STRING,
      allowNull: false,
      defaultValue: 'BatchData',
      comment: 'Source of the property data'
    });

    await addColumnSafely('homes', 'last_updated', {
      type: Sequelize.DATE,
      allowNull: false,
      defaultValue: Sequelize.NOW,
      comment: 'When the property data was last updated'
    });

    await addColumnSafely('homes', 'created_from_message_id', {
      type: Sequelize.UUID,
      allowNull: true,
      comment: 'ID of message that created this property'
    });

    await addColumnSafely('homes', 'raw_api_data', {
      type: Sequelize.JSONB,
      allowNull: true,
      comment: 'Complete raw API response for this property'
    });

    console.log('🏠 Adding enhanced address columns...');

    // Enhanced address information
    await addColumnSafely('homes', 'zip_plus_4', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'county', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'formatted_address', {
      type: Sequelize.STRING,
      allowNull: true
    });

    console.log('💰 Adding enhanced pricing columns...');

    // Enhanced pricing information
    await addColumnSafely('homes', 'estimated_value', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'price_range_min', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'price_range_max', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'confidence_score', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    console.log('📏 Adding enhanced property size columns...');

    // Enhanced lot and building information
    await addColumnSafely('homes', 'lot_size_square_feet', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'lot_size_acres', {
      type: Sequelize.DECIMAL(8, 4),
      allowNull: true
    });

    await addColumnSafely('homes', 'full_bathrooms', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'partial_bathrooms', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'property_subtype', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'effective_year_built', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'room_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'unit_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'building_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    console.log('🏗️ Adding property features and condition columns...');

    // Property features and condition
    await addColumnSafely('homes', 'features', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    await addColumnSafely('homes', 'building_condition', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'building_quality', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'construction_type', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'exterior_walls', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'roof_types', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    await addColumnSafely('homes', 'heating_types', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    await addColumnSafely('homes', 'cooling_types', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    await addColumnSafely('homes', 'appliances', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    await addColumnSafely('homes', 'fireplace_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    console.log('🔧 Adding utilities and services columns...');

    // Utilities and services
    await addColumnSafely('homes', 'water_service', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'sewer', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'heating_fuel_type', {
      type: Sequelize.STRING,
      allowNull: true
    });

    console.log('💲 Adding assessment and tax columns...');

    // Assessment and tax information
    await addColumnSafely('homes', 'assessed_value', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'assessed_land_value', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'assessed_improvement_value', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'market_value', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'land_market_value', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'improvement_market_value', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'assessment_year', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'tax_amount', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'tax_year', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    // Modify existing property_taxes to decimal
    await modifyColumnSafely('homes', 'property_taxes', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });

    console.log('🏢 Adding HOA and MLS columns...');

    // HOA information
    await addColumnSafely('homes', 'has_hoa', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });

    // Modify existing hoa_fees to match new precision
    await modifyColumnSafely('homes', 'hoa_fees', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });

    // MLS information
    await addColumnSafely('homes', 'mls_number', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'mls_status', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'days_on_market', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'original_listing_date', {
      type: Sequelize.DATE,
      allowNull: true
    });

    await addColumnSafely('homes', 'listing_description', {
      type: Sequelize.TEXT,
      allowNull: true
    });

    await addColumnSafely('homes', 'listing_directions', {
      type: Sequelize.TEXT,
      allowNull: true
    });

    console.log('🎓 Adding school information columns...');

    // School information
    await addColumnSafely('homes', 'elementary_school', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'middle_school', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'high_school', {
      type: Sequelize.STRING,
      allowNull: true
    });

    console.log('⚖️ Adding legal information columns...');

    // Legal information
    await addColumnSafely('homes', 'legal_description', {
      type: Sequelize.TEXT,
      allowNull: true
    });

    await addColumnSafely('homes', 'subdivision_name', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'lot_number', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'block', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'apn', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'tax_id', {
      type: Sequelize.STRING,
      allowNull: true
    });

    console.log('👥 Adding ownership information columns...');

    // Ownership information
    await addColumnSafely('homes', 'owner_name', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'owner_type', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'owner_occupied', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });

    await addColumnSafely('homes', 'length_of_residence_years', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'ownership_start_date', {
      type: Sequelize.DATE,
      allowNull: true
    });

    console.log('💸 Adding financial information columns...');

    // Financial information
    await addColumnSafely('homes', 'last_sold_date', {
      type: Sequelize.DATE,
      allowNull: true
    });

    await addColumnSafely('homes', 'last_sold_price', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'price_per_square_foot', {
      type: Sequelize.DECIMAL(8, 2),
      allowNull: true
    });

    console.log('🏦 Adding mortgage information columns...');

    // Mortgage information
    await addColumnSafely('homes', 'total_open_lien_balance', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'total_open_lien_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    await addColumnSafely('homes', 'current_interest_rate', {
      type: Sequelize.DECIMAL(5, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'estimated_payment_amount', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });

    await addColumnSafely('homes', 'loan_types', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    console.log('🏷️ Adding QuickList flags...');

    // QuickList flags
    const quickListFlags = [
      'is_vacant', 'is_absentee_owner', 'is_owner_occupied', 'is_active_listing',
      'is_preforeclosure', 'is_cash_buyer', 'is_corporate_owned', 'is_high_equity',
      'is_low_equity', 'is_free_and_clear', 'is_fix_and_flip', 'is_on_market',
      'is_recently_sold', 'is_senior_owner', 'is_tax_default', 'is_tired_landlord'
    ];

    for (const flag of quickListFlags) {
      await addColumnSafely('homes', flag, {
        type: Sequelize.BOOLEAN,
        allowNull: true
      });
    }

    console.log('👨‍💼 Adding listing agent information columns...');

    // Listing agent information
    await addColumnSafely('homes', 'listing_agent_name', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'listing_agent_email', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'listing_agent_phone', {
      type: Sequelize.STRING,
      allowNull: true
    });

    await addColumnSafely('homes', 'listing_office_name', {
      type: Sequelize.STRING,
      allowNull: true
    });

    console.log('📊 Modifying existing columns for better precision...');

    // Modify existing columns for better precision
    await modifyColumnSafely('homes', 'price', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true  // Make nullable since some properties might not have prices
    });

    await modifyColumnSafely('homes', 'square_footage', {
      type: Sequelize.INTEGER,
      allowNull: true  // Make nullable
    });

    await modifyColumnSafely('homes', 'bedrooms', {
      type: Sequelize.INTEGER,
      allowNull: true  // Make nullable
    });

    await modifyColumnSafely('homes', 'bathrooms', {
      type: Sequelize.DECIMAL(3, 1),
      allowNull: true  // Make nullable
    });

    await modifyColumnSafely('homes', 'property_type', {
      type: Sequelize.STRING,
      allowNull: false,
      defaultValue: 'Residential'
    });

    await modifyColumnSafely('homes', 'year_built', {
      type: Sequelize.INTEGER,
      allowNull: true  // Make nullable
    });

    await modifyColumnSafely('homes', 'latitude', {
      type: Sequelize.DECIMAL(10, 8),
      allowNull: true
    });

    await modifyColumnSafely('homes', 'longitude', {
      type: Sequelize.DECIMAL(11, 8),
      allowNull: true
    });

    console.log('📇 Creating new indexes for performance...');

    // Create indexes for better performance
    await createIndexSafely('homes', ['api_id', 'data_source'], {
      unique: true,
      name: 'idx_homes_api_id_data_source_unique'
    });

    await createIndexSafely('homes', ['street', 'city', 'state', 'zip_code'], {
      name: 'idx_homes_address_search'
    });

    await createIndexSafely('homes', ['price'], {
      name: 'idx_homes_price'
    });

    await createIndexSafely('homes', ['bedrooms', 'bathrooms'], {
      name: 'idx_homes_bed_bath'
    });

    await createIndexSafely('homes', ['property_type'], {
      name: 'idx_homes_property_type'
    });

    await createIndexSafely('homes', ['city', 'state'], {
      name: 'idx_homes_city_state'
    });

    await createIndexSafely('homes', ['is_active_listing'], {
      name: 'idx_homes_is_active_listing'
    });

    await createIndexSafely('homes', ['latitude', 'longitude'], {
      name: 'idx_homes_coordinates'
    });

    await createIndexSafely('homes', ['last_updated'], {
      name: 'idx_homes_last_updated'
    });

    await createIndexSafely('homes', ['data_source'], {
      name: 'idx_homes_data_source'
    });

    // GIN index for arrays
    await createIndexSafely('homes', ['features'], {
      using: 'GIN',
      name: 'idx_homes_features_gin'
    });

    console.log('🔄 Updating existing data with defaults...');

    // Update existing records with default values
    try {
      await queryInterface.sequelize.query(`
        UPDATE homes 
        SET 
          data_source = COALESCE(data_source, 'Legacy'),
          last_updated = COALESCE(last_updated, created_at),
          property_type = COALESCE(property_type, 'Residential')
        WHERE data_source IS NULL OR last_updated IS NULL
      `);
      console.log('✓ Updated existing records with default values');
    } catch (error) {
      console.warn('Warning: Could not update existing records:', error.message);
    }

    console.log('✅ Migration completed successfully: Update Homes Table Schema');
  },

  async down(queryInterface, Sequelize) {
    console.log('🔄 Starting rollback: Update Homes Table Schema');

    // Helper function to safely remove columns
    async function removeColumnSafely(tableName, columnName) {
      try {
        const tableInfo = await queryInterface.describeTable(tableName);
        if (!tableInfo[columnName]) {
          console.log(`- Column ${tableName}.${columnName} doesn't exist, skipping removal`);
          return;
        }

        await queryInterface.removeColumn(tableName, columnName);
        console.log(`✓ Removed column ${tableName}.${columnName}`);
      } catch (error) {
        if (error.message.includes('does not exist')) {
          console.log(`- Column ${tableName}.${columnName} doesn't exist, skipping removal`);
        } else {
          console.error(`Error removing column ${tableName}.${columnName}:`, error.message);
          throw error;
        }
      }
    }

    // Helper function to safely remove indexes
    async function removeIndexSafely(indexName) {
      try {
        await queryInterface.removeIndex('homes', indexName);
        console.log(`✓ Removed index ${indexName}`);
      } catch (error) {
        if (error.message.includes('does not exist')) {
          console.log(`- Index ${indexName} doesn't exist, skipping removal`);
        } else {
          console.error(`Error removing index ${indexName}:`, error.message);
          throw error;
        }
      }
    }

    console.log('📇 Removing indexes...');

    // Remove indexes
    const indexesToRemove = [
      'idx_homes_api_id_data_source_unique',
      'idx_homes_address_search',
      'idx_homes_price',
      'idx_homes_bed_bath',
      'idx_homes_property_type',
      'idx_homes_city_state',
      'idx_homes_is_active_listing',
      'idx_homes_coordinates',
      'idx_homes_last_updated',
      'idx_homes_data_source',
      'idx_homes_features_gin'
    ];

    for (const indexName of indexesToRemove) {
      await removeIndexSafely(indexName);
    }

    console.log('🗑️ Removing added columns...');

    // Remove all the columns we added (in reverse order)
    const columnsToRemove = [
      'listing_office_name', 'listing_agent_phone', 'listing_agent_email', 'listing_agent_name',
      'is_tired_landlord', 'is_tax_default', 'is_senior_owner', 'is_recently_sold',
      'is_on_market', 'is_fix_and_flip', 'is_free_and_clear', 'is_low_equity',
      'is_high_equity', 'is_corporate_owned', 'is_cash_buyer', 'is_preforeclosure',
      'is_active_listing', 'is_owner_occupied', 'is_absentee_owner', 'is_vacant',
      'loan_types', 'estimated_payment_amount', 'current_interest_rate',
      'total_open_lien_count', 'total_open_lien_balance', 'price_per_square_foot',
      'last_sold_price', 'last_sold_date', 'ownership_start_date',
      'length_of_residence_years', 'owner_occupied', 'owner_type', 'owner_name',
      'tax_id', 'apn', 'block', 'lot_number', 'subdivision_name',
      'legal_description', 'high_school', 'middle_school', 'elementary_school',
      'listing_directions', 'listing_description', 'original_listing_date',
      'days_on_market', 'mls_status', 'mls_number', 'has_hoa',
      'tax_year', 'tax_amount', 'assessment_year', 'improvement_market_value',
      'land_market_value', 'market_value', 'assessed_improvement_value',
      'assessed_land_value', 'assessed_value', 'heating_fuel_type', 'sewer',
      'water_service', 'fireplace_count', 'appliances', 'cooling_types',
      'heating_types', 'roof_types', 'exterior_walls', 'construction_type',
      'building_quality', 'building_condition', 'features', 'building_count',
      'unit_count', 'room_count', 'effective_year_built', 'property_subtype',
      'partial_bathrooms', 'full_bathrooms', 'lot_size_acres', 'lot_size_square_feet',
      'confidence_score', 'price_range_max', 'price_range_min', 'estimated_value',
      'formatted_address', 'county', 'zip_plus_4', 'raw_api_data',
      'created_from_message_id', 'last_updated', 'data_source', 'api_id'
    ];

    for (const columnName of columnsToRemove) {
      await removeColumnSafely('homes', columnName);
    }

    console.log('✅ Rollback completed successfully: Update Homes Table Schema');
  }
};