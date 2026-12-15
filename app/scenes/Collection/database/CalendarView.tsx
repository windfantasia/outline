import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { addDays, addMonths, parseISO } from "date-fns";
import { observer } from "mobx-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType, type DatabaseDateValue } from "@shared/types";
import type { DatabaseView } from "~/stores/DatabaseStore";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import {
  daysBetween,
  daysOf,
  monthGrid,
  resizeRange,
  shiftDays,
  toDay,
  weekGrid,
} from "./calendarDates";
import {
  layoutWeek,
  type CalendarBar,
  type CalendarItem,
} from "./calendarLayout";
import { CalendarMobile } from "./CalendarMobile";
import { CalendarNoDate, NoDatePreview } from "./CalendarNoDate";
import {
  Message,
  TextButton,
  ToolbarButton,
  mobileQuery,
  showError,
  type ViewProps,
} from "./common";
import { PeekLink } from "./PeekLink";
import useAllRows, { maxRows } from "./useAllRows";
import { useRowColorBackground } from "./useRowColorBackground";

/** The number of lanes a day of a month shows before the rest is folded away. */
const visibleLanes = 3;

/** The number of lanes a day of a week shows before the rest is folded away. */
const visibleWeekLanes = 12;

/** The height of a lane of bars and the gap between lanes, in pixels. */
const laneHeight = 20;
const laneGap = 2;

type CalendarMode = "month" | "week";

/** What a dragged thing is, kept with it while it is dragged. */
type DragData = {
  kind: "move" | "start" | "end" | "nodate";
  rowId: string;
  /** The day the bar a row is moved by starts on, in the week it is in. */
  from?: string;
};

const isDateValue = (value: unknown): value is DatabaseDateValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Finds the day of the calendar under a point of the screen. */
function dayAt(x: number, y: number): string | undefined {
  for (const element of document.elementsFromPoint(x, y)) {
    const day = element.closest("[data-day]")?.getAttribute("data-day");
    if (day) {
      return day;
    }
  }
  return undefined;
}

/**
 * Displays rows on the days of a month or a week by a date property. A row
 * that covers several days is one bar that is cut at the end of each week.
 * Dragging a bar to another day moves its date and keeps its length, dragging
 * an end of a bar changes the start or the end, and a row without a date can
 * be dragged from a list onto a day.
 */
