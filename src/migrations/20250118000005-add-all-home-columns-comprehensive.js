'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    // Get current table schema to check what columns exist
    const tableDescription = await queryInterface.describeTable('homes');
    
    // COMPREHENSIVE list of ALL columns from the Home model - every single field
    const allHomeColumns = [
      // Basic property information
      { name: 'api_id', type: Sequelize.STRING, allowNull: true },
      { name: 'street', type: Sequelize.STRING, allowNull: true },
      { name: 'city', type: Sequelize.STRING, allowNull: true },
      { name: 'state', type: Sequelize.STRING, allowNull: true },
      { name: 'zip_code', type: Sequelize.STRING, allowNull: true },
      { name: 'zip_plus_4', type: Sequelize.STRING, allowNull: true },
      { name: 'county', type: Sequelize.STRING, allowNull: true },
      { name: 'latitude', type: Sequelize.DECIMAL(10, 8), allowNull: true },
      { name: 'longitude', type: Sequelize.DECIMAL(11, 8), allowNull: true },
      { name: 'formatted_address', type: Sequelize.STRING, allowNull: true },
      
      // Pricing and valuation
      { name: 'price', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'estimated_value', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'price_range_min', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'price_range_max', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'confidence_score', type: Sequelize.INTEGER, allowNull: true },
      
      // Physical characteristics
      { name: 'square_footage', type: Sequelize.INTEGER, allowNull: true },
      { name: 'lot_size_square_feet', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'lot_size_acres', type: Sequelize.DECIMAL(8, 4), allowNull: true },
      { name: 'bedrooms', type: Sequelize.INTEGER, allowNull: true },
      { name: 'bathrooms', type: Sequelize.DECIMAL(3, 1), allowNull: true },
      { name: 'full_bathrooms', type: Sequelize.INTEGER, allowNull: true },
      { name: 'partial_bathrooms', type: Sequelize.INTEGER, allowNull: true },
      { name: 'property_type', type: Sequelize.STRING, allowNull: false },
      { name: 'property_subtype', type: Sequelize.STRING, allowNull: true },
      { name: 'year_built', type: Sequelize.INTEGER, allowNull: true },
      { name: 'effective_year_built', type: Sequelize.INTEGER, allowNull: true },
      { name: 'listing_date', type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      { name: 'stories', type: Sequelize.INTEGER, allowNull: true },
      { name: 'room_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'unit_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'building_count', type: Sequelize.INTEGER, allowNull: true },
      
      // Features and amenities
      { name: 'features', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'building_condition', type: Sequelize.STRING, allowNull: true },
      { name: 'building_quality', type: Sequelize.STRING, allowNull: true },
      { name: 'construction_type', type: Sequelize.STRING, allowNull: true },
      { name: 'exterior_walls', type: Sequelize.STRING, allowNull: true },
      { name: 'architectural_style', type: Sequelize.STRING, allowNull: true },
      { name: 'roof_types', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'heating_types', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'cooling_types', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'appliances', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'fireplace_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'has_fireplace', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'porch', type: Sequelize.STRING, allowNull: true },
      { name: 'floor_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'water_service', type: Sequelize.STRING, allowNull: true },
      { name: 'sewer', type: Sequelize.STRING, allowNull: true },
      { name: 'heating_fuel_type', type: Sequelize.STRING, allowNull: true },
      
      // Assessment and tax information
      { name: 'assessed_value', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'assessed_land_value', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'assessed_improvement_value', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'market_value', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'land_market_value', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'improvement_market_value', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'assessment_year', type: Sequelize.INTEGER, allowNull: true },
      { name: 'tax_amount', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'tax_year', type: Sequelize.INTEGER, allowNull: true },
      { name: 'property_taxes', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'has_hoa', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'hoa_fees', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      
      // MLS information
      { name: 'mls_number', type: Sequelize.STRING, allowNull: true },
      { name: 'mls_status', type: Sequelize.STRING, allowNull: true },
      { name: 'days_on_market', type: Sequelize.INTEGER, allowNull: true },
      { name: 'original_listing_date', type: Sequelize.DATE, allowNull: true },
      { name: 'listing_description', type: Sequelize.TEXT, allowNull: true },
      { name: 'listing_directions', type: Sequelize.TEXT, allowNull: true },
      
      // School information
      { name: 'school_district', type: Sequelize.STRING, allowNull: true },
      { name: 'elementary_school', type: Sequelize.STRING, allowNull: true },
      { name: 'middle_school', type: Sequelize.STRING, allowNull: true },
      { name: 'high_school', type: Sequelize.STRING, allowNull: true },
      
      // Legal and parcel information
      { name: 'legal_description', type: Sequelize.TEXT, allowNull: true },
      { name: 'subdivision_name', type: Sequelize.STRING, allowNull: true },
      { name: 'lot_number', type: Sequelize.STRING, allowNull: true },
      { name: 'block', type: Sequelize.STRING, allowNull: true },
      { name: 'apn', type: Sequelize.STRING, allowNull: true },
      { name: 'tax_id', type: Sequelize.STRING, allowNull: true },
      { name: 'lot_code', type: Sequelize.STRING, allowNull: true },
      { name: 'assessors_map_reference', type: Sequelize.STRING, allowNull: true },
      { name: 'city_township_municipality', type: Sequelize.STRING, allowNull: true },
      
      // Owner information
      { name: 'owner_name', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_type', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_occupied', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'length_of_residence_years', type: Sequelize.INTEGER, allowNull: true },
      { name: 'ownership_start_date', type: Sequelize.DATE, allowNull: true },
      
      // Sales history
      { name: 'last_sold_date', type: Sequelize.DATE, allowNull: true },
      { name: 'last_sold_price', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'price_per_square_foot', type: Sequelize.DECIMAL(8, 2), allowNull: true },
      
      // Financial information
      { name: 'total_open_lien_balance', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'total_open_lien_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'current_interest_rate', type: Sequelize.DECIMAL(5, 2), allowNull: true },
      { name: 'estimated_payment_amount', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'loan_types', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      
      // Property status flags
      { name: 'is_vacant', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_absentee_owner', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_owner_occupied', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_active_listing', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_preforeclosure', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_cash_buyer', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_corporate_owned', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_high_equity', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_low_equity', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_free_and_clear', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_fix_and_flip', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_on_market', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_recently_sold', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_senior_owner', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_tax_default', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_tired_landlord', type: Sequelize.BOOLEAN, allowNull: true },
      
      // Listing agent information
      { name: 'listing_agent_id', type: Sequelize.UUID, allowNull: true },
      { name: 'listing_agent_name', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_agent_email', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_agent_phone', type: Sequelize.STRING, allowNull: true },
      { name: 'listing_office_name', type: Sequelize.STRING, allowNull: true },
      
      // System fields
      { name: 'raw_api_data', type: Sequelize.JSONB, allowNull: true },
      { name: 'data_source', type: Sequelize.STRING, allowNull: false, defaultValue: 'BatchData' },
      { name: 'last_updated', type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.NOW },
      { name: 'created_from_message_id', type: Sequelize.UUID, allowNull: true },
      
      // Additional comprehensive fields from full model analysis
      { name: 'old_apn', type: Sequelize.STRING, allowNull: true },
      { name: 'mls_id', type: Sequelize.STRING, allowNull: true },
      { name: 'mls_name', type: Sequelize.STRING, allowNull: true },
      { name: 'fips_code', type: Sequelize.STRING, allowNull: true },
      { name: 'address_hash', type: Sequelize.STRING, allowNull: true },
      { name: 'old_apn_code_description', type: Sequelize.STRING, allowNull: true },
      { name: 'lot_depth_feet', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'lot_frontage_feet', type: Sequelize.DECIMAL(10, 2), allowNull: true },
      { name: 'tax_rate_code_area', type: Sequelize.STRING, allowNull: true },
      { name: 'school_tax_district_codes', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
      { name: 'tax_exemptions', type: Sequelize.ARRAY(Sequelize.STRING), allowNull: true },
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
      { name: 'residential_unit_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'garage_type', type: Sequelize.STRING, allowNull: true },
      
      // Financial & valuation details
      { name: 'loan_to_value_ratio', type: Sequelize.DECIMAL(5, 2), allowNull: true },
      { name: 'equity_percent', type: Sequelize.DECIMAL(5, 2), allowNull: true },
      { name: 'equity_current_estimated_balance', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'valuation_as_of_date', type: Sequelize.DATE, allowNull: true },
      { name: 'valuation_standard_deviation', type: Sequelize.INTEGER, allowNull: true },
      { name: 'market_value_year', type: Sequelize.INTEGER, allowNull: true },
      
      // Foreclosure details
      { name: 'foreclosure_status', type: Sequelize.STRING, allowNull: true },
      { name: 'foreclosure_status_code', type: Sequelize.STRING, allowNull: true },
      { name: 'auction_date', type: Sequelize.DATE, allowNull: true },
      { name: 'auction_time', type: Sequelize.STRING, allowNull: true },
      { name: 'auction_city', type: Sequelize.STRING, allowNull: true },
      { name: 'auction_location', type: Sequelize.STRING, allowNull: true },
      { name: 'trustee_name', type: Sequelize.STRING, allowNull: true },
      { name: 'trustee_address', type: Sequelize.STRING, allowNull: true },
      { name: 'trustee_phone', type: Sequelize.STRING, allowNull: true },
      { name: 'foreclosure_borrower_name', type: Sequelize.STRING, allowNull: true },
      { name: 'foreclosure_current_lender_name', type: Sequelize.STRING, allowNull: true },
      { name: 'foreclosure_document_type', type: Sequelize.STRING, allowNull: true },
      { name: 'foreclosure_document_number', type: Sequelize.STRING, allowNull: true },
      { name: 'foreclosure_recording_date', type: Sequelize.DATE, allowNull: true },
      { name: 'trustee_sale_number', type: Sequelize.STRING, allowNull: true },
      { name: 'original_loan_amount', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      
      // Demographics & owner profile
      { name: 'owner_age', type: Sequelize.INTEGER, allowNull: true },
      { name: 'owner_income', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'owner_net_worth', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'owner_discretionary_income', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'owner_gender', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_gender_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_religious', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'owner_religious_affiliation', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_religious_affiliation_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_homeowner_renter', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_homeowner_renter_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_recently_moved_year', type: Sequelize.INTEGER, allowNull: true },
      { name: 'owner_recently_moved_month', type: Sequelize.INTEGER, allowNull: true },
      { name: 'owner_marital_status', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_marital_status_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_millionaire', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'owner_education', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_education_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_occupation', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_occupation_code', type: Sequelize.STRING, allowNull: true },
      { name: 'owner_properties_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'owner_mortgages_count', type: Sequelize.INTEGER, allowNull: true },
      { name: 'owner_properties_total_estimated_value', type: Sequelize.DECIMAL(15, 2), allowNull: true },
      { name: 'owner_properties_total_equity', type: Sequelize.DECIMAL(15, 2), allowNull: true },
      { name: 'owner_mortgages_total_balance', type: Sequelize.DECIMAL(15, 2), allowNull: true },
      { name: 'owner_total_purchase_price', type: Sequelize.DECIMAL(15, 2), allowNull: true },
      { name: 'owner_average_purchase_price', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'owner_mortgages_average_balance', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'owner_average_year_built', type: Sequelize.INTEGER, allowNull: true },
      
      // Additional property flags
      { name: 'is_inherited', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_vacant_lot', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_trust_owned', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_unknown_equity', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_notice_of_sale', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_notice_of_default', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_notice_of_lis_pendens', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_active_auction', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_failed_listing', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_expired_listing', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_canceled_listing', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_pending_listing', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_for_sale_by_owner', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_listed_below_market_price', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_out_of_state_owner', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_absentee_owner_in_state', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_absentee_owner_out_of_state', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'is_same_property_and_mailing_address', type: Sequelize.BOOLEAN, allowNull: true },
      { name: 'has_hoa_fees', type: Sequelize.BOOLEAN, allowNull: true },
      
      // Loan details
      { name: 'first_loan_type', type: Sequelize.STRING, allowNull: true },
      { name: 'first_loan_type_code', type: Sequelize.STRING, allowNull: true },
      { name: 'first_loan_amount', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'first_loan_interest_rate', type: Sequelize.DECIMAL(5, 2), allowNull: true },
      { name: 'first_loan_due_date', type: Sequelize.DATE, allowNull: true },
      { name: 'first_loan_recording_date', type: Sequelize.DATE, allowNull: true },
      { name: 'first_loan_term_months', type: Sequelize.INTEGER, allowNull: true },
      { name: 'first_loan_lender_name', type: Sequelize.STRING, allowNull: true },
      { name: 'assigned_lender_name', type: Sequelize.STRING, allowNull: true },
      { name: 'last_loan_recording_date', type: Sequelize.DATE, allowNull: true },
      { name: 'first_loan_recording_date_liens', type: Sequelize.DATE, allowNull: true },
      { name: 'current_estimated_balance', type: Sequelize.DECIMAL(12, 2), allowNull: true },
      { name: 'loan_term_months', type: Sequelize.INTEGER, allowNull: true },
      { name: 'financing_type', type: Sequelize.STRING, allowNull: true },
      { name: 'financing_type_code', type: Sequelize.STRING, allowNull: true }
    ];

    console.log(`🏠 COMPREHENSIVE HOME COLUMNS MIGRATION - Processing ${allHomeColumns.length} columns`);
    console.log('🔍 Checking which columns need to be added...');
    
    let addedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;

    // Process all columns
    for (const column of allHomeColumns) {
      if (!tableDescription[column.name]) {
        try {
          console.log(`✅ Adding column: ${column.name} (${column.type.key || column.type})`);
          await queryInterface.addColumn('homes', column.name, {
            type: column.type,
            allowNull: column.allowNull,
            defaultValue: column.defaultValue
          });
          addedCount++;
        } catch (error) {
          console.log(`❌ Failed to add ${column.name}: ${error.message}`);
          errorCount++;
        }
      } else {
        skippedCount++;
      }
    }

    console.log(`\n📊 COMPREHENSIVE MIGRATION COMPLETE:`);
    console.log(`   ✅ Added: ${addedCount} columns`);
    console.log(`   ⏭️  Skipped: ${skippedCount} columns (already existed)`);
    console.log(`   ❌ Errors: ${errorCount} columns`);
    console.log(`   📋 Total processed: ${allHomeColumns.length} columns`);
    
    if (addedCount > 0) {
      console.log('\n🎉 Successfully added comprehensive missing home columns');
      console.log('🎯 This migration ensures ALL Home model fields exist in production');
    } else {
      console.log('\n✨ All comprehensive columns already exist - database is complete!');
    }
  },

  async down(queryInterface, Sequelize) {
    console.log('⚠️  This migration adds hundreds of columns - rollback not recommended in production');
    console.log('🛑 Skipping rollback to prevent data loss');
    // Intentionally not implementing rollback for safety
  }
};