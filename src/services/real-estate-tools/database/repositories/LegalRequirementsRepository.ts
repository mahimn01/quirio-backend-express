import { Database } from 'sqlite';
import * as sqlite3 from 'sqlite3';
import { BaseRepository } from './BaseRepository';
import { LegalRequirement } from '../../types';

export class LegalRequirementsRepository extends BaseRepository<LegalRequirement> {
  constructor(db: Database<sqlite3.Database, sqlite3.Statement>) {
    super(db, 'legal_requirements');
  }

  public async create(item: LegalRequirement): Promise<LegalRequirement> {
    const sql = `
      INSERT INTO legal_requirements (
        requirement_id, category, obligation, applicable_scenarios,
        jurisdiction, penalties, compliance_steps, source,
        last_updated, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(requirement_id) DO UPDATE SET
        category = excluded.category,
        obligation = excluded.obligation,
        applicable_scenarios = excluded.applicable_scenarios,
        jurisdiction = excluded.jurisdiction,
        penalties = excluded.penalties,
        compliance_steps = excluded.compliance_steps,
        source = excluded.source,
        last_updated = excluded.last_updated,
        updated_at = excluded.updated_at
    `;

    const now = this.getCurrentTimestamp();
    const values = [
      item.requirementId,
      item.category,
      item.obligation,
      this.stringifyJsonField(item.applicableScenarios),
      item.jurisdiction,
      this.stringifyJsonField(item.penalties),
      this.stringifyJsonField(item.complianceSteps),
      item.source,
      item.lastUpdated || now,
      now,
      now
    ];

  await this.db.run(sql, values);
    return { ...item, createdAt: now, updatedAt: now };
  }

  public async findById(requirementId: string): Promise<LegalRequirement | null> {
    const sql = `SELECT * FROM legal_requirements WHERE requirement_id = ?`;
    const row = await this.db.get(sql, [requirementId]);
    return row ? this.mapRowToEntity(row) : null;
  }

  public async update(requirementId: string, updates: Partial<LegalRequirement>): Promise<LegalRequirement | null> {
    const existing = await this.findById(requirementId);
    if (!existing) return null;

    const updatedItem = { 
      ...existing, 
      ...updates, 
      updatedAt: this.getCurrentTimestamp(),
      lastUpdated: updates.lastUpdated || this.getCurrentTimestamp()
    };
    
    const sql = `
      UPDATE legal_requirements SET
        category = ?, obligation = ?, applicable_scenarios = ?,
        jurisdiction = ?, penalties = ?, compliance_steps = ?,
        source = ?, last_updated = ?, updated_at = ?
      WHERE requirement_id = ?
    `;

    const values = [
      updatedItem.category,
      updatedItem.obligation,
      this.stringifyJsonField(updatedItem.applicableScenarios),
      updatedItem.jurisdiction,
      this.stringifyJsonField(updatedItem.penalties),
      this.stringifyJsonField(updatedItem.complianceSteps),
      updatedItem.source,
      updatedItem.lastUpdated,
      updatedItem.updatedAt,
      requirementId
    ];

    await this.db.run(sql, values);
    return updatedItem;
  }

  public async search(query: {
    category?: string;
    jurisdiction?: string;
    scenario?: string;
    keyword?: string;
  }): Promise<LegalRequirement[]> {
    let sql = `SELECT * FROM legal_requirements WHERE 1=1`;
    const params: any[] = [];

    if (query.category) {
      sql += ` AND category LIKE ?`;
      params.push(`%${query.category}%`);
    }

    if (query.jurisdiction) {
      sql += ` AND jurisdiction = ?`;
      params.push(query.jurisdiction);
    }

    if (query.scenario) {
      sql += ` AND applicable_scenarios LIKE ?`;
      params.push(`%${query.scenario}%`);
    }

    if (query.keyword) {
      sql += ` AND (obligation LIKE ? OR category LIKE ?)`;
      params.push(`%${query.keyword}%`, `%${query.keyword}%`);
    }

    sql += ` ORDER BY category, requirement_id`;

    const rows = await this.db.all(sql, params);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByCategory(category: string): Promise<LegalRequirement[]> {
    const sql = `SELECT * FROM legal_requirements WHERE category LIKE ? ORDER BY requirement_id`;
    const rows = await this.db.all(sql, [`%${category}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByJurisdiction(jurisdiction: string): Promise<LegalRequirement[]> {
    const sql = `SELECT * FROM legal_requirements WHERE jurisdiction = ? ORDER BY category, requirement_id`;
    const rows = await this.db.all(sql, [jurisdiction]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByScenario(scenario: string): Promise<LegalRequirement[]> {
    const sql = `SELECT * FROM legal_requirements WHERE applicable_scenarios LIKE ? ORDER BY category`;
    const rows = await this.db.all(sql, [`%${scenario}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findWithPenalties(): Promise<LegalRequirement[]> {
    const sql = `SELECT * FROM legal_requirements WHERE penalties != '[]' AND penalties IS NOT NULL ORDER BY category`;
    const rows = await this.db.all(sql);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findRecentlyUpdated(days: number = 30): Promise<LegalRequirement[]> {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);
    const cutoffIso = cutoffDate.toISOString();

    const sql = `SELECT * FROM legal_requirements WHERE last_updated >= ? ORDER BY last_updated DESC`;
    const rows = await this.db.all(sql, [cutoffIso]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  protected mapRowToEntity(row: any): LegalRequirement {
    return {
      requirementId: row.requirement_id,
      category: row.category,
      obligation: row.obligation,
      applicableScenarios: this.parseJsonField(row.applicable_scenarios),
      jurisdiction: row.jurisdiction as 'federal' | 'texas' | 'local',
      penalties: this.parseJsonField(row.penalties),
      complianceSteps: this.parseJsonField(row.compliance_steps),
      source: row.source,
      lastUpdated: row.last_updated,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  protected getIdColumn(): string {
    return 'requirement_id';
  }
}