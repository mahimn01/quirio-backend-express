'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    console.log('🔄 Migration placeholder - phone constraints moved to later migration');
    console.log('📝 This migration was replaced by 20250119000001-add-partial-phone-constraints.js');
    console.log('✅ No-op migration completed (constraints handled elsewhere)');
    return Promise.resolve();
  },

  async down(queryInterface, Sequelize) {
    console.log('📝 Rolling back no-op migration (no action needed)');
    return Promise.resolve();
  }
};