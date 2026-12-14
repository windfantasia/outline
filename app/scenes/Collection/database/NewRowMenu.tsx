import { ExpandedIcon, MoreIcon, PlusIcon } from "outline-icons";
import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseRowTemplate } from "@shared/types";
import Button from "~/components/Button";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import {
  MenuBadge,
  MenuButton,
  MenuLabel,
  MenuSeparator,
} from "~/components/primitives/components/Menu";
import useMobile from "~/hooks/useMobile";
import useStores from "~/hooks/useStores";
import { showError } from "./common";
import { RowTemplateDialog } from "./RowTemplateDialog";

type Props = {
  /** The collection the rows are added to. */
  collectionId: string;
  /** Whether the user may add, change and delete templates. */
  canEdit: boolean;
  /**
   * Called to add a row.
   *
   * @param rowTemplateId the template to start from, null for an empty row, and
   * undefined for the default template.
   */
  onCreate: (rowTemplateId?: string | null) => void;
};

/**
 * The "New" button of the toolbar. The button adds a row from the default
 * template, and the arrow next to it opens a menu of the templates to add a row
 * from, and for users who may edit, to add, edit and delete templates.
 */
export const NewRowMenu = observer(function NewRowMenu_({
  collectionId,
  canEdit,
  onCreate,
}: Props) {
  const { t } = useTranslation();
  const { database, dialogs } = useStores();
  const isMobile = useMobile();
  const [open, setOpen] = useState(false);
  const templates = database.rowTemplatesFor(collectionId);

  // Templates change without an event, so the list is loaded when it is shown.
  useEffect(() => {
    if (open) {
      database.fetchRowTemplates(collectionId).catch(showError);
    }
  }, [open, database, collectionId]);

  const main = (
    <Button
      type="button"
      aria-label={t("New")}
      icon={isMobile ? <PlusIcon size={20} /> : undefined}
      onClick={() => onCreate()}
    >
      {isMobile ? undefined : t("New")}
    </Button>
  );

  if (templates.length === 0 && !canEdit) {
    return main;
  }

  const openDialog = (template?: DatabaseRowTemplate) => {
    setOpen(false);
    dialogs.openModal({
      title: template ? t("Edit template") : t("New template"),
      content: (
        <RowTemplateDialog collectionId={collectionId} template={template} />
      ),
    });
  };

  const confirmDelete = (template: DatabaseRowTemplate) => {
    setOpen(false);
    dialogs.openModal({
      title: t("Delete template"),
      content: (
        <ConfirmationDialog
          danger
          submitText={t("Delete")}
          onSubmit={async () => {
            await database.deleteRowTemplate(template);
          }}
        >
          {t("Rows already created from {{name}} are not changed.", {
            name: template.name,
          })}
        </ConfirmationDialog>
      ),
    });
  };

  const toggleDefault = (template: DatabaseRowTemplate) => {
    setOpen(false);
    database
      .updateRowTemplate(template, { isDefault: !template.isDefault })
      .catch(showError);
  };

  return (
    <Group>
      {main}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger>
          <Button
            type="button"
            aria-label={t("Templates")}
            icon={<ExpandedIcon />}
          />
        </PopoverTrigger>
        <PopoverContent
          width={260}
          align="end"
          shrink
          aria-label={t("Templates")}
        >
          {templates.map((template) => (
            <Line key={template.id}>
              <MenuButton
                type="button"
                onClick={() => {
                  setOpen(false);
                  onCreate(template.id);
                }}
              >
                <MenuLabel>{template.name}</MenuLabel>
                {template.isDefault && <MenuBadge>{t("Default")}</MenuBadge>}
              </MenuButton>
              {canEdit && (
                <TemplateActions
                  isDefault={template.isDefault}
                  onEdit={() => openDialog(template)}
                  onToggleDefault={() => toggleDefault(template)}
                  onDelete={() => confirmDelete(template)}
                />
              )}
            </Line>
          ))}
          <MenuButton
            type="button"
            onClick={() => {
              setOpen(false);
              onCreate(null);
            }}
          >
            <MenuLabel>{t("Empty row")}</MenuLabel>
          </MenuButton>
          {canEdit && (
            <>
              <MenuSeparator />
              <MenuButton type="button" onClick={() => openDialog()}>
                <MenuLabel>{t("+ New template")}</MenuLabel>
              </MenuButton>
            </>
          )}
        </PopoverContent>
      </Popover>
    </Group>
  );
});

type ActionsProps = {
  /** Whether the template is the default. */
  isDefault: boolean;
  onEdit: () => void;
  onToggleDefault: () => void;
  onDelete: () => void;
};

/** The "⋯" button of a template, with a menu to edit, set as default or delete it. */
function TemplateActions({
  isDefault,
  onEdit,
  onToggleDefault,
  onDelete,
}: ActionsProps) {
  const { t } = useTranslation();

  return (
    <Popover>
      <PopoverTrigger>
        <More type="button" aria-label={t("Template actions")}>
          <MoreIcon size={18} />
        </More>
      </PopoverTrigger>
      <PopoverContent
        width={200}
        align="start"
        shrink
        aria-label={t("Template actions")}
      >
        <MenuButton type="button" onClick={onEdit}>
          <MenuLabel>{t("Edit")}</MenuLabel>
        </MenuButton>
        <MenuButton type="button" onClick={onToggleDefault}>
          <MenuLabel>
            {isDefault ? t("Remove as default") : t("Set as default")}
          </MenuLabel>
        </MenuButton>
        <MenuButton type="button" $dangerous onClick={onDelete}>
          <MenuLabel>{t("Delete")}</MenuLabel>
        </MenuButton>
      </PopoverContent>
    </Popover>
  );
}

const Group = styled.div`
  display: inline-flex;
  align-items: stretch;
  gap: 1px;

  > :first-child {
    border-start-end-radius: 0;
    border-end-end-radius: 0;
  }

  > :last-child {
    border-start-start-radius: 0;
    border-end-start-radius: 0;
    padding: 0 4px;
  }
`;

const Line = styled.div`
  display: flex;
  align-items: center;
  gap: 2px;

  > :first-child {
    flex: 1;
    min-width: 0;
  }
`;

const More = styled.button`
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  border: 0;
  padding: 4px;
  border-radius: 4px;
  background: none;
  color: ${s("textTertiary")};
  cursor: var(--pointer);

  &:hover,
  &[data-state="open"] {
    color: ${s("text")};
    background: ${s("backgroundSecondary")};
  }
`;
