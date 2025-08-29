'use strict';

/**
 * Migration: Add render_plan column to messages
 * - Type: JSONB
 * - Default: []
 * - Nullable: true
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    // Add column if it does not already exist
    // Some environments may not support IF NOT EXISTS for addColumn, so guard with describeTable
    const table = await queryInterface.describeTable('messages').catch(() => ({}));
    if (!table || !table.render_plan) {
      await queryInterface.addColumn('messages', 'render_plan', {
        type: Sequelize.JSONB,
        allowNull: true,
        defaultValue: [],
        comment: 'Canonical render plan (ordered blocks) used to render streamed assistant messages',
      });
    }
  },

  async down(queryInterface) {
    // Remove column if present
    const table = await queryInterface.describeTable('messages').catch(() => ({}));
    if (table && table.render_plan) {
      await queryInterface.removeColumn('messages', 'render_plan');
    }
  },
};


