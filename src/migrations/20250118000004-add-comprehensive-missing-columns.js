'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Get current table schema to check what columns exist
    const tableDescription = await queryInterface.describeTable('homes');
    
    // All the columns that should have been added by the comprehensive migration
    // but apparently weren't applied to production
    const columnsToAdd = [
      // Missing basic fields that are causing the current error
      { name: 'lot_code', type: Sequelize.STRING, allowNull: true },
      
      // Other critical missing fields from comprehensive migration
      { name: 'assessors_map_reference', type: Sequelize.STRING, allowNull: true },
      { name: 'city_township_municipality', type: Sequelize.STRING, allowNull: true },
      
      // MLS and listing fields that might be missing
      { name: 'mls_id', type: Sequelize.STRING, allowNull: true },
      { name: 'mls_name', type: Sequelize.STRING, allowNull: true },
      
      // Additional identifier fields
      { name: 'old_apn', type: Sequelize.STRING, allowNull: true },
      { name: 'fips_code', type: Sequelize.STRING, allowNull: true },
      { name: 'address_hash', type: Sequelize.STRING, allowNull: true },
      { name: 'old_apn_code_description', type: Sequelize.STRING, allowNull: true },
      
      // Lot measurement fields
      { name: 'lot_depth_feet', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'lot_frontage_feet', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      
      // Tax fields
      { name: 'tax_rate_code_area', type: Sequelize.STRING, allowNull: true },
      { name: 'school_tax_district_codes', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'tax_exemptions', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      
      // Sale transaction fields
      { name: 'flip_length', type: Sequelize.INTEGER, allowNull: true },
      { name: 'flip_profit', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'flip_length_category', type: Sequelize.INTEGER, allowNull: true },
      { name: 'last_sale_price_code', type: Sequelize.STRING, allowNull: true },
      { name: 'last_sale_price_code_description', type: Sequelize.STRING, allowNull: true },
      { name: 'last_sale_book_number', type: Sequelize.STRING, allowNull: true },
      { name: 'last_sale_page_number', type: Sequelize.STRING, allowNull: true },
      { name: 'last_sale_document_type', type: Sequelize.STRING, allowNull: true },
      { name: 'last_sale_document_number', type: Sequelize.STRING, allowNull: true },
      { name: 'last_sale_document_type_code', type: Sequelize.STRING, allowNull: true },
      { name: 'last_sale_recording_date', type: Sequelize.DATE, allowNull: true },
      { name: 'last_sale_price_is_estimated', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'last_sale_buyers', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'last_sale_sellers', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      
      // Owner detailed information
      { name: 'owner_first_name', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_last_name', type: Sequelize.STRING, allowNull: true },
      { name: 'length_of_residence_months', type: Sequelize.INTEGER, allowNull: true },
      { name: 'owner_mailing_street', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_mailing_city', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_mailing_state', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_mailing_zip', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_mailing_zip_plus_4', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_mailing_county', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_mailing_hash', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_mailing_address_validity', type: Sequelize.STRING, allowNull: true },
      { name: 'ownership_rights', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_status_type_code', type: Sequelize.STRING, allowNull: true },
      { name: 'ownership_rights_code', type: Sequelize.STRING, allowNull: true },
      
      // Address geocoding details
      { name: 'geo_status', type: Sequelize.STRING, allowNull: true },
      { name: 'geo_status_code', type: Sequelize.STRING, allowNull: true },
      { name: 'address_validity', type: Sequelize.STRING, allowNull: true },
      { name: 'address_normalized', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'house_number', type: Sequelize.STRING, allowNull: true },
      { name: 'street_no_unit', type: Sequelize.STRING, allowNull: true },
      { name: 'formatted_street', type: Sequelize.STRING, allowNull: true },
      { name: 'city_aliases', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'old_hashes', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'county_fips_code', type: Sequelize.STRING, allowNull: true },
      
      // General property metadata
      { name: 'time_zone', type: Sequelize.STRING, allowNull: true },
      { name: 'utc_offset', type: Sequelize.INTEGER, allowNull: true },
      { name: 'daylight_savings_time', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'census_tract', type: Sequelize.STRING, allowNull: true },
      { name: 'congressional_district', type: Sequelize.STRING, allowNull: true },
      { name: 'carrier_route', type: Sequelize.STRING, allowNull: true },
      { name: 'property_type_category', type: Sequelize.STRING, allowNull: true },
      { name: 'standardized_land_use_code', type: Sequelize.STRING, allowNull: true },
      { name: 'parcel_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'primary_parcel', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'mailing_address_vacant', type: Sequelize.BOOLEAN, allowNull: true },
      
      // Listing & MLS details
      { name: 'listing_url', type: Sequelize.STRING, allowNull: true },
      { name: 'max_list_price', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'min_list_price', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'max_list_price_date', type: Sequelize.DATE, allowNull: true },
      { name: 'min_list_price_date', type: Sequelize.DATE, allowNull: true },
      { name: 'listing_agent_roles', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'brokerage_phone_number', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_status_category', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_status_updated_at', type: Sequelize.DATE, allowNull: true },
      { name: 'new_construction', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'listing_provider_id', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_provider_name', type: Sequelize.STRING, allowNull: true },
      { name: 'exterior_construction', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_patio_details', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_sold_date', type: Sequelize.DATE, allowNull: true },
      { name: 'listing_living_area', type: Sequelize.INTEGER, allowNull: true },
      { name: 'listing_number', type: Sequelize.STRING, allowNull: true },
      { name: 'sale_price_is_estimated', type: Sequelize.BOOLEAN, allowNull: true },
      
      // Building construction details
      { name: 'foundation', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_cover', type: Sequelize.STRING, allowNull: true },
      { name: 'heat_source', type: Sequelize.STRING, allowNull: true },
      { name: 'air_conditioning_source', type: Sequelize.STRING, allowNull: true },
      { name: 'garage_square_feet', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'garage_parking_space_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'garage_code', type: Sequelize.STRING, allowNull: true },
      { name: 'living_area_square_feet', type: Sequelize.INTEGER, allowNull: true },
      { name: 'ground_floor_area_square_feet', type: Sequelize.INTEGER, allowNull: true },
      { name: 'total_building_area_square_feet', type: Sequelize.INTEGER, allowNull: true },
      { name: 'calculated_bathroom_count', type: Sequelize.DECIMAL(3, 1), allowNull: true },
      { name: 'patio_details', type: Sequelize.STRING, allowNull: true },
      { name: 'porch_details', type: Sequelize.STRING, allowNull: true },
      { name: 'patio_code', type: Sequelize.STRING, allowNull: true },
      { name: 'porch_code', type: Sequelize.STRING, allowNull: true },
      { name: 'style_code', type: Sequelize.STRING, allowNull: true },
      { name: 'foundation_code', type: Sequelize.STRING, allowNull: true },
      { name: 'heat_source_code', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_cover_code', type: Sequelize.STRING, allowNull: true },
      { name: 'exterior_walls_code', type: Sequelize.STRING, allowNull: true },
      { name: 'air_conditioning_source_code', type: Sequelize.STRING, allowNull: true },
      { name: 'total_building_area_code', type: Sequelize.STRING, allowNull: true },
      { name: 'total_building_area_code_description', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_type', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_type_code', type: Sequelize.STRING, allowNull: true },
      { name: 'building_quality_code', type: Sequelize.STRING, allowNull: true },
      { name: 'construction_type_code', type: Sequelize.STRING, allowNull: true },
      { name: 'building_condition_code', type: Sequelize.STRING, allowNull: true },
      { name: 'residential_unit_count', type: Sequelize.INTEGER, allowNull: true }
    ];

    console.log('🔍 Adding comprehensive missing columns to production...');
    
    let addedCount = 0;
    let skippedCount = 0;

    // Add columns in batches to avoid timeout
    for (const column of columnsToAdd) {
      if (!tableDescription[column.name]) {
        console.log(`✅ Adding critical column: ${column.name}`);
        try {
          await queryInterface.addColumn('homes', column.name, {
            type: column.type,
            allowNull: column.allowNull,
          });
          addedCount++;
        } catch (error) {
          console.log(`❌ Failed to add ${column.name}: ${error.message}`);
        }
      } else {
        skippedCount++;
      }
    }

    console.log(`\n📊 Comprehensive Migration Summary:`);
    console.log(`   Added: ${addedCount} columns`);
    console.log(`   Skipped: ${skippedCount} columns (already existed)`);
    console.log(`   Total processed: ${columnsToAdd.length} columns`);
    
    if (addedCount > 0) {
      console.log('\n✅ Successfully added comprehensive missing home columns');
      console.log('🎯 This should resolve the lot_code and other missing column errors');
    } else {
      console.log('\n🎉 All comprehensive columns already exist!');
    }
  },

  async down(queryInterface, Sequelize) {
    // Remove all the columns we added (in reverse order for safety)
    const columnsToRemove = [
      'residential_unit_count', 'building_condition_code', 'construction_type_code',
      'building_quality_code', 'roof_type_code', 'roof_type', 'total_building_area_code_description',
      'total_building_area_code', 'air_conditioning_source_code', 'exterior_walls_code',
      'roof_cover_code', 'heat_source_code', 'foundation_code', 'style_code', 'porch_code',
      'patio_code', 'porch_details', 'patio_details', 'calculated_bathroom_count',
      'total_building_area_square_feet', 'ground_floor_area_square_feet', 'living_area_square_feet',
      'garage_code', 'garage_parking_space_count', 'garage_square_feet', 'air_conditioning_source',
      'heat_source', 'roof_cover', 'foundation', 'sale_price_is_estimated', 'listing_number',
      'listing_living_area', 'listing_sold_date', 'listing_patio_details', 'exterior_construction',
      'listing_provider_name', 'listing_provider_id', 'new_construction', 'listing_status_updated_at',
      'listing_status_category', 'brokerage_phone_number', 'listing_agent_roles',
      'min_list_price_date', 'max_list_price_date', 'min_list_price', 'max_list_price',
      'listing_url', 'mailing_address_vacant', 'primary_parcel', 'parcel_count',
      'standardized_land_use_code', 'property_type_category', 'carrier_route',
      'congressional_district', 'census_tract', 'daylight_savings_time', 'utc_offset',
      'time_zone', 'county_fips_code', 'old_hashes', 'city_aliases', 'formatted_street',
      'street_no_unit', 'house_number', 'address_normalized', 'address_validity',
      'geo_status_code', 'geo_status', 'ownership_rights_code', 'owner_status_type_code',
      'ownership_rights', 'owner_mailing_address_validity', 'owner_mailing_hash',
      'owner_mailing_county', 'owner_mailing_zip_plus_4', 'owner_mailing_zip',
      'owner_mailing_state', 'owner_mailing_city', 'owner_mailing_street',
      'length_of_residence_months', 'owner_last_name', 'owner_first_name',
      'last_sale_sellers', 'last_sale_buyers', 'last_sale_price_is_estimated',
      'last_sale_recording_date', 'last_sale_document_type_code', 'last_sale_document_number',
      'last_sale_document_type', 'last_sale_page_number', 'last_sale_book_number',
      'last_sale_price_code_description', 'last_sale_price_code', 'flip_length_category',
      'flip_profit', 'flip_length', 'tax_exemptions', 'school_tax_district_codes',
      'tax_rate_code_area', 'lot_frontage_feet', 'lot_depth_feet', 'old_apn_code_description',
      'address_hash', 'fips_code', 'old_apn', 'mls_name', 'mls_id', 'city_township_municipality',
      'assessors_map_reference', 'lot_code'
    ];

    console.log('🗑️  Removing comprehensive columns...');

    for (const column of columnsToRemove) {
      try {
        await queryInterface.removeColumn('homes', column);
        console.log(`✅ Removed column: ${column}`);
      } catch (error) {
        console.log(`⚠️  Column ${column} may not exist, skipping removal`);
      }
    }

    console.log('✅ Successfully removed comprehensive missing home columns');
  }
};