import { parseISO } from "date-fns";
import { observer } from "mobx-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import useStores from "~/hooks/useStores";
import type { DatabaseView } from "~/stores/DatabaseStore";
import type { CalendarItem } from "./calendarLayout";
import { TextButton } from "./common";
import { PeekLink } from "./PeekLink";
import { useRowColorBackground } from "./useRowColorBackground";

type Props = {
  /** The view whose color rules color the rows. */
  view: DatabaseView;
  /** Whether a month or a week is shown. */
  mode: "month" | "week";
  /** The days to show in order, formatted as YYYY-MM-DD. */
  days: string[];
  /** The rows to place on the days. */
  items: CalendarItem[];
  /** The ids of the rows in the order the view shows them. */
  rowIds: string[];
  /** Today, formatted as YYYY-MM-DD. */
  today: string;
  /** The month that is shown, formatted as YYYY-MM. */
  currentMonth: string;
  /** The day whose rows the month lists, formatted as YYYY-MM-DD. */
  selectedDay: string;
  /** The locale to format dates in. */
  locale: string;
  /** Called with a day the user chose in a month. */
  onSelectDay: (day: string) => void;
  /** Adds a row on a day, unset when the user may not add rows. */
  onAdd?: (day: string) => void;
};

/** Tells whether a row covers a day. */
const covers = (item: CalendarItem, day: string) =>
  item.start <= day && day <= (item.end ?? item.start);

/**
 * The calendar on narrow screens. A month shows a dot for the rows of each day
 * and lists the rows of the day that is chosen below it, a week lists the rows
 * of each day one under the other. Rows cannot be dragged.
 */
export const CalendarMobile = observer(function CalendarMobile_({
  view,
  mode,
  days,
  items,
  rowIds,
  today,
  currentMonth,
  selectedDay,
  locale,
  onSelectDay,
  onAdd,
}: Props) {
  const { t } = useTranslation();
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const day of days) {
      map.set(
        day,
        items.filter((item) => covers(item, day))
      );
    }
    return map;
  }, [days, items]);

  const weekday = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: "short" }),
    [locale]
  );
  const dateLabel = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        weekday: "long",
        month: "long",
        day: "numeric",
      }),
    [locale]
  );

  const renderRows = (day: string) => {
    const rows = byDay.get(day) ?? [];
    return (
      <>
        {rows.map((item) => (
          <RowLink key={item.id} view={view} id={item.id} rowIds={rowIds} />
        ))}
        {rows.length === 0 && <Empty>{t("No rows")}</Empty>}
      </>
    );
  };

  const heading = (day: string) => (
    <DayHeading>
      <span>{dateLabel.format(parseISO(day))}</span>
      {onAdd && (
        <TextButton
          type="button"
          aria-label={`${t("New row")} ${day}`}
          onClick={() => onAdd(day)}
        >
          +
        </TextButton>
      )}
    </DayHeading>
  );

  if (mode === "week") {
    return (
      <Agenda>
        {days.map((day) => (
          <Section key={day} $today={day === today}>
            {heading(day)}
            {renderRows(day)}
          </Section>
        ))}
      </Agenda>
    );
  }

  return (
    <>
      <Grid>
        {days.slice(0, 7).map((day) => (
          <Weekday key={day}>{weekday.format(parseISO(day))}</Weekday>
        ))}
        {days.map((day) => {
          const count = byDay.get(day)?.length ?? 0;
          return (
            <Cell
              key={day}
              type="button"
              data-day={day}
              $outside={day.slice(0, 7) !== currentMonth}
              $selected={day === selectedDay}
              aria-label={`${dateLabel.format(parseISO(day))}, ${t(
                "{{ count }} rows",
                { count }
              )}`}
              aria-pressed={day === selectedDay}
              onClick={() => onSelectDay(day)}
            >
              <DayNumber $today={day === today}>
                {Number(day.slice(8))}
              </DayNumber>
              <Dots>
                {Array.from({ length: Math.min(count, 3) }, (_, index) => (
                  <Dot key={index} />
                ))}
              </Dots>
            </Cell>
          );
        })}
      </Grid>
      <Agenda>
        <Section $today={false}>
          {heading(selectedDay)}
          {renderRows(selectedDay)}
        </Section>
      </Agenda>
    </>
  );
});

type RowLinkProps = {
  view: DatabaseView;
  id: string;
  rowIds: string[];
};

/** A row of the list of a day, which opens the row when it is tapped. */
const RowLink = observer(function RowLink_({ view, id, rowIds }: RowLinkProps) {
  const { t } = useTranslation();
  const { documents } = useStores();
  const document = documents.get(id);
  const background = useRowColorBackground(view, id);

  return (
    <Item
      to={document?.path ?? ""}
      rowId={id}
      rowIds={rowIds}
      $background={background}
    >
      {document?.title || t("Untitled")}
    </Item>
  );
});

const Grid = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  border-top: 1px solid ${s("divider")};
  border-left: 1px solid ${s("divider")};
`;

const Weekday = styled.div`
  padding: 4px 0;
  font-size: 12px;
  text-align: center;
  color: ${s("textTertiary")};
  background: ${s("backgroundSecondary")};
  border-right: 1px solid ${s("divider")};
  border-bottom: 1px solid ${s("divider")};
`;

const Cell = styled.button<{ $outside: boolean; $selected: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-height: 52px;
  margin: 0;
  padding: 4px 0;
  border: 0;
  border-right: 1px solid ${s("divider")};
  border-bottom: 1px solid ${s("divider")};
  background: ${(props) =>
    props.$selected || props.$outside
      ? s("backgroundSecondary")
      : "transparent"};
  box-shadow: ${(props) =>
    props.$selected ? `inset 0 0 0 2px ${props.theme.accent}` : "none"};
  color: ${s("text")};
  opacity: ${(props) => (props.$outside ? 0.6 : 1)};
  cursor: var(--pointer);
`;

const DayNumber = styled.span<{ $today: boolean }>`
  min-width: 22px;
  padding: 0 5px;
  border-radius: 11px;
  font-size: 13px;
  line-height: 22px;
  text-align: center;
  color: ${(props) => (props.$today ? s("white") : s("textSecondary"))};
  background: ${(props) => (props.$today ? s("accent") : "transparent")};
`;

const Dots = styled.span`
  display: flex;
  gap: 3px;
  min-height: 6px;
`;

const Dot = styled.span`
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: ${s("accent")};
`;

const Agenda = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 12px 0 32px;
`;

const Section = styled.section<{ $today: boolean }>`
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
  background: ${(props) =>
    props.$today ? s("backgroundSecondary") : "transparent"};
`;

const DayHeading = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
`;

const Item = styled(PeekLink)<{ $background?: string }>`
  display: block;
  padding: 8px 4px;
  border-radius: 4px;
  background: ${(props) => props.$background ?? "transparent"};
  font-size: 14px;
  color: ${s("text")};
  overflow-wrap: anywhere;
`;

const Empty = styled.div`
  padding: 4px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;
