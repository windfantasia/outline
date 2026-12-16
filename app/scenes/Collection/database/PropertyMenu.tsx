import {
  EditIcon,
  HiddenIcon,
  SortAscendingIcon,
  SortDescendingIcon,
  TrashIcon,
  SearchIcon,
} from "outline-icons";
import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType, type DatabaseSort } from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import {
  MenuButton,
  MenuIconWrapper,
  MenuLabel,
  MenuSeparator,
} from "~/components/primitives/components/Menu";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { showError } from "./common";
import { FormulaEditor } from "./FormulaEditor";
import { PropertyEditor } from "./PropertyEditor";

/** The types of property that rows cannot be sorted by. */
const unsortableTypes = new Set<DatabasePropertyType>([
  DatabasePropertyType.MultiSelect,
  DatabasePropertyType.Person,
  DatabasePropertyType.Relation,
  DatabasePropertyType.CreatedBy,
  DatabasePropertyType.UpdatedBy,
  DatabasePropertyType.File,
  DatabasePropertyType.Rollup,
  DatabasePropertyType.Formula,
  DatabasePropertyType.Button,
]);

type Props = {
  /** The property the menu is of. */
  property: DatabaseProperty;
  /** Whether the menu is open. */
  open: boolean;
  /** Called when the menu asks to be opened or closed. */
  onOpenChange: (open: boolean) => void;
  /** Called to sort the rows by the property alone, not offered when unset. */
  onSort?: (direction: DatabaseSort["direction"]) => void;
  /** Called to add an empty condition on the property, not offered when unset. */
  onFilter?: () => void;
  /** Called to hide the property in the view, not offered when unset. */
  onHide?: () => void;
  /** The element that opens the menu, such as the header of the column. */
  children: ReactNode;
};

/**
 * The menu of a property: its name, the settings of it, sorting, filtering,
 * hiding and deleting. The settings replace the menu in the same popover.
 */
export function PropertyMenu({
  property,
  open,
  onOpenChange,
  onSort,
  onFilter,
  onHide,
  children,
}: Props) {
  const { t } = useTranslation();
  const { database, dialogs } = useStores();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(property.name);

  // The name is read when the menu opens only, and settings close with it.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setName(property.name);
    } else {
      setEditing(false);
    }
  }

  const commitName = () => {
    const next = name.trim();
    if (!next) {
      setName(property.name);
    } else if (next !== property.name) {
      database.updateProperty(property, { name: next }).catch(showError);
    }
  };

  const close = () => onOpenChange(false);

  const handleEdit = () => {
    if (property.type === DatabasePropertyType.Formula) {
      close();
      dialogs.openModal({
        title: property.name,
        content: <FormulaEditor property={property} />,
      });
      return;
    }
    setEditing(true);
  };

  const handleDelete = () => {
    close();
    dialogs.openModal({
      title: t("Delete property"),
      content: (
        <ConfirmationDialog
          danger
          submitText={t("Delete")}
          onSubmit={() => database.deleteProperty(property)}
        >
          {t("Delete the property “{{ name }}” and its values?", {
            name: property.name,
          })}
        </ConfirmationDialog>
      ),
    });
  };

  const item = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    dangerous?: boolean
  ) => (
    <MenuButton type="button" $dangerous={dangerous} onClick={onClick}>
      <MenuIconWrapper aria-hidden>{icon}</MenuIconWrapper>
      <MenuLabel>{label}</MenuLabel>
    </MenuButton>
  );

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger>{children}</PopoverTrigger>
      <PopoverContent
        width={240}
        align="start"
        shrink
        aria-label={property.name}
      >
        {editing ? (
          <PropertyEditor
            property={property}
            onBack={() => setEditing(false)}
          />
        ) : (
          <>
            <NameInput
              value={name}
              maxLength={DatabaseValidation.maxNameLength}
              aria-label={t("Property name")}
              onFocus={(ev) => ev.currentTarget.select()}
              onChange={(ev) => setName(ev.target.value)}
              onBlur={commitName}
              onKeyDown={(ev) => {
                if (ev.key === "Enter") {
                  commitName();
                  close();
                }
              }}
            />
            {item(t("Edit property"), <EditIcon size={20} />, handleEdit)}
            {onSort && !unsortableTypes.has(property.type) && (
              <>
                {item(
                  t("Sort ascending"),
                  <SortAscendingIcon size={20} />,
                  () => {
                    onSort("asc");
                    close();
                  }
                )}
                {item(
                  t("Sort descending"),
                  <SortDescendingIcon size={20} />,
                  () => {
                    onSort("desc");
                    close();
                  }
                )}
              </>
            )}
            {onFilter &&
              property.type !== DatabasePropertyType.Rollup &&
              property.type !== DatabasePropertyType.Formula &&
              property.type !== DatabasePropertyType.Button &&
              item(t("Filter"), <SearchIcon size={20} />, () => {
                onFilter();
                close();
              })}
            {onHide &&
              item(t("Hide in view"), <HiddenIcon size={20} />, () => {
                onHide();
                close();
              })}
            <MenuSeparator />
            {item(
              t("Delete property"),
              <TrashIcon size={20} />,
              handleDelete,
              true
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

const NameInput = styled.input`
  display: block;
  width: calc(100% - 16px);
  margin: 2px 8px 6px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 14px;
  padding: 6px 8px;
`;
