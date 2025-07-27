import { Database } from 'sqlite';
import * as sqlite3 from 'sqlite3';

export class DatabaseSchema {
  private db: Database<sqlite3.Database, sqlite3.Statement>;

  constructor(db: Database<sqlite3.Database, sqlite3.Statement>) {
    this.db = db;
  }

  public async createTables(): Promise<void> {
    await this.createFormIndexTable();
    await this.createComplianceRulesTable();
    await this.createLegalRequirementsTable();
    await this.createDisclosureRulesTable();
    await this.createIndexes();
  }

  private async createFormIndexTable(): Promise<void> {
    const sql = `
      CREATE TABLE IF NOT EXISTS form_index (
        form_number TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        purpose TEXT NOT NULL,
        used_for TEXT NOT NULL, -- JSON array
        effective_date TEXT,
        changes TEXT,           -- JSON array
        related_forms TEXT,     -- JSON array
        full_content TEXT,
        keywords TEXT,          -- JSON array
        document_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;
    await this.db.exec(sql);
  }

  private async createComplianceRulesTable(): Promise<void> {
    const sql = `
      CREATE TABLE IF NOT EXISTS compliance_rules (
        rule_id TEXT PRIMARY KEY,
        regulation TEXT NOT NULL,
        scenario TEXT NOT NULL,
        requirements TEXT NOT NULL,  -- JSON array
        deadlines TEXT,              -- JSON array
        penalties TEXT,              -- JSON array
        source TEXT NOT NULL,
        jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('federal', 'texas', 'both')),
        priority INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;
    await this.db.exec(sql);
  }

  private async createLegalRequirementsTable(): Promise<void> {
    const sql = `
      CREATE TABLE IF NOT EXISTS legal_requirements (
        requirement_id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        obligation TEXT NOT NULL,
        applicable_scenarios TEXT NOT NULL, -- JSON array
        jurisdiction TEXT NOT NULL CHECK (jurisdiction IN ('federal', 'texas', 'local')),
        penalties TEXT,                     -- JSON array
        compliance_steps TEXT,              -- JSON array
        source TEXT NOT NULL,
        last_updated TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;
    await this.db.exec(sql);
  }

  private async createDisclosureRulesTable(): Promise<void> {
    const sql = `
      CREATE TABLE IF NOT EXISTS disclosure_rules (
        rule_id TEXT PRIMARY KEY,
        property_age_min INTEGER,
        property_age_max INTEGER,
        property_types TEXT,            -- JSON array
        property_locations TEXT,        -- JSON array
        property_features TEXT,         -- JSON array
        required_disclosures TEXT NOT NULL, -- JSON array
        source TEXT NOT NULL,
        jurisdiction TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `;
    await this.db.exec(sql);
  }

  private async createIndexes(): Promise<void> {
    const indexes = [
      // Form index indexes
      'CREATE INDEX IF NOT EXISTS idx_form_keywords ON form_index(keywords)',
      'CREATE INDEX IF NOT EXISTS idx_form_purpose ON form_index(purpose)',
      'CREATE INDEX IF NOT EXISTS idx_form_used_for ON form_index(used_for)',
      'CREATE INDEX IF NOT EXISTS idx_form_effective_date ON form_index(effective_date)',
      
      // Compliance rules indexes
      'CREATE INDEX IF NOT EXISTS idx_compliance_regulation ON compliance_rules(regulation)',
      'CREATE INDEX IF NOT EXISTS idx_compliance_scenario ON compliance_rules(scenario)',
      'CREATE INDEX IF NOT EXISTS idx_compliance_jurisdiction ON compliance_rules(jurisdiction)',
      'CREATE INDEX IF NOT EXISTS idx_compliance_priority ON compliance_rules(priority)',
      
      // Legal requirements indexes
      'CREATE INDEX IF NOT EXISTS idx_legal_category ON legal_requirements(category)',
      'CREATE INDEX IF NOT EXISTS idx_legal_jurisdiction ON legal_requirements(jurisdiction)',
      'CREATE INDEX IF NOT EXISTS idx_legal_scenarios ON legal_requirements(applicable_scenarios)',
      
      // Disclosure rules indexes
      'CREATE INDEX IF NOT EXISTS idx_disclosure_age ON disclosure_rules(property_age_min, property_age_max)',
      'CREATE INDEX IF NOT EXISTS idx_disclosure_types ON disclosure_rules(property_types)',
      'CREATE INDEX IF NOT EXISTS idx_disclosure_locations ON disclosure_rules(property_locations)',
      'CREATE INDEX IF NOT EXISTS idx_disclosure_features ON disclosure_rules(property_features)',
      'CREATE INDEX IF NOT EXISTS idx_disclosure_jurisdiction ON disclosure_rules(jurisdiction)'
    ];

    for (const indexSql of indexes) {
      await this.db.exec(indexSql);
    }
  }

  public async dropTables(): Promise<void> {
    const tables = ['form_index', 'compliance_rules', 'legal_requirements', 'disclosure_rules'];
    
    for (const table of tables) {
      await this.db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
  }

  public async recreateTables(): Promise<void> {
    await this.dropTables();
    await this.createTables();
  }
}