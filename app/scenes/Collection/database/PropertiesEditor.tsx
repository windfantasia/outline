import { BackIcon, EditIcon, PlusIcon, TrashIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType } from "@shared/types";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import NudeButton from "~/components/NudeButton";
import {
  MenuButton,
  MenuIconWrapper,
  MenuLabel,
  MenuSeparator,
} from "~/components/primitives/components/Menu";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { AddPropertyMenu } from "./AddPropertyMenu";
import { FormulaEditor } from "./FormulaEditor";
import { PropertyEditor } from "./PropertyEditor";
import { usePropertyTypes } from "./propertyTypes";

type Props = {
  /** The database the properties belong to. */
  databaseId: string;
  /** The properties of the database, in display order. */
  properties: DatabaseProperty[];
  /** The id of the property being edited, the list is shown when unset. */
  editingId?: string;
  /** Called with the property to edit, undefined to go back to the list. */
  onEdit: (id: string | undefined) => void;
  /** Called with the id of a property once it is created. */
  onCreated: (id: string) => void;
  /** Called to go back from the list. */
  onBack: () => void;
  /** Called when a dialog takes over, to close the popover around the list. */
  onClose: () => void;
};

/**
 * Lists the properties of a database to add, rename, set up and delete them.
 * It is part of the options of every view, as only a table has columns to do
 * that on.
 */
export function PropertiesEditor({
  databaseId,
  properties,
  editingId,
  onEdit,
  onCreated,
  onBack,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const { database, dialogs } = useStores();
  const types = usePropertyTypes();
  const editing = properties.find((property) => property.id === editingId);

  if (editing) {
    const handleEditFormula = () => {
      onClose();
      dialogs.openModal({
        title: editing.name,
        content: <FormulaEditor property={editing} />,
      });
    };

    const handleDelete = () => {
      onClose();
      dialogs.openModal({
        title: t("Delete property"),
        content: (
          <ConfirmationDialog
            danger
            submitText={t("Delete")}
            onSubmit={() => database.deleteProperty(editing)}
          >
            {t("Delete the property “{{ name }}” and its values?", {
              name: editing.name,
            })}
          </ConfirmationDialog>
        ),
      });
    };

    return (
      <>
        <PropertyEditor
          property={editing}
          showName
          onBack={() => onEdit(undefined)}
        />
        <MenuSeparator />
        {editing.type === DatabasePropertyType.Formula && (
          <MenuButton type="button" onClick={handleEditFormula}>
            <MenuIconWrapper aria-hidden>
              <EditIcon size={20} />
            </MenuIconWrapper>
            <MenuLabel>{t("Edit formula")}</MenuLabel>
          </MenuButton>
        )}
        <MenuButton type="button" $dangerous onClick={handleDelete}>
          <MenuIconWrapper aria-hidden>
            <TrashIcon size={20} />
          </MenuIconWrapper>
          <MenuLabel>{t("Delete property")}</MenuLabel>
        </MenuButton>
      </>
    );
  }

  return (
    <>
      <Header>
        <NudeButton size={24} aria-label={t("Back")} onClick={onBack}>
          <BackIcon size={20} />
        </NudeButton>
        <span>{t("Edit properties")}</span>
      </Header>
      {properties.map((property) => (
        <MenuButton
          key={property.id}
          type="button"
          onClick={() => onEdit(property.id)}
        >
          <MenuIconWrapper aria-hidden>
            {types.find((item) => item.type === property.type)?.icon}
          </MenuIconWrapper>
          <MenuLabel>{property.name}</MenuLabel>
        </MenuButton>
      ))}
      {properties.length > 0 && <MenuSeparator />}
      <AddPropertyMenu
        databaseId={databaseId}
        properties={properties}
        onCreated={onCreated}
      >
        <MenuButton type="button">
          <MenuIconWrapper aria-hidden>
            <PlusIcon size={20} />
          </MenuIconWrapper>
          <MenuLabel>{t("Add property")}</MenuLabel>
        </MenuButton>
      </AddPropertyMenu>
    </>
  );
}

const Header = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 4px;
  font-size: 14px;
  font-weight: 500;
  color: ${s("text")};
`;
