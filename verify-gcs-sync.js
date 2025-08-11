// verify-gcs-sync.js
// Verify that all GCS documents are synced to the database

const { Storage } = require('@google-cloud/storage');
const db = require('./dist/models/index.js').default;

async function verifyGcsSync() {
    try {
        console.log('🔍 Verifying GCS to Database sync...\n');
        
        // Initialize GCS client
        const storage = new Storage();
        const bucketName = process.env.SYSTEM_DOCS_BUCKET || 'quirio-system-documents';
        const bucket = storage.bucket(bucketName);
        
        console.log(`📂 Checking bucket: ${bucketName}`);
        
        // Get all files from GCS
        const [files] = await bucket.getFiles();
        const gcsFiles = files.filter(file => 
            file.name.endsWith('.pdf') && 
            !file.name.includes('/.') && 
            file.size > 0
        );
        
        console.log(`📋 GCS PDF files found: ${gcsFiles.length}`);
        
        // Get all system documents from database
        const dbDocs = await db.sequelize.query(`
            SELECT 
                document_id,
                title,
                file_reference,
                metadata
            FROM system_documents 
            WHERE is_system_document = true
        `, { type: db.sequelize.QueryTypes.SELECT });
        
        console.log(`📋 Database system documents: ${dbDocs.length}`);
        console.log(`📊 Difference: ${gcsFiles.length - dbDocs.length} documents\n`);
        
        // Create lookup maps
        const dbByHash = new Map();
        const dbByPath = new Map();
        
        dbDocs.forEach(doc => {
            const metadata = typeof doc.metadata === 'string' ? JSON.parse(doc.metadata) : doc.metadata;
            
            // Index by various hash fields
            if (metadata.contentHash) dbByHash.set(metadata.contentHash, doc);
            if (metadata.md5Hash) dbByHash.set(metadata.md5Hash, doc);
            if (metadata.etag) dbByHash.set(metadata.etag, doc);
            if (doc.file_reference) dbByHash.set(doc.file_reference, doc);
            
            // Index by path
            if (metadata.cloudPath) dbByPath.set(metadata.cloudPath, doc);
        });
        
        console.log('🔍 Analyzing missing documents...\n');
        
        const missingDocs = [];
        const foundDocs = [];
        
        for (const file of gcsFiles) {
            const filePath = file.name;
            const metadata = file.metadata;
            const contentHash = metadata.md5Hash || metadata.crc32c || metadata.etag;
            
            // Check if document exists in database by hash or path
            const foundByHash = contentHash ? dbByHash.get(contentHash) : null;
            const foundByPath = dbByPath.get(filePath);
            
            if (foundByHash || foundByPath) {
                foundDocs.push({
                    gcsPath: filePath,
                    hash: contentHash,
                    foundBy: foundByHash ? 'hash' : 'path',
                    dbDocId: (foundByHash || foundByPath).document_id
                });
            } else {
                missingDocs.push({
                    gcsPath: filePath,
                    hash: contentHash,
                    size: file.size,
                    updated: metadata.updated
                });
            }
        }
        
        console.log(`✅ Documents found in DB: ${foundDocs.length}`);
        console.log(`❌ Documents missing from DB: ${missingDocs.length}`);
        
        if (missingDocs.length > 0) {
            console.log('\n📋 Missing documents:');
            missingDocs.slice(0, 10).forEach((doc, i) => {
                console.log(`   ${i + 1}. ${doc.gcsPath.split('/').pop()}`);
                console.log(`      Path: ${doc.gcsPath}`);
                console.log(`      Hash: ${doc.hash ? doc.hash.substring(0, 12) + '...' : 'N/A'}`);
                console.log(`      Size: ${Math.round(doc.size / 1024)}KB`);
            });
            
            if (missingDocs.length > 10) {
                console.log(`   ... and ${missingDocs.length - 10} more documents`);
            }
        }
        
        // Check for potential sync issues
        console.log('\n🔧 Recommendations:');
        
        if (missingDocs.length === 0) {
            console.log('   ✅ All GCS documents are synced to database!');
            console.log('   📋 The growing RAG queue total is due to duplicate entries, not missing docs');
        } else if (missingDocs.length < 10) {
            console.log('   🔄 Run system document initialization to sync missing documents');
            console.log('   📋 Missing count is small - likely recent additions or sync interruption');
        } else {
            console.log('   ⚠️  Significant number of documents missing - investigate sync process');
            console.log('   🔄 Consider running full system document reinitialization');
        }
        
        return {
            gcsCount: gcsFiles.length,
            dbCount: dbDocs.length,
            missingCount: missingDocs.length,
            foundCount: foundDocs.length,
            missingDocs: missingDocs.slice(0, 20) // Return first 20 for detailed analysis
        };
        
    } catch (error) {
        console.error('❌ Verification failed:', error);
        throw error;
    }
}

// Run verification if called directly
if (require.main === module) {
    verifyGcsSync()
        .then((result) => {
            console.log('\n✨ Verification completed!');
            console.log(`📊 Final tally: ${result.foundCount}/${result.gcsCount} documents synced`);
            process.exit(result.missingCount === 0 ? 0 : 1);
        })
        .catch((error) => {
            console.error('\n💥 Verification failed:', error);
            process.exit(1);
        });
}

module.exports = { verifyGcsSync };