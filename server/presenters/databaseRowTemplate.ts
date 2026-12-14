import type { DatabaseRowTemplate } from "@server/models";

/**
 * Presents a database row template for the API.
 *
 * @param template the template to present.
 * @returns the public representation of the template.
 */
export function presentDatabaseRowTemplate(template: DatabaseRowTemplate) {
  return {
    id: template.id,
    collectionId: template.collectionId,
    name: template.name,
    title: template.title,
    icon: template.icon,
    values: template.values ?? {},
    templateId: template.templateId,
    isDefault: template.isDefault,
    index: template.index ?? "",
    createdById: template.createdById,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}
