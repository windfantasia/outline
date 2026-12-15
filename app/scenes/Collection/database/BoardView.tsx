import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { CollapsedIcon, ExpandedIcon } from "outline-icons";
import { observer } from "mobx-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styled, { useTheme } from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseNoValueGroupId,
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseBoardConfig,
  type DatabasePropertyValue,
} from "@shared/types";
import NudeButton from "~/components/NudeButton";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { BoardColumnMenu } from "./BoardColumnMenu";
import { BoardHiddenGroups } from "./BoardHiddenGroups";
import {
  boardGroups,
  boardLayout,
  cellId,
  groupIdOf,
  parseCellId,
  singleSectionId,
  withId,
  type BoardColumnLayout,
  type BoardRow,
  type BoardSectionLayout,
} from "./boardGroups";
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
import { rowColor, rowColorBackground } from "./rowColors";
import useAllRows, { maxRows } from "./useAllRows";
import { boardGroupProperty, viewProperties } from "./viewProperties";

/** How many cards a column shows at first, and adds each time. */
const cardsPerColumn = 50;

/** The properties a sub group can be made of: select and status properties. */
const isChoiceProperty = (property: DatabaseProperty) =>
  property.type === DatabasePropertyType.Select ||
  property.type === DatabasePropertyType.Status;

