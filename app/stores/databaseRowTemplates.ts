import type { DatabaseRowTemplate } from "@shared/types";

/**
 * Tells the row template a new row starts from. A template given for the row
 * itself comes first, then the template of the view the row is created in,
 * then the default template of the database.
 *
 * @param given the template chosen for the row, null for none, undefined when
 * nothing was chosen.
 * @param viewTemplateId the defaultRowTemplateId of the view the row is
 * created in: undefined for the default of the database, null for none. A
 * template that no longer exists falls back to the default of the database.
 * @param templates the row templates of the database.
 * @returns the id of the template, or undefined to start from an empty page.
 */
export function resolveRowTemplateId(
  given: string | null | undefined,
  viewTemplateId: string | null | undefined,
  templates: Pick<DatabaseRowTemplate, "id" | "isDefault">[]
): string | undefined {
  if (given !== undefined) {
    return given ?? undefined;
  }
  if (viewTemplateId === null) {
    return undefined;
  }
  if (
    viewTemplateId !== undefined &&
    templates.some((template) => template.id === viewTemplateId)
  ) {
    return viewTemplateId;
  }
  return templates.find((template) => template.isDefault)?.id;
}
