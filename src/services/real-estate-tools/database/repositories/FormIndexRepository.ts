import { Database } from 'sqlite';
import * as sqlite3 from 'sqlite3';
import { BaseRepository } from './BaseRepository';
import { FormIndex, FormChange } from '../../types';

export class FormIndexRepository extends BaseRepository<FormIndex> {
  constructor(db: Database<sqlite3.Database, sqlite3.Statement>) {
    super(db, 'form_index');
  }

  public async create(item: FormIndex): Promise<FormIndex> {
    const sql = `
      INSERT INTO form_index (
        form_number, title, purpose, used_for, effective_date,
        changes, related_forms, full_content, keywords, document_id,
        created_at, updated_at, superseded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(form_number) DO UPDATE SET
        title = excluded.title,
        purpose = excluded.purpose,
        used_for = excluded.used_for,
        effective_date = excluded.effective_date,
        changes = excluded.changes,
        related_forms = excluded.related_forms,
        full_content = excluded.full_content,
        keywords = excluded.keywords,
        document_id = excluded.document_id,
        updated_at = excluded.updated_at,
        superseded_by = excluded.superseded_by
    `;

    const now = this.getCurrentTimestamp();
    const values = [
      item.formNumber,
      item.title,
      item.purpose,
      this.stringifyJsonField(item.usedFor),
      item.effectiveDate || null,
      this.stringifyJsonField(item.changes || []),
      this.stringifyJsonField(item.relatedForms),
      item.fullContent,
      this.stringifyJsonField(item.keywords),
      item.documentId,
      now,
      now,
      item.supersededBy || null
    ];

  await this.db.run(sql, values);
    return { ...item, createdAt: now, updatedAt: now };
  }

  public async findById(formNumber: string): Promise<FormIndex | null> {
    const sql = `SELECT * FROM form_index WHERE form_number = ?`;
    const row = await this.db.get(sql, [formNumber]);
    return row ? this.mapRowToEntity(row) : null;
  }

  public async update(formNumber: string, updates: Partial<FormIndex>): Promise<FormIndex | null> {
    const existing = await this.findById(formNumber);
    if (!existing) return null;

    const updatedItem = { ...existing, ...updates, updatedAt: this.getCurrentTimestamp() };
    
    const sql = `
      UPDATE form_index SET
        title = ?, purpose = ?, used_for = ?, effective_date = ?,
        changes = ?, related_forms = ?, full_content = ?, keywords = ?,
        document_id = ?, updated_at = ?, superseded_by = ?
      WHERE form_number = ?
    `;

    const values = [
      updatedItem.title,
      updatedItem.purpose,
      this.stringifyJsonField(updatedItem.usedFor),
      updatedItem.effectiveDate || null,
      this.stringifyJsonField(updatedItem.changes || []),
      this.stringifyJsonField(updatedItem.relatedForms),
      updatedItem.fullContent,
      this.stringifyJsonField(updatedItem.keywords),
      updatedItem.documentId,
      updatedItem.updatedAt,
      updatedItem.supersededBy || null,
      formNumber
    ];

    await this.db.run(sql, values);
    return updatedItem;
  }

