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
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import NudeButton from "~/components/NudeButton";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { TextButton } from "./common";
import { setPropertyVisible, visibleProperties } from "./tableColumns";

type Props = {
  /** The properties of the collection in schema order. */
  properties: DatabaseProperty[];
  /** The saved ids of the properties shown, in order, all when unset. */
  visibleIds?: string[];
  /** Whether the user may only look at the columns. */
  readOnly: boolean;
  /** Called with the ids of the properties to show, in display order. */
  onChange: (visibleIds: string[]) => void;
};

/**
 * A button that opens a popover to show, hide and reorder table columns.
 * Shown properties are dragged to reorder them, the eye shows or hides one.
 */
export function PropertiesPanel({
  properties,
  visibleIds,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  );

  const shown = visibleProperties(properties, visibleIds);
  const shownIds = new Set(shown.map((property) => property.id));
  const hidden = properties.filter((property) => !shownIds.has(property.id));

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

  const toggle = (property: DatabaseProperty, visible: boolean) =>
    onChange(setPropertyVisible(properties, visibleIds, property.id, visible));

  return (
    <Popover>
      <PopoverTrigger>
        <TextButton type="button">{t("Properties")}</TextButton>
      </PopoverTrigger>
      <PopoverContent width={260} align="end" aria-label={t("Properties")}>
        <SectionHeader>
          <SectionTitle>{t("Shown in table")}</SectionTitle>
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
              <SectionTitle>{t("Hidden in table")}</SectionTitle>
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
