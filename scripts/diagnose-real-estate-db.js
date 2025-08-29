#!/usr/bin/env node
/*
  Diagnostic script for Real Estate Tools SQLite DB
  - Prints counts, sample forms, supersession stats
  - Verifies FTS5 schema/options and triggers
  - Checks FTS/base row alignment and sample search
*/

const path = require('path');
const fs = require('fs');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');

(async () => {
  const dbPath = path.join(process.cwd(), 'data', 'real-estate-tools.db');
  console.log('🔎 Diagnosing Real Estate Tools DB');
  console.log('DB Path:', dbPath);
  if (!fs.existsSync(dbPath)) {
    console.error('❌ Database file not found at', dbPath);
    process.exit(1);
  }

  const db = await open({ filename: dbPath, driver: sqlite3.Database });
  try {
    await db.exec('PRAGMA foreign_keys = ON');
    await db.exec('PRAGMA journal_mode = WAL');

    // Basic counts
    const [{ cnt: formCount }] = await db.all('SELECT COUNT(*) AS cnt FROM form_index');
    console.log(`\n📦 Forms in form_index: ${formCount}`);

    // Sample forms
    const sample = await db.all(
      `SELECT form_number, title, purpose, COALESCE(superseded_by, '') AS superseded_by
       FROM form_index
       ORDER BY form_number
       LIMIT 20`
    );
    console.log('\n📝 Sample forms (first 20 by form_number):');
    sample.forEach(r => console.log(` - ${r.form_number} :: ${r.title} :: ${r.purpose}${r.superseded_by ? ' (superseded_by: ' + r.superseded_by + ')' : ''}`));

    // Supersession stats
    const [{ cnt: supersededCount }] = await db.all(
      `SELECT COUNT(*) AS cnt FROM form_index WHERE superseded_by IS NOT NULL AND superseded_by <> ''`
    );
    console.log(`\n♻️ Superseded forms: ${supersededCount}`);
    if (supersededCount > 0) {
      const pairs = await db.all(
        `SELECT form_number AS old_form, superseded_by AS new_form, title
         FROM form_index
         WHERE superseded_by IS NOT NULL AND superseded_by <> ''
         ORDER BY old_form
         LIMIT 20`
      );
      console.log('  ▶️ Examples (old_form -> new_form):');
      pairs.forEach(p => console.log(`   - ${p.old_form} -> ${p.new_form} (${p.title})`));
    }

    // FTS table presence and schema
    const ftsInfo = await db.all("SELECT name, sql FROM sqlite_master WHERE type='table' AND name='form_index_fts'");
    if (ftsInfo.length === 0) {
      console.warn('\n⚠️ FTS table form_index_fts not found.');
    } else {
      const ftsSql = ftsInfo[0].sql || '';
      console.log('\n🔤 FTS5 table definition found. Tokenizer/prefix present?:', /tokenize=/i.test(ftsSql) && /prefix=/i.test(ftsSql));
      const cols = await db.all('PRAGMA table_info(form_index_fts);');
      console.log('   FTS columns:', cols.map(c => c.name).join(', '));
      const hasUsedFor = cols.some(c => c.name === 'used_for');
      console.log('   Includes used_for:', hasUsedFor);
    }

    // Triggers
    const triggers = await db.all("SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'form_index_%'");
    const triggerNames = triggers.map(t => t.name).sort();
    console.log('\n⏱️ Triggers on form_index:', triggerNames.length ? triggerNames.join(', ') : '(none)');

    // Alignment check between base and FTS (row counts)
    const [{ cnt: ftsCount }] = await db.all('SELECT COUNT(*) AS cnt FROM form_index_fts');
    console.log(`\n🧮 Row alignment: base=${formCount}, fts=${ftsCount}, diff=${formCount - ftsCount}`);

    // Sample FTS search
    try {
      const sampleQuery = 'contract* AND residential*';
      const rows = await db.all(
        `SELECT fi.form_number, fi.title, bm25(form_index_fts) AS rank
         FROM form_index_fts
         JOIN form_index fi ON fi.rowid = form_index_fts.rowid
         WHERE form_index_fts MATCH ?
           AND (fi.superseded_by IS NULL OR fi.superseded_by = '')
         ORDER BY rank ASC
         LIMIT 10`,
        [sampleQuery]
      );
      console.log('\n🔍 Sample FTS search (contract residential):');
      rows.forEach(r => console.log(` - ${r.form_number} :: ${r.title} (rank=${r.rank?.toFixed?.(3) ?? r.rank})`));
    } catch (e) {
      console.warn('\n⚠️ Sample FTS search failed:', e.message);
    }

    console.log('\n✅ Diagnostics complete.');
  } catch (e) {
    console.error('❌ Diagnostic error:', e);
    process.exit(1);
  } finally {
    try { await db.close(); } catch {}
  }
})();
