import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { addMonths, parseISO } from "date-fns";
import { observer } from "mobx-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType, type DatabaseDateValue } from "@shared/types";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import {
  daysBetween,
  daysOf,
  monthGrid,
  shiftDays,
  toDay,
} from "./calendarDates";
import { Message, TextButton, showError, type ViewProps } from "./common";
import useAllRows, { maxRows } from "./useAllRows";

/** The number of rows a day shows before the rest is folded away. */
const visiblePerDay = 3;

const isDateValue = (value: unknown): value is DatabaseDateValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Displays rows on the days of a month by a date property. A row with a
 * range is shown on every day it covers. Dragging a row to another day moves
 * its date and keeps its length.
 */
const CalendarView = observer(function CalendarView_({
  collection,
  view,
  properties,
  filters,
  filterOperator,
}: ViewProps) {
  const { t, i18n } = useTranslation();
  const { database, documents, policies } = useStores();
  const can = usePolicy(collection);
  const [month, setMonth] = useState(() => new Date());
  const [expanded, setExpanded] = useState<string | undefined>();

  const dates = properties.filter(
    (property) => property.type === DatabasePropertyType.Date
  );
  const dateProperty =
    dates.find((property) => property.id === view.config.datePropertyId) ??
    dates[0];

  const days = useMemo(() => monthGrid(month), [month]);
  const { rowIds, truncated, addRow } = useAllRows(
    collection.id,
    {
      filters,
      filterOperator,
      sorts: [],
      datePropertyId: dateProperty?.id,
      range: { start: days[0], end: days[days.length - 1] },
    },
    !!dateProperty
  );
  // A small distance before dragging starts keeps rows clickable.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );

  const locale = i18n.language.replace("_", "-");
  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        year: "numeric",
        month: "long",
      }).format(month),
    [locale, month]
  );
  const weekdays = useMemo(() => {
    const formatter = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return days.slice(0, 7).map((day) => formatter.format(parseISO(day)));
  }, [locale, days]);

  if (!dateProperty) {
    return (
      <Message>
        {t("Add a date property in the table view to show rows on a calendar.")}
      </Message>
    );
  }

  // The rows of each day, those that started earliest first.
  const byDay = new Map<string, { id: string; start: string }[]>();
  for (const id of rowIds) {
    const value = database.getValue(id, dateProperty.id);
    if (!isDateValue(value) || !documents.get(id)) {
      continue;
    }
    const { start, end } = daysOf(value);
    for (const day of days) {
      if (day >= start && day <= end) {
        byDay.set(day, [...(byDay.get(day) ?? []), { id, start }]);
      }
    }
  }
  for (const items of byDay.values()) {
    items.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  }

  const today = toDay(new Date());
  const currentMonth = toDay(month).slice(0, 7);

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const [documentId, from] = String(active.id).split("@");
    const value = database.getValue(documentId, dateProperty.id);
    if (!over || !isDateValue(value) || over.id === from) {
      return;
    }
    database
      .setValue(
        documentId,
        dateProperty.id,
        shiftDays(value, daysBetween(from, String(over.id)))
      )
      .catch(showError);
  };

  const handleAdd = async (day: string) => {
    try {
      const id = await database.createRow(collection.id, {
        values: { [dateProperty.id]: { start: day, end: day, time: false } },
      });
      addRow(id);
    } catch (err) {
      showError(err);
    }
  };

  return (
    <>
      <MonthBar>
        <MonthLabel>{monthLabel}</MonthLabel>
        <TextButton
          type="button"
          aria-label={t("Previous month")}
          onClick={() => setMonth((value) => addMonths(value, -1))}
        >
          ‹
        </TextButton>
        <TextButton type="button" onClick={() => setMonth(new Date())}>
          {t("Today")}
        </TextButton>
        <TextButton
          type="button"
          aria-label={t("Next month")}
          onClick={() => setMonth((value) => addMonths(value, 1))}
        >
          ›
        </TextButton>
      </MonthBar>
      <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
        <Grid>
          {weekdays.map((weekday) => (
            <Weekday key={weekday}>{weekday}</Weekday>
          ))}
          {days.map((day) => {
            const items = byDay.get(day) ?? [];
            const open = expanded === day;
            const visible = open ? items : items.slice(0, visiblePerDay);
            return (
              <Day
                key={day}
                id={day}
                outside={day.slice(0, 7) !== currentMonth}
                today={day === today}
                label={String(Number(day.slice(8)))}
                onAdd={can.createDocument ? () => handleAdd(day) : undefined}
                addLabel={t("New row")}
              >
                {visible.map((item) => (
                  <Entry
                    key={item.id}
                    id={`${item.id}@${day}`}
                    title={documents.get(item.id)?.title || t("Untitled")}
                    path={documents.get(item.id)?.path ?? ""}
                    disabled={!policies.abilities(item.id).update}
                  />
                ))}
                {items.length > visiblePerDay && (
                  <More
                    type="button"
                    onClick={() => setExpanded(open ? undefined : day)}
                  >
                    {open
                      ? t("Show less")
                      : t("{{ count }} more", {
                          count: items.length - visiblePerDay,
                        })}
                  </More>
                )}
              </Day>
            );
          })}
        </Grid>
      </DndContext>
      {truncated && (
        <Message>
          {t("Only the first {{ count }} rows are shown.", { count: maxRows })}
        </Message>
      )}
    </>
  );
});

type DayProps = {
  id: string;
  label: string;
  outside: boolean;
  today: boolean;
  addLabel: string;
  onAdd?: () => void;
  children: React.ReactNode;
};

/** A day of the calendar that rows can be dropped on. */
function Day({
  id,
  label,
  outside,
  today,
  addLabel,
  onAdd,
  children,
}: DayProps) {
  const { setNodeRef, isOver } = useDroppable({ id });

  return (
    <DayBox ref={setNodeRef} $over={isOver} $outside={outside}>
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
      {children}
    </DayBox>
  );
}

type EntryProps = {
  id: string;
  title: string;
  path: string;
  disabled: boolean;
};

/** A row shown on a day of the calendar. */
function Entry({ id, title, path, disabled }: EntryProps) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id, disabled });

  return (
    <EntryBox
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
      <EntryLink to={path} title={title}>
        {title}
      </EntryLink>
    </EntryBox>
  );
}

const MonthBar = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 8px;
`;

const MonthLabel = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: ${s("text")};
  margin-right: 8px;
`;

const Grid = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  border-top: 1px solid ${s("divider")};
  border-left: 1px solid ${s("divider")};
  margin-bottom: 32px;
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

const DayBox = styled.div<{ $over: boolean; $outside: boolean }>`
  min-height: 104px;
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

const EntryBox = styled.div<{ $dragging: boolean }>`
  position: relative;
  z-index: ${(props) => (props.$dragging ? 10 : "auto")};
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid ${s("divider")};
  background: ${s("background")};
  box-shadow: ${(props) =>
    props.$dragging ? "0 4px 12px rgba(0, 0, 0, 0.15)" : "none"};
  cursor: grab;
  touch-action: none;
`;

const EntryLink = styled(Link)`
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
