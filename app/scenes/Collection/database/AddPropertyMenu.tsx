import { useTranslation } from "react-i18next";
import type { ReactNode } from "react";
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

type Props = {
  /** The collection to add the property to. */
  collectionId: string;
  /** The properties the collection has, to find a free name. */
  properties: DatabaseProperty[];
  /** The element that opens the menu. */
  children: ReactNode;
  /** Called with the id of the property once it is created. */
  onCreated?: (id: string) => void;
};

/**
 * A menu of property types. Choosing one creates a property of that type at
 * once, named after the type, so that it can be renamed afterwards.
 */
export function AddPropertyMenu({
  collectionId,
  properties,
  children,
  onCreated,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const types = usePropertyTypes();

  const handleCreate = async (type: (typeof types)[number]["type"]) => {
    try {
      const id = await database.createProperty(collectionId, {
        name: uniqueName(
          propertyTypeLabels(t)[type],
          properties.map((property) => property.name)
        ),
        type,
        options: defaultOptionsFor(type, t),
      });
      onCreated?.(id);
    } catch (err) {
      showError(err);
    }
  };

  return (
    <MenuProvider variant="dropdown">
      <Menu>
        <MenuTrigger>{children}</MenuTrigger>
        <MenuContent align="end" aria-label={t("Property")}>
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
