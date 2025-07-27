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

export class DatabaseManager {
  private static instance: DatabaseManager;
  private db: Database<sqlite3.Database, sqlite3.Statement> | null = null;
  private schema: DatabaseSchema | null = null;
  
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

  private constructor() {}

  public static getInstance(): DatabaseManager {
    if (!DatabaseManager.instance) {
      DatabaseManager.instance = new DatabaseManager();
    }
    return DatabaseManager.instance;
  }

  public async initialize(): Promise<void> {
    try {
      this.db = await realEstateDb.connect();
      this.schema = new DatabaseSchema(this.db);
      
      // Create tables and indexes
      await this.schema.createTables();
      
      // Initialize repositories
      this._formIndexRepo = new FormIndexRepository(this.db);
      this._complianceRulesRepo = new ComplianceRulesRepository(this.db);
      this._legalRequirementsRepo = new LegalRequirementsRepository(this.db);
      this._disclosureRulesRepo = new DisclosureRulesRepository(this.db);

      // Initialize database operation classes
      this._formIndexDb = new FormIndexDatabase(this._formIndexRepo);
      this._complianceRulesDb = new ComplianceRulesDatabase(this._complianceRulesRepo);
      this._legalRequirementsDb = new LegalRequirementsDatabase(this._legalRequirementsRepo);
      this._disclosureMatrixDb = new DisclosureMatrixDatabase(this._disclosureRulesRepo);

      console.log('Real Estate Tools Database Manager initialized successfully');
    } catch (error) {
      console.error('Failed to initialize Database Manager:', error);
      throw error;
    }
  }

  public async recreateSchema(): Promise<void> {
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
    if (!this.db) {
      throw new Error('Database Manager not initialized');
    }
    return this.db;
  }

  public async executeTransaction<T>(
    callback: (db: Database<sqlite3.Database, sqlite3.Statement>) => Promise<T>
  ): Promise<T> {
    if (!this.db) {
      throw new Error('Database Manager not initialized');
    }
    
    return await realEstateDb.executeTransaction(callback);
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
      if (!this.db) {
        return { status: 'unhealthy', message: 'Database not initialized' };
      }

      // Test database connection
      await this.db.get('SELECT 1');
      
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