/**
 * Displays rows as cards in a column for each choice of a select property,
 * optionally split into sub groups by a second property. Dragging a card to
 * another column or sub group changes the values of those properties.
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
  const subGroupBy = properties.find(
    (property) =>
      property.id === view.config.board?.subGroupPropertyId &&
      property.id !== groupBy?.id &&
      isChoiceProperty(property)
  );

  const { rowIds, truncated, addRow } = useAllRows(
    databaseDocument.id,
    { filters, filterOperator, sorts },
    !!groupBy
  );
  // Drawing every card of a large database is slow, so columns show a part.
  const [limits, setLimits] = useState<Record<string, number>>({});
  // Cards that were just added or moved are shown wherever they are.
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set());
  // What a user who cannot save the view collapsed, which lasts until reload.
  const [collapsed, setCollapsed] = useState<DatabaseBoardConfig>();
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

  const board: DatabaseBoardConfig = { ...view.config.board, ...collapsed };
  const canEdit = can.update;
  const choices = groupBy.options.choices ?? [];
  const known = new Set(choices.map((choice) => choice.id));
  const subKnown = new Set(
    (subGroupBy?.options.choices ?? []).map((choice) => choice.id)
  );
  const shown = viewProperties(
    properties,
    DatabaseViewType.Board,
    view.config.visiblePropertyIds,
    groupBy.id
  );

  const columnOf = (documentId: string) =>
    groupIdOf(database.getValue(documentId, groupBy.id), known);
  const sectionOf = (documentId: string) =>
    subGroupBy
      ? groupIdOf(database.getValue(documentId, subGroupBy.id), subKnown)
      : singleSectionId;

  const layout = boardLayout(
    boardGroups(choices, t("No value")),
    subGroupBy
      ? boardGroups(subGroupBy.options.choices ?? [], t("No value"))
      : undefined,
    rowIds
      .filter((id) => documents.get(id))
      .map((id): BoardRow => ({
        id,
        column: columnOf(id),
        section: subGroupBy ? sectionOf(id) : undefined,
      })),
    board
  );

  /** Saves a change of the board, or only shows it to a user who cannot. */
  const updateBoard = (patch: DatabaseBoardConfig) => {
    if (!canEdit) {
      setCollapsed((current) => ({ ...current, ...patch }));
      return;
    }
    database
      .updateView(view, {
        config: { ...view.config, board: { ...view.config.board, ...patch } },
      })
      .catch(showError);
  };

  const handleHide = (id: string) =>
    updateBoard({ hiddenGroupIds: withId(board.hiddenGroupIds, id, true) });

  const handleShow = (id: string) =>
    updateBoard({ hiddenGroupIds: withId(board.hiddenGroupIds, id, false) });

  const handleToggleColumn = (id: string, collapse: boolean) =>
    updateBoard({
      collapsedGroupIds: withId(board.collapsedGroupIds, id, collapse),
    });

  const handleToggleSection = (id: string, collapse: boolean) =>
    updateBoard({
      collapsedSubGroupIds: withId(board.collapsedSubGroupIds, id, collapse),
    });

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) {
      return;
    }
    const documentId = String(active.id);
    const target = parseCellId(String(over.id));
    const changes: Record<string, string | null> = {};
    if (columnOf(documentId) !== target.column) {
      changes[groupBy.id] =
        target.column === DatabaseNoValueGroupId ? null : target.column;
    }
    if (subGroupBy && sectionOf(documentId) !== target.section) {
      changes[subGroupBy.id] =
        target.section === DatabaseNoValueGroupId ? null : target.section;
    }
    if (Object.keys(changes).length) {
      pin(documentId);
      database.setValues(documentId, changes).catch(showError);
    }
  };

  const handleAdd = async (sectionId: string, columnId: string) => {
    const values: Record<string, DatabasePropertyValue> = {};
    if (columnId !== DatabaseNoValueGroupId) {
      values[groupBy.id] = columnId;
    }
    if (subGroupBy && sectionId !== DatabaseNoValueGroupId) {
      values[subGroupBy.id] = sectionId;
    }
    try {
      const id = await database.createRow(databaseDocument.id, {
        values: Object.keys(values).length ? values : undefined,
        viewId: view.id,
      });
      pin(id);
      addRow(id);
    } catch (err) {
      showError(err);
    }
  };

  const renderColumn = (
    section: BoardSectionLayout,
    column: BoardColumnLayout
  ) => {
    const id = cellId(section.id, column.id);
    if (column.collapsed) {
      return (
        <Cell key={id} id={id} collapsed>
          <StripButton
            type="button"
            aria-label={t("Expand {{ name }}", { name: column.name })}
            onClick={() => handleToggleColumn(column.id, false)}
          >
            <CollapsedIcon size={18} />
            <StripName>
              <Dot $color={column.color} />
              {column.name}
              <Count>
                {section.header
                  ? section.cards[column.id].length
                  : column.count}
              </Count>
            </StripName>
          </StripButton>
        </Cell>
      );
    }
    const ids = section.cards[column.id];
    const limit = limits[id] ?? cardsPerColumn;
    const visible = ids.filter(
      (rowId, index) => index < limit || pinned.has(rowId)
    );
    const hidden = ids.length - visible.length;
    return (
      <Cell key={id} id={id}>
        <ColumnHeader>
          <Dot $color={column.color} />
          <Name>{column.name}</Name>
          <Count>{ids.length}</Count>
          <Spacer />
          {canEdit ? (
            <BoardColumnMenu
              name={column.name}
              onHide={() => handleHide(column.id)}
              onCollapse={() => handleToggleColumn(column.id, true)}
            />
          ) : (
            <NudeButton
              size={24}
              aria-label={t("Collapse {{ name }}", { name: column.name })}
              onClick={() => handleToggleColumn(column.id, true)}
            >
              <ExpandedIcon size={18} />
            </NudeButton>
          )}
        </ColumnHeader>
        {visible.map((rowId) => (
          <Card
            key={rowId}
            id={rowId}
            view={view}
            title={documents.get(rowId)?.title || t("Untitled")}
            path={documents.get(rowId)?.path ?? ""}
            rowIds={rowIds}
            disabled={isMobile || !policies.abilities(rowId).update}
            properties={shown}
          />
        ))}
        {hidden > 0 && (
          <TextButton
            type="button"
            onClick={() =>
              setLimits((current) => ({
                ...current,
                [id]: limit + cardsPerColumn,
              }))
            }
          >
            {t("{{ count }} more", { count: hidden })}
          </TextButton>
        )}
        {can.createChildDocument && (
          <TextButton
            type="button"
            onClick={() => void handleAdd(section.id, column.id)}
          >
            + {t("New row")}
          </TextButton>
        )}
      </Cell>
    );
  };

  const hiddenGroups = layout.hidden.length > 0 && (
    <BoardHiddenGroups
      groups={layout.hidden}
      canEdit={canEdit}
      onShow={handleShow}
    />
  );
  const single = !subGroupBy;

  return (
    <>
      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <Scroller>
          {layout.sections.map((section) => (
            <Section key={section.id}>
              {section.header && (
                <SectionHeader>
                  <NudeButton
                    size={24}
                    aria-expanded={!section.collapsed}
                    aria-label={section.name}
                    onClick={() =>
                      handleToggleSection(section.id, !section.collapsed)
                    }
                  >
                    {section.collapsed ? (
                      <CollapsedIcon size={18} />
                    ) : (
                      <ExpandedIcon size={18} />
                    )}
                  </NudeButton>
                  <Dot $color={section.color} />
                  {section.name}
                  <Count>{section.count}</Count>
                </SectionHeader>
              )}
              {!section.collapsed && (
                <Columns>
                  {layout.columns.map((column) =>
                    renderColumn(section, column)
                  )}
                  {single && hiddenGroups}
                </Columns>
              )}
            </Section>
          ))}
          {!single && hiddenGroups && <Columns>{hiddenGroups}</Columns>}
        </Scroller>
      </DndContext>
      {truncated && (
        <Message>
          {t("Only the first {{ count }} rows are shown.", { count: maxRows })}
        </Message>
      )}
    </>
  );
});

