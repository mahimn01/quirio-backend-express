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
  await this.createFormIndexFts();
  await this.createNormalizedAuxTables();
  await this.ensureOptionalColumns();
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  -- optional versioning
  superseded_by TEXT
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  -- optional versioning
  effective_from TEXT,
  effective_to TEXT,
  superseded_by TEXT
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
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  -- optional versioning
  effective_from TEXT,
  effective_to TEXT,
  superseded_by TEXT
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

  /**
   * Create FTS5 virtual table for fast full-text search over forms and keep it in sync via triggers
   */
  private async createFormIndexFts(): Promise<void> {
    // Ensure FTS virtual table exists WITH expected columns. If an older
    // schema is found (e.g., missing 'keywords'), drop and recreate safely.
    const requiredColumns = ['form_number', 'title', 'purpose', 'used_for', 'keywords', 'full_content'];
    let mustRecreate = false;
    let existingSql: string | null = null;
    try {
      const existing = await this.db.all(
        "SELECT name, sql FROM sqlite_master WHERE type='table' AND name='form_index_fts'"
      );
      if (existing && existing.length > 0) {
        existingSql = existing[0].sql || null;
        const cols: any[] = await this.db.all(`PRAGMA table_info(form_index_fts);`);
        const names = cols.map((c: any) => c.name);
        const missing = requiredColumns.filter((c) => !names.includes(c));
        if (missing.length > 0) {
          mustRecreate = true;
        }
        // Only enforce tokenizer/prefix if explicitly enabled to avoid clobbering a working minimal FTS setup
        if (process.env.REAL_ESTATE_FTS_ENFORCE_OPTIONS === '1') {
          if (existingSql && (!/tokenize=/i.test(existingSql) || !/prefix=/i.test(existingSql))) {
            mustRecreate = true;
          }
        }
      }
    } catch {
      // If PRAGMA fails on a corrupt/invalid table, force recreation
      mustRecreate = true;
    }

    if (mustRecreate) {
      try {
        // Drop triggers first to avoid referencing a dropped table
        await this.db.exec(`DROP TRIGGER IF EXISTS form_index_ai;`);
        await this.db.exec(`DROP TRIGGER IF EXISTS form_index_ad;`);
        await this.db.exec(`DROP TRIGGER IF EXISTS form_index_au;`);
        // Drop and recreate the virtual table with the correct columns
        await this.db.exec(`DROP TABLE IF EXISTS form_index_fts;`);
      } catch {}
    }

    // Enable FTS5 virtual table (idempotent)
    // Use unicode61 tokenizer with diacritics removal and allow domain token chars
    // Add prefix index for fast prefix searches (2-4 chars)
    const createFts = `
      CREATE VIRTUAL TABLE IF NOT EXISTS form_index_fts USING fts5(
        form_number UNINDEXED,
        title,
        purpose,
        used_for,
        keywords,
        full_content,
        content='form_index',
        content_rowid='rowid',
        tokenize = 'unicode61 remove_diacritics 2 tokenchars ''._-''',
        prefix = '2 3 4'
      );
    `;
    await this.db.exec(createFts);

    // Seed FTS table if empty
    const seedFts = `
      INSERT INTO form_index_fts(rowid, form_number, title, purpose, used_for, keywords, full_content)
      SELECT rowid, form_number, title, purpose, COALESCE(used_for, '[]'), COALESCE(keywords, '[]'), COALESCE(full_content, '') FROM form_index
      WHERE NOT EXISTS (SELECT 1 FROM form_index_fts LIMIT 1);
    `;
    await this.db.exec(seedFts);

    // Triggers to keep FTS in sync (always (re)create to ensure they match columns)
    const triggers = [
      `CREATE TRIGGER IF NOT EXISTS form_index_ai AFTER INSERT ON form_index BEGIN
         INSERT INTO form_index_fts(rowid, form_number, title, purpose, used_for, keywords, full_content)
         VALUES (new.rowid, new.form_number, new.title, new.purpose, COALESCE(new.used_for, '[]'), COALESCE(new.keywords, '[]'), COALESCE(new.full_content, ''));
       END;`,
      `CREATE TRIGGER IF NOT EXISTS form_index_ad AFTER DELETE ON form_index BEGIN
         INSERT INTO form_index_fts(form_index_fts, rowid, form_number, title, purpose, used_for, keywords, full_content)
         VALUES('delete', old.rowid, old.form_number, old.title, old.purpose, COALESCE(old.used_for, '[]'), COALESCE(old.keywords, '[]'), COALESCE(old.full_content, ''));
       END;`,
      `CREATE TRIGGER IF NOT EXISTS form_index_au AFTER UPDATE ON form_index BEGIN
         INSERT INTO form_index_fts(form_index_fts, rowid, form_number, title, purpose, used_for, keywords, full_content)
         VALUES('delete', old.rowid, old.form_number, old.title, old.purpose, COALESCE(old.used_for, '[]'), COALESCE(old.keywords, '[]'), COALESCE(old.full_content, ''));
         INSERT INTO form_index_fts(rowid, form_number, title, purpose, used_for, keywords, full_content)
         VALUES (new.rowid, new.form_number, new.title, new.purpose, COALESCE(new.used_for, '[]'), COALESCE(new.keywords, '[]'), COALESCE(new.full_content, ''));
       END;`
    ];
    try {
      // Drop first, then recreate, to force alignment
      await this.db.exec(`DROP TRIGGER IF EXISTS form_index_ai;`);
      await this.db.exec(`DROP TRIGGER IF EXISTS form_index_ad;`);
      await this.db.exec(`DROP TRIGGER IF EXISTS form_index_au;`);
    } catch {}
    for (const trg of triggers) {
      await this.db.exec(trg);
    }
  }

  /**
   * Create normalized auxiliary tables to improve precision without breaking existing JSON schema
   */
  private async createNormalizedAuxTables(): Promise<void> {
    const statements = [
      // Link compliance rules to referenced forms
      `CREATE TABLE IF NOT EXISTS compliance_rule_form (
        rule_id TEXT NOT NULL,
        form_number TEXT NOT NULL,
        PRIMARY KEY(rule_id, form_number)
      );`,
      // Compliance rule requirements
      `CREATE TABLE IF NOT EXISTS compliance_rule_requirements (
        rule_id TEXT NOT NULL,
        requirement TEXT NOT NULL
      );`,
      // Legal requirement breakdown tables
      `CREATE TABLE IF NOT EXISTS legal_requirement_scenarios (
        requirement_id TEXT NOT NULL,
        scenario TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS legal_requirement_penalties (
        requirement_id TEXT NOT NULL,
        penalty TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS legal_requirement_steps (
        requirement_id TEXT NOT NULL,
        step TEXT NOT NULL
      );`,
      // Disclosure rule required disclosures (flattened)
      `CREATE TABLE IF NOT EXISTS disclosure_required_disclosures (
        rule_id TEXT NOT NULL,
        form_number TEXT,
        form_title TEXT,
        deadline TEXT,
        consequences TEXT,
        exemptions TEXT -- JSON array
      );`,
      // Controlled vocabulary tables (optional governance)
      `CREATE TABLE IF NOT EXISTS vocab_property_type (type TEXT PRIMARY KEY);`,
      `CREATE TABLE IF NOT EXISTS vocab_property_feature (feature TEXT PRIMARY KEY);`,
      `CREATE TABLE IF NOT EXISTS vocab_category (category TEXT PRIMARY KEY);`,
      `CREATE TABLE IF NOT EXISTS vocab_scenario (scenario TEXT PRIMARY KEY);`
    ];
    for (const sql of statements) {
      await this.db.exec(sql);
    }
    // Helpful indexes
    const idx = [
      `CREATE INDEX IF NOT EXISTS idx_crf_form ON compliance_rule_form(form_number);`,
      `CREATE INDEX IF NOT EXISTS idx_crr_rule ON compliance_rule_requirements(rule_id);`,
      `CREATE INDEX IF NOT EXISTS idx_lrs_req ON legal_requirement_scenarios(requirement_id);`,
      `CREATE INDEX IF NOT EXISTS idx_lrp_req ON legal_requirement_penalties(requirement_id);`,
      `CREATE INDEX IF NOT EXISTS idx_lrs_step ON legal_requirement_steps(requirement_id);`,
      `CREATE INDEX IF NOT EXISTS idx_drd_rule ON disclosure_required_disclosures(rule_id);`
    ];
    for (const sql of idx) {
      await this.db.exec(sql);
    }
  }

  /**
   * Add optional columns safely if they don't exist (idempotent)
   */
  private async ensureOptionalColumns(): Promise<void> {
    const addColumnIfMissing = async (table: string, column: string, ddl: string) => {
      const rows = await this.db.all(`PRAGMA table_info(${table});`);
      const exists = rows.some((r: any) => r.name === column);
      if (!exists) {
        await this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
      }
    };

    await addColumnIfMissing('form_index', 'superseded_by', 'superseded_by TEXT');
    await addColumnIfMissing('compliance_rules', 'effective_from', 'effective_from TEXT');
    await addColumnIfMissing('compliance_rules', 'effective_to', 'effective_to TEXT');
    await addColumnIfMissing('compliance_rules', 'superseded_by', 'superseded_by TEXT');
    await addColumnIfMissing('legal_requirements', 'effective_from', 'effective_from TEXT');
    await addColumnIfMissing('legal_requirements', 'effective_to', 'effective_to TEXT');
    await addColumnIfMissing('legal_requirements', 'superseded_by', 'superseded_by TEXT');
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