const CalendarView = observer(function CalendarView_({
  document: databaseDocument,
  view,
  properties,
  filters,
  filterOperator,
}: ViewProps) {
  const { t, i18n } = useTranslation();
  const { database, documents, policies } = useStores();
  const can = usePolicy(databaseDocument);
  const isMobile = useMobile();
  const [selected, setSelected] = useState<string | undefined>();
  const [anchor, setAnchor] = useState(() => new Date());
  const [expanded, setExpanded] = useState<string | undefined>();
  const [localMode, setLocalMode] = useState<CalendarMode>();
  const [dragging, setDragging] = useState<string | undefined>();
  const grabbedDay = useRef<string | undefined>(undefined);

  const mode: CalendarMode =
    (can.update ? undefined : localMode) ??
    view.config.calendar?.mode ??
    "month";

  const dates = properties.filter(
    (property) => property.type === DatabasePropertyType.Date
  );
  const dateProperty =
    dates.find((property) => property.id === view.config.datePropertyId) ??
    dates[0];
  const allowRange = dateProperty?.options.allowRange !== false;

  const days = useMemo(
    () => (mode === "week" ? weekGrid(anchor) : monthGrid(anchor)),
    [mode, anchor]
  );
  const { rowIds, truncated, addRow } = useAllRows(
    databaseDocument.id,
    {
      filters,
      filterOperator,
      sorts: [],
      datePropertyId: dateProperty?.id,
      range: { start: days[0], end: days[days.length - 1] },
    },
    !!dateProperty
  );
  const { rowIds: undatedIds } = useAllRows(
    databaseDocument.id,
    {
      filters,
      filterOperator,
      sorts: [],
      datePropertyId: dateProperty?.id,
      withoutDate: true,
    },
    !!dateProperty
  );
  // A small distance before dragging starts keeps rows clickable.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const locale = i18n.language.replace("_", "-");
  const label = useMemo(() => {
    if (mode === "month") {
      return new Intl.DateTimeFormat(locale, {
        year: "numeric",
        month: "long",
      }).format(anchor);
    }
    const formatter = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
    return `${formatter.format(parseISO(days[0]))} – ${formatter.format(
      parseISO(days[days.length - 1])
    )}`;
  }, [locale, mode, anchor, days]);
  const weekdays = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return days.slice(0, 7).map((day) => formatter.format(parseISO(day)));
  }, [locale, days]);

  if (!dateProperty) {
    return (
      <Message>
        {t(
          "Add a date property in the view options to show rows on a calendar."
        )}
      </Message>
    );
  }

  const items: CalendarItem[] = [];
  for (const id of rowIds) {
    const value = database.getValue(id, dateProperty.id);
    if (isDateValue(value) && documents.get(id)) {
      items.push({ id, ...daysOf(value) });
    }
  }
  const undated = undatedIds.filter(
    (id) =>
      documents.get(id) && !isDateValue(database.getValue(id, dateProperty.id))
  );

  const weeks: string[][] = [];
  for (let index = 0; index < days.length; index += 7) {
    weeks.push(days.slice(index, index + 7));
  }

  const today = toDay(new Date());
  const currentMonth = toDay(anchor).slice(0, 7);
  // On narrow screens a month lists the rows of one day below the grid.
  const selectedDay =
    selected && days.includes(selected)
      ? selected
      : days.includes(today)
        ? today
        : `${currentMonth}-01`;
  const cap = mode === "week" ? visibleWeekLanes : visibleLanes;

  const changeMode = (next: CalendarMode) => {
    if (next === mode) {
      return;
    }
    if (can.update) {
      database
        .updateView(view, {
          config: {
            ...view.config,
            calendar: { ...view.config.calendar, mode: next },
          },
        })
        .catch(showError);
    } else {
      setLocalMode(next);
    }
  };

  const step = (direction: 1 | -1) =>
    setAnchor((value) =>
      mode === "week"
        ? addDays(value, 7 * direction)
        : addMonths(value, direction)
    );

  const handleDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const data = active.data.current as DragData | undefined;
    grabbedDay.current = undefined;
    if (data?.kind === "nodate") {
      setDragging(data.rowId);
    } else if (data?.kind === "move" && "clientX" in activatorEvent) {
      const { clientX, clientY } = activatorEvent as PointerEvent;
      grabbedDay.current = dayAt(clientX, clientY) ?? data.from;
    }
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const data = active.data.current as DragData | undefined;
    const from = grabbedDay.current ?? data?.from;
    grabbedDay.current = undefined;
    setDragging(undefined);
    if (!data || !over) {
      return;
    }
    const day = String(over.id);

    if (data.kind === "nodate") {
      addRow(data.rowId);
      database
        .setValue(data.rowId, dateProperty.id, {
          start: day,
          end: day,
          time: false,
        })
        .catch(showError);
      return;
    }

    const value = database.getValue(data.rowId, dateProperty.id);
    if (!isDateValue(value)) {
      return;
    }
    if (data.kind === "move") {
      if (!from || from === day) {
        return;
      }
      database
        .setValue(
          data.rowId,
          dateProperty.id,
          shiftDays(value, daysBetween(from, day))
        )
        .catch(showError);
      return;
    }
    const next = resizeRange(value, data.kind, day);
    const before = daysOf(value);
    const after = daysOf(next);
    if (before.start !== after.start || before.end !== after.end) {
      database.setValue(data.rowId, dateProperty.id, next).catch(showError);
    }
  };

  const handleAdd = async (day: string) => {
    try {
      const id = await database.createRow(databaseDocument.id, {
        viewId: view.id,
        values: { [dateProperty.id]: { start: day, end: day, time: false } },
      });
      addRow(id);
    } catch (err) {
      showError(err);
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragging(undefined)}
    >
      <MonthBar>
        <MonthLabel>{label}</MonthLabel>
        <TextButton
          type="button"
          aria-label={
            mode === "week" ? t("Previous week") : t("Previous month")
          }
          onClick={() => step(-1)}
        >
          ‹
        </TextButton>
        <TextButton type="button" onClick={() => setAnchor(new Date())}>
          {t("Today")}
        </TextButton>
        <TextButton
          type="button"
          aria-label={mode === "week" ? t("Next week") : t("Next month")}
          onClick={() => step(1)}
        >
          ›
        </TextButton>
        <BarEnd>
          <ToolbarButton
            type="button"
            $active={mode === "month"}
            onClick={() => changeMode("month")}
          >
            {t("Month")}
          </ToolbarButton>
          <ToolbarButton
            type="button"
            $active={mode === "week"}
            onClick={() => changeMode("week")}
          >
            {t("Week")}
          </ToolbarButton>
          <CalendarNoDate
            rowIds={undated}
            allRowIds={rowIds}
            dragDisabled={isMobile}
          />
        </BarEnd>
      </MonthBar>
      {isMobile ? (
        <CalendarMobile
          view={view}
          mode={mode}
          days={days}
          items={items}
          rowIds={rowIds}
          today={today}
          currentMonth={currentMonth}
          selectedDay={selectedDay}
          locale={locale}
          onSelectDay={setSelected}
          onAdd={
            can.createChildDocument ? (day) => void handleAdd(day) : undefined
          }
        />
      ) : (
        <Frame>
          <Weekdays>
            {weekdays.map((weekday) => (
              <Weekday key={weekday}>{weekday}</Weekday>
            ))}
          </Weekdays>
          {weeks.map((week) => {
            const bars = layoutWeek(week, items);
            const lanes = bars.reduce(
              (max, bar) => Math.max(max, bar.lane + 1),
              0
            );
            const open = expanded !== undefined && week.includes(expanded);
            const shown = open ? lanes : Math.min(lanes, cap);
            return (
              <Week key={week[0]}>
                {week.map((day, column) => {
                  const hidden = bars.filter(
                    (bar) =>
                      bar.lane >= shown &&
                      bar.startColumn <= column &&
                      column < bar.startColumn + bar.span
                  ).length;
                  return (
                    <Day
                      key={day}
                      id={day}
                      tall={mode === "week"}
                      outside={
                        mode === "month" && day.slice(0, 7) !== currentMonth
                      }
                      today={day === today}
                      label={String(Number(day.slice(8)))}
                      onAdd={
                        can.createChildDocument
                          ? () => handleAdd(day)
                          : undefined
                      }
                      addLabel={t("New row")}
                      spacer={shown * (laneHeight + laneGap)}
                    >
                      {hidden > 0 && (
                        <More type="button" onClick={() => setExpanded(day)}>
                          {t("{{ count }} more", { count: hidden })}
                        </More>
                      )}
                      {open && expanded === day && lanes > cap && (
                        <More
                          type="button"
                          onClick={() => setExpanded(undefined)}
                        >
                          {t("Show less")}
                        </More>
                      )}
                    </Day>
                  );
                })}
                <Bars>
                  {bars
                    .filter((bar) => bar.lane < shown)
                    .map((bar) => (
                      <Bar
                        key={`${bar.id}:${week[0]}`}
                        bar={bar}
                        view={view}
                        day={week[bar.startColumn]}
                        week={week[0]}
                        title={documents.get(bar.id)?.title || t("Untitled")}
                        path={documents.get(bar.id)?.path ?? ""}
                        rowIds={rowIds}
                        editable={!!policies.abilities(bar.id).update}
                        resizable={allowRange}
                      />
                    ))}
                </Bars>
              </Week>
            );
          })}
        </Frame>
      )}
      <DragOverlay dropAnimation={null}>
        {dragging ? (
          <NoDatePreview>
            {documents.get(dragging)?.title || t("Untitled")}
          </NoDatePreview>
        ) : null}
      </DragOverlay>
      {truncated && (
        <Message>
          {t("Only the first {{ count }} rows are shown.", { count: maxRows })}
        </Message>
      )}
    </DndContext>
  );
});

