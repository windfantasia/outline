import type { DatabaseAutomation as DatabaseAutomationType } from "@shared/types";
import type { DatabaseAutomation } from "@server/models";

/**
 * Presents an automation of a database for the API.
 *
 * @param automation the automation to present.
 * @returns the public representation of the automation.
 */
export function presentDatabaseAutomation(
  automation: DatabaseAutomation
): DatabaseAutomationType {
  return {
    id: automation.id,
    databaseId: automation.databaseId,
    name: automation.name,
    enabled: automation.enabled,
    trigger: automation.trigger,
    actions: automation.actions ?? [],
    index: automation.index ?? "",
    createdById: automation.createdById,
    createdAt: automation.createdAt.toISOString(),
    updatedAt: automation.updatedAt.toISOString(),
  };
}