  public async search(query: {
    formNumber?: string;
    keywords?: string[];
    purpose?: string;
    usedFor?: string[];
  }): Promise<FormIndex[]> {
    // Prefer FTS when keyword-only or purpose-only search
    if ((!query.formNumber && !query.usedFor) && ((query.keywords && query.keywords.length) || query.purpose)) {
      try {
        // Build prefix query: token* joined by AND for precision
        const tokens = [
          ...((query.keywords || []).map(k => k.trim()).filter(Boolean)),
          ...(query.purpose ? [query.purpose.trim()] : [])
        ];
        const match = tokens.map(t => `${t.replace(/['"\s]+/g, ' ')}*`).join(' AND ');
        let rows = await this.db.all(
          `SELECT fi.*, bm25(form_index_fts, 0.0, 2.0, 1.8, 1.6, 1.0, 0.8) AS rank
           FROM form_index_fts
           JOIN form_index fi ON fi.rowid = form_index_fts.rowid
           WHERE form_index_fts MATCH ?
             AND (fi.superseded_by IS NULL OR fi.superseded_by = '')
           ORDER BY rank ASC
           LIMIT 50`,
          [match]
        );
        // Fallback: retry with OR if strict AND returns nothing
        if (!rows || rows.length === 0 && tokens.length > 1) {
          const loose = tokens.map(t => `${t.replace(/['"\s]+/g, ' ')}*`).join(' OR ');
          rows = await this.db.all(
            `SELECT fi.*, bm25(form_index_fts, 0.0, 2.0, 1.8, 1.6, 1.0, 0.8) AS rank
             FROM form_index_fts
             JOIN form_index fi ON fi.rowid = form_index_fts.rowid
             WHERE form_index_fts MATCH ?
               AND (fi.superseded_by IS NULL OR fi.superseded_by = '')
             ORDER BY rank ASC
             LIMIT 50`,
            [loose]
          );
        }
        return rows.map(r => this.mapRowToEntity(r));
      } catch {
        // fall back to LIKE path below
      }
    }

    let sql = `SELECT * FROM form_index WHERE 1=1 AND (superseded_by IS NULL OR superseded_by = '')`;
    const params: any[] = [];

    if (query.formNumber) {
      sql += ` AND form_number LIKE ?`;
      params.push(`%${query.formNumber}%`);
    }

    if (query.purpose) {
      sql += ` AND purpose LIKE ?`;
      params.push(`%${query.purpose}%`);
    }

    if (query.keywords && query.keywords.length > 0) {
      const keywordConditions = query.keywords.map(() => `keywords LIKE ?`).join(' OR ');
      sql += ` AND (${keywordConditions})`;
      query.keywords.forEach(keyword => params.push(`%${keyword}%`));
    }

    if (query.usedFor && query.usedFor.length > 0) {
      const usedForConditions = query.usedFor.map(() => `used_for LIKE ?`).join(' OR ');
      sql += ` AND (${usedForConditions})`;
      query.usedFor.forEach(usage => params.push(`%${usage}%`));
    }

    sql += ` ORDER BY form_number`;

    const rows = await this.db.all(sql, params);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findByKeywords(keywords: string[]): Promise<FormIndex[]> {
    if (keywords.length === 0) return [];
    // Try FTS first
    try {
      const match = keywords.map(k => `${k.trim().replace(/['"\s]+/g, ' ')}*`).join(' AND ');
      let rows = await this.db.all(
        `SELECT fi.*, bm25(form_index_fts, 0.0, 2.0, 1.8, 1.6, 1.0, 0.8) AS rank 
         FROM form_index_fts 
         JOIN form_index fi ON fi.rowid = form_index_fts.rowid 
         WHERE form_index_fts MATCH ? AND (fi.superseded_by IS NULL OR fi.superseded_by = '')
         ORDER BY rank ASC
         LIMIT 50`,
        [match]
      );
      if (!rows || rows.length === 0 && keywords.length > 1) {
        const orMatch = keywords.map(k => `${k.trim().replace(/['"\s]+/g, ' ')}*`).join(' OR ');
        rows = await this.db.all(
          `SELECT fi.*, bm25(form_index_fts, 0.0, 2.0, 1.8, 1.6, 1.0, 0.8) AS rank 
           FROM form_index_fts 
           JOIN form_index fi ON fi.rowid = form_index_fts.rowid 
           WHERE form_index_fts MATCH ? AND (fi.superseded_by IS NULL OR fi.superseded_by = '')
           ORDER BY rank ASC
           LIMIT 50`,
          [orMatch]
        );
      }
      return rows.map(row => this.mapRowToEntity(row));
    } catch {
      // Fallback to broad LIKE across multiple fields
      const fields = ['LOWER(title)', 'LOWER(purpose)', 'LOWER(full_content)', 'LOWER(keywords)', 'LOWER(used_for)'];
      const likeClauses: string[] = [];
      const params: string[] = [];
      for (const kw of keywords) {
        const term = `%${kw.toLowerCase()}%`;
        likeClauses.push(`(${fields.map(f => `${f} LIKE ?`).join(' OR ')})`);
        params.push(term, term, term, term, term);
      }
      const where = likeClauses.join(' OR ');
      const sql = `SELECT * FROM form_index WHERE (superseded_by IS NULL OR superseded_by = '') AND (${where}) ORDER BY form_number`;
      const rows = await this.db.all(sql, params);
      return rows.map(row => this.mapRowToEntity(row));
    }
  }

  public async findByFormNumbers(formNumbers: string[]): Promise<FormIndex[]> {
    if (formNumbers.length === 0) return [];

    const placeholders = formNumbers.map(() => '?').join(',');
    const sql = `SELECT * FROM form_index WHERE form_number IN (${placeholders}) AND (superseded_by IS NULL OR superseded_by = '') ORDER BY form_number`;

    const rows = await this.db.all(sql, formNumbers);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async findRelatedForms(formNumber: string): Promise<FormIndex[]> {
    const sql = `SELECT * FROM form_index WHERE related_forms LIKE ? AND (superseded_by IS NULL OR superseded_by = '') ORDER BY form_number`;
    const rows = await this.db.all(sql, [`%${formNumber}%`]);
    return rows.map(row => this.mapRowToEntity(row));
  }

  public async count(): Promise<number> {
    const sql = `SELECT COUNT(*) as count FROM form_index WHERE (superseded_by IS NULL OR superseded_by = '')`;
    const row = await this.db.get(sql);
    return row.count;
  }

  public async bulkInsert(forms: FormIndex[]): Promise<void> {
    const sql = `
      INSERT OR REPLACE INTO form_index (
        form_number, title, purpose, used_for, effective_date,
        changes, related_forms, full_content, keywords, document_id,
        created_at, updated_at, superseded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const now = this.getCurrentTimestamp();
    
    await this.db.exec('BEGIN TRANSACTION');
    
    try {
      for (const form of forms) {
        const values = [
          form.formNumber,
          form.title,
          form.purpose,
          this.stringifyJsonField(form.usedFor),
          form.effectiveDate || null,
          this.stringifyJsonField(form.changes || []),
          this.stringifyJsonField(form.relatedForms),
          form.fullContent,
          this.stringifyJsonField(form.keywords),
          form.documentId,
          form.createdAt || now,
          form.updatedAt || now,
          form.supersededBy || null
        ];
        
        await this.db.run(sql, values);
      }
      
      await this.db.exec('COMMIT');
    } catch (error) {
      await this.db.exec('ROLLBACK');
      throw error;
    }
  }

  public async truncate(): Promise<void> {
    await this.db.run('DELETE FROM form_index');
  }

  protected mapRowToEntity(row: any): FormIndex {
    return {
      formNumber: row.form_number,
      title: row.title,
      purpose: row.purpose,
      usedFor: this.parseJsonField(row.used_for),
      effectiveDate: row.effective_date,
      changes: this.parseJsonField(row.changes) as FormChange[],
      relatedForms: this.parseJsonField(row.related_forms),
      fullContent: row.full_content,
      keywords: this.parseJsonField(row.keywords),
      documentId: row.document_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      supersededBy: row.superseded_by || undefined
    };
  }

  protected getIdColumn(): string {
    return 'form_number';
  }
}