type DayProps = {
  id: string;
  label: string;
  outside: boolean;
  today: boolean;
  tall: boolean;
  addLabel: string;
  /** The height the bars of the day take, in pixels. */
  spacer: number;
  onAdd?: () => void;
  children: React.ReactNode;
};

/** A day of the calendar that rows can be dropped on. */
function Day({
  id,
  label,
  outside,
  today,
  tall,
  addLabel,
  spacer,
  onAdd,
  children,
}: DayProps) {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <DayBox
      ref={setNodeRef}
      data-day={id}
      $over={isOver}
      $outside={outside}
      $tall={tall}
    >
      <DayHeader>
        <DayNumber $today={today}>{label}</DayNumber>
        {onAdd && (
          <AddButton
            type="button"
            aria-label={`${addLabel} ${id}`}
            title={addLabel}
            onClick={onAdd}
          >
            +
          </AddButton>
        )}
      </DayHeader>
      <div style={{ height: spacer, flexShrink: 0 }} />
      {children}
    </DayBox>
  );
}

type BarProps = {
  bar: CalendarBar;
  /** The view whose color rules color the bar. */
  view: DatabaseView;
  /** The day the bar starts on in its week. */
  day: string;
  /** The first day of the week the bar is in. */
  week: string;
  title: string;
  path: string;
  rowIds: string[];
  editable: boolean;
  /** Whether the date property takes a start and an end. */
  resizable: boolean;
};

