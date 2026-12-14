"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "database_row_templates",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            defaultValue: Sequelize.UUIDV4,
            primaryKey: true,
          },
          teamId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "teams", key: "id" },
            onDelete: "CASCADE",
          },
          collectionId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "collections", key: "id" },
            onDelete: "CASCADE",
          },
          name: { type: Sequelize.STRING(255), allowNull: false },
          title: { type: Sequelize.STRING, allowNull: true },
          icon: { type: Sequelize.STRING, allowNull: true },
          values: {
            type: Sequelize.JSONB,
            allowNull: false,
            defaultValue: {},
          },
          templateId: { type: Sequelize.UUID, allowNull: true },
          isDefault: {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: false,
          },
          index: { type: Sequelize.STRING(256), allowNull: true },
          createdById: {
            type: Sequelize.UUID,
            allowNull: true,
            references: { model: "users", key: "id" },
            onDelete: "SET NULL",
          },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );

      await queryInterface.addIndex(
        "database_row_templates",
        ["collectionId"],
        {
          transaction,
        }
      );
    });
  },

  async down(queryInterface) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("database_row_templates", { transaction });
    });
  },
};
