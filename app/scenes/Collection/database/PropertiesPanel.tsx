import type { DragEndEvent } from "@dnd-kit/core";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { EyeIcon, HiddenIcon } from "outline-icons";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabaseViewType } from "@shared/types";
import NudeButton from "~/components/NudeButton";
import useMobile from "~/hooks/useMobile";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { TextButton } from "./common";
import { timelineTableProperties, viewProperties } from "./viewProperties";

type Props = {
  /** The layout of the view the properties are of. */
  viewType: DatabaseViewType;
  /** The id of a property the view never shows, such as the board's group. */
  excludeId?: string;
  /** The properties of the collection in schema order. */
  properties: DatabaseProperty[];
  /** The saved ids of the properties shown, in order, the layout's default when unset. */
  visibleIds?: string[];
  /** Whether the user may only look at the columns. */
  readOnly: boolean;
  /** Called with the ids of the properties to show, in display order. */
  onChange: (visibleIds: string[]) => void;
  /** The saved ids of the properties shown in the table of a timeline, in order. */
  tableVisibleIds?: string[];
  /** Called with the ids of the properties to show in the table of a timeline. */
  onTableChange?: (tableIds: string[]) => void;
};

/**
 * A button that opens a popover to show, hide and reorder the properties of a
 * table, list, gallery, board or timeline. A timeline has two lists, one of the
 * properties shown on its bars and one of those shown in its table.
 * Shown properties are dragged to reorder them, the eye shows or hides one.
 */
