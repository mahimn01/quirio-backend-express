'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    // 1. IDENTIFIERS & CODES
    await queryInterface.addColumn('homes', 'old_apn', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'fips_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'address_hash', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'old_apn_code_description', {
      type: Sequelize.STRING,
      allowNull: true
    });

    // 2. LOT DETAILED MEASUREMENTS
    await queryInterface.addColumn('homes', 'lot_depth_feet', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'lot_frontage_feet', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });

    // 3. TAX SYSTEM DETAILS
    await queryInterface.addColumn('homes', 'tax_rate_code_area', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'school_tax_district_codes', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'tax_exemptions', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    // 4. SALE TRANSACTION DETAILS (non-array fields)
    await queryInterface.addColumn('homes', 'flip_length', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'flip_profit', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'flip_length_category', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_price_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_price_code_description', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_book_number', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_page_number', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_document_type', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_document_number', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_document_type_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_recording_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_price_is_estimated', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_buyers', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_sale_sellers', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });

    // 5. OWNER DETAILED INFORMATION
    await queryInterface.addColumn('homes', 'owner_first_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_last_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'length_of_residence_months', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_street', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_city', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_state', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_zip', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_zip_plus_4', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_county', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_hash', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mailing_address_validity', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'ownership_rights', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_status_type_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'ownership_rights_code', {
      type: Sequelize.STRING,
      allowNull: true
    });

    // 6. ADDRESS GEOCODING DETAILS
    await queryInterface.addColumn('homes', 'geo_status', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'geo_status_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'address_validity', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'address_normalized', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'house_number', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'street_no_unit', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'formatted_street', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'city_aliases', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'old_hashes', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'county_fips_code', {
      type: Sequelize.STRING,
      allowNull: true
    });

    // 7. GENERAL PROPERTY METADATA
    await queryInterface.addColumn('homes', 'time_zone', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'utc_offset', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'daylight_savings_time', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'census_tract', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'congressional_district', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'carrier_route', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'property_type_category', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'standardized_land_use_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'parcel_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'primary_parcel', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'mailing_address_vacant', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });

    // 8. LISTING & MLS DETAILS
    await queryInterface.addColumn('homes', 'listing_url', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'max_list_price', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'min_list_price', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'max_list_price_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'min_list_price_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_agent_roles', {
      type: Sequelize.ARRAY(Sequelize.STRING),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'brokerage_phone_number', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_status_category', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_status_updated_at', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'new_construction', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_provider_id', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_provider_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'exterior_construction', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_patio_details', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_sold_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'listing_living_area', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    // 9. BUILDING CONSTRUCTION DETAILS
    await queryInterface.addColumn('homes', 'foundation', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'roof_cover', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'heat_source', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'air_conditioning_source', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'garage_square_feet', {
      type: Sequelize.DECIMAL(10, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'garage_parking_space_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'garage_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'living_area_square_feet', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'ground_floor_area_square_feet', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'total_building_area_square_feet', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'calculated_bathroom_count', {
      type: Sequelize.DECIMAL(3, 1),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'patio_details', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'porch_details', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'patio_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'porch_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'style_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'foundation_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'heat_source_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'roof_cover_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'exterior_walls_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'air_conditioning_source_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'total_building_area_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'total_building_area_code_description', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'roof_type', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'roof_type_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'building_quality_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'construction_type_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'building_condition_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'residential_unit_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    // 10. FINANCIAL & VALUATION DETAILS
    await queryInterface.addColumn('homes', 'loan_to_value_ratio', {
      type: Sequelize.DECIMAL(5, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'equity_percent', {
      type: Sequelize.DECIMAL(5, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'equity_current_estimated_balance', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'valuation_as_of_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'valuation_standard_deviation', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'market_value_year', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    // 11. FORECLOSURE DETAILS
    await queryInterface.addColumn('homes', 'foreclosure_status', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'foreclosure_status_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'auction_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'auction_time', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'auction_city', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'auction_location', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'trustee_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'trustee_address', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'trustee_phone', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'foreclosure_borrower_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'foreclosure_current_lender_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'foreclosure_document_type', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'foreclosure_document_number', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'foreclosure_recording_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'trustee_sale_number', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'original_loan_amount', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });

    // 12. DEMOGRAPHICS & OWNER PROFILE
    await queryInterface.addColumn('homes', 'owner_income', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_net_worth', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_discretionary_income', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_gender', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_gender_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_religious', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_religious_affiliation', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_religious_affiliation_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_homeowner_renter', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_homeowner_renter_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_recently_moved_year', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_recently_moved_month', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    // 13. PROPERTY OWNER INVESTMENT PROFILE
    await queryInterface.addColumn('homes', 'owner_properties_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mortgages_count', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_properties_total_estimated_value', {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_properties_total_equity', {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mortgages_total_balance', {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_total_purchase_price', {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_average_purchase_price', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_mortgages_average_balance', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'owner_average_year_built', {
      type: Sequelize.INTEGER,
      allowNull: true
    });

    // 14. MISSING QUICKLIST FLAGS
    await queryInterface.addColumn('homes', 'is_inherited', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_vacant_lot', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_trust_owned', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_unknown_equity', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_notice_of_sale', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_notice_of_default', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_notice_of_lis_pendens', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_active_auction', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_failed_listing', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_expired_listing', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_canceled_listing', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_pending_listing', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_for_sale_by_owner', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_listed_below_market_price', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_out_of_state_owner', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_absentee_owner_in_state', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_absentee_owner_out_of_state', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'is_same_property_and_mailing_address', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'has_hoa_fees', {
      type: Sequelize.BOOLEAN,
      allowNull: true
    });

    // 15. OPEN LIEN DETAILS
    await queryInterface.addColumn('homes', 'first_loan_type', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_type_code', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_amount', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_interest_rate', {
      type: Sequelize.DECIMAL(5, 2),
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_due_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_recording_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_term_months', {
      type: Sequelize.INTEGER,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_lender_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'assigned_lender_name', {
      type: Sequelize.STRING,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'last_loan_recording_date', {
      type: Sequelize.DATE,
      allowNull: true
    });
    
    await queryInterface.addColumn('homes', 'first_loan_recording_date_liens', {
      type: Sequelize.DATE,
      allowNull: true
    });

    // Add indexes for commonly queried fields
    await queryInterface.addIndex('homes', ['listing_url']);
    await queryInterface.addIndex('homes', ['fips_code']);
    await queryInterface.addIndex('homes', ['census_tract']);
    await queryInterface.addIndex('homes', ['congressional_district']);
    await queryInterface.addIndex('homes', ['foreclosure_status']);
    await queryInterface.addIndex('homes', ['owner_properties_count']);
    await queryInterface.addIndex('homes', ['equity_percent']);
    await queryInterface.addIndex('homes', ['loan_to_value_ratio']);
    await queryInterface.addIndex('homes', ['is_inherited']);
    await queryInterface.addIndex('homes', ['is_notice_of_sale']);
    await queryInterface.addIndex('homes', ['is_active_auction']);
  },

  down: async (queryInterface, Sequelize) => {
    // Remove all added columns in reverse order
    const columnsToRemove = [
      // Open Lien Details
      'first_loan_recording_date_liens', 'last_loan_recording_date', 'assigned_lender_name',
      'first_loan_lender_name', 'first_loan_term_months', 'first_loan_recording_date',
      'first_loan_due_date', 'first_loan_interest_rate', 'first_loan_amount',
      'first_loan_type_code', 'first_loan_type',
      
      // Missing QuickList flags
      'has_hoa_fees', 'is_same_property_and_mailing_address', 'is_absentee_owner_out_of_state',
      'is_absentee_owner_in_state', 'is_out_of_state_owner', 'is_listed_below_market_price',
      'is_for_sale_by_owner', 'is_pending_listing', 'is_canceled_listing', 'is_expired_listing',
      'is_failed_listing', 'is_active_auction', 'is_notice_of_lis_pendens', 'is_notice_of_default',
      'is_notice_of_sale', 'is_unknown_equity', 'is_trust_owned', 'is_vacant_lot', 'is_inherited',
      
      // Property Owner Investment Profile
      'owner_average_year_built', 'owner_mortgages_average_balance', 'owner_average_purchase_price',
      'owner_total_purchase_price', 'owner_mortgages_total_balance', 'owner_properties_total_equity',
      'owner_properties_total_estimated_value', 'owner_mortgages_count', 'owner_properties_count',
      
      // Demographics & Owner Profile
      'owner_recently_moved_month', 'owner_recently_moved_year', 'owner_homeowner_renter_code',
      'owner_homeowner_renter', 'owner_religious_affiliation_code', 'owner_religious_affiliation',
      'owner_religious', 'owner_gender_code', 'owner_gender', 'owner_discretionary_income',
      'owner_net_worth', 'owner_income',
      
      // Foreclosure Details
      'original_loan_amount', 'trustee_sale_number', 'foreclosure_recording_date',
      'foreclosure_document_number', 'foreclosure_document_type', 'foreclosure_current_lender_name',
      'foreclosure_borrower_name', 'trustee_phone', 'trustee_address', 'trustee_name',
      'auction_location', 'auction_city', 'auction_time', 'auction_date', 'foreclosure_status_code',
      'foreclosure_status',
      
      // Financial & Valuation Details
      'market_value_year', 'valuation_standard_deviation', 'valuation_as_of_date',
      'equity_current_estimated_balance', 'equity_percent', 'loan_to_value_ratio',
      
      // Building Construction Details
      'residential_unit_count', 'building_condition_code', 'construction_type_code',
      'building_quality_code', 'roof_type_code', 'roof_type', 'total_building_area_code_description',
      'total_building_area_code', 'air_conditioning_source_code', 'exterior_walls_code',
      'roof_cover_code', 'heat_source_code', 'foundation_code', 'style_code', 'porch_code',
      'patio_code', 'porch_details', 'patio_details', 'calculated_bathroom_count',
      'total_building_area_square_feet', 'ground_floor_area_square_feet', 'living_area_square_feet',
      'garage_code', 'garage_parking_space_count', 'garage_square_feet', 'air_conditioning_source',
      'heat_source', 'roof_cover', 'foundation',
      
      // Listing & MLS Details
      'listing_living_area', 'listing_sold_date', 'listing_patio_details', 'exterior_construction',
      'listing_provider_name', 'listing_provider_id', 'new_construction', 'listing_status_updated_at',
      'listing_status_category', 'brokerage_phone_number', 'listing_agent_roles',
      'min_list_price_date', 'max_list_price_date', 'min_list_price', 'max_list_price', 'listing_url',
      
      // General Property Metadata
      'mailing_address_vacant', 'primary_parcel', 'parcel_count', 'standardized_land_use_code',
      'property_type_category', 'carrier_route', 'congressional_district', 'census_tract',
      'daylight_savings_time', 'utc_offset', 'time_zone',
      
      // Address Geocoding Details
      'county_fips_code', 'old_hashes', 'city_aliases', 'formatted_street', 'street_no_unit',
      'house_number', 'address_normalized', 'address_validity', 'geo_status_code', 'geo_status',
      
      // Owner Detailed Information
      'ownership_rights_code', 'owner_status_type_code', 'ownership_rights',
      'owner_mailing_address_validity', 'owner_mailing_hash', 'owner_mailing_county',
      'owner_mailing_zip_plus_4', 'owner_mailing_zip', 'owner_mailing_state', 'owner_mailing_city',
      'owner_mailing_street', 'length_of_residence_months', 'owner_last_name', 'owner_first_name',
      
      // Sale Transaction Details
      'last_sale_sellers', 'last_sale_buyers', 'last_sale_price_is_estimated',
      'last_sale_recording_date', 'last_sale_document_type_code', 'last_sale_document_number',
      'last_sale_document_type', 'last_sale_page_number', 'last_sale_book_number',
      'last_sale_price_code_description', 'last_sale_price_code', 'flip_length_category',
      'flip_profit', 'flip_length',
      
      // Tax System Details
      'tax_exemptions', 'school_tax_district_codes', 'tax_rate_code_area',
      
      // Lot Detailed Measurements
      'lot_frontage_feet', 'lot_depth_feet',
      
      // Identifiers & Codes
      'old_apn_code_description', 'address_hash', 'fips_code', 'old_apn'
    ];

    // Remove indexes first
    try {
      await queryInterface.removeIndex('homes', ['listing_url']);
      await queryInterface.removeIndex('homes', ['fips_code']);
      await queryInterface.removeIndex('homes', ['census_tract']);
      await queryInterface.removeIndex('homes', ['congressional_district']);
      await queryInterface.removeIndex('homes', ['foreclosure_status']);
      await queryInterface.removeIndex('homes', ['owner_properties_count']);
      await queryInterface.removeIndex('homes', ['equity_percent']);
      await queryInterface.removeIndex('homes', ['loan_to_value_ratio']);
      await queryInterface.removeIndex('homes', ['is_inherited']);
      await queryInterface.removeIndex('homes', ['is_notice_of_sale']);
      await queryInterface.removeIndex('homes', ['is_active_auction']);
    } catch (error) {
      console.log('Some indexes may not exist:', error.message);
    }

    // Remove columns
    for (const column of columnsToRemove) {
      try {
        await queryInterface.removeColumn('homes', column);
      } catch (error) {
        console.log(`Could not remove column ${column}:`, error.message);
      }
    }
  }
};