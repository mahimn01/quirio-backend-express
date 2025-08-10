import 'dotenv/config';
import db from '../models';
import logger from '../lib/logger';

async function run() {
  try {
    logger.info('Starting backfill of SystemDocument.fileReference to metadata.contentHash');
    const docs = await db.SystemDocument.findAll({ where: { isSystemDocument: true } });
    let updated = 0;
    for (const doc of docs) {
      try {
        const contentHash = doc.metadata?.contentHash || doc.metadata?.md5Hash || doc.metadata?.checksum;
        if (contentHash && doc.fileReference !== contentHash) {
          await doc.update({ fileReference: contentHash });
          updated++;
        }
      } catch (e) {
        logger.warn(`Backfill skip ${doc.id}: ${(e as Error).message}`);
      }
    }
    logger.info(`Backfill complete. Updated ${updated}/${docs.length} system documents.`);
  } catch (error) {
    logger.error('Backfill failed', error);
    process.exitCode = 1;
  } finally {
    try { await db.sequelize.close(); } catch { /* ignore close errors */ }
  }
}

run();
