import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import { observer } from "mobx-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHistory } from "react-router-dom";
import { toast } from "sonner";
import styled, { useTheme } from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseDateValue,
  type DatabasePropertyValue,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { DocumentIcon } from "~/components/Icons/DocumentIcon";
import { InputSelect } from "~/components/InputSelect";
import useMobile from "~/hooks/useMobile";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";
import { CalendarNoDate } from "./CalendarNoDate";
import { daysOf, shiftDays, toDay } from "./calendarDates";
import {
  Message,
  TextButton,
  mobileQuery,
  showError,
  type ViewProps,
} from "./common";
import {
  applyDelta,
  dateToX,
  dayWidths,
  dragDelta,
  dragToValue,
  extendRange,
  isTimed,
  scaleUnits,
  segments,
  spanOf,
  stepDelta,
  stepPeriod,
  timelineRange,
  timeOfDayX,
  xToDate,
  zoomOf,
  zooms,
  type Delta,
  type Segment,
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
import { RowValues } from "./RowValues";
import { timelineTableProperties, viewProperties } from "./viewProperties";
import { TimelineGroupHeader } from "./TimelineGroupHeader";
import { TimelineGroupsPanel } from "./TimelineGroupsPanel";
import { rowColor, rowColorBackground } from "./rowColors";
import {
  layoutTimeline,
  moveSection,
  noSectionKey,
  orderedSectionKeys,
  scaleLines,
  toggleHidden,
  type TimelineLine,
} from "./timelineSections";
import { openInTop, useRowPeek } from "./RowPeekContext";
import useAllRows, { maxRows } from "./useAllRows";

const rowHeight = 36;
const titleWidth = 240;

/** The width of the column of titles on narrow screens. */
const mobileTitleWidth = 120;

/** A pointer that moves less than this many pixels counts as a click. */
const clickDistance = 4;

/** The fewest lines below the scale, so that an empty timeline has a body. */
const minLines = 6;

/** The pixels left of a day that is scrolled to. */
const scrollMargin = 80;

/** The period grows when it is scrolled to within this many pixels of an end. */
const edgeDistance = 300;

const isDateValue = (value: unknown): value is DatabaseDateValue =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Displays rows as bars along a scale of days by a date property. Dragging
 * a bar moves its dates, dragging an end of it changes the start or the end.
 * Rows without a date have an empty line, on which their dates can be drawn.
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
  // Settings changed by users who cannot edit the view last while it is open.
  const [localSettings, setLocalSettings] = useState<TimelineSettings>({});
  const settings = {
    ...view.config.timeline,
    ...(can.update ? undefined : localSettings),
  };
  const zoom = zoomOf(settings.zoom);
  const showTable = settings.showTable !== false;
  const barProperties = useMemo(
    () =>
      viewProperties(
        properties,
        DatabaseViewType.Timeline,
        view.config.visiblePropertyIds
      ),
    [properties, view.config.visiblePropertyIds]
  );
  const tableProperties = useMemo(
    () => timelineTableProperties(properties, settings.tablePropertyIds),
    [properties, settings.tablePropertyIds]
  );
  // One list per column, so that the cells of rows get stable props.
  const tableCells = useMemo(
    () =>
      tableProperties.map((property) => ({
        id: property.id,
        list: [property],
      })),
    [tableProperties]
  );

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
  const placed: string[] = [];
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
        placed.push(id);
      } else {
        undated.push(id);
        // Without the table nothing would tell what an empty line is of.
        if (showTable) {
          placed.push(id);
        }
      }
    }
  }

  const choiceIds = sectionProperty
    ? (sectionProperty.options.choices ?? []).map((choice) => choice.id)
    : undefined;
  const sectionKeys = orderedSectionKeys(
    choiceIds ?? [],
    settings.sectionOrder
  );
  const hiddenSections = new Set(settings.hiddenSectionIds);
  const { lines, rowLine } = layoutTimeline({
    rows: placed.map((id) => {
      const value = sectionProperty
        ? database.getValue(id, sectionProperty.id)
        : undefined;
      const first = Array.isArray(value) ? value[0] : value;
      return {
        id,
        section: typeof first === "string" && first ? first : null,
      };
    }),
    choices: choiceIds,
    collapsed,
    hidden: hiddenSections,
    order: settings.sectionOrder,
    table: showTable,
    editable: can.createChildDocument,
    hideEmpty: filters.length > 0,
  });
  const chartLines = lines.slice(scaleLines);
  const linesHeight = Math.max(chartLines.length, minLines) * rowHeight;

  // The rows in the order they are listed, for the peek to move between.
  const orderedIds = lines.flatMap((line) =>
    line.kind === "row" ? [line.id] : []
  );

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
    const formatDay = (options: Intl.DateTimeFormatOptions) => {
      const formatter = new Intl.DateTimeFormat(locale, options);
      return (segment: Segment) => formatter.format(parseISO(segment.day));
    };
    const hourFormatter = new Intl.DateTimeFormat(locale, { hour: "numeric" });
    const dayNumber = (segment: Segment) =>
      String(Number(segment.day.slice(8)));
    const labels = {
      year: formatDay({ year: "numeric" }),
      month:
        topUnit === "month"
          ? formatDay({ year: "numeric", month: "long" })
          : formatDay({ month: "short" }),
      week: dayNumber,
      day: dayNumber,
      hour: (segment: Segment) =>
        hourFormatter.format(new Date(2000, 0, 1, segment.hour ?? 0)),
    };
    const topLabels = {
      ...labels,
      day: formatDay({ weekday: "short", month: "short", day: "numeric" }),
    };
    return {
      top: segments(range.start, range.end, zoom, topUnit).map((segment) => ({
        ...segment,
        label: topLabels[topUnit](segment),
      })),
      bottom: segments(range.start, range.end, zoom, bottomUnit).map(
        (segment) => ({ ...segment, label: labels[bottomUnit](segment) })
      ),
      // Weekends are too narrow to tell apart when zoomed out.
      weekends:
        zoom === "year"
          ? []
          : segments(range.start, range.end, zoom, "day").filter((segment) =>
              [0, 6].includes(parseISO(segment.day).getDay())
            ),
    };
  }, [locale, range.start, range.end, zoom, topUnit, bottomUnit]);

  const width = dateToX(range.end, range.start, zoom) + dayWidths[zoom];
  // Days are marked in the middle, the hours zoom marks the time of day.
  const todayX =
    dateToX(today, range.start, zoom) +
    (zoom === "hours" ? timeOfDayX(new Date(), zoom) : dayWidths[zoom] / 2);

  // Where the timeline is scrolled to, to stay there when the scale changes.
  const position = useRef({ left: 0, zoom, start: range.start });
  const pendingDay = useRef<string | undefined>(undefined);

  /** The number of days that fit in sight. */
  const daysInSight = () =>
    Math.ceil(
      Math.max(scroller.current?.clientWidth ?? 0, 600) / dayWidths[zoom]
    );

  const scrollToDay = (day: string, behavior: ScrollBehavior) => {
    // At the hours zoom a day is wide, so today is scrolled to the time of day.
    const inDay =
      zoom === "hours" && day === today ? timeOfDayX(new Date(), zoom) : 0;
    const left = Math.max(
      dateToX(day, range.start, zoom) + inDay - scrollMargin,
      0
    );
    scroller.current?.scrollTo({ left, behavior });
    if (behavior === "auto") {
      position.current.left = left;
    }
  };

  /** Scrolls to a day, after the period has grown to have it when needed. */
  const goToDay = (day: string) => {
    const reach = daysInSight() * 2;
    const date = parseISO(day);
    const next = extendRange(
      range,
      toDay(addDays(date, -reach)),
      toDay(addDays(date, reach))
    );
    if (next === range) {
      scrollToDay(day, "smooth");
    } else {
      pendingDay.current = day;
      setHeld(next);
    }
  };

  /** Lets the period grow as it is scrolled towards one of its ends. */
  const growAtEdges = () => {
    const element = scroller.current;
    if (!element) {
      return;
    }
    const { scrollLeft, clientWidth, scrollWidth } = element;
    const days = daysInSight();
    const next = extendRange(
      range,
      scrollLeft < edgeDistance
        ? toDay(addDays(parseISO(range.start), -days))
        : range.start,
      scrollLeft + clientWidth > scrollWidth - edgeDistance
        ? toDay(addDays(parseISO(range.end), days))
        : range.end
    );
    if (next !== range) {
      setHeld(next);
    }
  };

  const handleScroll = () => {
    position.current.left = scroller.current?.scrollLeft ?? 0;
    growAtEdges();
  };

  // The days in sight stay where they are when the period grows at its start,
  // and the day in the middle stays there when the zoom changes.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) {
      return;
    }
    const last = position.current;
    const grown = differenceInCalendarDays(
      parseISO(last.start),
      parseISO(range.start)
    );
    if (last.zoom !== zoom) {
      const half = element.clientWidth / 2;
      const middle = (last.left + half) / dayWidths[last.zoom] + grown;
      element.scrollLeft = Math.max(middle * dayWidths[zoom] - half, 0);
    } else if (grown !== 0) {
      element.scrollLeft = last.left + grown * dayWidths[zoom];
    }
    position.current = {
      left: element.scrollLeft,
      zoom,
      start: range.start,
    };
    if (pendingDay.current) {
      scrollToDay(pendingDay.current, "smooth");
      pendingDay.current = undefined;
    } else {
      growAtEdges();
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, range.start, range.end, showTable]);

  // Today is brought into view when the view opens.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => scrollToDay(today, "auto"), [!!dateProperty]);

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
    const span = spanOf(value, range.start, zoom);
    const y = (line - scaleLines) * rowHeight + rowHeight / 2;
    return {
      left: { x: span.left, y },
      right: { x: span.left + span.width, y },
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

  // Only a property that includes a time gets values with one by dragging.
  const withTime = dateProperty.options.includeTime === true;

  /** Limits a drawn date value to what the date property allows. */
  const allowed = (value: DatabaseDateValue): DatabaseDateValue =>
    allowRange ? value : { ...value, end: value.start };

  /** Creates a row on the given dates, in the section of a line if it has one. */
  const handleAdd = async (
    value: DatabaseDateValue,
    section: string | null
  ) => {
    try {
      const values: Record<string, DatabasePropertyValue> = {
        [dateProperty.id]: allowed(value),
      };
      if (sectionProperty && section !== null) {
        values[sectionProperty.id] = section;
      }
      const id = await database.createRow(databaseDocument.id, {
        values,
        viewId: view.id,
      });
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

  const changeSettings = (changed: TimelineSettings) => {
    if (!can.update) {
      setLocalSettings({ ...localSettings, ...changed });
      return;
    }
    database
      .updateView(view, {
        config: {
          ...view.config,
          timeline: { ...view.config.timeline, ...changed },
        },
      })
      .catch(showError);
  };

  const stepBy = (direction: 1 | -1) => {
    const left = scroller.current?.scrollLeft ?? 0;
    goToDay(
      stepPeriod(
        xToDate(left + scrollMargin, range.start, zoom),
        zoom,
        direction
      )
    );
  };

  const zoomLabels: Record<Zoom, string> = {
    hours: t("Hours"),
    week: t("Week"),
    biweek: t("2 weeks"),
    month: t("Month"),
    quarter: t("Quarter"),
    year: t("Year"),
  };

  /** Returns the handler that moves a section, undefined when it cannot move. */
  const moveHandler = (key: string, direction: 1 | -1) => {
    const next = moveSection(sectionKeys, key, direction, hiddenSections);
    return can.update && next !== sectionKeys
      ? () => changeSettings({ sectionOrder: next })
      : undefined;
  };

  const groupItems = sectionProperty
    ? sectionKeys.map((key) => ({
        key,
        name:
          key === noSectionKey
            ? t("No {{ property }}", { property: sectionProperty.name })
            : (sectionProperty.options.choices?.find(
                (choice) => choice.id === key
              )?.name ?? t("Unknown")),
        hidden: hiddenSections.has(key),
      }))
    : [];

  const groupHeader = (line: Extract<TimelineLine, { kind: "header" }>) => (
    <TimelineGroupHeader
      choice={sectionProperty?.options.choices?.find(
        (choice) => choice.id === line.value
      )}
      propertyName={sectionProperty?.name ?? ""}
      empty={line.value === null}
      count={line.count}
      collapsed={line.collapsed}
      onToggle={() => toggleSection(line.key)}
      onHide={
        can.update
          ? () =>
              changeSettings({
                hiddenSectionIds: toggleHidden(
                  settings.hiddenSectionIds,
                  line.key
                ),
              })
          : undefined
      }
      onMoveUp={moveHandler(line.key, -1)}
      onMoveDown={moveHandler(line.key, 1)}
    />
  );

  const addLineProps = (index: number) => ({
    width,
    origin: range.start,
    zoom,
    withTime,
    active: adding?.line === index ? adding : undefined,
    onChange: (next?: { from: number; to: number }) =>
      setAdding(next ? { line: index, ...next } : undefined),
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
      <Frame>
        {showTable && (
          <Titles $columns={tableProperties.length}>
            <TitleScroll>
              <TitleLines>
                {lines.map((line, index) => {
                  switch (line.kind) {
                    case "header":
                      return (
                        <TitleLine key={`header-${line.key}`}>
                          <TitleCell $lead $plain>
                            {groupHeader(line)}
                          </TitleCell>
                          {tableProperties.map((property) => (
                            <PropertyCell key={property.id} $plain />
                          ))}
                        </TitleLine>
                      );
                    case "columns":
                      return (
                        <TitleLine key={`columns-${index}`}>
                          <TitleCell $lead $column>
                            {t("Title")}
                          </TitleCell>
                          {tableProperties.map((property) => (
                            <PropertyCell
                              key={property.id}
                              $column
                              title={property.name}
                            >
                              <span>{property.name}</span>
                            </PropertyCell>
                          ))}
                        </TitleLine>
                      );
                    case "gap":
                      return (
                        <TitleLine key={`gap-${index}`}>
                          <TitleCell $lead $plain />
                          {tableProperties.map((property) => (
                            <PropertyCell key={property.id} $plain />
                          ))}
                        </TitleLine>
                      );
                    case "add":
                      return (
                        <TitleLine key={`add-${index}`}>
                          <TitleCell $lead>
                            <TextButton
                              type="button"
                              onClick={() =>
                                handleAdd(
                                  { start: today, end: today, time: false },
                                  line.value
                                )
                              }
                            >
                              {t("+ New page")}
                            </TextButton>
                          </TitleCell>
                          {tableProperties.map((property) => (
                            <PropertyCell key={property.id} />
                          ))}
                        </TitleLine>
                      );
                    default: {
                      const row = documents.get(line.id);
                      return (
                        <TitleLine key={line.id}>
                          <TitleCell $lead>
                            <PeekLink
                              to={row?.path ?? ""}
                              rowId={line.id}
                              rowIds={orderedIds}
                            >
                              <DocumentIcon size={18} empty={row?.isEmpty} />
                              <span>{row?.title || t("Untitled")}</span>
                            </PeekLink>
                          </TitleCell>
                          {tableCells.map(({ id, list }) => (
                            <PropertyCell key={id}>
                              <RowValues
                                documentId={line.id}
                                properties={list}
                              />
                            </PropertyCell>
                          ))}
                        </TitleLine>
                      );
                    }
                  }
                })}
              </TitleLines>
            </TitleScroll>
            <HideTable
              type="button"
              aria-label={t("Hide table")}
              title={t("Hide table")}
              onClick={() => changeSettings({ showTable: false })}
            >
              «
            </HideTable>
          </Titles>
        )}
        <Chart>
          {!showTable && (
            <ShowTable
              type="button"
              aria-label={t("Show table")}
              title={t("Show table")}
              onClick={() => changeSettings({ showTable: true })}
            >
              »
            </ShowTable>
          )}
          <Controls>
            {undated.length > 0 && (
              <CalendarNoDate
                rowIds={undated}
                allRowIds={orderedIds}
                dragDisabled
              />
            )}
            {sectionProperty && can.update && (
              <TimelineGroupsPanel
                groups={groupItems}
                onToggle={(key) =>
                  changeSettings({
                    hiddenSectionIds: toggleHidden(
                      settings.hiddenSectionIds,
                      key
                    ),
                  })
                }
                onReorder={(keys) => changeSettings({ sectionOrder: keys })}
              />
            )}
            <InputSelect
              label={t("Zoom")}
              labelHidden
              nude
              short
              value={zoom}
              options={zooms.map((value) => ({
                type: "item",
                label: zoomLabels[value],
                value,
              }))}
              onChange={(value) => changeSettings({ zoom: zoomOf(value) })}
            />
            <TextButton
              type="button"
              aria-label={t("Previous period")}
              onClick={() => stepBy(-1)}
            >
              ‹
            </TextButton>
            <TextButton type="button" onClick={() => goToDay(today)}>
              {t("Today")}
            </TextButton>
            <TextButton
              type="button"
              aria-label={t("Next period")}
              onClick={() => stepBy(1)}
            >
              ›
            </TextButton>
          </Controls>
          <Scroller ref={scroller} onScroll={handleScroll}>
            <Canvas style={{ width }}>
              <ScaleRow>
                {scale.top.map((segment) => (
                  <ScaleCell
                    key={segment.day}
                    $indent={!showTable}
                    style={{ left: segment.x, width: segment.width }}
                  >
                    <span>{segment.label}</span>
                  </ScaleCell>
                ))}
              </ScaleRow>
              <ScaleRow $last>
                {scale.bottom.map((segment) => (
                  <ScaleCell
                    key={`${segment.day}-${segment.hour ?? ""}`}
                    $center={bottomUnit === "day" || bottomUnit === "hour"}
                    style={{ left: segment.x, width: segment.width }}
                  >
                    {bottomUnit === "day" && segment.day === today ? (
                      <TodayLabel>{segment.label}</TodayLabel>
                    ) : segment.width >= 18 ? (
                      segment.label
                    ) : (
                      ""
                    )}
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
                <TodayLine style={{ left: todayX }} />
                {chartLines.map((line, index) => {
                  if (line.kind === "header") {
                    return (
                      <Row key={`header-${line.key}`}>
                        {!showTable && <Pinned>{groupHeader(line)}</Pinned>}
                      </Row>
                    );
                  }
                  if (line.kind === "gap" || line.kind === "columns") {
                    return <Row key={`${line.kind}-${index}`} />;
                  }
                  if (line.kind === "add") {
                    // Creating a row by dragging over the days is for pointers.
                    if (isMobile) {
                      return <Row key={`add-${index}`} />;
                    }
                    return (
                      <AddLine
                        key={`add-${index}`}
                        {...addLineProps(index)}
                        onCreate={(value) => handleAdd(value, line.value)}
                      />
                    );
                  }
                  const value = datedValue.get(line.id);
                  const editable = policies.abilities(line.id).update;
                  if (!value) {
                    if (isMobile || !editable) {
                      return <Row key={line.id} />;
                    }
                    return (
                      <AddLine
                        key={line.id}
                        {...addLineProps(index)}
                        onCreate={(value) =>
                          handleChange(line.id, allowed(value))
                        }
                      />
                    );
                  }
                  return (
                    <Row key={line.id}>
                      <TimelineBar
                        title={documents.get(line.id)?.title || t("Untitled")}
                        path={documents.get(line.id)?.path ?? ""}
                        value={value}
                        origin={range.start}
                        zoom={zoom}
                        view={view}
                        color={colorOf(line.id)}
                        disabled={!editable}
                        rowId={line.id}
                        rowIds={orderedIds}
                        valueProperties={barProperties}
                        scroller={scroller}
                        onReveal={goToDay}
                        connect={
                          dependencyProperty && !isMobile && editable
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
        </Chart>
      </Frame>
      {truncated && (
        <Message>
          {t("Only the first {{ count }} rows are shown.", { count: maxRows })}
        </Message>
      )}
    </>
  );
});

/** The settings of a timeline that are changed from the timeline itself. */
type TimelineSettings = {
  zoom?: Zoom;
  showTable?: boolean;
  hiddenSectionIds?: string[];
  sectionOrder?: string[];
};

type DragMode = "move" | "start" | "end";

type TimelineBarProps = {
  title: string;
  path: string;
  value: DatabaseDateValue;
  origin: string;
  zoom: Zoom;
  /** The view, whose color rules give the bar its color. */
  view: DatabaseView;
  /** The color of the bar when no color rule of the view applies. */
  color?: string;
  disabled: boolean;
  rowId: string;
  /** The ids of the rows in the order the view shows them. */
  rowIds: string[];
  /** The properties whose values are shown after the title. */
  valueProperties: DatabaseProperty[];
  /** The element the timeline is scrolled in. */
  scroller: React.RefObject<HTMLDivElement | null>;
  /** Called with the first day of the bar to bring it into sight. */
  onReveal: (day: string) => void;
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

/**
 * The bar of one row. It follows the pointer while it is dragged and reports
 * the new dates once, when it is released. While it is scrolled out of sight a
 * button at that side of the timeline brings it back.
 */
const TimelineBar = observer(function TimelineBar_({
  title,
  path,
  value,
  origin,
  zoom,
  view,
  color: fallbackColor,
  disabled,
  rowId,
  rowIds,
  valueProperties,
  scroller,
  onReveal,
  connect,
  onChange,
}: TimelineBarProps) {
  const { t } = useTranslation();
  const { database, documents } = useStores();
  const theme = useTheme();
  const history = useHistory();
  const { openRow, embedded } = useRowPeek();
  const openPage = () =>
    embedded ? openInTop(path, true) : history.push(path);
  const isMobile = useMobile();
  const pointer = useRef<{ x: number; mode: DragMode } | undefined>(undefined);
  const [drag, setDrag] = useState<{ mode: DragMode; delta: Delta }>();

  // Read here, so that only this bar is drawn again when a value changes.
  const row = documents.get(rowId);
  const ruleColor = row ? rowColor(view, row, database) : undefined;
  const color = ruleColor ?? fallbackColor;
  const tint = ruleColor
    ? rowColorBackground(ruleColor, theme.isDark)
    : color
      ? `${color}33`
      : undefined;
  const box = useRef<HTMLDivElement>(null);
  const [hiddenAt, setHiddenAt] = useState<"left" | "right">();

  useEffect(() => {
    if (!box.current) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        setHiddenAt(
          entry.isIntersecting || !entry.rootBounds
            ? undefined
            : entry.boundingClientRect.left < entry.rootBounds.left
              ? "left"
              : "right"
        );
      },
      { root: scroller.current }
    );
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [scroller]);

  const shown = drag ? applyDelta(value, drag.mode, drag.delta) : value;
  const { start, end } = daysOf(shown);
  const { left, width } = spanOf(shown, origin, zoom);
  const timed = isTimed(shown, zoom);
  const startText = timed
    ? `${start} ${format(new Date(shown.start), "HH:mm")}`
    : start;
  const endText = timed
    ? `${end} ${format(new Date(shown.end ?? shown.start), "HH:mm")}`
    : end;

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
        const delta = dragDelta(ev.clientX - pointer.current.x, zoom, value);
        setDrag(
          delta.days === 0 && delta.minutes === 0 ? undefined : { mode, delta }
        );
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
      const delta = dragDelta(distance, zoom, value);
      if (delta.days !== 0 || delta.minutes !== 0) {
        onChange(applyDelta(value, mode, delta));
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
    const delta = stepDelta(ev.key === "ArrowLeft" ? -1 : 1, zoom, value);
    onChange(applyDelta(value, ev.shiftKey ? "end" : "move", delta));
  };

  return (
    <>
      {hiddenAt && (
        <EdgeButton
          type="button"
          $side={hiddenAt}
          aria-label={t("Scroll to {{ title }}", { title })}
          title={title}
          onClick={() => onReveal(start)}
        >
          {hiddenAt === "left" ? "←" : "→"}
        </EdgeButton>
      )}
      <BarBox
        ref={box}
        role="button"
        tabIndex={0}
        aria-label={t("{{ title }}, {{ start }} to {{ end }}", {
          title,
          start: startText,
          end: endText,
        })}
        title={`${title} · ${startText}${endText !== startText ? ` → ${endText}` : ""}`}
        $color={color}
        $tint={tint}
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
        <BarTitle>
          {title}
          {valueProperties.length > 0 && (
            <BarValues style={{ maxWidth: Math.max(0, width - 24) }}>
              <RowValues documentId={rowId} properties={valueProperties} />
            </BarValues>
          )}
        </BarTitle>
        {!locked && <Handle $edge="end" {...dragProps("end")} />}
        {connect && !isMobile && <ConnectDot connect={connect} />}
      </BarBox>
    </>
  );
});

const Frame = styled.div`
  display: flex;
  margin-bottom: 8px;
`;

/** The width of a column of a property in the table, in pixels. */
const propertyColumnWidth = 120;

const Titles = styled.div<{ $columns: number }>`
  position: relative;
  flex: 0 0 ${(props) => titleWidth + props.$columns * propertyColumnWidth}px;
  min-width: 0;
  max-width: 50%;
  border-right: 1px solid ${s("divider")};

  ${mobileQuery} {
    flex-basis: ${mobileTitleWidth}px;
    /* The controls have a line of their own above the scale. */
    padding-top: ${rowHeight}px;
  }
`;

/** The table scrolls sideways when its columns are wider than the title. */
const TitleScroll = styled.div`
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
`;

const TitleLines = styled.div`
  width: max-content;
  min-width: 100%;
`;

const TitleLine = styled.div`
  display: flex;
`;

const PropertyCell = styled.div<{ $plain?: boolean; $column?: boolean }>`
  flex: 0 0 ${propertyColumnWidth}px;
  height: ${rowHeight}px;
  min-width: 0;
  padding: 0 8px;
  display: flex;
  align-items: center;
  overflow: hidden;
  border-bottom: 1px solid
    ${(props) => (props.$plain ? "transparent" : props.theme.divider)};
  font-size: 13px;
  font-weight: ${(props) => (props.$column ? 400 : 500)};
  color: ${s("textTertiary")};

  > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  > div {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

const TitleCell = styled.div<{
  $plain?: boolean;
  $column?: boolean;
  $lead?: boolean;
}>`
  ${(props) =>
    props.$lead
      ? `
    flex: 0 0 ${titleWidth - 1}px;
    position: sticky;
    left: 0;
    z-index: 1;
    box-sizing: border-box;
    background: ${props.theme.background};

    ${mobileQuery} {
      flex-basis: ${mobileTitleWidth - 1}px;
    }
  `
      : ""}
  height: ${rowHeight}px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  border-bottom: 1px solid
    ${(props) => (props.$plain ? "transparent" : props.theme.divider)};
  font-size: ${(props) => (props.$column ? 13 : 14)}px;
  font-weight: ${(props) => (props.$column ? 400 : 500)};
  color: ${s("textTertiary")};

  a {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    color: ${s("text")};
  }

  a > svg {
    flex-shrink: 0;
  }

  a > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  a:hover > span {
    text-decoration: underline;
  }
`;

const Chart = styled.div`
  position: relative;
  flex: 1;
  min-width: 0;
`;

/** The zoom and the buttons to move in time, over the end of the scale. */
const Controls = styled.div`
  position: absolute;
  top: 0;
  right: 0;
  z-index: 5;
  height: ${rowHeight - 2}px;
  padding-left: 8px;
  display: flex;
  align-items: center;
  background: ${s("background")};

  ${mobileQuery} {
    position: static;
    height: ${rowHeight}px;
    justify-content: flex-end;
    padding-left: 0;
  }
`;

const HideTable = styled(TextButton)`
  position: absolute;
  top: 5px;
  right: 4px;
  z-index: 2;
  font-size: 16px;
  line-height: 18px;
`;

const ShowTable = styled(TextButton)`
  position: absolute;
  top: 5px;
  left: 0;
  z-index: 5;
  font-size: 16px;
  line-height: 18px;
  background: ${s("background")};
`;

const Scroller = styled.div`
  overflow-x: auto;
  overflow-y: hidden;
`;

const Canvas = styled.div`
  position: relative;
`;

const ScaleRow = styled.div<{ $last?: boolean }>`
  position: relative;
  height: ${rowHeight}px;
  border-bottom: 1px solid
    ${(props) => (props.$last ? props.theme.divider : "transparent")};
`;

const ScaleCell = styled.div<{ $center?: boolean; $indent?: boolean }>`
  position: absolute;
  top: 0;
  height: ${rowHeight - 1}px;
  padding: 0 ${(props) => (props.$center ? 0 : 6)}px;
  font-size: 12px;
  line-height: ${rowHeight - 1}px;
  text-align: ${(props) => (props.$center ? "center" : "left")};
  color: ${s("textTertiary")};
  white-space: nowrap;
  /* Clipping, unlike hiding, lets the label stick to the scrolled edge. */
  overflow: clip;

  > span {
    position: sticky;
    left: ${(props) => (props.$indent ? 34 : 10)}px;
    font-size: 14px;
    font-weight: 500;
    color: ${s("text")};
  }
`;

const TodayLabel = styled.div`
  width: 22px;
  margin: 7px auto 0;
  border-radius: 11px;
  line-height: 22px;
  color: ${s("white")};
  background: ${s("danger")};
`;

const Rows = styled.div`
  position: relative;
`;

const Row = styled.div`
  position: relative;
  height: ${rowHeight}px;
`;

/** Keeps the header of a section in sight when the table is hidden. */
const Pinned = styled.div`
  position: sticky;
  left: 8px;
  z-index: 2;
  width: fit-content;
  height: 100%;
  display: flex;
  align-items: center;
`;

/** Brings a bar that is scrolled out of sight back. */
const EdgeButton = styled.button<{ $side: "left" | "right" }>`
  position: sticky;
  ${(props) =>
    props.$side === "left" ? "left: 6px;" : "right: 6px; float: right;"}
  z-index: 4;
  width: 24px;
  height: 24px;
  margin: 6px 0;
  border: 1px solid ${s("divider")};
  border-radius: 4px;
  padding: 0;
  background: ${s("background")};
  color: ${s("textTertiary")};
  line-height: 20px;
  cursor: var(--pointer);

  &:hover {
    color: ${s("text")};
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
  width: 1px;
  background: ${s("danger")};
  pointer-events: none;
`;

const Dot = styled.div`
  position: absolute;
  top: 10px;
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
  $tint?: string;
  $disabled: boolean;
  $dragging: boolean;
}>`
  position: absolute;
  top: 3px;
  height: 30px;
  border: 1px solid
    ${(props) => (props.$color ? `${props.$color}66` : props.theme.divider)};
  border-radius: 5px;
  /* The color is a tint over the background, so that the title stays legible. */
  background: ${(props) =>
    props.$tint
      ? `linear-gradient(${props.$tint}, ${props.$tint}), ${props.theme.background}`
      : props.theme.background};
  box-shadow: ${(props) =>
    props.$dragging
      ? "0 2px 8px rgba(0, 0, 0, 0.25)"
      : "0 1px 2px rgba(0, 0, 0, 0.08)"};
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

/** The title of a bar, which continues past the end of a short one. */
const BarTitle = styled.span`
  position: sticky;
  left: 8px;
  display: inline-block;
  padding: 0 8px;
  font-size: 13px;
  font-weight: 500;
  line-height: 28px;
  color: ${s("text")};
  white-space: nowrap;
  pointer-events: none;
`;

/** The values of other properties after the title of a bar, cut when too long. */
const BarValues = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: 8px;
  overflow: hidden;
  vertical-align: top;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 400;
  color: ${s("textSecondary")};

  > div {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 12px;
  }
`;

type AddLineProps = {
  /** The width of the line in pixels. */
  width: number;
  origin: string;
  zoom: Zoom;
  /** Whether a drag draws a time of day, as at the hours zoom of a date with one. */
  withTime: boolean;
  /** The pixels from the left that the drag started and is now at. */
  active?: { from: number; to: number };
  onChange: (value?: { from: number; to: number }) => void;
  /** Called with the date value that was drawn. */
  onCreate: (value: DatabaseDateValue) => void;
};

/**
 * A line on which the days of a row are drawn by pressing and dragging over
 * them, either for a new row or for one without a date. A press without a drag
 * is for one day. The day under the pointer is shown before it is pressed.
 */
function AddLine({
  width,
  origin,
  zoom,
  withTime,
  active,
  onChange,
  onCreate,
}: AddLineProps) {
  const lineRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const [hovered, setHovered] = useState<number>();

  const xOf = (ev: React.PointerEvent) => {
    const left = lineRef.current?.getBoundingClientRect().left ?? 0;
    return Math.min(Math.max(ev.clientX - left, 0), width - 1);
  };

  const drawn = active
    ? dragToValue(active.from, active.to, origin, zoom, withTime)
    : hovered !== undefined
      ? dragToValue(hovered, hovered, origin, zoom, withTime)
      : undefined;
  const { left, width: barWidth } = drawn
    ? spanOf(drawn, origin, zoom)
    : { left: 0, width: 0 };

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
        } else if (ev.pointerType === "mouse") {
          setHovered(xOf(ev));
        }
      }}
      onPointerLeave={() => setHovered(undefined)}
      onPointerUp={(ev) => {
        if (!started.current) {
          return;
        }
        started.current = false;
        const from = active?.from ?? xOf(ev);
        const to = xOf(ev);
        onChange(undefined);
        onCreate(dragToValue(from, to, origin, zoom, withTime));
      }}
      onPointerCancel={() => {
        started.current = false;
        onChange(undefined);
      }}
    >
      {drawn && <Draft aria-hidden="true" style={{ left, width: barWidth }} />}
    </Row>
  );
}

const Draft = styled.div`
  position: absolute;
  top: 3px;
  height: 30px;
  border-radius: 5px;
  background: ${s("textTertiary")};
  opacity: 0.25;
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

export default TimelineView;
