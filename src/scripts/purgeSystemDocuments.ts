import 'dotenv/config';
import db from '../models';
import logger from '../lib/logger';
import vectorDatabaseService from '../services/ai/rag/vectorDatabaseService';

async function purge() {
  try {
    logger.info('🔥 Starting comprehensive purge: System documents, vectors, and RAG queue...');

    // Fetch all system docs
    const docs = await db.SystemDocument.findAll({ where: { isSystemDocument: true } });
    logger.info(`📋 Found ${docs.length} system documents to delete`);

    // Delete vectors per document (best effort)
    logger.info('🗑️ Deleting vectors from Qdrant...');
    for (const doc of docs) {
      try {
        logger.info(`Deleting all vectors for document ${doc.documentId}`);
        await vectorDatabaseService.deleteDocumentVectors(doc.documentId);
        logger.info(`Successfully deleted vectors for document ${doc.documentId}`);
      } catch (e) {
        logger.warn(`Vector delete failed for ${doc.documentId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // CRITICAL: Delete any orphaned system document vectors
    logger.info('🧹 Cleaning up any orphaned system document vectors...');
    try {
      // Delete ALL vectors where source = 'system' (catches orphaned vectors)
      await vectorDatabaseService.getClient().delete(vectorDatabaseService.getCollectionName(), {
        wait: true,
        filter: {
          must: [
            {
              key: 'metadata.source',
              match: {
                value: 'system',
              },
            },
          ],
        },
      });
      logger.info('✅ Cleaned up orphaned system vectors');
    } catch (orphanError) {
      logger.warn('Could not clean orphaned vectors:', orphanError);
    }

    // Delete RAG processing queue entries
    logger.info('🧹 Cleaning RAG processing queue...');
    try {
      const queueDeleted = await db.RagProcessingQueue.destroy({ 
        where: { documentType: 'system' },
        truncate: false
      });
      logger.info(`🗑️ Deleted ${queueDeleted} RAG queue entries`);
    } catch (queueError) {
      logger.warn('Could not clean RAG queue (table may not exist yet):', queueError);
    }

    // Bulk delete system documents
    logger.info('🗑️ Deleting system documents from database...');
    const deleted = await db.SystemDocument.destroy({ where: { isSystemDocument: true } });
    logger.info(`✅ Deleted ${deleted} system documents`);

    logger.info('🎉 Comprehensive purge completed successfully');
    logger.info('📊 Summary:');
    logger.info(`   - System documents: ${deleted} deleted`);
    logger.info(`   - Vector entries: ${docs.length} processed`);
    logger.info(`   - RAG queue: cleaned`);
    
  } catch (error) {
    logger.error('❌ Purge failed', error);
    process.exitCode = 1;
  } finally {
    try { 
      await db.sequelize.close(); 
    } catch (e) {
      // ignore errors on close
    }
  }
}

purge();
