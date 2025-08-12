import { Database } from 'sqlite';
import * as sqlite3 from 'sqlite3';
import { BaseRepository } from './BaseRepository';
import { DisclosureRule, PropertyCharacteristic, RequiredDisclosure } from '../../types';

export class DisclosureRulesRepository extends BaseRepository<DisclosureRule> {
  constructor(db: Database<sqlite3.Database, sqlite3.Statement>) {
    super(db, 'disclosure_rules');
  }

  public async create(item: DisclosureRule): Promise<DisclosureRule> {
    const sql = `
      INSERT INTO disclosure_rules (
        rule_id, property_age_min, property_age_max, property_types,
        property_locations, property_features, required_disclosures,
        source, jurisdiction, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(rule_id) DO UPDATE SET
        property_age_min = excluded.property_age_min,
        property_age_max = excluded.property_age_max,
        property_types = excluded.property_types,
        property_locations = excluded.property_locations,
        property_features = excluded.property_features,
        required_disclosures = excluded.required_disclosures,
        source = excluded.source,
        jurisdiction = excluded.jurisdiction,
        updated_at = excluded.updated_at
    `;

    const now = this.getCurrentTimestamp();
    const values = [
      item.ruleId,
      item.propertyCharacteristic.age?.min || null,
      item.propertyCharacteristic.age?.max || null,
      this.stringifyJsonField(item.propertyCharacteristic.type || []),
      this.stringifyJsonField(item.propertyCharacteristic.location || []),
      this.stringifyJsonField(item.propertyCharacteristic.features || []),
      this.stringifyJsonField(item.requiredDisclosures),
      item.source,
      item.jurisdiction,
      now,
      now
    ];

  await this.db.run(sql, values);
    return { ...item, createdAt: now, updatedAt: now };
  }

  public async findById(ruleId: string): Promise<DisclosureRule | null> {
    const sql = `SELECT * FROM disclosure_rules WHERE rule_id = ?`;
    const row = await this.db.get(sql, [ruleId]);
    return row ? this.mapRowToEntity(row) : null;
  }

  public async update(ruleId: string, updates: Partial<DisclosureRule>): Promise<DisclosureRule | null> {
    const existing = await this.findById(ruleId);
    if (!existing) return null;

    const updatedItem = { ...existing, ...updates, updatedAt: this.getCurrentTimestamp() };
    
    const sql = `
      UPDATE disclosure_rules SET
        property_age_min = ?, property_age_max = ?, property_types = ?,
        property_locations = ?, property_features = ?, required_disclosures = ?,
        source = ?, jurisdiction = ?, updated_at = ?
      WHERE rule_id = ?
    `;

    const values = [
      updatedItem.propertyCharacteristic.age?.min || null,
      updatedItem.propertyCharacteristic.age?.max || null,
      this.stringifyJsonField(updatedItem.propertyCharacteristic.type || []),
      this.stringifyJsonField(updatedItem.propertyCharacteristic.location || []),
      this.stringifyJsonField(updatedItem.propertyCharacteristic.features || []),
      this.stringifyJsonField(updatedItem.requiredDisclosures),
      updatedItem.source,
      updatedItem.jurisdiction,
      updatedItem.updatedAt,
      ruleId
    ];

    await this.db.run(sql, values);
    return updatedItem;
  }

  public async search(query: {
    propertyAge?: number;
    propertyType?: string;
    propertyLocation?: string;
    propertyFeature?: string;
    jurisdiction?: string;
  }): Promise<DisclosureRule[]> {
    let sql = `SELECT * FROM disclosure_rules WHERE 1=1`;
    const params: any[] = [];

    if (query.propertyAge !== undefined) {
      sql += ` AND (property_age_min IS NULL OR property_age_min <= ?)`;
      sql += ` AND (property_age_max IS NULL OR property_age_max >= ?)`;
      params.push(query.propertyAge, query.propertyAge);
    }

    if (query.propertyType) {
      sql += ` AND property_types LIKE ?`;
      params.push(`%${query.propertyType}%`);
    }

    if (query.propertyLocation) {
      sql += ` AND property_locations LIKE ?`;
      params.push(`%${query.propertyLocation}%`);
    }

    if (query.propertyFeature) {
      sql += ` AND property_features LIKE ?`;
      params.push(`%${query.propertyFeature}%`);
    }

    if (query.jurisdiction) {
      sql += ` AND jurisdiction LIKE ?`;
      params.push(`%${query.jurisdiction}%`);
    }

    sql += ` ORDER BY rule_id`;

    const rows = await this.db.all(sql, params);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByPropertyAge(age: number): Promise<DisclosureRule[]> {
    const sql = `
      SELECT * FROM disclosure_rules 
      WHERE (property_age_min IS NULL OR property_age_min <= ?)
        AND (property_age_max IS NULL OR property_age_max >= ?)
      ORDER BY rule_id
    `;
    const rows = await this.db.all(sql, [age, age]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByPropertyType(propertyType: string): Promise<DisclosureRule[]> {
    const sql = `SELECT * FROM disclosure_rules WHERE property_types LIKE ? ORDER BY rule_id`;
    const rows = await this.db.all(sql, [`%${propertyType}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByPropertyLocation(location: string): Promise<DisclosureRule[]> {
    const sql = `SELECT * FROM disclosure_rules WHERE property_locations LIKE ? ORDER BY rule_id`;
    const rows = await this.db.all(sql, [`%${location}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByPropertyFeatures(features: string[]): Promise<DisclosureRule[]> {
    if (features.length === 0) return [];

    const featureConditions = features.map(() => `property_features LIKE ?`).join(' OR ');
    const sql = `SELECT * FROM disclosure_rules WHERE ${featureConditions} ORDER BY rule_id`;
    const params = features.map(feature => `%${feature}%`);

    const rows = await this.db.all(sql, params);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByJurisdiction(jurisdiction: string): Promise<DisclosureRule[]> {
    const sql = `SELECT * FROM disclosure_rules WHERE jurisdiction LIKE ? ORDER BY rule_id`;
    const rows = await this.db.all(sql, [`%${jurisdiction}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findLeadPaintRules(): Promise<DisclosureRule[]> {
    const sql = `
      SELECT * FROM disclosure_rules 
      WHERE property_age_max >= 1978 OR property_age_max IS NULL
      ORDER BY rule_id
    `;
    const rows = await this.db.all(sql);
    return rows.map(row => this.mapRowToEntity(row));
  }

  protected mapRowToEntity(row: any): DisclosureRule {
    const propertyCharacteristic: PropertyCharacteristic = {
      type: this.parseJsonField(row.property_types),
      location: this.parseJsonField(row.property_locations),
      features: this.parseJsonField(row.property_features)
    };

    if (row.property_age_min !== null || row.property_age_max !== null) {
      propertyCharacteristic.age = {};
      if (row.property_age_min !== null) {
        propertyCharacteristic.age.min = row.property_age_min;
      }
      if (row.property_age_max !== null) {
        propertyCharacteristic.age.max = row.property_age_max;
      }
    }

    return {
      ruleId: row.rule_id,
      propertyCharacteristic,
      requiredDisclosures: this.parseJsonField(row.required_disclosures) as RequiredDisclosure[],
      source: row.source,
      jurisdiction: row.jurisdiction,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  protected getIdColumn(): string {
    return 'rule_id';
  }
}