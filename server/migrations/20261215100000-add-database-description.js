"use strict";

/**
 * Adds a short plain text description to databases. Existing databases have
 * no description.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn("databases", "description", {
      type: Sequelize.TEXT,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn("databases", "description");
  },
};
