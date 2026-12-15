import type { DragEndEvent } from "@dnd-kit/core";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import fractionalIndex from "fractional-index";
import { DuplicateIcon, LinkIcon, PlusIcon, TrashIcon } from "outline-icons";
import copy from "copy-to-clipboard";
import { toast } from "sonner";
import { observer } from "mobx-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseViewType } from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import ConfirmationDialog from "~/components/ConfirmationDialog";
import NudeButton from "~/components/NudeButton";
import {
  Menu,
  MenuButton as LayoutButton,
  MenuContent,
  MenuTrigger,
} from "~/components/primitives/Menu";
import { MenuProvider } from "~/components/primitives/Menu/MenuContext";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "~/components/primitives/Popover";
import {
  MenuButton,
  MenuIconWrapper,
  MenuLabel,
} from "~/components/primitives/components/Menu";
import useStores from "~/hooks/useStores";
import type { DatabaseView } from "~/stores/DatabaseStore";
import { documentPath } from "~/utils/routeHelpers";
import { mobileQuery, showError } from "./common";
import { useViewLayouts } from "./viewTypes";

type Props = {
  /** The id of the database the views belong to. */
  databaseId: string;
  /** The views in display order. */
  views: DatabaseView[];
  /** The view that is shown. */
  activeId?: string;
  /** Whether the user may change the views. */
  readOnly: boolean;
  /** Whether the database is shown inside a document, where views are not managed. */
  embedded?: boolean;
  /** Called with the id of the view to show. */
  onSelect: (id: string) => void;
};

/**
 * The tabs of the views of a database. Pressing the tab of the shown view
 * again opens its menu to rename, duplicate and delete it, and "+" adds a view
 * of a layout that is chosen. Tabs are dragged to put them in order.
 */
export const ViewTabs = observer(function ViewTabs_({
  databaseId,
  views,
  activeId,
  readOnly,
  embedded,
  onSelect,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const layouts = useViewLayouts();
  const [menuViewId, setMenuViewId] = useState<string>();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const handleAdd = async (type: DatabaseViewType, name: string) => {
    try {
      const created = await database.createView(databaseId, { name, type });
      onSelect(created.id);
    } catch (err) {
      showError(err);
    }
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) {
      return;
    }
    const ids = views.map((view) => view.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    const moved = views[from];
    if (from < 0 || to < 0 || !moved) {
      return;
    }
    const order = arrayMove(views, from, to);
    try {
      const index = fractionalIndex(
        order[to - 1]?.index ?? null,
        order[to + 1]?.index ?? null
      );
      database.updateView(moved, { index }).catch(showError);
    } catch {
      // The neighbours have no usable order to place the view between.
    }
  };

  return (
    <Tabs>
      <DndContext
        sensors={sensors}
        modifiers={[restrictToHorizontalAxis]}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={views.map((view) => view.id)}
          strategy={horizontalListSortingStrategy}
        >
          {views.map((view) => (
            <ViewTab
              key={view.id}
              view={view}
              databaseId={databaseId}
              active={view.id === activeId}
              readOnly={readOnly}
              embedded={embedded}
              canDelete={views.length > 1}
              menuOpen={menuViewId === view.id}
              onMenuOpenChange={(open) =>
                setMenuViewId(open ? view.id : undefined)
              }
              onSelect={onSelect}
            />
          ))}
        </SortableContext>
      </DndContext>
      {!readOnly && !embedded && (
        <MenuProvider variant="dropdown">
          <Menu>
            <MenuTrigger>
              <NudeButton size={28} aria-label={t("Add view")}>
                <PlusIcon size={20} />
              </NudeButton>
            </MenuTrigger>
            <MenuContent align="start" aria-label={t("Add view")}>
              {layouts.map((layout) => (
                <LayoutButton
                  key={layout.type}
                  label={layout.name}
                  icon={layout.icon}
                  onClick={() => void handleAdd(layout.type, layout.name)}
                />
              ))}
            </MenuContent>
          </Menu>
        </MenuProvider>
      )}
    </Tabs>
  );
});

type ViewTabProps = {
  view: DatabaseView;
  databaseId: string;
  active: boolean;
  readOnly: boolean;
  embedded?: boolean;
  canDelete: boolean;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onSelect: (id: string) => void;
};

/** A tab that can be dragged, with the popover menu of the view. */
function ViewTab({
  view,
  databaseId,
  active,
  readOnly,
  embedded,
  canDelete,
  menuOpen,
  onMenuOpenChange,
  onSelect,
}: ViewTabProps) {
  const { t } = useTranslation();
  const { database, dialogs, documents } = useStores();
  const layouts = useViewLayouts();
  const icon = layouts.find((layout) => layout.type === view.type)?.icon;
  const manage = !readOnly && !embedded;
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: view.id, disabled: !manage });

  const handleClick = () => {
    if (!active) {
      onSelect(view.id);
    } else {
      onMenuOpenChange(!menuOpen);
    }
  };

  const handleCopyLink = () => {
    onMenuOpenChange(false);
    const document = documents.get(databaseId);
    if (!document) {
      return;
    }
    const url = `${window.location.origin}${documentPath(document)}?view=${encodeURIComponent(view.id)}`;
    copy(url);
    toast.success(t("Link copied"));
  };

  const handleDuplicate = async () => {
    onMenuOpenChange(false);
    try {
      const created = await database.createView(databaseId, {
        name: `${view.name} (1)`,
        type: view.type,
        config: view.config,
      });
      onSelect(created.id);
    } catch (err) {
      showError(err);
    }
  };

  // Pressing the tab again closes the menu, which the click on it handles.
  const handleOutside = (ev: {
    target: EventTarget | null;
    preventDefault: () => void;
  }) => {
    if (
      (ev.target as HTMLElement | null)?.closest(`[data-view-tab="${view.id}"]`)
    ) {
      ev.preventDefault();
    }
  };

  const handleDelete = () => {
    onMenuOpenChange(false);
    dialogs.openModal({
      title: t("Delete view"),
      content: (
        <ConfirmationDialog
          danger
          submitText={t("Delete")}
          onSubmit={() => database.deleteView(view)}
        >
          {t("Delete the view “{{ name }}”?", { name: view.name })}
        </ConfirmationDialog>
      ),
    });
  };

  return (
    <Popover open={menuOpen} onOpenChange={onMenuOpenChange}>
      <PopoverAnchor asChild>
        <Tab
          ref={setNodeRef}
          style={{ transform: CSS.Translate.toString(transform), transition }}
          type="button"
          $active={active}
          data-view-tab={view.id}
          onClick={handleClick}
          {...attributes}
          {...listeners}
        >
          {icon && <TabIcon aria-hidden>{icon}</TabIcon>}
          {view.name}
        </Tab>
      </PopoverAnchor>
      <PopoverContent
        width={240}
        align="start"
        shrink
        aria-label={view.name}
        onPointerDownOutside={handleOutside}
      >
        {manage && (
          <NameField view={view} onDone={() => onMenuOpenChange(false)} />
        )}
        <MenuButton type="button" onClick={handleCopyLink}>
          <MenuIconWrapper aria-hidden>
            <LinkIcon size={20} />
          </MenuIconWrapper>
          <MenuLabel>{t("Copy link to view")}</MenuLabel>
        </MenuButton>
        {manage && (
          <MenuButton type="button" onClick={() => void handleDuplicate()}>
            <MenuIconWrapper aria-hidden>
              <DuplicateIcon size={20} />
            </MenuIconWrapper>
            <MenuLabel>{t("Duplicate")}</MenuLabel>
          </MenuButton>
        )}
        {manage && canDelete && (
          <MenuButton type="button" $dangerous onClick={handleDelete}>
            <MenuIconWrapper aria-hidden>
              <TrashIcon size={20} />
            </MenuIconWrapper>
            <MenuLabel>{t("Delete view")}</MenuLabel>
          </MenuButton>
        )}
      </PopoverContent>
    </Popover>
  );
}

