import { Database } from 'sqlite';
import * as sqlite3 from 'sqlite3';
import { realEstateDb } from './connection';
import { DatabaseSchema } from './schema';
import {
  FormIndexRepository,
  ComplianceRulesRepository,
  LegalRequirementsRepository,
  DisclosureRulesRepository
} from './repositories';
import {
  FormIndexDatabase,
  ComplianceRulesDatabase,
  LegalRequirementsDatabase,
  DisclosureMatrixDatabase
} from './operations';
import { sequelize } from '../../../config/database';
import { PgFormIndexRepository, PgComplianceRulesRepository, PgLegalRequirementsRepository, PgDisclosureRulesRepository } from './pg/PgRepositories';
import { FormIndexMemoryIndex, createFormIndexMemoryIndex } from './memory/FormIndexMemoryIndex';

export class DatabaseManager {
  private static instance: DatabaseManager;
  private db: Database<sqlite3.Database, sqlite3.Statement> | null = null;
  private schema: DatabaseSchema | null = null;
  private usePg = false;
  private initializing: Promise<void> | null = null; // concurrency guard
  private memoryIndex: FormIndexMemoryIndex | null = null;
  
  // Repository instances
  private _formIndexRepo: FormIndexRepository | null = null;
  private _complianceRulesRepo: ComplianceRulesRepository | null = null;
  private _legalRequirementsRepo: LegalRequirementsRepository | null = null;
  private _disclosureRulesRepo: DisclosureRulesRepository | null = null;

  // Database operation instances
  private _formIndexDb: FormIndexDatabase | null = null;
  private _complianceRulesDb: ComplianceRulesDatabase | null = null;
  private _legalRequirementsDb: LegalRequirementsDatabase | null = null;
  private _disclosureMatrixDb: DisclosureMatrixDatabase | null = null;

  // eslint-disable-next-line @typescript-eslint/no-empty-function
  private constructor() {}

  public static getInstance(): DatabaseManager {
    if (!DatabaseManager.instance) {
      DatabaseManager.instance = new DatabaseManager();
    }
    return DatabaseManager.instance;
  }