export function PropertiesPanel({
  viewType,
  excludeId,
  properties,
  visibleIds,
  readOnly,
  onChange,
  tableVisibleIds,
  onTableChange,
}: Props) {
  const { t } = useTranslation();
  const isMobile = useMobile();
  const isTimeline = viewType === DatabaseViewType.Timeline;

  return (
    <Popover>
      <PopoverTrigger>
        <TextButton type="button" aria-label={t("Properties")}>
          {isMobile ? <EyeIcon size={20} /> : t("Properties")}
        </TextButton>
      </PopoverTrigger>
      <PopoverContent width={260} align="end" aria-label={t("Properties")}>
        {isTimeline && <GroupTitle>{t("Timeline")}</GroupTitle>}
        <PropertyList
          shown={viewProperties(properties, viewType, visibleIds, excludeId)}
          properties={properties}
          excludeId={excludeId}
          titles={sectionTitles(viewType, t)}
          readOnly={readOnly}
          onChange={onChange}
        />
        {isTimeline && onTableChange && (
          <>
            <GroupTitle>{t("Table")}</GroupTitle>
            <PropertyList
              shown={timelineTableProperties(properties, tableVisibleIds)}
              properties={properties}
              titles={{
                shown: t("Shown in table"),
                hidden: t("Hidden in table"),
              }}
              readOnly={readOnly}
              onChange={onTableChange}
            />
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

type PropertyListProps = {
  /** The properties shown, in display order. */
  shown: DatabaseProperty[];
  /** The properties of the collection in schema order. */
  properties: DatabaseProperty[];
  /** The id of a property that is never listed. */
  excludeId?: string;
  /** The titles of the sections of shown and hidden properties. */
  titles: { shown: string; hidden: string };
  readOnly: boolean;
  /** Called with the ids of the properties to show, in display order. */
  onChange: (ids: string[]) => void;
};

/** The shown properties, which can be reordered, followed by the hidden ones. */
function PropertyList({
  shown,
  properties,
  excludeId,
  titles,
  readOnly,
  onChange,
}: PropertyListProps) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  );

  const shownIds = new Set(shown.map((property) => property.id));
  const hidden = properties.filter(
    (property) => property.id !== excludeId && !shownIds.has(property.id)
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) {
      return;
    }
    const ids = shown.map((property) => property.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from >= 0 && to >= 0) {
      onChange(arrayMove(ids, from, to));
    }
  };

  const toggle = (property: DatabaseProperty, visible: boolean) => {
    const others = shown
      .map((item) => item.id)
      .filter((id) => id !== property.id);
    onChange(visible ? [...others, property.id] : others);
  };

  return (
    <>
      <SectionHeader>
        <SectionTitle>{titles.shown}</SectionTitle>
        {!readOnly && shown.length > 0 && (
          <TextButton type="button" onClick={() => onChange([])}>
            {t("Hide all")}
          </TextButton>
        )}
      </SectionHeader>
      <DndContext
        sensors={sensors}
        modifiers={[restrictToVerticalAxis]}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={shown.map((property) => property.id)}
          strategy={verticalListSortingStrategy}
        >
          {shown.map((property) => (
            <PropertyRow
              key={property.id}
              property={property}
              shown
              readOnly={readOnly}
              onToggle={() => toggle(property, false)}
            />
          ))}
        </SortableContext>
      </DndContext>
      {hidden.length > 0 && (
        <>
          <SectionHeader>
            <SectionTitle>{titles.hidden}</SectionTitle>
            {!readOnly && (
              <TextButton
                type="button"
                onClick={() =>
                  onChange([
                    ...shown.map((property) => property.id),
                    ...hidden.map((property) => property.id),
                  ])
                }
              >
                {t("Show all")}
              </TextButton>
            )}
          </SectionHeader>
          {hidden.map((property) => (
            <PropertyRow
              key={property.id}
              property={property}
              shown={false}
              readOnly={readOnly}
              onToggle={() => toggle(property, true)}
            />
          ))}
        </>
      )}
    </>
  );
}

/** The titles of the shown and hidden sections for a layout. */
function sectionTitles(type: DatabaseViewType, t: TFunction) {
  switch (type) {
    case DatabaseViewType.Timeline:
      return {
        shown: t("Shown on bars"),
        hidden: t("Hidden on bars"),
      };
    case DatabaseViewType.List:
      return { shown: t("Shown in list"), hidden: t("Hidden in list") };
    case DatabaseViewType.Gallery:
      return { shown: t("Shown in gallery"), hidden: t("Hidden in gallery") };
    case DatabaseViewType.Board:
      return { shown: t("Shown in board"), hidden: t("Hidden in board") };
    default:
      return { shown: t("Shown in table"), hidden: t("Hidden in table") };
  }
}

type PropertyRowProps = {
  property: DatabaseProperty;
  shown: boolean;
  readOnly: boolean;
  onToggle: () => void;
};

/** A property with a handle to drag it, when shown, and an eye to toggle it. */
function PropertyRow({
  property,
  shown,
  readOnly,
  onToggle,
}: PropertyRowProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: property.id, disabled: !shown || readOnly });

  return (
    <Row
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {shown && !readOnly ? (
        <Handle
          type="button"
          aria-label={t("Drag to reorder")}
          {...attributes}
          {...listeners}
        >
          ⋮⋮
        </Handle>
      ) : (
        <HandleSpacer />
      )}
      <Name>{property.name}</Name>
      {!readOnly && (
        <NudeButton
          size={24}
          aria-label={shown ? t("Hide") : t("Show")}
          onClick={onToggle}
        >
          {shown ? <EyeIcon size={20} /> : <HiddenIcon size={20} />}
        </NudeButton>
      )}
    </Row>
  );
}

const SectionHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 4px 0;
`;

const GroupTitle = styled.div`
  margin: 4px 0;
  font-size: 13px;
  font-weight: 600;
  color: ${s("text")};
`;

const SectionTitle = styled.div`
  font-size: 12px;
  font-weight: 500;
  color: ${s("textTertiary")};
`;

const Row = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  color: ${s("text")};
  background: ${s("menuBackground")};
`;

const Name = styled.div`
  flex: 1;
  min-width: 0;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Handle = styled.button`
  border: 0;
  padding: 0 2px;
  background: none;
  color: ${s("textTertiary")};
  cursor: grab;
  touch-action: none;
  font-size: 12px;
  letter-spacing: -2px;
`;

const HandleSpacer = styled.span`
  flex: 0 0 12px;
`;
