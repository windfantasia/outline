import { differenceInCalendarDays, parseISO } from "date-fns";
import { observer } from "mobx-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHistory } from "react-router-dom";
import { toast } from "sonner";
import styled, { useTheme } from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  type DatabaseDateValue,
  type DatabasePropertyValue,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { daysOf, shiftDays, toDay } from "./calendarDates";
import {
  Message,
  TextButton,
  mobileQuery,
  showError,
  type ViewProps,
} from "./common";
import {
  dateToX,
  dayWidths,
  dragToDays,
  dragUnits,
  xToDate,
  quarterOf,
  resizeDays,
  scaleUnits,
  segments,
  timelineRange,
  type Zoom,
} from "./timelineScale";
import {
  arrowPath,
  dependencyEdges,
  isConflict,
  successorsToShift,
  wouldCreateCycle,
} from "./timelineDependencies";
import { PeekLink } from "./PeekLink";
import { isSelfRelation } from "./rollup";
import { TimelineGroupHeader } from "./TimelineGroupHeader";
import { layoutTimeline } from "./timelineSections";
import { openInTop, useRowPeek } from "./RowPeekContext";
import useAllRows, { maxRows } from "./useAllRows";

const rowHeight = 36;
const titleWidth = 240;

/** The width of the column of titles on narrow screens. */
const mobileTitleWidth = 120;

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
  document: databaseDocument,
  view,
  properties,
  filters,
  filterOperator,
  sorts,
}: ViewProps) {
  const { t, i18n } = useTranslation();
  const { database, documents, policies } = useStores();
  const can = usePolicy(databaseDocument);
  const isMobile = useMobile();
  const theme = useTheme();
  const scroller = useRef<HTMLDivElement>(null);
  const rowsBox = useRef<HTMLDivElement>(null);
  const [connecting, setConnecting] = useState<{
    fromId: string;
    x: number;
    y: number;
  }>();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState<{
    line: number;
    from: number;
    to: number;
  }>();
  const zoom = view.config.timeline?.zoom ?? "week";

  const dates = properties.filter(
    (property) => property.type === DatabasePropertyType.Date
  );
  const dateProperty =
    dates.find((property) => property.id === view.config.datePropertyId) ??
    dates[0];
  const colorProperty = properties.find(
    (property) =>
      property.id === view.config.groupByPropertyId &&
      DatabasePropertyHelper.isSingleChoice(property.type)
  );

  const sectionProperty = properties.find(
    (property) =>
      property.id === view.config.timeline?.sectionPropertyId &&
      DatabasePropertyHelper.isSingleChoice(property.type)
  );

  const dependencyProperty = properties.find(
    (property) =>
      property.id === view.config.timeline?.dependencyPropertyId &&
      isSelfRelation(property)
  );

  const { rowIds, truncated, addRow } = useAllRows(
    databaseDocument.id,
    { filters, filterOperator, sorts },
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

  const { lines, rowLine } = layoutTimeline({
    rows: dated.map((row) => {
      const value = sectionProperty
        ? database.getValue(row.id, sectionProperty.id)
        : undefined;
      const first = Array.isArray(value) ? value[0] : value;
      return {
        id: row.id,
        section: typeof first === "string" && first ? first : null,
      };
    }),
    choices: sectionProperty
      ? (sectionProperty.options.choices ?? []).map((choice) => choice.id)
      : undefined,
    collapsed,
    editable: can.createChildDocument,
    hideEmpty: filters.length > 0,
  });
  const linesHeight = Math.max(lines.length, 1) * rowHeight;

  // The rows in the order they are listed, for the peek to move between.
  const orderedIds = [
    ...lines.flatMap((line) => (line.kind === "row" ? [line.id] : [])),
    ...undated,
  ];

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
        {t(
          "Add a date property in the view options to show rows on a timeline."
        )}
      </Message>
    );
  }

  const predecessorsOf = (id: string): string[] => {
    const value = dependencyProperty
      ? database.getValue(id, dependencyProperty.id)
      : undefined;
    return Array.isArray(value) ? value : [];
  };

  // Edges are taken over every row, so that a chain through a row without a
  // date still counts when a dependency is added or rows are shifted.
  const edges = dependencyProperty
    ? dependencyEdges(
        rowIds
          .filter((id) => documents.get(id))
          .map((id) => ({ id, predecessors: predecessorsOf(id) }))
      )
    : [];

  const handleChange = async (id: string, next: DatabaseDateValue) => {
    const previous = database.getValue(id, dateProperty.id);
    try {
      await database.setValue(id, dateProperty.id, next);
    } catch (err) {
      showError(err);
      return;
    }

    // Rows that follow are pushed by the days the end was postponed.
    const shifted: { id: string; previous: DatabasePropertyValue }[] = [];
    if (
      view.config.timeline?.autoShift &&
      dependencyProperty &&
      isDateValue(previous)
    ) {
      const days = differenceInCalendarDays(
        parseISO(daysOf(next).end),
        parseISO(daysOf(previous).end)
      );
      if (days > 0) {
        for (const successorId of successorsToShift(edges, id)) {
          const current = database.getValue(successorId, dateProperty.id);
          if (
            !isDateValue(current) ||
            !policies.abilities(successorId).update
          ) {
            continue;
          }
          try {
            await database.setValue(
              successorId,
              dateProperty.id,
              shiftDays(current, days)
            );
            shifted.push({ id: successorId, previous: current });
          } catch (err) {
            showError(err);
          }
        }
      }
    }

    toast(
      shifted.length > 0
        ? t("Date changed, dependent rows moved")
        : t("Date changed"),
      {
        duration: 5000,
        action: {
          label: t("Undo"),
          onClick: () => {
            const restores = [{ id, previous: previous ?? null }, ...shifted];
            for (const restore of restores) {
              database
                .setValue(restore.id, dateProperty.id, restore.previous)
                .catch(showError);
            }
          },
        },
      }
    );
  };

  const handleConnect = (fromId: string, toId: string) => {
    if (!dependencyProperty || fromId === toId) {
      return;
    }
    if (!policies.abilities(toId).update) {
      toast.error(t("You cannot edit this row"));
      return;
    }
    if (wouldCreateCycle(edges, fromId, toId)) {
      toast.error(t("This would make the rows depend on each other"));
      return;
    }
    const current = predecessorsOf(toId);
    if (!current.includes(fromId)) {
      database
        .setValue(toId, dependencyProperty.id, [...current, fromId])
        .catch(showError);
    }
  };

  const handleDisconnect = async (fromId: string, toId: string) => {
    if (!dependencyProperty) {
      return;
    }
    if (!policies.abilities(toId).update) {
      toast.error(t("You cannot edit this row"));
      return;
    }
    const previous = predecessorsOf(toId);
    const next = previous.filter((id) => id !== fromId);
    try {
      await database.setValue(
        toId,
        dependencyProperty.id,
        next.length > 0 ? next : null
      );
      toast(t("Dependency removed"), {
        duration: 5000,
        action: {
          label: t("Undo"),
          onClick: () => {
            database
              .setValue(toId, dependencyProperty.id, previous)
              .catch(showError);
          },
        },
      });
    } catch (err) {
      showError(err);
    }
  };

  /** The middle of the left and right ends of the bar of a dated row. */
  const anchorsOf = (line: number, value: DatabaseDateValue) => {
    const { start, end } = daysOf(value);
    const y = line * rowHeight + rowHeight / 2;
    return {
      left: { x: dateToX(start, range.start, zoom), y },
      right: { x: dateToX(end, range.start, zoom) + dayWidths[zoom], y },
    };
  };

  const pointInRows = (ev: React.PointerEvent) => {
    const box = rowsBox.current?.getBoundingClientRect();
    return {
      x: ev.clientX - (box?.left ?? 0),
      y: ev.clientY - (box?.top ?? 0),
    };
  };

  const connectProps = (fromId: string): Connect => ({
    onStart: (ev) => setConnecting({ fromId, ...pointInRows(ev) }),
    onMove: (ev) =>
      setConnecting((current) =>
        current ? { ...current, ...pointInRows(ev) } : current
      ),
    onEnd: (ev) => {
      setConnecting(undefined);
      const target = document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest<HTMLElement>("[data-row-id]");
      if (target?.dataset.rowId) {
        handleConnect(fromId, target.dataset.rowId);
      }
    },
    onCancel: () => setConnecting(undefined),
  });

  const datedValue = new Map(dated.map((row) => [row.id, row.value]));
  // Rows in a collapsed section have no line, so arrows to them are left out.
  const arrows = edges.flatMap((edge) => {
    const fromLine = rowLine.get(edge.from);
    const toLine = rowLine.get(edge.to);
    const fromValue = datedValue.get(edge.from);
    const toValue = datedValue.get(edge.to);
    if (
      fromLine === undefined ||
      toLine === undefined ||
      !fromValue ||
      !toValue
    ) {
      return [];
    }
    return [
      {
        key: `${edge.from}:${edge.to}`,
        edge,
        d: arrowPath(
          anchorsOf(fromLine, fromValue).right,
          anchorsOf(toLine, toValue).left
        ),
        conflict: isConflict(daysOf(fromValue).end, daysOf(toValue).start),
      },
    ];
  });
  const connectingLine = connecting
    ? rowLine.get(connecting.fromId)
    : undefined;
  const connectingValue = connecting
    ? datedValue.get(connecting.fromId)
    : undefined;
  const connectingStart =
    connectingLine !== undefined && connectingValue
      ? anchorsOf(connectingLine, connectingValue).right
      : undefined;
  const markerId = `timeline-arrow-${view.id}`;

  const allowRange = dateProperty.options.allowRange !== false;

  /** Creates a row on the given days, in the section of a line if it has one. */
  const handleAdd = async (
    start: string,
    end: string,
    section: string | null
  ) => {
    try {
      const values: Record<string, DatabasePropertyValue> = {
        [dateProperty.id]: {
          start,
          end: allowRange ? end : start,
          time: false,
        },
      };
      if (sectionProperty && section !== null) {
        values[sectionProperty.id] = section;
      }
      const id = await database.createRow(databaseDocument.id, { values });
      addRow(id);
    } catch (err) {
      showError(err);
    }
  };

  const toggleSection = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });

  const colorOf = (id: string) => {
    const value = colorProperty
      ? database.getValue(id, colorProperty.id)
      : undefined;
    return colorProperty?.options.choices?.find((choice) => choice.id === value)
      ?.color;
  };

  return (
    <>
      <Bar>
        <TextButton type="button" onClick={scrollToToday}>
          {t("Today")}
        </TextButton>
      </Bar>
      <Frame>
        <Titles>
          <TitlesHeader>{t("Title")}</TitlesHeader>
          {lines.map((line, index) => {
            if (line.kind === "header") {
              return (
                <TitleCell key={`header-${line.key}`} $header>
                  <TimelineGroupHeader
                    choice={sectionProperty?.options.choices?.find(
                      (choice) => choice.id === line.value
                    )}
                    empty={line.value === null}
                    count={line.count}
                    collapsed={line.collapsed}
                    onToggle={() => toggleSection(line.key)}
                  />
                </TitleCell>
              );
            }
            if (line.kind === "add") {
              return (
                <TitleCell key={`add-${index}`}>
                  <TextButton
                    type="button"
                    onClick={() => handleAdd(today, today, line.value)}
                  >
                    {t("+ New")}
                  </TextButton>
                </TitleCell>
              );
            }
            return (
              <TitleCell key={line.id}>
                <PeekLink
                  to={documents.get(line.id)?.path ?? ""}
                  rowId={line.id}
                  rowIds={orderedIds}
                >
                  {documents.get(line.id)?.title || t("Untitled")}
                </PeekLink>
              </TitleCell>
            );
          })}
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
            <Rows ref={rowsBox} style={{ height: linesHeight }}>
              {scale.weekends.map((segment) => (
                <Weekend
                  key={segment.day}
                  style={{ left: segment.x, width: segment.width }}
                />
              ))}
              <TodayLine style={{ left: todayX + dayWidths[zoom] / 2 }} />
              {lines.map((line, index) => {
                if (line.kind === "header") {
                  return <Row key={`header-${line.key}`} $header />;
                }
                if (line.kind === "add") {
                  // Creating a row by dragging over the days is for pointers.
                  if (isMobile) {
                    return <Row key={`add-${index}`} />;
                  }
                  return (
                    <AddLine
                      key={`add-${index}`}
                      width={width}
                      origin={range.start}
                      zoom={zoom}
                      active={adding?.line === index ? adding : undefined}
                      onChange={(next) =>
                        setAdding(next ? { line: index, ...next } : undefined)
                      }
                      onCreate={(start, end) =>
                        handleAdd(start, end, line.value)
                      }
                    />
                  );
                }
                const value = datedValue.get(line.id);
                if (!value) {
                  return null;
                }
                return (
                  <Row key={line.id}>
                    <TimelineBar
                      title={documents.get(line.id)?.title || t("Untitled")}
                      path={documents.get(line.id)?.path ?? ""}
                      value={value}
                      origin={range.start}
                      zoom={zoom}
                      color={colorOf(line.id)}
                      disabled={!policies.abilities(line.id).update}
                      rowId={line.id}
                      rowIds={orderedIds}
                      connect={
                        dependencyProperty &&
                        !isMobile &&
                        policies.abilities(line.id).update
                          ? connectProps(line.id)
                          : undefined
                      }
                      onChange={(next) => handleChange(line.id, next)}
                    />
                  </Row>
                );
              })}
              {dependencyProperty && (
                <Arrows width={width} height={linesHeight}>
                  <defs>
                    {[
                      { id: markerId, color: theme.textTertiary },
                      { id: `${markerId}-conflict`, color: theme.danger },
                    ].map((marker) => (
                      <marker
                        key={marker.id}
                        id={marker.id}
                        viewBox="0 0 8 8"
                        refX="8"
                        refY="4"
                        markerWidth="8"
                        markerHeight="8"
                        orient="auto"
                      >
                        <path d="M 0 0 L 8 4 L 0 8 z" fill={marker.color} />
                      </marker>
                    ))}
                  </defs>
                  {arrows.map((arrow) => (
                    <g key={arrow.key}>
                      <path
                        d={arrow.d}
                        fill="none"
                        stroke={
                          arrow.conflict ? theme.danger : theme.textTertiary
                        }
                        strokeWidth={1.5}
                        markerEnd={`url(#${markerId}${arrow.conflict ? "-conflict" : ""})`}
                      />
                      {policies.abilities(arrow.edge.to).update && (
                        <ArrowHit
                          d={arrow.d}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={12}
                          onClick={() =>
                            handleDisconnect(arrow.edge.from, arrow.edge.to)
                          }
                        >
                          <title>{t("Remove dependency")}</title>
                        </ArrowHit>
                      )}
                    </g>
                  ))}
                  {connecting && connectingStart && (
                    <path
                      d={`M ${connectingStart.x} ${connectingStart.y} L ${connecting.x} ${connecting.y}`}
                      fill="none"
                      stroke={theme.textTertiary}
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                    />
                  )}
                </Arrows>
              )}
            </Rows>
          </Canvas>
        </Scroller>
      </Frame>
      {dated.length === 0 && <Message>{t("No rows have a date yet.")}</Message>}
      {undated.length > 0 && (
        <Undated>
          <UndatedHeading>
            {t("No date")} · {undated.length}
          </UndatedHeading>
          {undated.map((id) => (
            <UndatedRow key={id}>
              <PeekLink
                to={documents.get(id)?.path ?? ""}
                rowId={id}
                rowIds={orderedIds}
              >
                {documents.get(id)?.title || t("Untitled")}
              </PeekLink>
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
  rowId: string;
  /** The ids of the rows in the order the view shows them. */
  rowIds: string[];
  connect?: Connect;
  onChange: (value: DatabaseDateValue) => void;
};

/** Handlers of a drag from the dot of a bar to the bar of another row. */
type Connect = {
  onStart: (ev: React.PointerEvent<HTMLElement>) => void;
  onMove: (ev: React.PointerEvent<HTMLElement>) => void;
  onEnd: (ev: React.PointerEvent<HTMLElement>) => void;
  onCancel: () => void;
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
  rowId,
  rowIds,
  connect,
  onChange,
}: TimelineBarProps) {
  const { t } = useTranslation();
  const history = useHistory();
  const { openRow, embedded } = useRowPeek();
  const openPage = () =>
    embedded ? openInTop(path, true) : history.push(path);
  const isMobile = useMobile();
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
        if (ev.ctrlKey || ev.metaKey) {
          openPage();
        } else {
          openRow(rowId, rowIds);
        }
      }
    },
    onPointerCancel: () => {
      pointer.current = undefined;
      setDrag(undefined);
    },
  });

  // On narrow screens a bar is only tapped to open the row.
  const locked = disabled || isMobile;

  const handleKeyDown = (ev: React.KeyboardEvent) => {
    if (ev.key === "Enter") {
      if (ev.ctrlKey || ev.metaKey) {
        openPage();
      } else {
        openRow(rowId, rowIds);
      }
      return;
    }
    if (locked || (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight")) {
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
      $disabled={locked}
      $dragging={!!drag}
      data-row-id={rowId}
      style={{ left, width }}
      onKeyDown={handleKeyDown}
      {...(isMobile
        ? { onClick: () => openRow(rowId, rowIds) }
        : dragProps("move"))}
    >
      {!locked && <Handle $edge="start" {...dragProps("start")} />}
      {inside ? (
        <Inside>{title}</Inside>
      ) : (
        <Beside $dot={!!connect}>{title}</Beside>
      )}
      {!locked && <Handle $edge="end" {...dragProps("end")} />}
      {connect && !isMobile && <ConnectDot connect={connect} />}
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

  ${mobileQuery} {
    flex-basis: ${mobileTitleWidth}px;
  }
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

const TitleCell = styled.div<{ $header?: boolean }>`
  height: ${rowHeight}px;
  background: ${(props) =>
    props.$header ? props.theme.backgroundSecondary : "transparent"};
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

const Row = styled.div<{ $header?: boolean }>`
  position: relative;
  height: ${rowHeight}px;
  background: ${(props) =>
    props.$header ? props.theme.backgroundSecondary : "transparent"};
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

const Dot = styled.div`
  position: absolute;
  top: 6px;
  right: -14px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: ${s("textTertiary")};
  cursor: crosshair;
  opacity: 0;
  touch-action: none;

  /* A larger target around the dot keeps it easy to grab. */
  &::before {
    content: "";
    position: absolute;
    inset: -6px;
  }

  &:hover,
  &:focus {
    opacity: 1;
  }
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

  ${mobileQuery} {
    touch-action: auto;
  }
  z-index: ${(props) => (props.$dragging ? 2 : 1)};

  &:focus-visible {
    outline: 2px solid ${s("text")};
    outline-offset: 2px;
  }

  &:hover > ${Dot}, &:focus-within > ${Dot} {
    opacity: 1;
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

const Beside = styled.span<{ $dot: boolean }>`
  position: absolute;
  left: 100%;
  top: 0;
  margin-left: ${(props) => (props.$dot ? 22 : 8)}px;
  font-size: 12px;
  line-height: 20px;
  color: ${s("textSecondary")};
  white-space: nowrap;
  pointer-events: none;
`;

type AddLineProps = {
  /** The width of the line in pixels. */
  width: number;
  origin: string;
  zoom: Zoom;
  /** The pixels from the left that the drag started and is now at. */
  active?: { from: number; to: number };
  onChange: (value?: { from: number; to: number }) => void;
  /** Called with the first and last day of the range that was dragged. */
  onCreate: (start: string, end: string) => void;
};

/**
 * A line that a row is created on by pressing and dragging over the days it
 * spans. A press without a drag creates a row of one day.
 */
function AddLine({
  width,
  origin,
  zoom,
  active,
  onChange,
  onCreate,
}: AddLineProps) {
  const { t } = useTranslation();
  const lineRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  const xOf = (ev: React.PointerEvent) => {
    const left = lineRef.current?.getBoundingClientRect().left ?? 0;
    return Math.min(Math.max(ev.clientX - left, 0), width - 1);
  };

  const days = active
    ? {
        start: xToDate(Math.min(active.from, active.to), origin, zoom),
        end: xToDate(Math.max(active.from, active.to), origin, zoom),
      }
    : undefined;
  const left = days ? dateToX(days.start, origin, zoom) : 0;
  const barWidth = days
    ? dateToX(days.end, origin, zoom) - left + dayWidths[zoom]
    : 0;

  return (
    <Row
      ref={lineRef}
      style={{ cursor: "crosshair", touchAction: "none" }}
      onPointerDown={(ev) => {
        if (ev.button !== 0) {
          return;
        }
        ev.currentTarget.setPointerCapture(ev.pointerId);
        started.current = true;
        const x = xOf(ev);
        onChange({ from: x, to: x });
      }}
      onPointerMove={(ev) => {
        if (started.current && active) {
          onChange({ from: active.from, to: xOf(ev) });
        }
      }}
      onPointerUp={(ev) => {
        if (!started.current) {
          return;
        }
        started.current = false;
        const from = active?.from ?? xOf(ev);
        const to = xOf(ev);
        onChange(undefined);
        onCreate(
          xToDate(Math.min(from, to), origin, zoom),
          xToDate(Math.max(from, to), origin, zoom)
        );
      }}
      onPointerCancel={() => {
        started.current = false;
        onChange(undefined);
      }}
    >
      {days && (
        <Draft aria-label={t("New row")} style={{ left, width: barWidth }} />
      )}
    </Row>
  );
}

const Draft = styled.div`
  position: absolute;
  top: 8px;
  height: 20px;
  border-radius: 5px;
  background: ${s("accent")};
  opacity: 0.5;
  pointer-events: none;
`;

/** The dot of a bar that a dependency is dragged out of. */
function ConnectDot({ connect }: { connect: Connect }) {
  const active = useRef(false);
  return (
    <Dot
      aria-hidden="true"
      onPointerDown={(ev) => {
        if (ev.button !== 0) {
          return;
        }
        // The dot must not also start a move of the bar.
        ev.stopPropagation();
        ev.currentTarget.setPointerCapture(ev.pointerId);
        active.current = true;
        connect.onStart(ev);
      }}
      onPointerMove={(ev) => {
        if (active.current) {
          connect.onMove(ev);
        }
      }}
      onPointerUp={(ev) => {
        if (active.current) {
          active.current = false;
          connect.onEnd(ev);
        }
      }}
      onPointerCancel={() => {
        active.current = false;
        connect.onCancel();
      }}
    />
  );
}

const Arrows = styled.svg`
  position: absolute;
  top: 0;
  left: 0;
  z-index: 3;
  pointer-events: none;
  overflow: visible;
`;

const ArrowHit = styled.path`
  pointer-events: stroke;
  cursor: var(--pointer);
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
