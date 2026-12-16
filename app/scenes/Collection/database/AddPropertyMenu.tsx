import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
import { DatabasePropertyType } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import {
  Menu,
  MenuButton,
  MenuContent,
  MenuTrigger,
} from "~/components/primitives/Menu";
import { MenuProvider } from "~/components/primitives/Menu/MenuContext";
import useStores from "~/hooks/useStores";
import { showError } from "./common";
import {
  defaultOptionsFor,
  propertyTypeLabels,
  uniqueName,
  usePropertyTypes,
} from "./propertyTypes";
import { FormulaEditor } from "./FormulaEditor";
import { RelationSetup } from "./RelationSetup";
import { RollupSetup } from "./RollupSetup";

type Props = {
  /** The database to add the property to. */
  databaseId: string;
  /** The properties the database has, to find a free name. */
  properties: DatabaseProperty[];
  /** The element that opens the menu. */
  children: ReactNode;
  /** Called with the id of the property once it is created. */
  onCreated?: (id: string) => void;
  /** The side of the element the menu lines up with, its end when unset. */
  align?: "start" | "end";
};

/**
 * A menu of property types. Choosing one creates a property of that type at
 * once, named after the type, so that it can be renamed afterwards. Relations
 * and rollups need to be set up first, which a dialog asks for.
 */
export function AddPropertyMenu({
  databaseId,
  properties,
  children,
  onCreated,
  align = "end",
}: Props) {
  const { t } = useTranslation();
  const { database, dialogs } = useStores();
  const types = usePropertyTypes();

  const handleCreate = async (type: (typeof types)[number]["type"]) => {
    if (type === DatabasePropertyType.Relation) {
      dialogs.openModal({
        title: propertyTypeLabels(t)[type],
        content: (
          <RelationSetup databaseId={databaseId} onCreated={onCreated} />
        ),
      });
      return;
    }
    if (type === DatabasePropertyType.Rollup) {
      dialogs.openModal({
        title: propertyTypeLabels(t)[type],
        content: <RollupSetup databaseId={databaseId} onCreated={onCreated} />,
      });
      return;
    }
    try {
      const id = await database.createProperty(databaseId, {
        name: uniqueName(
          propertyTypeLabels(t)[type],
          properties.map((property) => property.name)
        ),
        type,
        options: defaultOptionsFor(type, t),
      });
      onCreated?.(id);
      // A formula is worth nothing until it is written, so the editor opens.
      const created = database
        .propertiesFor(databaseId)
        .find((property) => property.id === id);
      if (created && type === DatabasePropertyType.Formula) {
        dialogs.openModal({
          title: created.name,
          content: <FormulaEditor property={created} />,
        });
      }
    } catch (err) {
      showError(err);
    }
  };

  return (
    <MenuProvider variant="dropdown">
      <Menu>
        <MenuTrigger>{children}</MenuTrigger>
        <MenuContent align={align} aria-label={t("Property")}>
          {types.map((item) => (
            <MenuButton
              key={item.type}
              label={item.label}
              icon={item.icon}
              onClick={() => void handleCreate(item.type)}
            />
          ))}
        </MenuContent>
      </Menu>
    </MenuProvider>
  );
}
