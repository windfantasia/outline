"use strict";

/**
 * Adds the automations of databases, the record of each run of an automation,
 * and the calendar feeds that publish a calendar view as an iCalendar file.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.createTable(
        "database_automations",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            defaultValue: Sequelize.UUIDV4,
            primaryKey: true,
          },
          databaseId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "databases", key: "documentId" },
            onDelete: "CASCADE",
          },
          teamId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "teams", key: "id" },
            onDelete: "CASCADE",
          },
          createdById: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "users", key: "id" },
            onDelete: "CASCADE",
          },
          name: { type: Sequelize.STRING(255), allowNull: false },
          enabled: {
            type: Sequelize.BOOLEAN,
            allowNull: false,
            defaultValue: true,
          },
          trigger: { type: Sequelize.JSONB, allowNull: false },
          actions: {
            type: Sequelize.JSONB,
            allowNull: false,
            defaultValue: [],
          },
          index: { type: Sequelize.STRING(256), allowNull: true },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );
      await queryInterface.addIndex("database_automations", ["databaseId"], {
        transaction,
      });

      await queryInterface.createTable(
        "database_automation_runs",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            defaultValue: Sequelize.UUIDV4,
            primaryKey: true,
          },
          automationId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "database_automations", key: "id" },
            onDelete: "CASCADE",
          },
          eventId: { type: Sequelize.UUID, allowNull: false },
          status: { type: Sequelize.STRING(20), allowNull: false },
          error: { type: Sequelize.STRING(500), allowNull: true },
          createdAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );
      await queryInterface.addIndex(
        "database_automation_runs",
        ["automationId", "eventId"],
        {
          name: "database_automation_runs_automation_id_event_id",
          unique: true,
          transaction,
        }
      );
      await queryInterface.addIndex("database_automation_runs", ["createdAt"], {
        transaction,
      });

      await queryInterface.createTable(
        "database_calendar_feeds",
        {
          id: {
            type: Sequelize.UUID,
            allowNull: false,
            defaultValue: Sequelize.UUIDV4,
            primaryKey: true,
          },
          databaseId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "databases", key: "documentId" },
            onDelete: "CASCADE",
          },
          viewId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "database_views", key: "id" },
            onDelete: "CASCADE",
          },
          userId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "users", key: "id" },
            onDelete: "CASCADE",
          },
          teamId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "teams", key: "id" },
            onDelete: "CASCADE",
          },
          tokenHash: {
            type: Sequelize.STRING(64),
            allowNull: false,
            unique: true,
          },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );
      await queryInterface.addIndex(
        "database_calendar_feeds",
        ["userId", "viewId"],
        {
          name: "database_calendar_feeds_user_id_view_id",
          unique: true,
          transaction,
        }
      );
    });
  },

  async down(queryInterface) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("database_calendar_feeds", {
        transaction,
      });
      await queryInterface.dropTable("database_automation_runs", {
        transaction,
      });
      await queryInterface.dropTable("database_automations", { transaction });
    });
  },
};
