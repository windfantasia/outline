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
import { viewProperties } from "./viewProperties";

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
};

/**
 * A button that opens a popover to show, hide and reorder the properties of a
 * table, list, gallery or board.
 * Shown properties are dragged to reorder them, the eye shows or hides one.
 */
export function PropertiesPanel({
  viewType,
  excludeId,
  properties,
  visibleIds,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const isMobile = useMobile();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  );

  const shown = viewProperties(properties, viewType, visibleIds, excludeId);
  const shownIds = new Set(shown.map((property) => property.id));
  const hidden = properties.filter(
    (property) => property.id !== excludeId && !shownIds.has(property.id)
  );
  const titles = sectionTitles(viewType, t);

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
    <Popover>
      <PopoverTrigger>
        <TextButton type="button" aria-label={t("Properties")}>
          {isMobile ? <EyeIcon size={20} /> : t("Properties")}
        </TextButton>
      </PopoverTrigger>
      <PopoverContent width={260} align="end" aria-label={t("Properties")}>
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
      </PopoverContent>
    </Popover>
  );
}

/** The titles of the shown and hidden sections for a layout. */
function sectionTitles(type: DatabaseViewType, t: TFunction) {
  switch (type) {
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
