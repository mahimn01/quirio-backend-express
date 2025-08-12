import { Database } from 'sqlite';
import * as sqlite3 from 'sqlite3';
import { BaseRepository } from './BaseRepository';
import { ComplianceRule, Deadline } from '../../types';

export class ComplianceRulesRepository extends BaseRepository<ComplianceRule> {
  constructor(db: Database<sqlite3.Database, sqlite3.Statement>) {
    super(db, 'compliance_rules');
  }

  public async create(item: ComplianceRule): Promise<ComplianceRule> {
    const sql = `
      INSERT INTO compliance_rules (
        rule_id, regulation, scenario, requirements, deadlines,
        penalties, source, jurisdiction, priority, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(rule_id) DO UPDATE SET
        regulation = excluded.regulation,
        scenario = excluded.scenario,
        requirements = excluded.requirements,
        deadlines = excluded.deadlines,
        penalties = excluded.penalties,
        source = excluded.source,
        jurisdiction = excluded.jurisdiction,
        priority = excluded.priority,
        updated_at = excluded.updated_at
    `;

    const now = this.getCurrentTimestamp();
    const values = [
      item.ruleId,
      item.regulation,
      item.scenario,
      this.stringifyJsonField(item.requirements),
      this.stringifyJsonField(item.deadlines),
      this.stringifyJsonField(item.penalties),
      item.source,
      item.jurisdiction,
      item.priority,
      now,
      now
    ];

  await this.db.run(sql, values);
    return { ...item, createdAt: now, updatedAt: now };
  }

  public async findById(ruleId: string): Promise<ComplianceRule | null> {
    const sql = `SELECT * FROM compliance_rules WHERE rule_id = ?`;
    const row = await this.db.get(sql, [ruleId]);
    return row ? this.mapRowToEntity(row) : null;
  }

  public async update(ruleId: string, updates: Partial<ComplianceRule>): Promise<ComplianceRule | null> {
    const existing = await this.findById(ruleId);
    if (!existing) return null;

    const updatedItem = { ...existing, ...updates, updatedAt: this.getCurrentTimestamp() };
    
    const sql = `
      UPDATE compliance_rules SET
        regulation = ?, scenario = ?, requirements = ?, deadlines = ?,
        penalties = ?, source = ?, jurisdiction = ?, priority = ?, updated_at = ?
      WHERE rule_id = ?
    `;

    const values = [
      updatedItem.regulation,
      updatedItem.scenario,
      this.stringifyJsonField(updatedItem.requirements),
      this.stringifyJsonField(updatedItem.deadlines),
      this.stringifyJsonField(updatedItem.penalties),
      updatedItem.source,
      updatedItem.jurisdiction,
      updatedItem.priority,
      updatedItem.updatedAt,
      ruleId
    ];

    await this.db.run(sql, values);
    return updatedItem;
  }

  public async search(query: {
    regulation?: string;
    scenario?: string;
    jurisdiction?: string;
    priority?: number;
  }): Promise<ComplianceRule[]> {
    let sql = `SELECT * FROM compliance_rules WHERE 1=1`;
    const params: any[] = [];

    if (query.regulation) {
      sql += ` AND regulation LIKE ?`;
      params.push(`%${query.regulation}%`);
    }

    if (query.scenario) {
      sql += ` AND scenario LIKE ?`;
      params.push(`%${query.scenario}%`);
    }

    if (query.jurisdiction) {
      sql += ` AND jurisdiction = ?`;
      params.push(query.jurisdiction);
    }

    if (query.priority !== undefined) {
      sql += ` AND priority <= ?`;
      params.push(query.priority);
    }

    sql += ` ORDER BY priority ASC, regulation`;

    const rows = await this.db.all(sql, params);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByScenario(scenario: string): Promise<ComplianceRule[]> {
    const sql = `SELECT * FROM compliance_rules WHERE scenario LIKE ? ORDER BY priority ASC`;
    const rows = await this.db.all(sql, [`%${scenario}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByJurisdiction(jurisdiction: string): Promise<ComplianceRule[]> {
    const sql = `SELECT * FROM compliance_rules WHERE jurisdiction = ? OR jurisdiction = 'both' ORDER BY priority ASC`;
    const rows = await this.db.all(sql, [jurisdiction]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByRegulation(regulation: string): Promise<ComplianceRule[]> {
    const sql = `SELECT * FROM compliance_rules WHERE regulation LIKE ? ORDER BY priority ASC`;
    const rows = await this.db.all(sql, [`%${regulation}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findCriticalRules(priority: number = 1): Promise<ComplianceRule[]> {
    const sql = `SELECT * FROM compliance_rules WHERE priority <= ? ORDER BY priority ASC`;
    const rows = await this.db.all(sql, [priority]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  protected mapRowToEntity(row: any): ComplianceRule {
    return {
      ruleId: row.rule_id,
      regulation: row.regulation,
      scenario: row.scenario,
      requirements: this.parseJsonField(row.requirements),
      deadlines: this.parseJsonField(row.deadlines) as Deadline[],
      penalties: this.parseJsonField(row.penalties),
      source: row.source,
      jurisdiction: row.jurisdiction as 'federal' | 'texas' | 'both',
      priority: row.priority,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  protected getIdColumn(): string {
    return 'rule_id';
  }
}