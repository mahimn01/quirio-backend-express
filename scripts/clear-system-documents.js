#!/usr/bin/env node

/**
 * Complete System Documents Cleanup Script
 * 
 * This script clears ALL system document data from:
 * 1. PostgreSQL system_documents table
 * 2. Qdrant vector database collection
 * 3. File system processed files tracking
 * 4. Temporary processing files
 * 
 * Run this to prepare for fresh system document loading.
 */

require('dotenv').config();
const { Sequelize } = require('sequelize');
const path = require('path');
const fs = require('fs').promises;

// Database configuration
const sequelize = new Sequelize(
    process.env.DB_NAME || 'quirio_production',
    process.env.DB_USERNAME || 'postgres', 
    process.env.DB_PASSWORD || 'testing',
    {
        host: process.env.DB_HOST || 'localhost',
        port: process.env.DB_PORT || 5432,
        dialect: 'postgres',
        logging: false,
        ssl: process.env.DB_SSL === 'true' ? {
            rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false'
        } : false
    }
);

// Qdrant client setup
const qdrantUrl = process.env.QDRANT_URL;
const qdrantApiKey = process.env.QDRANT_API_KEY;
const qdrantCollection = process.env.QDRANT_COLLECTION || 'real_estate_knowledge';

async function clearDatabase() {
    console.log('🗄️  Clearing system_documents table...');
    
    try {
        // Delete all records from system_documents table
        const result = await sequelize.query(
            'DELETE FROM system_documents WHERE 1=1',
            { type: Sequelize.QueryTypes.DELETE }
        );
        
        console.log(`✅ Deleted ${result} records from system_documents table`);
        
        // Reset sequence if it exists
        try {
            await sequelize.query('ALTER SEQUENCE system_documents_id_seq RESTART WITH 1');
            console.log('✅ Reset system_documents ID sequence');
        } catch (seqError) {
            console.log('ℹ️  No sequence to reset (expected for some DB configurations)');
        }
        
    } catch (error) {
        console.error('❌ Error clearing database:', error.message);
        throw error;
    }
}

async function clearQdrantCollection() {
    console.log('🔍 Clearing Qdrant vector database collection...');
    
    if (!qdrantUrl || !qdrantApiKey) {
        console.log('⚠️  Qdrant not configured, skipping vector database cleanup');
        return;
    }
    
    try {
        // Delete the collection entirely
        const response = await fetch(`${qdrantUrl}/collections/${qdrantCollection}`, {
            method: 'DELETE',
            headers: {
                'api-key': qdrantApiKey,
                'Content-Type': 'application/json'
            }
        });
        
        if (response.ok) {
            console.log(`✅ Deleted Qdrant collection: ${qdrantCollection}`);
        } else {
            const errorText = await response.text();
            console.log(`ℹ️  Collection may not exist: ${response.status} - ${errorText}`);
        }
        
        // Recreate the collection with proper configuration
        const createResponse = await fetch(`${qdrantUrl}/collections/${qdrantCollection}`, {
            method: 'PUT',
            headers: {
                'api-key': qdrantApiKey,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                vectors: {
                    size: 1536,
                    distance: 'Cosine'
                },
                optimizers_config: {
                    default_segment_number: 2
                },
                replication_factor: 1
            })
        });
        
        if (createResponse.ok) {
            console.log(`✅ Recreated Qdrant collection: ${qdrantCollection}`);
        } else {
            const errorText = await createResponse.text();
            console.log(`⚠️  Could not recreate collection: ${createResponse.status} - ${errorText}`);
            console.log('ℹ️  Collection will be recreated when system documents are loaded');
        }
        
    } catch (error) {
        console.error('❌ Error clearing Qdrant collection:', error.message);
        console.log('⚠️  Qdrant cleanup failed, but continuing with other cleanup tasks');
        // Don't throw - continue with other cleanup tasks
    }
}

async function clearFileSystemData() {
    console.log('📁 Clearing file system data...');
    
    const pathsToCheck = [
        // Processed files tracking
        path.join(process.cwd(), 'assets', 'system-documents', '.processed-files.json'),
        
        // Uploads system documents
        path.join(process.cwd(), 'uploads', 'system-documents'),
        
        // Temp files
        path.join(process.cwd(), 'uploads', 'temp'),
        
        // Data directory documents
        path.join(process.cwd(), 'data', 'documents')
    ];
    
    for (const filePath of pathsToCheck) {
        try {
            const stats = await fs.stat(filePath);
            
            if (stats.isFile()) {
                await fs.unlink(filePath);
                console.log(`✅ Deleted file: ${filePath}`);
            } else if (stats.isDirectory()) {
                const files = await fs.readdir(filePath);
                for (const file of files) {
                    const fullPath = path.join(filePath, file);
                    const fileStats = await fs.stat(fullPath);
                    
                    if (fileStats.isFile()) {
                        await fs.unlink(fullPath);
                        console.log(`✅ Deleted: ${fullPath}`);
                    }
                }
                console.log(`✅ Cleared directory: ${filePath}`);
            }
        } catch (error) {
            if (error.code === 'ENOENT') {
                console.log(`ℹ️  Path not found (expected): ${filePath}`);
            } else {
                console.error(`❌ Error clearing ${filePath}:`, error.message);
            }
        }
    }
    
    // Create fresh .processed-files.json
    const processedFilesPath = path.join(process.cwd(), 'assets', 'system-documents', '.processed-files.json');
    try {
        await fs.mkdir(path.dirname(processedFilesPath), { recursive: true });
        await fs.writeFile(processedFilesPath, '{}');
        console.log('✅ Created fresh .processed-files.json');
    } catch (error) {
        console.error('❌ Error creating .processed-files.json:', error.message);
    }
}

async function main() {
    console.log('🧹 Starting complete system documents cleanup...\n');
    
    try {
        // Test database connection
        await sequelize.authenticate();
        console.log('✅ Database connection established\n');
        
        // Perform cleanup in sequence
        await clearDatabase();
        console.log('');
        
        await clearQdrantCollection();
        console.log('');
        
        await clearFileSystemData();
        console.log('');
        
        console.log('🎉 System documents cleanup completed successfully!');
        console.log('📝 Ready for fresh system document loading.');
        
    } catch (error) {
        console.error('\n❌ Cleanup failed:', error.message);
        process.exit(1);
    } finally {
        await sequelize.close();
    }
}

// Run the cleanup
main();