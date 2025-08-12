'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // Ensure extension for tsvector if needed
    await queryInterface.sequelize.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm;`);

    // form_index table
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS form_index (
        form_number TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        purpose TEXT NOT NULL,
        used_for JSONB NOT NULL DEFAULT '[]',
        effective_date DATE NULL,
        changes JSONB NULL,
        related_forms JSONB NULL,
        full_content TEXT NULL,
        keywords JSONB NULL,
        document_id TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        superseded_by TEXT NULL,
        search_vector tsvector
      );
    `);

    // Trigger to keep search_vector updated
    await queryInterface.sequelize.query(`
      CREATE OR REPLACE FUNCTION form_index_search_vector_trigger() RETURNS trigger AS $$
      BEGIN
        NEW.search_vector :=
          setweight(to_tsvector('english', coalesce(NEW.title, '')), 'A') ||
          setweight(to_tsvector('english', coalesce(NEW.purpose, '')), 'B') ||
          setweight(to_tsvector('english', coalesce(array_to_string(ARRAY(SELECT jsonb_array_elements_text(COALESCE(NEW.keywords, '[]'::jsonb))), ' '), '')), 'B') ||
          setweight(to_tsvector('english', coalesce(NEW.full_content, '' )), 'C');
        RETURN NEW;
      END
      $$ LANGUAGE plpgsql;
    `);

    await queryInterface.sequelize.query(`
      DROP TRIGGER IF EXISTS form_index_search_vector_update ON form_index;
      CREATE TRIGGER form_index_search_vector_update
      BEFORE INSERT OR UPDATE OF title, purpose, keywords, full_content
      ON form_index
      FOR EACH ROW EXECUTE FUNCTION form_index_search_vector_trigger();
    `);

    // Helpful indexes
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_form_index_used_for ON form_index USING GIN (used_for);
      CREATE INDEX IF NOT EXISTS idx_form_index_keywords ON form_index USING GIN (keywords);
      CREATE INDEX IF NOT EXISTS idx_form_index_effective_date ON form_index (effective_date);
      CREATE INDEX IF NOT EXISTS idx_form_index_search ON form_index USING GIN (search_vector);
    `);

    // compliance_rules table
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS compliance_rules (
        rule_id TEXT PRIMARY KEY,
        regulation TEXT NOT NULL,
        scenario TEXT NOT NULL,
        requirements JSONB NOT NULL,
        deadlines JSONB NULL,
        penalties JSONB NULL,
        source TEXT NOT NULL,
        jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('federal','texas','both')),
        priority INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        effective_from DATE NULL,
        effective_to DATE NULL,
        superseded_by TEXT NULL
      );
    `);

    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_compliance_regulation ON compliance_rules (regulation);
      CREATE INDEX IF NOT EXISTS idx_compliance_scenario ON compliance_rules (scenario);
      CREATE INDEX IF NOT EXISTS idx_compliance_jurisdiction ON compliance_rules (jurisdiction);
      CREATE INDEX IF NOT EXISTS idx_compliance_priority ON compliance_rules (priority);
    `);

    // legal_requirements table
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS legal_requirements (
        requirement_id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        obligation TEXT NOT NULL,
        applicable_scenarios JSONB NOT NULL,
        jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('federal','texas','local')),
        penalties JSONB NULL,
        compliance_steps JSONB NULL,
        source TEXT NOT NULL,
        last_updated DATE NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        effective_from DATE NULL,
        effective_to DATE NULL,
        superseded_by TEXT NULL
      );
    `);

    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_legal_category ON legal_requirements (category);
      CREATE INDEX IF NOT EXISTS idx_legal_jurisdiction ON legal_requirements (jurisdiction);
      CREATE INDEX IF NOT EXISTS idx_legal_scenarios ON legal_requirements USING GIN (applicable_scenarios);
    `);

  // disclosure_rules table
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS disclosure_rules (
        rule_id TEXT PRIMARY KEY,
        property_age_min INTEGER NULL,
        property_age_max INTEGER NULL,
        property_types JSONB NULL,
        property_locations JSONB NULL,
        property_features JSONB NULL,
        required_disclosures JSONB NOT NULL,
        source TEXT NOT NULL,
        jurisdiction TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_disclosure_age ON disclosure_rules (property_age_min, property_age_max);
      CREATE INDEX IF NOT EXISTS idx_disclosure_types ON disclosure_rules USING GIN (property_types);
      CREATE INDEX IF NOT EXISTS idx_disclosure_locations ON disclosure_rules USING GIN (property_locations);
      CREATE INDEX IF NOT EXISTS idx_disclosure_features ON disclosure_rules USING GIN (property_features);
      CREATE INDEX IF NOT EXISTS idx_disclosure_jurisdiction ON disclosure_rules (jurisdiction);
    `);

    // normalized aux tables (best-effort governance)
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS compliance_rule_form (
        rule_id TEXT NOT NULL,
        form_number TEXT NOT NULL,
        PRIMARY KEY(rule_id, form_number)
      );
      CREATE TABLE IF NOT EXISTS compliance_rule_requirements (
        rule_id TEXT NOT NULL,
        requirement TEXT NOT NULL,
        PRIMARY KEY(rule_id, requirement)
      );
      CREATE TABLE IF NOT EXISTS legal_requirement_scenarios (
        requirement_id TEXT NOT NULL,
        scenario TEXT NOT NULL,
        PRIMARY KEY(requirement_id, scenario)
      );
      CREATE TABLE IF NOT EXISTS legal_requirement_penalties (
        requirement_id TEXT NOT NULL,
        penalty TEXT NOT NULL,
        PRIMARY KEY(requirement_id, penalty)
      );
      CREATE TABLE IF NOT EXISTS legal_requirement_steps (
        requirement_id TEXT NOT NULL,
        step TEXT NOT NULL,
        PRIMARY KEY(requirement_id, step)
      );
      CREATE TABLE IF NOT EXISTS disclosure_required_disclosures (
        id BIGSERIAL PRIMARY KEY,
        rule_id TEXT NOT NULL,
        form_number TEXT,
        form_title TEXT,
        deadline TEXT,
        consequences TEXT,
        exemptions JSONB
      );
      CREATE INDEX IF NOT EXISTS idx_crf_form ON compliance_rule_form(form_number);
      CREATE INDEX IF NOT EXISTS idx_crr_rule ON compliance_rule_requirements(rule_id);
      CREATE INDEX IF NOT EXISTS idx_lrs_req ON legal_requirement_scenarios(requirement_id);
      CREATE INDEX IF NOT EXISTS idx_lrp_req ON legal_requirement_penalties(requirement_id);
      CREATE INDEX IF NOT EXISTS idx_lrs_step ON legal_requirement_steps(requirement_id);
      CREATE INDEX IF NOT EXISTS idx_drd_rule ON disclosure_required_disclosures(rule_id);
      DO $$ BEGIN
        CREATE UNIQUE INDEX disclosure_required_disclosures_unique
        ON disclosure_required_disclosures (rule_id, COALESCE(form_number,''), COALESCE(form_title,''), COALESCE(deadline,''));
      EXCEPTION WHEN duplicate_table THEN
        -- ignore if exists
        NULL;
      END $$;
    `);
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.sequelize.query(`
      DROP TRIGGER IF EXISTS form_index_search_vector_update ON form_index;
      DROP FUNCTION IF EXISTS form_index_search_vector_trigger();
    `);
  await queryInterface.dropTable('disclosure_required_disclosures');
  await queryInterface.dropTable('legal_requirement_steps');
  await queryInterface.dropTable('legal_requirement_penalties');
  await queryInterface.dropTable('legal_requirement_scenarios');
  await queryInterface.dropTable('compliance_rule_requirements');
  await queryInterface.dropTable('compliance_rule_form');
  await queryInterface.dropTable('disclosure_rules');
    await queryInterface.dropTable('legal_requirements');
    await queryInterface.dropTable('compliance_rules');
    await queryInterface.dropTable('form_index');
  }
};
