import type {
  DatabaseProperty,
  DatabaseView,
  DocumentPropertyValue,
} from "@server/models";

/**
 * Presents a database property for the API.
 *
 * @param property the property to present.
 * @returns the public representation of the property.
 */
export function presentDatabaseProperty(property: DatabaseProperty) {
  return {
    id: property.id,
    collectionId: property.collectionId,
    name: property.name,
    type: property.type,
    options: property.options ?? {},
    index: property.index,
    createdById: property.createdById,
    createdAt: property.createdAt,
    updatedAt: property.updatedAt,
  };
}

/**
 * Presents a database view for the API.
 *
 * @param view the view to present.
 * @returns the public representation of the view.
 */
export function presentDatabaseView(view: DatabaseView) {
  return {
    id: view.id,
    collectionId: view.collectionId,
    name: view.name,
    type: view.type,
    config: view.config ?? {},
    index: view.index,
    createdById: view.createdById,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  };
}

/**
 * Presents the value a document holds for a property.
 *
 * @param value the value to present.
 * @returns the public representation of the value.
 */
export function presentDocumentPropertyValue(value: DocumentPropertyValue) {
  return {
    id: value.id,
    documentId: value.documentId,
    propertyId: value.propertyId,
    collectionId: value.collectionId,
    value: value.value,
    updatedById: value.updatedById,
    updatedAt: value.updatedAt,
  };
}
