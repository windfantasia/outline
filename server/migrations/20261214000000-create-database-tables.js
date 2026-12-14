"use strict";

module.exports = {
  async up(queryInterface, Sequelize) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      const id = {
        type: Sequelize.UUID,
        allowNull: false,
        defaultValue: Sequelize.UUIDV4,
        primaryKey: true,
      };
      const teamId = {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: "teams", key: "id" },
        onDelete: "CASCADE",
      };
      const collectionId = {
        type: Sequelize.UUID,
        allowNull: false,
        references: { model: "collections", key: "id" },
        onDelete: "CASCADE",
      };
      const user = {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
      };
      const timestamp = { type: Sequelize.DATE, allowNull: false };

      await queryInterface.createTable(
        "database_properties",
        {
          id,
          teamId,
          collectionId,
          name: { type: Sequelize.STRING(100), allowNull: false },
          type: { type: Sequelize.STRING(20), allowNull: false },
          options: {
            type: Sequelize.JSONB,
            allowNull: false,
            defaultValue: {},
          },
          index: { type: Sequelize.STRING(256), allowNull: true },
          createdById: user,
          createdAt: timestamp,
          updatedAt: timestamp,
          deletedAt: { type: Sequelize.DATE, allowNull: true },
        },
        { transaction }
      );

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
      await queryInterface.addIndex("database_properties", ["teamId"], {
        transaction,
      });
      await queryInterface.addIndex("database_properties", ["deletedAt"], {
        where: { deletedAt: { [Sequelize.Op.ne]: null } },
        transaction,
      });

      await queryInterface.createTable(
        "database_views",
        {
          id,
          teamId,
          collectionId,
          name: { type: Sequelize.STRING(100), allowNull: false },
          type: { type: Sequelize.STRING(20), allowNull: false },
          config: {
            type: Sequelize.JSONB,
            allowNull: false,
            defaultValue: {},
          },
          index: { type: Sequelize.STRING(256), allowNull: true },
          createdById: user,
          createdAt: timestamp,
          updatedAt: timestamp,
          deletedAt: { type: Sequelize.DATE, allowNull: true },
        },
        { transaction }
      );

      await queryInterface.addIndex("database_views", ["collectionId"], {
        transaction,
      });
      await queryInterface.addIndex("database_views", ["teamId"], {
        transaction,
      });

      await queryInterface.createTable(
        "document_property_values",
        {
          id,
          teamId,
          collectionId,
          documentId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "documents", key: "id" },
            onDelete: "CASCADE",
          },
          propertyId: {
            type: Sequelize.UUID,
            allowNull: false,
            references: { model: "database_properties", key: "id" },
            onDelete: "CASCADE",
          },
          value: { type: Sequelize.JSONB, allowNull: false },
          valueText: { type: Sequelize.TEXT, allowNull: true },
          valueNumber: { type: Sequelize.DOUBLE, allowNull: true },
          valueBoolean: { type: Sequelize.BOOLEAN, allowNull: true },
          valueDateStart: { type: Sequelize.DATE, allowNull: true },
          valueDateEnd: { type: Sequelize.DATE, allowNull: true },
          valueIds: {
            type: Sequelize.ARRAY(Sequelize.UUID),
            allowNull: true,
          },
          updatedById: user,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        { transaction }
      );

      await queryInterface.addIndex(
        "document_property_values",
        ["documentId", "propertyId"],
        {
          name: "document_property_values_document_id_property_id",
          unique: true,
          transaction,
        }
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
      await queryInterface.addIndex("document_property_values", ["valueIds"], {
        name: "document_property_values_value_ids",
        using: "gin",
        transaction,
      });
      await queryInterface.addIndex("document_property_values", ["teamId"], {
        transaction,
      });
    });
  },

  async down(queryInterface) {
    return queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable("document_property_values", {
        transaction,
      });
      await queryInterface.dropTable("database_views", { transaction });
      await queryInterface.dropTable("database_properties", { transaction });
    });
  },
};
