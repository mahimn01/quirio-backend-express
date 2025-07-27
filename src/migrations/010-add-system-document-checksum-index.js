/**
 * Migration to add better indexing for system document checksum lookups
 * This improves performance when checking for duplicate documents
 */

'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    try {
      // Add index for checksum lookups in metadata JSONB column
      await queryInterface.addIndex('system_documents', {
        fields: [
          Sequelize.literal("((metadata->>'checksum'))")
        ],
        name: 'system_documents_metadata_checksum_idx',
        where: {
          is_system_document: true,
          metadata: {
            [Sequelize.Op.ne]: null
          }
        }
      });

      // Add composite index for better query performance
      await queryInterface.addIndex('system_documents', {
        fields: ['is_system_document', 'status', 'created_date'],
        name: 'system_documents_status_created_idx'
      });

      console.log('✅ Added system document checksum and status indexes');

    } catch (error) {
      console.error('❌ Error adding system document indexes:', error);
      throw error;
    }
  },

  down: async (queryInterface, Sequelize) => {
    try {
      // Remove the indexes
      await queryInterface.removeIndex('system_documents', 'system_documents_metadata_checksum_idx');
      await queryInterface.removeIndex('system_documents', 'system_documents_status_created_idx');

      console.log('✅ Removed system document checksum and status indexes');

    } catch (error) {
      console.error('❌ Error removing system document indexes:', error);
      throw error;
    }
  }
};