import * as sqlite3 from 'sqlite3';
import { open, Database } from 'sqlite';
import * as path from 'path';
import { promises as fs } from 'fs';

export class RealEstateToolsDatabase {
  private db: Database<sqlite3.Database, sqlite3.Statement> | null = null;
  private static instance: RealEstateToolsDatabase;
  private readonly dbPath: string;

  private constructor() {
    // Use data directory for SQLite database
    this.dbPath = path.join(process.cwd(), 'data', 'real-estate-tools.db');
  }

  public static getInstance(): RealEstateToolsDatabase {
    if (!RealEstateToolsDatabase.instance) {
      RealEstateToolsDatabase.instance = new RealEstateToolsDatabase();
    }
    return RealEstateToolsDatabase.instance;
  }

  public async connect(): Promise<Database<sqlite3.Database, sqlite3.Statement>> {
    if (this.db) {
      return this.db;
    }

    try {
      // Ensure data directory exists
      const dataDir = path.dirname(this.dbPath);
      await fs.mkdir(dataDir, { recursive: true });

      // Open SQLite database
      this.db = await open({
        filename: this.dbPath,
        driver: sqlite3.Database
      });

      // Enable foreign keys and WAL mode for better performance
      await this.db.exec('PRAGMA foreign_keys = ON');
      await this.db.exec('PRAGMA journal_mode = WAL');
      await this.db.exec('PRAGMA synchronous = NORMAL');
      await this.db.exec('PRAGMA cache_size = 10000');
      await this.db.exec('PRAGMA temp_store = MEMORY');

      console.log('Real Estate Tools SQLite database connected successfully');
      return this.db;
    } catch (error) {
      console.error('Failed to connect to Real Estate Tools database:', error);
      throw error;
    }
  }

  public async getDatabase(): Promise<Database<sqlite3.Database, sqlite3.Statement>> {
    if (!this.db) {
      return await this.connect();
    }
    return this.db;
  }

  public async close(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }

  public async executeTransaction<T>(
    callback: (db: Database<sqlite3.Database, sqlite3.Statement>) => Promise<T>
  ): Promise<T> {
    const db = await this.getDatabase();
    
    await db.exec('BEGIN TRANSACTION');
    try {
      const result = await callback(db);
      await db.exec('COMMIT');
      return result;
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  }
}

export const realEstateDb = RealEstateToolsDatabase.getInstance();