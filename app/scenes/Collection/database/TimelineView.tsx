import { parseISO } from "date-fns";
import { observer } from "mobx-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useHistory } from "react-router-dom";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType, type DatabaseDateValue } from "@shared/types";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { daysOf, shiftDays, toDay } from "./calendarDates";
import {
  Message,
  Select,
  TextButton,
  showError,
  type ViewProps,
} from "./common";
import {
  dateToX,
  dayWidths,
  dragToDays,
  dragUnits,
  quarterOf,
  resizeDays,
  scaleUnits,
  segments,
  timelineRange,
  type Zoom,
} from "./timelineScale";
import useAllRows, { maxRows } from "./useAllRows";

const rowHeight = 36;
const titleWidth = 240;

/** A pointer that moves less than this many pixels counts as a click. */
const clickDistance = 4;

/** Bars at least this wide show the title inside, narrower ones beside. */
const labelInsideWidth = 100;

const isDateValue = (value: unknown): value is DatabaseDateValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Displays rows as bars along a scale of days by a date property. Dragging
 * a bar moves its dates, dragging an end of it changes the start or the end.
 * Rows without a date are listed below.
 */
const TimelineView = observer(function TimelineView_({
  collection,
  view,
  properties,
  filters,
  sorts,
}: ViewProps) {
  const { t, i18n } = useTranslation();
  const { database, documents, policies } = useStores();
  const can = usePolicy(collection);
  const scroller = useRef<HTMLDivElement>(null);
  const [chosenZoom, setChosenZoom] = useState<Zoom | undefined>();
  const zoom = chosenZoom ?? view.config.timeline?.zoom ?? "week";

  const dates = properties.filter(
    (property) => property.type === DatabasePropertyType.Date
  );
  const dateProperty =
    dates.find((property) => property.id === view.config.datePropertyId) ??
    dates[0];
  const colorProperty = properties.find(
    (property) =>
      property.id === view.config.groupByPropertyId &&
      property.type === DatabasePropertyType.Select
  );

  const { rowIds, truncated, addRow } = useAllRows(
    collection.id,
    { filters, sorts },
    !!dateProperty
  );

  const today = toDay(new Date());
  const dated: { id: string; value: DatabaseDateValue }[] = [];
  const undated: string[] = [];
  if (dateProperty) {
    for (const id of rowIds) {
      if (!documents.get(id)) {
        continue;
      }
      const value = database.getValue(id, dateProperty.id);
      if (isDateValue(value)) {
        dated.push({ id, value });
      } else {
        undated.push(id);
      }
    }
  }

  // The period only grows while the view is open, so that the scale does not
  // jump under the pointer when a bar is dragged past the first or last row.
  const computed = timelineRange(
    dated.map((row) => row.value),
    today
  );
  const [held, setHeld] = useState(computed);
  const range = {
    start: computed.start < held.start ? computed.start : held.start,
    end: computed.end > held.end ? computed.end : held.end,
  };
  if (range.start !== held.start || range.end !== held.end) {
    setHeld(range);
  }

  const locale = i18n.language.replace("_", "-");
  const [topUnit, bottomUnit] = scaleUnits[zoom];
  const scale = useMemo(() => {
    const format = (options: Intl.DateTimeFormatOptions) => {
      const formatter = new Intl.DateTimeFormat(locale, options);
      return (day: string) => formatter.format(parseISO(day));
    };
    const labels = {
      year: format({ year: "numeric" }),
      month:
        topUnit === "month"
          ? format({ year: "numeric", month: "long" })
          : format({ month: "short" }),
      week: format({ month: "numeric", day: "numeric" }),
      day: (day: string) => String(Number(day.slice(8))),
      quarter: (day: string) => `Q${quarterOf(day)}`,
    };
    return {
      top: segments(range.start, range.end, zoom, topUnit).map((segment) => ({
        ...segment,
        label: labels[topUnit](segment.day),
      })),
      bottom: segments(range.start, range.end, zoom, bottomUnit).map(
        (segment) => ({ ...segment, label: labels[bottomUnit](segment.day) })
      ),
      // Weekends are too narrow to tell apart when zoomed out.
      weekends:
        zoom === "day" || zoom === "week"
          ? segments(range.start, range.end, zoom, "day").filter((segment) =>
              [0, 6].includes(parseISO(segment.day).getDay())
            )
          : [],
    };
  }, [locale, range.start, range.end, zoom, topUnit, bottomUnit]);

  const width = dateToX(range.end, range.start, zoom) + dayWidths[zoom];
  const todayX = dateToX(today, range.start, zoom);

  const scrollToToday = () => {
    scroller.current?.scrollTo({ left: Math.max(todayX - 120, 0) });
  };

  // Today is brought into view when the view opens and when the zoom changes.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(scrollToToday, [zoom, !!dateProperty]);

  if (!dateProperty) {
    return (
      <Message>
        {t("Add a date property in the table view to show rows on a timeline.")}
      </Message>
    );
  }

  const handleZoom = (next: Zoom) => {
    setChosenZoom(next);
    if (can.update) {
      database
        .updateView(view, {
          config: {
            ...view.config,
            timeline: { ...view.config.timeline, zoom: next },
          },
        })
        .catch(showError);
    }
  };

  const handleChange = async (id: string, next: DatabaseDateValue) => {
    const previous = database.getValue(id, dateProperty.id);
    try {
      await database.setValue(id, dateProperty.id, next);
      toast(t("Date changed"), {
        duration: 5000,
        action: {
          label: t("Undo"),
          onClick: () => {
            database
              .setValue(id, dateProperty.id, previous ?? null)
              .catch(showError);
          },
        },
      });
    } catch (err) {
      showError(err);
    }
  };

  const handleAdd = async () => {
    try {
      const id = await database.createRow(collection.id, {
        values: {
          [dateProperty.id]: { start: today, end: today, time: false },
        },
      });
      addRow(id);
    } catch (err) {
      showError(err);
    }
  };

  const colorOf = (id: string) => {
    const value = colorProperty
      ? database.getValue(id, colorProperty.id)
      : undefined;
    return colorProperty?.options.choices?.find((choice) => choice.id === value)
      ?.color;
  };

  const zoomLabels: Record<Zoom, string> = {
    day: t("Day"),
    week: t("Week"),
    month: t("Month"),
    quarter: t("Quarter"),
  };

  return (
    <>
      <Bar>
        <label>
          {t("Zoom")}{" "}
          <Select
            value={zoom}
            onChange={(ev) => handleZoom(ev.target.value as Zoom)}
          >
            {(Object.keys(zoomLabels) as Zoom[]).map((value) => (
              <option key={value} value={value}>
                {zoomLabels[value]}
              </option>
            ))}
          </Select>
        </label>
        <TextButton type="button" onClick={scrollToToday}>
          {t("Today")}
        </TextButton>
      </Bar>
      <Frame>
        <Titles>
          <TitlesHeader>{t("Title")}</TitlesHeader>
          {dated.map((row) => (
            <TitleCell key={row.id}>
              <Link to={documents.get(row.id)?.path ?? ""}>
                {documents.get(row.id)?.title || t("Untitled")}
              </Link>
            </TitleCell>
          ))}
        </Titles>
        <Scroller ref={scroller}>
          <Canvas style={{ width }}>
            <ScaleRow>
              {scale.top.map((segment) => (
                <ScaleCell
                  key={segment.day}
                  style={{ left: segment.x, width: segment.width }}
                >
                  <span>{segment.label}</span>
                </ScaleCell>
              ))}
            </ScaleRow>
            <ScaleRow>
              {scale.bottom.map((segment) => (
                <ScaleCell
                  key={segment.day}
                  $center={bottomUnit === "day"}
                  style={{ left: segment.x, width: segment.width }}
                >
                  {segment.width >= 18 ? segment.label : ""}
                </ScaleCell>
              ))}
            </ScaleRow>
            <Rows style={{ height: Math.max(dated.length, 1) * rowHeight }}>
              {scale.weekends.map((segment) => (
                <Weekend
                  key={segment.day}
                  style={{ left: segment.x, width: segment.width }}
                />
              ))}
              <TodayLine style={{ left: todayX + dayWidths[zoom] / 2 }} />
              {dated.map((row) => (
                <Row key={row.id}>
                  <TimelineBar
                    title={documents.get(row.id)?.title || t("Untitled")}
                    path={documents.get(row.id)?.path ?? ""}
                    value={row.value}
                    origin={range.start}
                    zoom={zoom}
                    color={colorOf(row.id)}
                    disabled={!policies.abilities(row.id).update}
                    onChange={(next) => handleChange(row.id, next)}
                  />
                </Row>
              ))}
            </Rows>
          </Canvas>
        </Scroller>
      </Frame>
      {dated.length === 0 && <Message>{t("No rows have a date yet.")}</Message>}
      {can.createDocument && (
        <TextButton type="button" onClick={handleAdd}>
          + {t("New row")}
        </TextButton>
      )}
      {undated.length > 0 && (
        <Undated>
          <UndatedHeading>
            {t("No date")} · {undated.length}
          </UndatedHeading>
          {undated.map((id) => (
            <UndatedRow key={id}>
              <Link to={documents.get(id)?.path ?? ""}>
                {documents.get(id)?.title || t("Untitled")}
              </Link>
              {policies.abilities(id).update && (
                <TextButton
                  type="button"
                  onClick={() =>
                    handleChange(id, { start: today, end: today, time: false })
                  }
                >
                  {t("Schedule today")}
                </TextButton>
              )}
            </UndatedRow>
          ))}
        </Undated>
      )}
      {truncated && (
        <Message>
          {t("Only the first {{ count }} rows are shown.", { count: maxRows })}
        </Message>
      )}
    </>
  );
});

