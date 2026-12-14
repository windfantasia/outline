import { format } from "date-fns";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseDateValue } from "@shared/types";
import { dateLocale } from "@shared/utils/date";
import ButtonSmall from "~/components/ButtonSmall";
import Switch from "~/components/Switch";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import useUserLocale from "~/hooks/useUserLocale";
import { CellButton } from "./cellStyles";
import type { CellProps } from "./CellProps";

/** Parses a YYYY-MM-DD day as a local date. */
function parseLocalDay(day: string) {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, date);
}

/**
 * Displays a date as a long date in the locale of the user. Clicking it opens
 * a popover with the start day, an end day when the property allows a range,
 * and a button to clear it.
 */
export function DateCell({ property, value, readOnly, onChange }: CellProps) {
  const { t } = useTranslation();
  const locale = dateLocale(useUserLocale());
  const date =
    typeof value === "object" && !Array.isArray(value)
      ? (value as DatabaseDateValue)
      : undefined;
  const start = date?.start.slice(0, 10) ?? "";
  const rawEnd = date?.end?.slice(0, 10) ?? start;
  const hasEnd = !!start && rawEnd !== start;
  const allowRange = property.options.allowRange !== false;
  // The end day input stays open while the end equals the start.
  const [endOn, setEndOn] = useState(false);
  const showEnd = hasEnd || endOn;

  const display = start
    ? [start, ...(hasEnd ? [rawEnd] : [])]
        .map((day) => format(parseLocalDay(day), "PP", { locale }))
        .join(" → ")
    : "";

  const cell = (
    <CellButton
      $editable={!readOnly}
      role={readOnly ? undefined : "button"}
      tabIndex={readOnly ? undefined : 0}
      aria-label={readOnly ? undefined : property.name}
    >
      {display}
    </CellButton>
  );

  if (readOnly) {
    return cell;
  }

  const update = (nextStart: string, nextEnd: string | undefined) => {
    if (!nextStart) {
      onChange(null);
      return;
    }
    // Moving the start past the end keeps the value a valid single day.
    const validEnd = nextEnd && nextEnd >= nextStart ? nextEnd : nextStart;
    onChange({ start: nextStart, end: validEnd, time: false });
  };

  return (
    <Popover>
      <PopoverTrigger>{cell}</PopoverTrigger>
      <PopoverContent width={260} align="start" aria-label={property.name}>
        <Fields>
          <DateInput
            type="date"
            value={start}
            aria-label={t("Start date")}
            onChange={(ev) => update(ev.target.value, showEnd ? rawEnd : start)}
          />
          {allowRange && start && (
            <>
              <Switch
                label={t("End date")}
                checked={showEnd}
                onChange={(checked) => {
                  setEndOn(checked);
                  if (!checked) {
                    update(start, undefined);
                  }
                }}
              />
              {showEnd && (
                <DateInput
                  type="date"
                  value={rawEnd}
                  min={start}
                  aria-label={t("End date")}
                  onChange={(ev) => update(start, ev.target.value)}
                />
              )}
            </>
          )}
          {start && (
            <ButtonSmall neutral onClick={() => onChange(null)}>
              {t("Clear")}
            </ButtonSmall>
          )}
        </Fields>
      </PopoverContent>
    </Popover>
  );
}

const Fields = styled.div`
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
`;

const DateInput = styled.input`
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 14px;
  padding: 6px 8px;
  color-scheme: light dark;
`;