type CellProps = {
  id: string;
  collapsed?: boolean;
  children: ReactNode;
};

/** A place of the board that cards can be dropped on. */
function Cell({ id, collapsed, children }: CellProps) {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <ColumnBox ref={setNodeRef} $over={isOver} $collapsed={!!collapsed}>
      {children}
    </ColumnBox>
  );
}

type CardProps = {
  id: string;
  view: DatabaseView;
  title: string;
  path: string;
  rowIds: string[];
  disabled: boolean;
  properties: DatabaseProperty[];
};

/** A row on the board, showing its title and the values it holds. */
const Card = observer(function Card_({
  id,
  view,
  title,
  path,
  rowIds,
  disabled,
  properties,
}: CardProps) {
  const { database, documents, policies } = useStores();
  const theme = useTheme();
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id, disabled });
  const document = documents.get(id);
  const color = document ? rowColor(view, document, database) : undefined;

  return (
    <CardBox
      ref={setNodeRef}
      $dragging={isDragging}
      $background={color ? rowColorBackground(color, theme.isDark) : undefined}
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
          property.type === DatabasePropertyType.Button
            ? false
            : property.type === DatabasePropertyType.Rollup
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
              readOnly={
                property.type !== DatabasePropertyType.Button ||
                !policies.abilities(id).update
              }
              compact
              onChange={() => undefined}
            />
          </CardValue>
        );
      })}
    </CardBox>
  );
});

const Scroller = styled.div`
  overflow-x: auto;
  padding-bottom: 16px;
  margin-bottom: 16px;

  ${mobileQuery} {
    scroll-snap-type: x mandatory;
  }
`;

const Section = styled.div`
  width: max-content;
  min-width: 100%;
  margin-bottom: 12px;
`;

const SectionHeader = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0 6px;
  font-size: 14px;
  font-weight: 500;
  color: ${s("text")};
`;

const Columns = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 12px;
`;

const ColumnBox = styled.div<{ $over: boolean; $collapsed: boolean }>`
  flex: 0 0 ${(props) => (props.$collapsed ? "44px" : "260px")};
  scroll-snap-align: start;

  ${mobileQuery} {
    flex-basis: ${(props) => (props.$collapsed ? "44px" : "80vw")};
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

const Name = styled.span`
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Spacer = styled.span`
  flex: 1;
`;

const StripButton = styled.button`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  border: 0;
  padding: 0;
  background: transparent;
  color: ${s("textSecondary")};
  font-size: 13px;
  font-weight: 500;
  cursor: var(--pointer);
`;

const StripName = styled.span`
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  writing-mode: vertical-rl;
`;

const Dot = styled.span<{ $color: string }>`
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: ${(props) => props.$color};
`;

const Count = styled.span`
  color: ${s("textTertiary")};
  font-weight: 400;
`;

const CardBox = styled.div<{ $dragging: boolean; $background?: string }>`
  position: relative;
  z-index: ${(props) => (props.$dragging ? 10 : "auto")};
  padding: 8px 8px 6px;
  border-radius: 6px;
  border: 1px solid ${s("divider")};
  background: ${(props) => props.$background ?? props.theme.background};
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