type DragMode = "move" | "start" | "end";

type TimelineBarProps = {
  title: string;
  path: string;
  value: DatabaseDateValue;
  origin: string;
  zoom: Zoom;
  color?: string;
  disabled: boolean;
  onChange: (value: DatabaseDateValue) => void;
};

/** Applies a drag of a number of days to a date value. */
const applyDrag = (value: DatabaseDateValue, mode: DragMode, days: number) =>
  days === 0
    ? value
    : mode === "move"
      ? shiftDays(value, days)
      : resizeDays(value, mode, days);

/**
 * The bar of one row. It follows the pointer while it is dragged and reports
 * the new dates once, when it is released.
 */
function TimelineBar({
  title,
  path,
  value,
  origin,
  zoom,
  color,
  disabled,
  onChange,
}: TimelineBarProps) {
  const { t } = useTranslation();
  const history = useHistory();
  const pointer = useRef<{ x: number; mode: DragMode } | undefined>(undefined);
  const [drag, setDrag] = useState<{ mode: DragMode; days: number }>();

  const shown = drag ? applyDrag(value, drag.mode, drag.days) : value;
  const { start, end } = daysOf(shown);
  const left = dateToX(start, origin, zoom);
  const width = dateToX(end, origin, zoom) - left + dayWidths[zoom];
  const inside = width >= labelInsideWidth;

  const dragProps = (mode: DragMode) => ({
    onPointerDown: (ev: React.PointerEvent<HTMLElement>) => {
      if (disabled || ev.button !== 0) {
        return;
      }
      // An end of the bar must not also start a move of the whole bar.
      ev.stopPropagation();
      ev.currentTarget.setPointerCapture(ev.pointerId);
      pointer.current = { x: ev.clientX, mode };
    },
    onPointerMove: (ev: React.PointerEvent<HTMLElement>) => {
      if (pointer.current) {
        const days = dragToDays(ev.clientX - pointer.current.x, zoom);
        setDrag(days === 0 ? undefined : { mode, days });
      }
    },
    onPointerUp: (ev: React.PointerEvent<HTMLElement>) => {
      const from = pointer.current;
      if (!from) {
        return;
      }
      pointer.current = undefined;
      setDrag(undefined);
      const distance = ev.clientX - from.x;
      const days = dragToDays(distance, zoom);
      if (days !== 0) {
        onChange(applyDrag(value, mode, days));
      } else if (mode === "move" && Math.abs(distance) < clickDistance) {
        history.push(path);
      }
    },
    onPointerCancel: () => {
      pointer.current = undefined;
      setDrag(undefined);
    },
  });

  const handleKeyDown = (ev: React.KeyboardEvent) => {
    if (ev.key === "Enter") {
      history.push(path);
      return;
    }
    if (disabled || (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight")) {
      return;
    }
    ev.preventDefault();
    const days = (ev.key === "ArrowLeft" ? -1 : 1) * dragUnits[zoom];
    onChange(applyDrag(value, ev.shiftKey ? "end" : "move", days));
  };

  return (
    <BarBox
      role="button"
      tabIndex={0}
      aria-label={t("{{ title }}, {{ start }} to {{ end }}", {
        title,
        start,
        end,
      })}
      title={`${title} · ${start}${end !== start ? ` → ${end}` : ""}`}
      $color={color}
      $disabled={disabled}
      $dragging={!!drag}
      style={{ left, width }}
      onKeyDown={handleKeyDown}
      {...dragProps("move")}
    >
      {!disabled && <Handle $edge="start" {...dragProps("start")} />}
      {inside ? <Inside>{title}</Inside> : <Beside>{title}</Beside>}
      {!disabled && <Handle $edge="end" {...dragProps("end")} />}
    </BarBox>
  );
}

const Bar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const Frame = styled.div`
  display: flex;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
  overflow: hidden;
  margin-bottom: 8px;
`;

const Titles = styled.div`
  flex: 0 0 ${titleWidth}px;
  border-right: 1px solid ${s("divider")};
  background: ${s("background")};
`;

const TitlesHeader = styled.div`
  height: 48px;
  padding: 0 10px;
  display: flex;
  align-items: flex-end;
  padding-bottom: 6px;
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
  background: ${s("backgroundSecondary")};
  border-bottom: 1px solid ${s("divider")};
`;

const TitleCell = styled.div`
  height: ${rowHeight}px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  border-bottom: 1px solid ${s("divider")};
  font-size: 14px;
  font-weight: 500;

  &:last-child {
    border-bottom: 0;
  }

  a {
    color: ${s("text")};
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  a:hover {
    text-decoration: underline;
  }
`;

const Scroller = styled.div`
  flex: 1;
  min-width: 0;
  overflow-x: auto;
`;

const Canvas = styled.div`
  position: relative;
`;

const ScaleRow = styled.div`
  position: relative;
  height: 24px;
  background: ${s("backgroundSecondary")};
  border-bottom: 1px solid ${s("divider")};
`;

const ScaleCell = styled.div<{ $center?: boolean }>`
  position: absolute;
  top: 0;
  height: 24px;
  padding: 0 ${(props) => (props.$center ? 0 : 6)}px;
  border-right: 1px solid ${s("divider")};
  font-size: 12px;
  line-height: 24px;
  text-align: ${(props) => (props.$center ? "center" : "left")};
  color: ${s("textSecondary")};
  white-space: nowrap;
  /* Clipping, unlike hiding, lets the label stick to the scrolled edge. */
  overflow: clip;

  span {
    position: sticky;
    left: 6px;
  }
`;

const Rows = styled.div`
  position: relative;
`;

const Row = styled.div`
  position: relative;
  height: ${rowHeight}px;
  border-bottom: 1px solid ${s("divider")};

  &:last-child {
    border-bottom: 0;
  }
`;

const Weekend = styled.div`
  position: absolute;
  top: 0;
  bottom: 0;
  background: ${s("backgroundSecondary")};
  opacity: 0.6;
`;

const TodayLine = styled.div`
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  margin-left: -1px;
  background: ${s("danger")};
  opacity: 0.7;
  pointer-events: none;
`;

const BarBox = styled.div<{
  $color?: string;
  $disabled: boolean;
  $dragging: boolean;
}>`
  position: absolute;
  top: 8px;
  height: 20px;
  border-radius: 5px;
  background: ${(props) => props.$color ?? props.theme.accent};
  box-shadow: ${(props) =>
    props.$dragging ? "0 2px 8px rgba(0, 0, 0, 0.25)" : "none"};
  cursor: ${(props) => (props.$disabled ? "pointer" : "grab")};
  touch-action: none;
  user-select: none;
  z-index: ${(props) => (props.$dragging ? 2 : 1)};

  &:focus-visible {
    outline: 2px solid ${s("text")};
    outline-offset: 2px;
  }
`;

const Handle = styled.div<{ $edge: "start" | "end" }>`
  position: absolute;
  top: 0;
  bottom: 0;
  ${(props) => (props.$edge === "start" ? "left: -3px;" : "right: -3px;")}
  width: 9px;
  cursor: ew-resize;
`;

const Inside = styled.span`
  display: block;
  padding: 0 8px;
  font-size: 12px;
  line-height: 20px;
  color: ${s("white")};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
`;

const Beside = styled.span`
  position: absolute;
  left: 100%;
  top: 0;
  margin-left: 8px;
  font-size: 12px;
  line-height: 20px;
  color: ${s("textSecondary")};
  white-space: nowrap;
  pointer-events: none;
`;

const Undated = styled.div`
  margin: 16px 0 32px;
`;

const UndatedHeading = styled.div`
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
  margin-bottom: 4px;
`;

const UndatedRow = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
  font-size: 14px;

  a {
    color: ${s("text")};
  }

  a:hover {
    text-decoration: underline;
  }
`;

export default TimelineView;
