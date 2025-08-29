import { realEstateDb } from '../database/connection';
import type { Database } from 'sqlite';
import type * as sqlite3 from 'sqlite3';

async function reseedFts() {
  if (String(process.env.REAL_ESTATE_DB || '').toLowerCase() === 'postgres') {
    console.log('[reseed-fts] Postgres mode detected via REAL_ESTATE_DB=postgres. This script is for SQLite only. Exiting.');
    return;
  }

  const db = await realEstateDb.getDatabase();

  console.log('[reseed-fts] Starting FTS reseed for SQLite...');
  await db.exec('PRAGMA foreign_keys = ON;');
  await db.exec('PRAGMA journal_mode = WAL;');

  // Ensure base table exists
  const tbl = await db.get<{ cnt: number }>("SELECT COUNT(1) AS cnt FROM sqlite_master WHERE type='table' AND name='form_index'");
  if (!tbl || tbl.cnt === 0) {
    throw new Error("Base table 'form_index' does not exist. Initialize data first.");
  }

  // Count base rows for visibility
  const baseCountRow = await db.get<{ cnt: number }>('SELECT COUNT(1) AS cnt FROM form_index');
  const baseCount = baseCountRow?.cnt ?? 0;
  console.log(`[reseed-fts] Base rows in form_index: ${baseCount}`);

  console.log('[reseed-fts] Dropping existing FTS table and triggers (if any)...');
  await db.exec(`
    DROP TRIGGER IF EXISTS form_index_ai;
    DROP TRIGGER IF EXISTS form_index_ad;
    DROP TRIGGER IF EXISTS form_index_au;
    DROP TABLE IF EXISTS form_index_fts;
  `);

  console.log('[reseed-fts] Creating FTS5 virtual table with default tokenizer and no prefix...');
  await db.exec(`
    CREATE VIRTUAL TABLE form_index_fts USING fts5(
      form_number,
      title,
      purpose,
      used_for,
      keywords,
      full_content,
      content='form_index',
      content_rowid='rowid'
    );
  `);

  console.log('[reseed-fts] Seeding FTS from base content...');
  await db.exec(`
    INSERT INTO form_index_fts(rowid, form_number, title, purpose, used_for, keywords, full_content)
    SELECT rowid,
           form_number,
           title,
           purpose,
           COALESCE(used_for, '[]'),
           COALESCE(keywords, '[]'),
           COALESCE(full_content, '')
    FROM form_index;
  `);

  console.log('[reseed-fts] Creating sync triggers...');
  await db.exec(`
    CREATE TRIGGER form_index_ai AFTER INSERT ON form_index BEGIN
      INSERT INTO form_index_fts(rowid, form_number, title, purpose, used_for, keywords, full_content)
      VALUES (new.rowid, new.form_number, new.title, new.purpose, COALESCE(new.used_for, '[]'), COALESCE(new.keywords, '[]'), COALESCE(new.full_content, ''));
    END;
  `);
  await db.exec(`
    CREATE TRIGGER form_index_ad AFTER DELETE ON form_index BEGIN
      INSERT INTO form_index_fts(form_index_fts, rowid) VALUES('delete', old.rowid);
    END;
  `);
  await db.exec(`
    CREATE TRIGGER form_index_au AFTER UPDATE ON form_index BEGIN
      INSERT INTO form_index_fts(form_index_fts, rowid) VALUES('delete', old.rowid);
      INSERT INTO form_index_fts(rowid, form_number, title, purpose, used_for, keywords, full_content)
      VALUES (new.rowid, new.form_number, new.title, new.purpose, COALESCE(new.used_for, '[]'), COALESCE(new.keywords, '[]'), COALESCE(new.full_content, ''));
    END;
  `);

  const ftsCountRow = await db.get<{ cnt: number }>('SELECT COUNT(1) AS cnt FROM form_index_fts');
  console.log(`[reseed-fts] Rows now in form_index_fts: ${ftsCountRow?.cnt ?? 0}`);

  // Try a couple of verification queries
  const samples = ['contract*', 'condomini*'];
  for (const q of samples) {
    try {
      const rows: any[] = await db.all(
        `SELECT form_number, snippet(form_index_fts, 1, '[', ']', '...', 10) as snippet
         FROM form_index_fts WHERE form_index_fts MATCH ? LIMIT 5`,
        q
      );
      console.log(`[reseed-fts] MATCH '${q}' -> ${rows.length} rows`);
      for (const r of rows) {
        console.log(`  - ${r.form_number} :: ${r.snippet?.slice(0, 160)}`);
      }
    } catch (e) {
      console.warn(`[reseed-fts] MATCH '${q}' failed:`, e);
    }
  }

  console.log('[reseed-fts] Completed successfully.');
}

reseedFts()
  .catch((err) => {
    console.error('[reseed-fts] Failed:', err);
    process.exitCode = 1;
  });
