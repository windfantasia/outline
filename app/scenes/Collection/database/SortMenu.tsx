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
import { CloseIcon } from "outline-icons";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  DatabaseRowField,
  type DatabaseSort,
} from "@shared/types";
import { InputSelect, type Option } from "~/components/InputSelect";
import NudeButton from "~/components/NudeButton";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { TextButton } from "./common";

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

/**
 * What a sort is by: the id of the property, or the name of the field.
 *
 * @param sort the sort.
 * @returns the key that tells the sort apart from the others of a view.
 */
export const sortTarget = (sort: DatabaseSort): string =>
  sort.propertyId ?? sort.field ?? DatabaseRowField.Title;

type Props = {
  /** The sorts of the view, in order of precedence. */
  sorts: DatabaseSort[];
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the sorts. */
  readOnly: boolean;
  /** Called with the new sorts. */
  onChange: (sorts: DatabaseSort[]) => void;
  /** The button that opens the popover. */
  children: ReactNode;
};

/**
 * A popover that lists the sorts of a view, to change the property and the
 * direction of each, drag them into order, add one and delete them.
 * A property is sorted by once at most.
 */
export function SortMenu({
  sorts,
  properties,
  readOnly,
  onChange,
  children,
}: Props) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  );

  const targets: { value: string; label: string }[] = [
    { value: DatabaseRowField.Title, label: t("Title") },
    ...properties
      .filter((property) => !unsortableTypes.has(property.type))
      .map((property) => ({ value: property.id, label: property.name })),
  ];
  const used = new Set(sorts.map(sortTarget));
  const free = targets.filter((target) => !used.has(target.value));

  const toSort = (
    target: string,
    direction: DatabaseSort["direction"]
  ): DatabaseSort => ({
    ...(target === DatabaseRowField.Title
      ? { field: DatabaseRowField.Title }
      : { propertyId: target }),
    direction,
  });

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) {
      return;
    }
    const keys = sorts.map(sortTarget);
    const from = keys.indexOf(String(active.id));
    const to = keys.indexOf(String(over.id));
    if (from >= 0 && to >= 0) {
      onChange(arrayMove(sorts, from, to));
    }
  };

  return (
    <Popover>
      <PopoverTrigger>{children}</PopoverTrigger>
      <PopoverContent width={340} align="end" aria-label={t("Sort")}>
        {sorts.length === 0 && <Empty>{t("No sorts")}</Empty>}
        <DndContext
          sensors={sensors}
          modifiers={[restrictToVerticalAxis]}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={sorts.map(sortTarget)}
            strategy={verticalListSortingStrategy}
          >
            {sorts.map((sort, index) => {
              const key = sortTarget(sort);
              const options: Option[] = targets
                .filter(
                  (target) => target.value === key || !used.has(target.value)
                )
                .map((target): Option => ({
                  type: "item",
                  label: target.label,
                  value: target.value,
                }));
              return (
                <SortRow
                  key={key}
                  id={key}
                  sort={sort}
                  options={options}
                  readOnly={readOnly}
                  onChange={(next) =>
                    onChange(
                      sorts.map((item, i) => (i === index ? next : item))
                    )
                  }
                  onRemove={() => onChange(sorts.filter((_, i) => i !== index))}
                  toSort={toSort}
                />
              );
            })}
          </SortableContext>
        </DndContext>
        {!readOnly && (
          <Footer>
            {free.length > 0 && (
              <TextButton
                type="button"
                onClick={() =>
                  onChange([...sorts, toSort(free[0].value, "asc")])
                }
              >
                + {t("Add sort")}
              </TextButton>
            )}
            {sorts.length > 0 && (
              <TextButton type="button" onClick={() => onChange([])}>
                {t("Delete sort")}
              </TextButton>
            )}
          </Footer>
        )}
      </PopoverContent>
    </Popover>
  );
}

type SortRowProps = {
  id: string;
  sort: DatabaseSort;
  options: Option[];
  readOnly: boolean;
  onChange: (sort: DatabaseSort) => void;
  onRemove: () => void;
  toSort: (
    target: string,
    direction: DatabaseSort["direction"]
  ) => DatabaseSort;
};

/** A sort with a handle to drag it, its property and direction, and delete. */
function SortRow({
  id,
  sort,
  options,
  readOnly,
  onChange,
  onRemove,
  toSort,
}: SortRowProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id, disabled: readOnly });

  return (
    <Row
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {readOnly ? (
        <HandleSpacer />
      ) : (
        <Handle
          type="button"
          aria-label={t("Drag to reorder")}
          {...attributes}
          {...listeners}
        >
          ⋮⋮
        </Handle>
      )}
      <Cell>
        <InputSelect
          label={t("Property")}
          labelHidden
          disabled={readOnly}
          value={id}
          options={options}
          onChange={(target) => onChange(toSort(target, sort.direction))}
        />
      </Cell>
      <Cell>
        <InputSelect
          label={t("Direction")}
          labelHidden
          disabled={readOnly}
          value={sort.direction}
          options={[
            { type: "item", label: t("Ascending"), value: "asc" },
            { type: "item", label: t("Descending"), value: "desc" },
          ]}
          onChange={(direction) =>
            onChange({
              ...sort,
              direction: direction as DatabaseSort["direction"],
            })
          }
        />
      </Cell>
      {!readOnly && (
        <NudeButton size={24} aria-label={t("Delete")} onClick={onRemove}>
          <CloseIcon size={18} />
        </NudeButton>
      )}
    </Row>
  );
}

const Empty = styled.div`
  margin: 4px 0 8px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const Row = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  background: ${s("menuBackground")};
`;

const Cell = styled.div`
  flex: 1 1 0;
  min-width: 0;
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

const Footer = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
`;
