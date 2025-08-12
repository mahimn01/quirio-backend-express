/**
 * Migration to add critical performance indexes for Documents table
 * This fixes the catastrophic performance issues in document queries
 */

'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    try {
      // Add composite index for realtor_id + is_rag_enabled (main listing query)
      await queryInterface.addIndex('documents', {
        fields: ['realtor_id', 'is_rag_enabled'],
        name: 'documents_realtor_rag_enabled_idx'
      });

      // Add composite index for id + realtor_id (access verification queries)
      await queryInterface.addIndex('documents', {
        fields: ['id', 'realtor_id'],
        name: 'documents_id_realtor_idx'
      });

      // Add index for realtor_id (general user document queries)
      await queryInterface.addIndex('documents', {
        fields: ['realtor_id'],
        name: 'documents_realtor_idx'
      });

      // Add composite index for realtor_id + document_type (filtered queries)
      await queryInterface.addIndex('documents', {
        fields: ['realtor_id', 'document_type'],
        name: 'documents_realtor_type_idx'
      });

      // Add composite index for realtor_id + upload_date (sorted queries)
      await queryInterface.addIndex('documents', {
        fields: ['realtor_id', 'upload_date'],
        name: 'documents_realtor_upload_date_idx'
      });

      console.log('✅ Added critical performance indexes for Documents table');

    } catch (error) {
      console.error('❌ Error adding document performance indexes:', error);
      throw error;
    }
  },

  down: async (queryInterface, Sequelize) => {
    try {
      // Remove the indexes
      await queryInterface.removeIndex('documents', 'documents_realtor_rag_enabled_idx');
      await queryInterface.removeIndex('documents', 'documents_id_realtor_idx');
      await queryInterface.removeIndex('documents', 'documents_realtor_idx');
      await queryInterface.removeIndex('documents', 'documents_realtor_type_idx');
      await queryInterface.removeIndex('documents', 'documents_realtor_upload_date_idx');

      console.log('✅ Removed document performance indexes');

    } catch (error) {
      console.error('❌ Error removing document performance indexes:', error);
      throw error;
    }
  }
};