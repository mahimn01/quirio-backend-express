'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('support_requests', {
      id: {
        type: Sequelize.UUID,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      },
      user_id: {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: 'users', key: 'id' },
        onDelete: 'CASCADE',
      },
      subject: { type: Sequelize.STRING, allowNull: false },
      message: { type: Sequelize.TEXT, allowNull: false },
      urgency: { type: Sequelize.ENUM('low', 'medium', 'high'), allowNull: false, defaultValue: 'low' },
      contact_email: { type: Sequelize.STRING, allowNull: true },
      contact_phone: { type: Sequelize.STRING, allowNull: true },
      metadata: { type: Sequelize.JSONB, allowNull: false, defaultValue: {} },
      status: { type: Sequelize.ENUM('open', 'in_progress', 'resolved'), allowNull: false, defaultValue: 'open' },
      created_at: { type: Sequelize.DATE, defaultValue: Sequelize.NOW },
      updated_at: { type: Sequelize.DATE, defaultValue: Sequelize.NOW },
    });

    try {
      await queryInterface.addIndex('support_requests', ['user_id']);
      await queryInterface.addIndex('support_requests', ['urgency']);
      await queryInterface.addIndex('support_requests', ['status']);
    } catch (e) {}
  },
  async down(queryInterface, Sequelize) {
    await queryInterface.dropTable('support_requests');
  },
};
