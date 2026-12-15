"use strict";

/**
 * Moves databases from collections to documents: a database is a document
 * with a row in "databases", and its rows are the documents nested under it.
 * Properties, views, row templates and values belonged to a collection and are
 * removed, as they cannot be assigned to a document.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of [
        "document_property_values",
        "database_row_templates",
        "database_views",
        "database_properties",
      ]) {
        await queryInterface.bulkDelete(table, {}, { transaction });
      }

      await queryInterface.createTable(
        "databases",
        {
          documentId: {
            type: Sequelize.UUID,
            allowNull: false,
            primaryKey: true,
            references: { model: "documents", key: "id" },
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
            allowNull: true,
            references: { model: "users", key: "id" },
            onDelete: "SET NULL",
          },
          createdAt: { type: Sequelize.DATE, allowNull: false },
          updatedAt: { type: Sequelize.DATE, allowNull: false },
        },
        { transaction }
      );
      await queryInterface.addIndex("databases", ["teamId"], { transaction });

      // Indexes that include the column are dropped with it.
      for (const table of [
        "database_properties",
        "database_views",
        "database_row_templates",
        "document_property_values",
      ]) {
        await queryInterface.removeColumn(table, "collectionId", {
          transaction,
        });
        await queryInterface.addColumn(
          table,
          "databaseId",
          {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "databases", key: "documentId" },
            onDelete: "CASCADE",
          },
          { transaction }
        );
      }

      await queryInterface.addIndex(
        "database_properties",
        ["databaseId", "name"],
        {
          name: "database_properties_database_id_name",
          unique: true,
          where: { deletedAt: null },
          transaction,
        }
      );
      await queryInterface.addIndex("database_views", ["databaseId"], {
        transaction,
      });
      await queryInterface.addIndex("database_row_templates", ["databaseId"], {
        transaction,
      });
      await queryInterface.addIndex(
        "document_property_values",
        ["databaseId", "propertyId", "valueDateStart", "valueDateEnd"],
        { name: "document_property_values_dates", transaction }
      );
      await queryInterface.addIndex(
        "document_property_values",
        ["databaseId", "propertyId", "valueNumber"],
        { name: "document_property_values_number", transaction }
      );
    });
  },

  async down(queryInterface, Sequelize) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of [
        "document_property_values",
        "database_row_templates",
        "database_views",
        "database_properties",
      ]) {
        await queryInterface.bulkDelete(table, {}, { transaction });
      }

      for (const table of [
        "database_properties",
        "database_views",
        "database_row_templates",
        "document_property_values",
      ]) {
        await queryInterface.removeColumn(table, "databaseId", {
          transaction,
        });
        await queryInterface.addColumn(
          table,
          "collectionId",
          {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "collections", key: "id" },
            onDelete: "CASCADE",
          },
          { transaction }
        );
      }

      await queryInterface.addIndex(
        "database_properties",
        ["collectionId", "name"],
        {
          name: "database_properties_collection_id_name",
          unique: true,
          where: { deletedAt: null },
          transaction,
        }
      );
      await queryInterface.addIndex("database_views", ["collectionId"], {
        transaction,
      });
      await queryInterface.addIndex(
        "database_row_templates",
        ["collectionId"],
        { transaction }
      );
      await queryInterface.addIndex(
        "document_property_values",
        ["collectionId", "propertyId", "valueDateStart", "valueDateEnd"],
        { name: "document_property_values_dates", transaction }
      );
      await queryInterface.addIndex(
        "document_property_values",
        ["collectionId", "propertyId", "valueNumber"],
        { name: "document_property_values_number", transaction }
      );

      await queryInterface.dropTable("databases", { transaction });
    });
  },
};