  public async initialize(): Promise<void> {
    // Already fully initialized
    if (this._formIndexRepo && this._complianceRulesRepo && this._legalRequirementsRepo && this._disclosureRulesRepo) {
      return;
    }

    // If another call is in-flight, wait for it
    if (this.initializing) {
      await this.initializing;
      return;
    }

    const doInit = async () => {
      try {
        const initStart = Date.now();
        const perfEnabled = process.env.REAL_ESTATE_TOOLS_PERF === '1';
        const step = (label: string, t0: number) => {
          if (perfEnabled) {
            const dt = Date.now() - t0;
            // eslint-disable-next-line no-console
            console.log(`[RealEstateTools:init] ${label} in ${dt}ms`);
          }
        };
  const t = Date.now();
  // Determine backend: default to SQLite unless explicitly set to 'postgres'
  const configured = String(process.env.REAL_ESTATE_DB || '').toLowerCase();
  const usePg = configured === 'postgres';
  this.usePg = usePg;
  if (usePg) {
        // Use Postgres via main Sequelize connection
        // Initialize repositories backed by Postgres
        const pgFormRepo: any = new PgFormIndexRepository(sequelize);
        const pgComplianceRepo: any = new PgComplianceRulesRepository(sequelize);
        const pgLegalRepo: any = new PgLegalRequirementsRepository(sequelize);
        const pgDisclosureRepo: any = new PgDisclosureRulesRepository(sequelize);

        // Adapters to match existing repository interface where used by operation classes
        this._formIndexRepo = pgFormRepo as unknown as any;
        this._complianceRulesRepo = pgComplianceRepo as unknown as any;
        this._legalRequirementsRepo = pgLegalRepo as unknown as any;
        this._disclosureRulesRepo = pgDisclosureRepo as unknown as any;

        // Initialize operation classes with Postgres-backed repos
        this._formIndexDb = new FormIndexDatabase(this._formIndexRepo as any);
        this._complianceRulesDb = new ComplianceRulesDatabase(this._complianceRulesRepo as any);
        this._legalRequirementsDb = new LegalRequirementsDatabase(this._legalRequirementsRepo as any);
        this._disclosureMatrixDb = new DisclosureMatrixDatabase(this._disclosureRulesRepo as any);

        // Provide create() compatibility wrappers if absent (DataInitializer may call create())
        const repos: any[] = [this._formIndexRepo, this._complianceRulesRepo, this._legalRequirementsRepo, this._disclosureRulesRepo];
        for (const r of repos) {
          if (r && typeof r.create !== 'function' && typeof r.upsert === 'function') {
            r.create = async (item: any) => { await r.upsert(item); return item; };
          }
        }
        // Build memory index if enabled
  await this.maybeBuildMemoryIndex();
      } else {
        // Default: SQLite local file
        this.db = await realEstateDb.connect();
        this.schema = new DatabaseSchema(this.db);
        // Create tables and indexes
        try {
          await this.schema.createTables();
        } catch (e) {
          // Attempt recovery if FTS schema drift causes initialization failure
          console.warn('[RealEstateTools:init] createTables failed; attempting FTS recovery and retry:', e);
          try {
            await this.db!.exec(`DROP TRIGGER IF EXISTS form_index_ai;`);
            await this.db!.exec(`DROP TRIGGER IF EXISTS form_index_ad;`);
            await this.db!.exec(`DROP TRIGGER IF EXISTS form_index_au;`);
            await this.db!.exec(`DROP TABLE IF EXISTS form_index_fts;`);
          } catch {}
          await this.schema.createTables();
        }
        // Initialize repositories
        this._formIndexRepo = new FormIndexRepository(this.db);
        this._complianceRulesRepo = new ComplianceRulesRepository(this.db);
        this._legalRequirementsRepo = new LegalRequirementsRepository(this.db);
        this._disclosureRulesRepo = new DisclosureRulesRepository(this.db);
        // Initialize operation classes
        this._formIndexDb = new FormIndexDatabase(this._formIndexRepo);
        this._complianceRulesDb = new ComplianceRulesDatabase(this._complianceRulesRepo);
        this._legalRequirementsDb = new LegalRequirementsDatabase(this._legalRequirementsRepo);
        this._disclosureMatrixDb = new DisclosureMatrixDatabase(this._disclosureRulesRepo);
  await this.maybeBuildMemoryIndex();
      }

        const initTime = Date.now() - initStart;
        console.log(`Real Estate Tools Database Manager initialized successfully in ${initTime}ms (backend=${this.usePg ? 'postgres' : 'sqlite'})`);
      } catch (error) {
        console.error('Failed to initialize Database Manager:', error);
        throw error;
      }
    };

    this.initializing = doInit();
    try {
      await this.initializing;
    } finally {
      this.initializing = null;
    }
  }

  public get formMemoryIndex(): FormIndexMemoryIndex | null {
    return this.memoryIndex;
  }

  private async maybeBuildMemoryIndex(): Promise<void> {
    if (process.env.REAL_ESTATE_TOOLS_MEMORY_INDEX !== '1') return;
    if (!this._formIndexRepo) return; // should not happen if initialize logic ran
    try {
      const forms = await this._formIndexRepo!.findAll();
      this.memoryIndex = createFormIndexMemoryIndex(forms as any);
      console.log(`[RealEstateTools:init] Memory form index built with ${forms.length} forms`);
    } catch (e) {
      console.warn('[RealEstateTools:init] Memory index build failed:', e);
    }
  }

  public async recreateSchema(): Promise<void> {
    if (this.usePg) {
      // Schema is managed via migrations in Postgres mode; nothing to do here.
      console.log('Postgres mode: recreateSchema is managed by migrations; skipping.');
      return;
    }
    if (!this.schema) {
      throw new Error('Database Manager not initialized');
    }
    
    await this.schema.recreateTables();
    console.log('Database schema recreated successfully');
  }

  public async close(): Promise<void> {
  if (this.db) {
      await realEstateDb.close();
      this.db = null;
      this.schema = null;
      this._formIndexRepo = null;
      this._complianceRulesRepo = null;
      this._legalRequirementsRepo = null;
      this._disclosureRulesRepo = null;
      this._formIndexDb = null;
      this._complianceRulesDb = null;
      this._legalRequirementsDb = null;
      this._disclosureMatrixDb = null;
    }
  }

