/* eslint-disable @typescript-eslint/no-var-requires */
'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('message_events', {
      id: {
        type: Sequelize.UUID,
        allowNull: false,
        primaryKey: true,
        defaultValue: Sequelize.literal('gen_random_uuid()')
      },
      message_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      chat_id: {
        type: Sequelize.UUID,
        allowNull: false,
      },
      event_type: {
        type: Sequelize.STRING,
        allowNull: false,
      },
      payload: {
        type: Sequelize.JSONB,
        allowNull: false,
        defaultValue: {}
      },
      sequence: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.fn('now')
      },
    });
    await queryInterface.addIndex('message_events', ['message_id']);
    await queryInterface.addIndex('message_events', ['chat_id']);
    await queryInterface.addIndex('message_events', ['event_type']);
    await queryInterface.addIndex('message_events', ['sequence']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('message_events');
  }
};
