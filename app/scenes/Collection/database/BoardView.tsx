import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType, DatabaseViewType } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import {
  Message,
  TextButton,
  mobileQuery,
  showError,
  type ViewProps,
} from "./common";
import { PeekLink } from "./PeekLink";
import PropertyValue from "./PropertyValue";
import { isRollupEmpty } from "./rollup";
import useAllRows, { maxRows } from "./useAllRows";
import { boardGroupProperty, viewProperties } from "./viewProperties";

/** The id of the column for rows that have no value. */
const noValue = "none";

const defaultColor = "#8a94a6";

/** How many cards a column shows at first, and adds each time. */
const cardsPerColumn = 50;

/**
 * Displays rows as cards in a column for each choice of a select property.
 * Dragging a card to another column changes the value of that property.
 */
const BoardView = observer(function BoardView_({
  document: databaseDocument,
  view,
  properties,
  filters,
  filterOperator,
  sorts,
}: ViewProps) {
  const { t } = useTranslation();
  const { database, documents, policies } = useStores();
  const can = usePolicy(databaseDocument);
  const isMobile = useMobile();
  const groupBy = boardGroupProperty(properties, view.config.groupByPropertyId);

  const { rowIds, truncated, addRow } = useAllRows(
    databaseDocument.id,
    { filters, filterOperator, sorts },
    !!groupBy
  );
  // Drawing every card of a large database is slow, so columns show a part.
  const [limits, setLimits] = useState<Record<string, number>>({});
  // Cards that were just added or moved are shown wherever they are.
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  const pin = (id: string) => setPinned((ids) => new Set(ids).add(id));
  // A small distance before dragging starts keeps cards clickable.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  if (!groupBy) {
    return (
      <Message>
        {t(
          "Add a select property in the view options to group rows on a board."
        )}
      </Message>
    );
  }

  const choices = groupBy.options.choices ?? [];
  const columns = [
    { id: noValue, name: t("No value"), color: defaultColor },
    ...choices.map((choice) => ({
      id: choice.id,
      name: choice.name,
      color: choice.color ?? defaultColor,
    })),
  ];
  const known = new Set(choices.map((choice) => choice.id));
  const columnOf = (documentId: string) => {
    const value = database.getValue(documentId, groupBy.id);
    return typeof value === "string" && known.has(value) ? value : noValue;
  };
  const shown = viewProperties(
    properties,
    DatabaseViewType.Board,
    view.config.visiblePropertyIds,
    groupBy.id
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const documentId = String(active.id);
    if (!over || columnOf(documentId) === over.id) {
      return;
    }
    pin(documentId);
    database
      .setValue(
        documentId,
        groupBy.id,
        over.id === noValue ? null : String(over.id)
      )
      .catch(showError);
  };

  const handleAdd = async (columnId: string) => {
    try {
      const id = await database.createRow(databaseDocument.id, {
        values: columnId === noValue ? undefined : { [groupBy.id]: columnId },
      });
      pin(id);
      addRow(id);
    } catch (err) {
      showError(err);
    }
  };

  return (
    <>
      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <Columns>
          {columns.map((column) => {
            const ids = rowIds.filter(
              (id) => documents.get(id) && columnOf(id) === column.id
            );
            const limit = limits[column.id] ?? cardsPerColumn;
            const visible = ids.filter(
              (id, index) => index < limit || pinned.has(id)
            );
            const hidden = ids.length - visible.length;
            return (
              <Column key={column.id} id={column.id}>
                <ColumnHeader>
                  <Dot $color={column.color} />
                  {column.name}
                  <Count>{ids.length}</Count>
                </ColumnHeader>
                {visible.map((id) => (
                  <Card
                    key={id}
                    id={id}
                    title={documents.get(id)?.title || t("Untitled")}
                    path={documents.get(id)?.path ?? ""}
                    rowIds={rowIds}
                    disabled={isMobile || !policies.abilities(id).update}
                    properties={shown}
                  />
                ))}
                {hidden > 0 && (
                  <TextButton
                    type="button"
                    onClick={() =>
                      setLimits((current) => ({
                        ...current,
                        [column.id]: limit + cardsPerColumn,
                      }))
                    }
                  >
                    {t("{{ count }} more", { count: hidden })}
                  </TextButton>
                )}
                {can.createChildDocument && (
                  <TextButton
                    type="button"
                    onClick={() => handleAdd(column.id)}
                  >
                    + {t("New row")}
                  </TextButton>
                )}
              </Column>
            );
          })}
        </Columns>
      </DndContext>
      {truncated && (
        <Message>
          {t("Only the first {{ count }} rows are shown.", { count: maxRows })}
        </Message>
      )}
    </>
  );
});

