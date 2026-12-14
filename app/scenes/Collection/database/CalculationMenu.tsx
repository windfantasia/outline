import { CheckmarkIcon } from "outline-icons";
import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DatabaseCalculation } from "@shared/types";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import {
  MenuButton,
  MenuHeader,
  MenuLabel,
  MenuSeparator,
  SelectedIconWrapper,
} from "~/components/primitives/components/Menu";
import {
  calculationGroups,
  calculationLabel,
  type ColumnType,
} from "./calculations";

type Props = {
  /** The type of the column the calculation is of, "title" for the title. */
  type: ColumnType;
  /** The calculation that is set, none when the column has none. */
  value?: DatabaseCalculation;
  /** Called with the chosen calculation, or undefined to clear it. */
  onChange: (calculation: DatabaseCalculation | undefined) => void;
  /** The element that opens the menu, the footer cell of the column. */
  children: ReactNode;
};

/**
 * The menu of the calculation of a column: "None" and the calculations that
 * fit the type of the column, in sets of counts, percentages and others.
 */
export function CalculationMenu({ type, value, onChange, children }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const choose = (calculation: DatabaseCalculation | undefined) => {
    onChange(calculation);
    setOpen(false);
  };

  const headings = {
    count: t("Count"),
    percent: t("Percent"),
    more: t("More"),
  };

  const item = (
    label: string,
    selected: boolean,
    calculation: DatabaseCalculation | undefined
  ) => (
    <MenuButton
      key={calculation ?? "none"}
      type="button"
      onClick={() => choose(calculation)}
    >
      <MenuLabel>{label}</MenuLabel>
      {selected && (
        <SelectedIconWrapper aria-hidden>
          <CheckmarkIcon size={18} />
        </SelectedIconWrapper>
      )}
    </MenuButton>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>{children}</PopoverTrigger>
      <PopoverContent
        width={220}
        align="start"
        shrink
        aria-label={t("Calculate")}
      >
        {item(t("None"), value === undefined, undefined)}
        {calculationGroups(type).map((group) => (
          <div key={group.id}>
            <MenuSeparator />
            <MenuHeader>{headings[group.id]}</MenuHeader>
            {group.calculations.map((calculation) =>
              item(
                calculationLabel(calculation, type, t),
                value === calculation,
                calculation
              )
            )}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
