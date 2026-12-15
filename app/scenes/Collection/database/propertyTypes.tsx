import {
  AttachmentIcon,
  BulletedListIcon,
  CalendarIcon,
  CheckboxIcon,
  ClockIcon,
  DoneIcon,
  EditIcon,
  EmailIcon,
  ExpandedIcon,
  GoToIcon,
  HashtagIcon,
  HistoryIcon,
  InputIcon,
  LinkIcon,
  MathIcon,
  SummaryIcon,
  TargetIcon,
  TextWrapIcon,
  UserAddIcon,
  UserIcon,
} from "outline-icons";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ReactElement } from "react";
import {
  DatabasePropertyType,
  type DatabasePropertyChoice,
  type DatabasePropertyOptions,
} from "@shared/types";
import { createChoice } from "./cells/choices";

/** A property type as it is offered to the user. */
export type PropertyTypeInfo = {
  /** The type itself. */
  type: DatabasePropertyType;
  /** The name of the type. */
  label: string;
  /** The icon of the type. */
  icon: ReactElement;
};

/**
 * Returns the names of all property types, to display or to name a property.
 *
 * @param t the translation function.
 * @returns the name of each type.
 */
export const propertyTypeLabels = (
  t: TFunction
): Record<DatabasePropertyType, string> => ({
  [DatabasePropertyType.Text]: t("Text"),
  [DatabasePropertyType.Number]: t("Number"),
  [DatabasePropertyType.Select]: t("Select"),
  [DatabasePropertyType.MultiSelect]: t("Multi-select"),
  [DatabasePropertyType.Date]: t("Date"),
  [DatabasePropertyType.Person]: t("Person"),
  [DatabasePropertyType.Checkbox]: t("Checkbox"),
  [DatabasePropertyType.Url]: t("URL"),
  [DatabasePropertyType.Relation]: t("Relation"),
  [DatabasePropertyType.Status]: t("Status"),
  [DatabasePropertyType.Email]: t("Email"),
  [DatabasePropertyType.Phone]: t("Phone"),
  [DatabasePropertyType.CreatedTime]: t("Created time"),
  [DatabasePropertyType.CreatedBy]: t("Created by"),
  [DatabasePropertyType.UpdatedTime]: t("Last edited time"),
  [DatabasePropertyType.UpdatedBy]: t("Last edited by"),
  [DatabasePropertyType.UniqueId]: t("ID"),
  [DatabasePropertyType.File]: t("Files & media"),
  [DatabasePropertyType.Rollup]: t("Rollup"),
  [DatabasePropertyType.Formula]: t("Formula"),
  [DatabasePropertyType.Button]: t("Button"),
});

const icons: Record<DatabasePropertyType, ReactElement> = {
  [DatabasePropertyType.Text]: <InputIcon size={20} />,
  [DatabasePropertyType.Number]: <HashtagIcon size={20} />,
  [DatabasePropertyType.Select]: <ExpandedIcon size={20} />,
  [DatabasePropertyType.MultiSelect]: <BulletedListIcon size={20} />,
  [DatabasePropertyType.Date]: <CalendarIcon size={20} />,
  [DatabasePropertyType.Person]: <UserIcon size={20} />,
  [DatabasePropertyType.Checkbox]: <CheckboxIcon size={20} checked />,
  [DatabasePropertyType.Url]: <LinkIcon size={20} />,
  [DatabasePropertyType.Relation]: <GoToIcon size={20} />,
  [DatabasePropertyType.Status]: <DoneIcon size={20} />,
  [DatabasePropertyType.Email]: <EmailIcon size={20} />,
  [DatabasePropertyType.Phone]: <TextWrapIcon size={20} />,
  [DatabasePropertyType.CreatedTime]: <ClockIcon size={20} />,
  [DatabasePropertyType.CreatedBy]: <UserAddIcon size={20} />,
  [DatabasePropertyType.UpdatedTime]: <HistoryIcon size={20} />,
  [DatabasePropertyType.UpdatedBy]: <EditIcon size={20} />,
  [DatabasePropertyType.UniqueId]: <HashtagIcon size={20} />,
  [DatabasePropertyType.File]: <AttachmentIcon size={20} />,
  [DatabasePropertyType.Rollup]: <SummaryIcon size={20} />,
  [DatabasePropertyType.Formula]: <MathIcon size={20} />,
  [DatabasePropertyType.Button]: <TargetIcon size={20} />,
};

/**
 * Returns every property type with its name and icon, in the order they are
 * listed when a property is added.
 *
 * @returns the property types.
 */
export function usePropertyTypes(): PropertyTypeInfo[] {
  const { t } = useTranslation();
  const labels = propertyTypeLabels(t);
  return Object.values(DatabasePropertyType).map((type) => ({
    type,
    label: labels[type],
    icon: icons[type],
  }));
}

/**
 * Returns the options a property of a type is created with.
 *
 * @param type the type of the new property.
 * @param t the translation function.
 * @returns the options, none for types that need no setup.
 */
export function defaultOptionsFor(
  type: DatabasePropertyType,
  t: TFunction
): DatabasePropertyOptions | undefined {
  if (type !== DatabasePropertyType.Status) {
    return undefined;
  }
  const choices: DatabasePropertyChoice[] = [];
  for (const [name, group] of [
    [t("Not started"), "todo"],
    [t("In progress"), "in_progress"],
    [t("Done"), "done"],
  ] as const) {
    choices.push(createChoice(choices, name, group));
  }
  return { choices };
}

/**
 * Makes a name that none of the existing ones has, by adding a number.
 *
 * @param base the wanted name.
 * @param existing the names that are taken.
 * @returns the base name, or the base name followed by the lowest free number.
 */
export function uniqueName(base: string, existing: string[]) {
  const taken = new Set(existing.map((name) => name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) {
    return base;
  }
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) {
    n++;
  }
  return `${base} ${n}`;
}
