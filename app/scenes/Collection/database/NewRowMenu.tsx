import { CheckmarkIcon, ExpandedIcon, MoreIcon, PlusIcon } from "outline-icons";
import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseRowTemplate } from "@shared/types";
import { resolveRowTemplateId } from "~/stores/databaseRowTemplates";
import type { DatabaseView } from "~/stores/DatabaseStore";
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
  /** The database the rows are added to. */
  databaseId: string;
  /** Whether the user may add, change and delete templates. */
  canEdit: boolean;
  /**
   * The view the rows are added from. Its default template is the one the "New"
   * button uses, and it is where a default for the view is set.
   */
  view?: DatabaseView;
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
  databaseId,
  canEdit,
  view,
  onCreate,
}: Props) {
  const { t } = useTranslation();
  const { database, dialogs } = useStores();
  const isMobile = useMobile();
  const [open, setOpen] = useState(false);
  const templates = database.rowTemplatesFor(databaseId);
  // The template a new row of this view starts from, none for an empty page.
  const viewDefaultId = resolveRowTemplateId(
    undefined,
    view?.config.defaultRowTemplateId,
    templates
  );
  const hasViewDefault = view?.config.defaultRowTemplateId !== undefined;

  // Templates change without an event, so the list is loaded when it is shown.
  useEffect(() => {
    if (open) {
      database.fetchRowTemplates(databaseId).catch(showError);
    }
  }, [open, database, databaseId]);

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
        <RowTemplateDialog databaseId={databaseId} template={template} />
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

  const setViewDefault = (rowTemplateId: string | null | undefined) => {
    if (!view) {
      return;
    }
    setOpen(false);
    const { defaultRowTemplateId: _previous, ...config } = view.config;
    database
      .updateView(view, {
        config:
          rowTemplateId === undefined
            ? config
            : { ...config, defaultRowTemplateId: rowTemplateId },
      })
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
                {viewDefaultId === template.id && (
                  <CheckmarkIcon size={18} aria-label={t("Default")} />
                )}
                {template.isDefault && (
                  <MenuBadge>{t("Default for all views")}</MenuBadge>
                )}
              </MenuButton>
              {canEdit && (
                <TemplateActions
                  isDefault={template.isDefault}
                  isViewDefault={
                    hasViewDefault && viewDefaultId === template.id
                  }
                  onEdit={() => openDialog(template)}
                  onSetViewDefault={
                    view ? () => setViewDefault(template.id) : undefined
                  }
                  onToggleDefault={() => toggleDefault(template)}
                  onDelete={() => confirmDelete(template)}
                />
              )}
            </Line>
          ))}
          <Line>
            <MenuButton
              type="button"
              onClick={() => {
                setOpen(false);
                onCreate(null);
              }}
            >
              <MenuLabel>{t("Empty row")}</MenuLabel>
              {viewDefaultId === undefined && (
                <CheckmarkIcon size={18} aria-label={t("Default")} />
              )}
            </MenuButton>
            {canEdit && view && (
              <TemplateActions
                isViewDefault={view.config.defaultRowTemplateId === null}
                onSetViewDefault={() => setViewDefault(null)}
              />
            )}
          </Line>
          {canEdit && (
            <>
              <MenuSeparator />
              {view && hasViewDefault && (
                <MenuButton
                  type="button"
                  onClick={() => setViewDefault(undefined)}
                >
                  <MenuLabel>{t("Use database default")}</MenuLabel>
                </MenuButton>
              )}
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
  /** Whether the template is the default of the database. */
  isDefault?: boolean;
  /** Whether the template is the default the view was set to. */
  isViewDefault: boolean;
  onEdit?: () => void;
  /** Sets the template as the default of the view, unset to not offer it. */
  onSetViewDefault?: () => void;
  onToggleDefault?: () => void;
  onDelete?: () => void;
};

/**
 * The "⋯" button of a template, with a menu to edit it, set it as the default
 * of the view or of all views, or delete it.
 */
function TemplateActions({
  isDefault,
  isViewDefault,
  onEdit,
  onSetViewDefault,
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
        {onEdit && (
          <MenuButton type="button" onClick={onEdit}>
            <MenuLabel>{t("Edit")}</MenuLabel>
          </MenuButton>
        )}
        {onSetViewDefault && (
          <MenuButton
            type="button"
            disabled={isViewDefault}
            onClick={onSetViewDefault}
          >
            <MenuLabel>{t("Set as default for this view")}</MenuLabel>
          </MenuButton>
        )}
        {onToggleDefault && (
          <MenuButton type="button" onClick={onToggleDefault}>
            <MenuLabel>
              {isDefault
                ? t("Remove as default for all views")
                : t("Set as default for all views")}
            </MenuLabel>
          </MenuButton>
        )}
        {onDelete && (
          <MenuButton type="button" $dangerous onClick={onDelete}>
            <MenuLabel>{t("Delete")}</MenuLabel>
          </MenuButton>
        )}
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
