import { Database } from 'sqlite';
import * as sqlite3 from 'sqlite3';
import { DatabaseRepository } from '../../types';

export abstract class BaseRepository<T> implements DatabaseRepository<T> {
  protected db: Database<sqlite3.Database, sqlite3.Statement>;
  protected tableName: string;

  constructor(db: Database<sqlite3.Database, sqlite3.Statement>, tableName: string) {
    this.db = db;
    this.tableName = tableName;
  }

  abstract create(item: T): Promise<T>;
  abstract findById(id: string): Promise<T | null>;
  abstract update(id: string, updates: Partial<T>): Promise<T | null>;
  abstract search(query: any): Promise<T[]>;

  public async findAll(): Promise<T[]> {
    const sql = `SELECT * FROM ${this.tableName}`;
    const rows = await this.db.all(sql);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async delete(id: string): Promise<boolean> {
    const sql = `DELETE FROM ${this.tableName} WHERE ${this.getIdColumn()} = ?`;
    const result = await this.db.run(sql, [id]);
    return (result.changes || 0) > 0;
  }

  public async count(): Promise<number> {
    const sql = `SELECT COUNT(*) as count FROM ${this.tableName}`;
    const result = await this.db.get(sql);
    return result?.count || 0;
  }

  public async exists(id: string): Promise<boolean> {
    const sql = `SELECT 1 FROM ${this.tableName} WHERE ${this.getIdColumn()} = ? LIMIT 1`;
    const result = await this.db.get(sql, [id]);
    return !!result;
  }

  public async bulkInsert(items: T[]): Promise<void> {
    if (items.length === 0) return;

    await this.db.exec('BEGIN TRANSACTION');
    try {
      for (const item of items) {
        await this.create(item);
      }
      await this.db.exec('COMMIT');
    } catch (error) {
      await this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public async truncate(): Promise<void> {
    await this.db.exec(`DELETE FROM ${this.tableName}`);
  }

  // Provide safe access to raw DB for advanced queries (e.g., FTS joins)
  public getRawDb(): Database<sqlite3.Database, sqlite3.Statement> {
    return this.db;
  }

  protected abstract mapRowToEntity(row: any): T;
  protected abstract getIdColumn(): string;

  protected parseJsonField(value: string | null): any[] {
    if (!value) return [];
    try {
      return JSON.parse(value);
    } catch {
      return [];
    }
  }

  protected stringifyJsonField(value: any[]): string {
    return JSON.stringify(value || []);
  }

  protected getCurrentTimestamp(): string {
    return new Date().toISOString();
  }
}