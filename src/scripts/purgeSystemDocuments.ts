import 'dotenv/config';
import db from '../models';
import logger from '../lib/logger';
import vectorDatabaseService from '../services/ai/rag/vectorDatabaseService';

async function purge() {
  try {
    logger.info('Starting purge of all system documents and vectors...');

    // Fetch all system docs
  const docs = await db.SystemDocument.findAll({ where: { isSystemDocument: true } });
    logger.info(`Found ${docs.length} system documents to delete`);

    // Delete vectors per document (best effort)
    for (const doc of docs) {
      try {
        await vectorDatabaseService.deleteDocumentVectors(doc.documentId);
      } catch (e) {
        logger.warn(`Vector delete failed for ${doc.documentId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // Bulk delete docs
  const deleted = await db.SystemDocument.destroy({ where: { isSystemDocument: true } });
    logger.info(`Deleted ${deleted} system documents`);

    logger.info('Purge completed successfully');
  } catch (error) {
    logger.error('Purge failed', error);
    process.exitCode = 1;
  } finally {
  try { await db.sequelize.close(); } catch (e) {
      // ignore errors on close
    }
  }
}

purge();