/** The part of a row that falls in one week, drawn as one bar. */
const Bar = observer(function Bar_({
  bar,
  view,
  day,
  week,
  title,
  path,
  rowIds,
  editable,
  resizable,
}: BarProps) {
  const background = useRowColorBackground(view, bar.id);
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: `move:${bar.id}:${week}`,
      data: { kind: "move", rowId: bar.id, from: day } satisfies DragData,
      disabled: !editable,
    });
  const canResize = editable && resizable;

  return (
    <BarBox
      ref={setNodeRef}
      $dragging={isDragging}
      $editable={editable}
      $before={bar.continuesBefore}
      $after={bar.continuesAfter}
      $background={background}
      style={{
        gridColumn: `${bar.startColumn + 1} / span ${bar.span}`,
        gridRow: bar.lane + 1,
        transform: transform
          ? `translate(${transform.x}px, ${transform.y}px)`
          : undefined,
      }}
      {...listeners}
      {...attributes}
    >
      {canResize && !bar.continuesBefore && (
        <Handle id={`start:${bar.id}:${week}`} rowId={bar.id} edge="start" />
      )}
      <BarLink to={path} rowId={bar.id} rowIds={rowIds} title={title}>
        {title}
      </BarLink>
      {canResize && !bar.continuesAfter && (
        <Handle id={`end:${bar.id}:${week}`} rowId={bar.id} edge="end" />
      )}
    </BarBox>
  );
});

type HandleProps = {
  id: string;
  rowId: string;
  edge: "start" | "end";
};

/** The end of a bar that is dragged to change the start or the end. */
function Handle({ id, rowId, edge }: HandleProps) {
  const { listeners, setNodeRef } = useDraggable({
    id,
    data: { kind: edge, rowId } satisfies DragData,
  });

  return <HandleBox ref={setNodeRef} $edge={edge} {...listeners} />;
}

const MonthBar = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 8px;

  ${mobileQuery} {
    flex-wrap: wrap;
  }
`;

const BarEnd = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
`;

const MonthLabel = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: ${s("text")};
  margin-right: 8px;
`;

const Frame = styled.div`
  border-top: 1px solid ${s("divider")};
  border-left: 1px solid ${s("divider")};
  margin-bottom: 32px;
`;

const Weekdays = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
`;

const Week = styled.div`
  position: relative;
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
`;