  // Repository getters
  public get formIndexRepo(): FormIndexRepository {
    if (!this._formIndexRepo) {
      throw new Error('Database Manager not initialized');
    }
    return this._formIndexRepo;
  }

  public get complianceRulesRepo(): ComplianceRulesRepository {
    if (!this._complianceRulesRepo) {
      throw new Error('Database Manager not initialized');
    }
    return this._complianceRulesRepo;
  }

  public get legalRequirementsRepo(): LegalRequirementsRepository {
    if (!this._legalRequirementsRepo) {
      throw new Error('Database Manager not initialized');
    }
    return this._legalRequirementsRepo;
  }

  public get disclosureRulesRepo(): DisclosureRulesRepository {
    if (!this._disclosureRulesRepo) {
      throw new Error('Database Manager not initialized');
    }
    return this._disclosureRulesRepo;
  }

  // Database operation getters
  public get formIndexDb(): FormIndexDatabase {
    if (!this._formIndexDb) {
      throw new Error('Database Manager not initialized');
    }
    return this._formIndexDb;
  }

  public get complianceRulesDb(): ComplianceRulesDatabase {
    if (!this._complianceRulesDb) {
      throw new Error('Database Manager not initialized');
    }
    return this._complianceRulesDb;
  }

  public get legalRequirementsDb(): LegalRequirementsDatabase {
    if (!this._legalRequirementsDb) {
      throw new Error('Database Manager not initialized');
    }
    return this._legalRequirementsDb;
  }

  public get disclosureMatrixDb(): DisclosureMatrixDatabase {
    if (!this._disclosureMatrixDb) {
      throw new Error('Database Manager not initialized');
    }
    return this._disclosureMatrixDb;
  }

  // Utility methods
  public async getDatabase(): Promise<Database<sqlite3.Database, sqlite3.Statement>> {
    if (this.usePg) {
      throw new Error('Not available in Postgres mode');
    }
    if (!this.db) {
      throw new Error('Database Manager not initialized');
    }
    return this.db;
  }

  public async executeTransaction<T>(
    callback: (db: any) => Promise<T>
  ): Promise<T> {
    if (this.usePg) {
      // Execute without explicit tx binding; underlying repos perform atomic ops or we can wire a tx if needed later
      return await callback(sequelize);
    } else {
      if (!this.db) {
        throw new Error('Database Manager not initialized');
      }
      return await realEstateDb.executeTransaction(callback);
    }
  }

  public async getStats(): Promise<{
    formIndexCount: number;
    complianceRulesCount: number;
    legalRequirementsCount: number;
    disclosureRulesCount: number;
  }> {
    return {
      formIndexCount: await this.formIndexRepo.count(),
      complianceRulesCount: await this.complianceRulesRepo.count(),
      legalRequirementsCount: await this.legalRequirementsRepo.count(),
      disclosureRulesCount: await this.disclosureRulesRepo.count()
    };
  }

  public async clearAllData(): Promise<void> {
    await this.executeTransaction(async () => {
      // Order matters due to FKs in aux tables; TRUNCATE ... CASCADE is used in Postgres repos
      await this.formIndexRepo.truncate();
      await this.complianceRulesRepo.truncate();
      await this.legalRequirementsRepo.truncate();
      await this.disclosureRulesRepo.truncate();
    });
    console.log('All data cleared from Real Estate Tools database');
  }

  public async healthCheck(): Promise<{
    status: 'healthy' | 'unhealthy';
    message: string;
    stats?: any;
  }> {
    try {
      if (this.usePg) {
        // Test Postgres connection
        await sequelize.query('SELECT 1');
      } else {
        if (!this.db) {
          return { status: 'unhealthy', message: 'Database not initialized' };
        }
        // Test SQLite connection
        await this.db.get('SELECT 1');
      }
      
      // Get basic stats
      const stats = await this.getStats();
      
      return {
        status: 'healthy',
        message: 'Database is healthy',
        stats
      };
    } catch (error) {
      return {
        status: 'unhealthy',
        message: `Database health check failed: ${error instanceof Error ? error.message : 'Unknown error'}`
      };
    }
  }
}

// Export singleton instance
export const databaseManager = DatabaseManager.getInstance();