type ColumnProps = {
  id: string;
  children: React.ReactNode;
};

/** A column of the board that cards can be dropped on. */
function Column({ id, children }: ColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <ColumnBox ref={setNodeRef} $over={isOver}>
      {children}
    </ColumnBox>
  );
}

type CardProps = {
  id: string;
  title: string;
  path: string;
  rowIds: string[];
  disabled: boolean;
  properties: DatabaseProperty[];
};

/** A row on the board, showing its title and the values it holds. */
const Card = observer(function Card_({
  id,
  title,
  path,
  rowIds,
  disabled,
  properties,
}: CardProps) {
  const { database } = useStores();
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id, disabled });

  return (
    <CardBox
      ref={setNodeRef}
      $dragging={isDragging}
      style={
        transform
          ? { transform: `translate(${transform.x}px, ${transform.y}px)` }
          : undefined
      }
      {...listeners}
      {...attributes}
    >
      <CardTitle to={path} rowId={id} rowIds={rowIds}>
        {title}
      </CardTitle>
      {properties.map((property) => {
        const value = database.getValue(id, property.id);
        const empty =
          property.type === DatabasePropertyType.Rollup
            ? isRollupEmpty(database.getRollup(id, property.id))
            : property.type === DatabasePropertyType.Formula
              ? !database.getFormula(id, property.id)
              : value === undefined || value === false;
        return empty ? null : (
          <CardValue key={property.id} title={property.name}>
            <PropertyValue
              property={property}
              documentId={id}
              value={value}
              readOnly
              compact
              onChange={() => undefined}
            />
          </CardValue>
        );
      })}
    </CardBox>
  );
});

const Columns = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 12px;
  overflow-x: auto;
  padding-bottom: 16px;
  margin-bottom: 16px;

  ${mobileQuery} {
    scroll-snap-type: x mandatory;
  }
`;

const ColumnBox = styled.div<{ $over: boolean }>`
  flex: 0 0 260px;
  scroll-snap-align: start;

  ${mobileQuery} {
    flex-basis: 80vw;
  }
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 120px;
  padding: 8px;
  border-radius: 8px;
  background: ${s("backgroundSecondary")};
  outline: ${(props) => (props.$over ? "2px solid" : "0")};
  outline-color: ${s("accent")};
`;

const ColumnHeader = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px 4px;
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
`;

const Dot = styled.span<{ $color: string }>`
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: ${(props) => props.$color};
`;

const Count = styled.span`
  color: ${s("textTertiary")};
  font-weight: 400;
`;

const CardBox = styled.div<{ $dragging: boolean }>`
  position: relative;
  z-index: ${(props) => (props.$dragging ? 10 : "auto")};
  padding: 8px 8px 6px;
  border-radius: 6px;
  border: 1px solid ${s("divider")};
  background: ${s("background")};
  box-shadow: ${(props) =>
    props.$dragging ? "0 4px 12px rgba(0, 0, 0, 0.15)" : "none"};
  cursor: grab;
  touch-action: none;

  ${mobileQuery} {
    cursor: auto;
    touch-action: auto;
  }
`;

const CardTitle = styled(PeekLink)`
  display: block;
  font-size: 14px;
  font-weight: 500;
  color: ${s("text")};
  overflow-wrap: anywhere;

  &:hover {
    text-decoration: underline;
  }
`;

const CardValue = styled.div`
  margin: 2px 0 0 -6px;
  font-size: 13px;
`;

export default BoardView;
