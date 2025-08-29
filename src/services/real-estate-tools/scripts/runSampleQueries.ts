import 'dotenv/config';
import { databaseManager } from '../database/DatabaseManager';
import { FormQueryProcessor } from '../query-processing/FormQueryProcessor';
import { TrecFormLookupTool } from '../tools/TrecFormLookupTool';

async function main() {
  try {
    // Ensure we use local SQLite unless explicitly set
    process.env.REAL_ESTATE_DB = process.env.REAL_ESTATE_DB || 'sqlite';

    const start = Date.now();
    await databaseManager.initialize();
    const initMs = Date.now() - start;

    const formDb = databaseManager.formIndexDb;
    const queryProcessor = new FormQueryProcessor();
    const tool = new TrecFormLookupTool(queryProcessor, formDb);

    const queries: string[] = [
      'residential contract',
      'contract',
      'residential',
      'seller disclosure',
      'lead paint',
      'flood hazard',
      'inspection',
      'Form T-47',
      'TREC 20-18',
      'TXR 1401',
      'termination of listing',
      'condominium addendum',
    ];

    console.log('=== Real Estate Tools Sample Queries ===');
    console.log(`DB init: ${initMs}ms`);
    console.log(`Total queries: ${queries.length}`);

    for (const q of queries) {
      const input = { query: q, includeChanges: false, includeRelated: false };
      const t0 = Date.now();
      const output = await tool.lookup(input as any);
      const dt = Date.now() - t0;

      console.log('\n--- Query ------------------------------------------');
      console.log(q);
      console.log('--- Output (AI-visible JSON) -----------------------');
      // Print exactly what the AI (caller) would receive
      console.log(JSON.stringify(output, null, 2));
      console.log('--- Timing -----------------------------------------');
      console.log(`${dt}ms`);
    }
  } catch (err: any) {
    console.error('Sample queries run failed:', err?.message || err);
    process.exit(1);
  } finally {
    try { await databaseManager.close(); } catch {}
  }
}

main();