type NameFieldProps = {
  view: DatabaseView;
  onDone: () => void;
};

/** An input for the name of a view that is saved as it is left. */
function NameField({ view, onDone }: NameFieldProps) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [name, setName] = useState(view.name);
  const latest = useRef({ name, view });
  useEffect(() => {
    latest.current = { name, view };
  });

  const commit = () => {
    const next = latest.current.name.trim();
    if (next && next !== latest.current.view.name) {
      database.updateView(latest.current.view, { name: next }).catch(showError);
    }
  };

  // Closing the popover removes the field without a blur event.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => commit, []);

  return (
    <NameInput
      value={name}
      maxLength={DatabaseValidation.maxNameLength}
      aria-label={t("View name")}
      onFocus={(ev) => ev.currentTarget.select()}
      onChange={(ev) => setName(ev.target.value)}
      onBlur={commit}
      onKeyDown={(ev) => {
        if (ev.key === "Enter") {
          commit();
          onDone();
        }
      }}
    />
  );
}

const Tabs = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;

  ${mobileQuery} {
    /* A line of its own, the buttons beside it would leave no space. */
    flex: 1 0 100%;
    min-width: 0;
    flex-wrap: nowrap;
    overflow-x: auto;
  }
`;

const Tab = styled.button<{ $active?: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 14px;
  cursor: var(--pointer);
  color: ${(props) => (props.$active ? s("text") : s("textTertiary"))};
  background: ${(props) =>
    props.$active ? s("backgroundSecondary") : "transparent"};
  font-weight: ${(props) => (props.$active ? 500 : 400)};
  flex-shrink: 0;
  white-space: nowrap;

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;

const TabIcon = styled.span`
  display: inline-flex;
  flex-shrink: 0;

  svg {
    width: 16px;
    height: 16px;
  }
`;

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
