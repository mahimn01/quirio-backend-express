'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    // Create table for caching LlamaParse processing results
    await queryInterface.createTable('DocumentParseCache', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
        allowNull: false
      },
      
      // Link to original document
      documentId: {
        type: Sequelize.UUID,
        allowNull: false,
        references: {
          model: 'documents',
          key: 'id'
        },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      
      // File integrity checking
      fileHash: {
        type: Sequelize.STRING,
        allowNull: false,
        comment: 'SHA-256 hash of the original file for integrity verification'
      },
      
      fileSize: {
        type: Sequelize.BIGINT,
        allowNull: false,
        comment: 'Original file size in bytes'
      },
      
      fileName: {
        type: Sequelize.STRING,
        allowNull: false,
        comment: 'Original filename for reference'
      },
      
      mimeType: {
        type: Sequelize.STRING,
        allowNull: false,
        comment: 'MIME type of the original file'
      },
      
      // Processing metadata
      parsingMethod: {
        type: Sequelize.ENUM('llama_parse', 'pdf_parse', 'excel_js', 'mammoth', 'word_extractor', 'fs_read'),
        allowNull: false,
        defaultValue: 'llama_parse',
        comment: 'Method used to parse the document'
      },
      
      parsingVersion: {
        type: Sequelize.STRING,
        allowNull: true,
        comment: 'Version of the parsing library/service used'
      },
      
      // Parsed content storage
      extractedText: {
        type: Sequelize.TEXT('long'),
        allowNull: true,
        comment: 'Full extracted text content from the document'
      },
      
      extractedImages: {
        type: Sequelize.JSON,
        allowNull: true,
        comment: 'Array of extracted image objects with base64 data and metadata'
      },
      
      // Processing statistics
      processingTimeMs: {
        type: Sequelize.INTEGER,
        allowNull: true,
        comment: 'Time taken to process the document in milliseconds'
      },
      
      textLength: {
        type: Sequelize.INTEGER,
        allowNull: true,
        comment: 'Length of extracted text in characters'
      },
      
      imageCount: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
        comment: 'Number of images extracted from the document'
      },
      
      // Quality metrics
      confidenceScore: {
        type: Sequelize.FLOAT,
        allowNull: true,
        comment: 'Confidence score of the parsing quality (0-1)'
      },
      
      // Enterprise features
      cacheHitCount: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
        comment: 'Number of times this cached result was used'
      },
      
      lastAccessedAt: {
        type: Sequelize.DATE,
        allowNull: true,
        comment: 'Timestamp of when this cache entry was last accessed'
      },
      
      // Error handling
      processingErrors: {
        type: Sequelize.JSON,
        allowNull: true,
        comment: 'Array of errors encountered during processing'
      },
      
      isValid: {
        type: Sequelize.BOOLEAN,
        defaultValue: true,
        comment: 'Whether this cache entry is valid and usable'
      },
      
      // Timestamps
      createdAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW
      },
      
      updatedAt: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.NOW
      }
    });
    
    // Create indexes for optimal performance
    await queryInterface.addIndex('DocumentParseCache', ['documentId'], {
      name: 'idx_document_parse_cache_document_id'
    });
    
    await queryInterface.addIndex('DocumentParseCache', ['fileHash'], {
      name: 'idx_document_parse_cache_file_hash'
    });
    
    await queryInterface.addIndex('DocumentParseCache', ['parsingMethod'], {
      name: 'idx_document_parse_cache_parsing_method'
    });
    
    await queryInterface.addIndex('DocumentParseCache', ['isValid', 'createdAt'], {
      name: 'idx_document_parse_cache_valid_created'
    });
    
    // Composite index for cache lookups
    await queryInterface.addIndex('DocumentParseCache', ['documentId', 'fileHash', 'isValid'], {
      name: 'idx_document_parse_cache_lookup'
    });
    
    // Index for cache cleanup operations
    await queryInterface.addIndex('DocumentParseCache', ['lastAccessedAt', 'cacheHitCount'], {
      name: 'idx_document_parse_cache_cleanup'
    });
  },

  async down(queryInterface, Sequelize) {
    // Drop all indexes first
    await queryInterface.removeIndex('DocumentParseCache', 'idx_document_parse_cache_document_id');
    await queryInterface.removeIndex('DocumentParseCache', 'idx_document_parse_cache_file_hash');
    await queryInterface.removeIndex('DocumentParseCache', 'idx_document_parse_cache_parsing_method');
    await queryInterface.removeIndex('DocumentParseCache', 'idx_document_parse_cache_valid_created');
    await queryInterface.removeIndex('DocumentParseCache', 'idx_document_parse_cache_lookup');
    await queryInterface.removeIndex('DocumentParseCache', 'idx_document_parse_cache_cleanup');
    
    // Drop the table
    await queryInterface.dropTable('DocumentParseCache');
  }
};