const Weekday = styled.div`
  padding: 4px 8px;
  font-size: 12px;
  color: ${s("textTertiary")};
  background: ${s("backgroundSecondary")};
  border-right: 1px solid ${s("divider")};
  border-bottom: 1px solid ${s("divider")};
`;

const AddButton = styled.button`
  border: 0;
  padding: 0 4px;
  border-radius: 4px;
  background: none;
  color: ${s("textTertiary")};
  font-size: 15px;
  line-height: 18px;
  cursor: var(--pointer);
  opacity: 0;

  &:hover,
  &:focus {
    opacity: 1;
    color: ${s("text")};
    background: ${s("backgroundSecondary")};
  }
`;

const DayBox = styled.div<{
  $over: boolean;
  $outside: boolean;
  $tall: boolean;
}>`
  min-height: ${(props) => (props.$tall ? "360px" : "104px")};
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  border-right: 1px solid ${s("divider")};
  border-bottom: 1px solid ${s("divider")};
  background: ${(props) =>
    props.$over
      ? s("backgroundSecondary")
      : props.$outside
        ? s("backgroundSecondary")
        : "transparent"};
  box-shadow: ${(props) =>
    props.$over ? `inset 0 0 0 2px ${props.theme.accent}` : "none"};

  &:hover ${AddButton} {
    opacity: 1;
  }
`;

const DayHeader = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 20px;
`;

const DayNumber = styled.span<{ $today: boolean }>`
  min-width: 20px;
  padding: 0 5px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 20px;
  text-align: center;
  color: ${(props) => (props.$today ? s("white") : s("textSecondary"))};
  background: ${(props) => (props.$today ? s("accent") : "transparent")};
`;

/** Holds the bars of a week over the days, which are below it. */
const Bars = styled.div`
  position: absolute;
  top: 28px;
  left: 0;
  right: 0;
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  grid-auto-rows: ${laneHeight}px;
  row-gap: ${laneGap}px;
  pointer-events: none;
`;

const BarBox = styled.div<{
  $dragging: boolean;
  $editable: boolean;
  $before: boolean;
  $after: boolean;
  $background?: string;
}>`
  position: relative;
  z-index: ${(props) => (props.$dragging ? 10 : 1)};
  min-width: 0;
  margin-left: ${(props) => (props.$before ? 0 : "4px")};
  margin-right: ${(props) => (props.$after ? 0 : "4px")};
  padding: 0 8px;
  border: 1px solid ${s("divider")};
  border-left-width: ${(props) => (props.$before ? 0 : "1px")};
  border-right-width: ${(props) => (props.$after ? 0 : "1px")};
  border-radius: ${(props) =>
    `${props.$before ? 0 : 4}px ${props.$after ? 0 : 4}px ${
      props.$after ? 0 : 4
    }px ${props.$before ? 0 : 4}px`};
  background: ${s("background")};
  background-image: ${(props) =>
    props.$background
      ? `linear-gradient(${props.$background}, ${props.$background})`
      : "none"};
  box-shadow: ${(props) =>
    props.$dragging ? "0 4px 12px rgba(0, 0, 0, 0.15)" : "none"};
  cursor: ${(props) => (props.$editable ? "grab" : "var(--pointer)")};
  touch-action: none;
  pointer-events: auto;
`;

const HandleBox = styled.div<{ $edge: "start" | "end" }>`
  position: absolute;
  top: 0;
  bottom: 0;
  ${(props) => (props.$edge === "start" ? "left: 0;" : "right: 0;")}
  width: 8px;
  cursor: ew-resize;
  touch-action: none;
`;

const BarLink = styled(PeekLink)`
  display: block;
  font-size: 12px;
  line-height: 18px;
  color: ${s("text")};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  &:hover {
    text-decoration: underline;
  }
`;

const More = styled.button`
  border: 0;
  padding: 0 6px;
  background: none;
  text-align: left;
  font-size: 12px;
  color: ${s("textTertiary")};
  cursor: var(--pointer);

  &:hover {
    color: ${s("text")};
  }
`;

export default CalendarView;
