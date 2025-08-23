"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    // Add JSONB column for thinking episodes if not exists
    const table = "messages";
    const column = "thinking_episodes";
    const [results] = await queryInterface.sequelize.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name='${table}' AND column_name='${column}'`
    );
    if (!results || results.length === 0) {
      await queryInterface.addColumn(table, column, {
        type: Sequelize.JSONB,
        allowNull: true,
        defaultValue: []
      });
    }
  },

  async down(queryInterface, Sequelize) {
    const table = "messages";
    const column = "thinking_episodes";
    try {
      await queryInterface.removeColumn(table, column);
    } catch (e) {
      // no-op
    }
  }
};
