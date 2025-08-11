// cleanup-duplicate-rag-entries.js
// Cleanup script for duplicate RAG queue entries

const db = require('./dist/models/index.js').default;

async function cleanupDuplicateRagEntries() {
    try {
        console.log('🧹 Starting cleanup of duplicate RAG queue entries...\n');
        
        // Get statistics before cleanup
        const beforeStats = await db.sequelize.query(`
            SELECT 
                status, 
                COUNT(*) as count 
            FROM rag_processing_queue 
            GROUP BY status 
            ORDER BY count DESC
        `, { type: db.sequelize.QueryTypes.SELECT });
        
        console.log('📊 Before cleanup:');
        beforeStats.forEach(stat => console.log(`   ${stat.status}: ${stat.count}`));
        
        // Find duplicate document_id entries
        const duplicates = await db.sequelize.query(`
            SELECT 
                document_id, 
                operation,
                COUNT(*) as count
            FROM rag_processing_queue 
            GROUP BY document_id, operation 
            HAVING COUNT(*) > 1 
            ORDER BY count DESC
        `, { type: db.sequelize.QueryTypes.SELECT });
        
        console.log(`\n🔍 Found ${duplicates.length} documents with duplicate entries`);
        
        let totalCleaned = 0;
        
        for (const duplicate of duplicates) {
            console.log(`\n📋 Processing ${duplicate.document_id} (${duplicate.count} entries)`);
            
            // Get all entries for this document
            const entries = await db.sequelize.query(`
                SELECT 
                    id, 
                    status, 
                    retry_count,
                    created_at,
                    last_error
                FROM rag_processing_queue 
                WHERE document_id = :documentId 
                    AND operation = :operation
                ORDER BY 
                    CASE status 
                        WHEN 'completed' THEN 1
                        WHEN 'pending' THEN 2  
                        WHEN 'processing' THEN 3
                        WHEN 'failed' THEN 4
                        ELSE 5 
                    END,
                    created_at DESC
            `, { 
                replacements: { 
                    documentId: duplicate.document_id, 
                    operation: duplicate.operation 
                },
                type: db.sequelize.QueryTypes.SELECT 
            });
            
            // Keep the best entry (completed first, then most recent pending)
            const entryToKeep = entries[0];
            const entriesToRemove = entries.slice(1);
            
            console.log(`   ✅ Keeping: ${entryToKeep.id} (${entryToKeep.status})`);
            
            for (const entry of entriesToRemove) {
                console.log(`   🗑️  Removing: ${entry.id} (${entry.status})`);
                await db.sequelize.query(`
                    DELETE FROM rag_processing_queue WHERE id = :id
                `, { 
                    replacements: { id: entry.id },
                    type: db.sequelize.QueryTypes.DELETE 
                });
                totalCleaned++;
            }
        }
        
        // Get statistics after cleanup
        const afterStats = await db.sequelize.query(`
            SELECT 
                status, 
                COUNT(*) as count 
            FROM rag_processing_queue 
            GROUP BY status 
            ORDER BY count DESC
        `, { type: db.sequelize.QueryTypes.SELECT });
        
        console.log(`\n📊 After cleanup:`);
        afterStats.forEach(stat => console.log(`   ${stat.status}: ${stat.count}`));
        
        const totalAfter = afterStats.reduce((sum, stat) => sum + parseInt(stat.count), 0);
        
        console.log(`\n🎉 Cleanup completed!`);
        console.log(`   📋 Documents with duplicates: ${duplicates.length}`);
        console.log(`   🗑️  Duplicate entries removed: ${totalCleaned}`);
        console.log(`   📈 Total entries after cleanup: ${totalAfter}`);
        
        if (totalAfter <= 456) {
            console.log(`   ✅ Queue size now matches expected GCS document count (≤456)!`);
        } else {
            console.log(`   ⚠️  Queue size still above GCS count - may need further investigation`);
        }
        
    } catch (error) {
        console.error('❌ Cleanup failed:', error);
        throw error;
    }
}

// Run cleanup if called directly
if (require.main === module) {
    cleanupDuplicateRagEntries()
        .then(() => {
            console.log('\n✨ Cleanup script completed successfully!');
            process.exit(0);
        })
        .catch((error) => {
            console.error('\n💥 Cleanup script failed:', error);
            process.exit(1);
        });
}

module.exports = { cleanupDuplicateRagEntries };