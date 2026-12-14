import { observer } from "mobx-react";
import { WarningIcon } from "outline-icons";
import { useTheme } from "styled-components";
import { dateLocale } from "@shared/utils/date";
import { formatFormulaValue } from "@shared/utils/formula";
import Tooltip from "~/components/Tooltip";
import useStores from "~/hooks/useStores";
import useUserLocale from "~/hooks/useUserLocale";
import { CellButton } from "./cellStyles";
import type { CellProps } from "./CellProps";
import { formatDateValue } from "./formatDate";

/**
 * Displays the result of a formula, which the server calculates from the other
 * values of the row. Numbers follow the number format of the property, a
 * checkbox is shown ticked or not, dates as the date cells show them, and a
 * failed calculation as a warning with the reason. It is never editable.
 */
export const FormulaCell = observer(function FormulaCell_({
  property,
  documentId,
}: Pick<CellProps, "property" | "documentId">) {
  const { database } = useStores();
  const theme = useTheme();
  const locale = dateLocale(useUserLocale());
  const value = documentId
    ? database.getFormula(documentId, property.id)
    : undefined;

  if (!value) {
    return <CellButton $editable={false} />;
  }

  switch (value.kind) {
    case "number":
      return (
        <CellButton $editable={false} $number>
          {formatFormulaValue(value, property)}
        </CellButton>
      );

    case "boolean":
      return (
        <CellButton $editable={false}>
          <input
            type="checkbox"
            checked={value.value}
            disabled
            aria-label={property.name}
          />
        </CellButton>
      );

    case "date":
      return (
        <CellButton $editable={false}>
          {formatDateValue(value.value, locale)}
        </CellButton>
      );

    case "error":
      return (
        <CellButton $editable={false}>
          <Tooltip content={value.message}>
            <span>
              <WarningIcon size={20} color={theme.danger} />
            </span>
          </Tooltip>
        </CellButton>
      );

    default:
      return <CellButton $editable={false}>{value.value}</CellButton>;
  }
});
