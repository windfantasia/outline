import { observer } from "mobx-react";
import { dateLocale } from "@shared/utils/date";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import useStores from "~/hooks/useStores";
import useUserLocale from "~/hooks/useUserLocale";
import { formatRollupNumber, formatRollupPercent } from "../rollup";
import { CellButton, Chip, Chips } from "./cellStyles";
import type { CellProps } from "./CellProps";
import { defaultChoiceColor } from "./choices";
import { formatDateValue } from "./formatDate";

/**
 * Displays the result of a rollup, which the server computes from the related
 * rows. Lists of values are shown as chips, and numbers, percentages and
 * dates the way the cells of those types show them. It is never editable.
 */
export const RollupCell = observer(function RollupCell_({
  property,
  documentId,
}: Pick<CellProps, "property" | "documentId">) {
  const { database } = useStores();
  const locale = dateLocale(useUserLocale());
  const value = documentId
    ? database.getRollup(documentId, property.id)
    : undefined;

  const relation = database
    .propertiesFor(property.collectionId)
    .find((item) => item.id === property.options.rollupRelationPropertyId);
  const target = relation
    ? database
        .propertiesFor(DatabasePropertyHelper.relationTarget(relation))
        .find((item) => item.id === property.options.rollupTargetPropertyId)
    : undefined;

  if (!value) {
    return <CellButton $editable={false} />;
  }

  switch (value.kind) {
    case "items":
      return (
        <CellButton $editable={false}>
          <Chips>
            {value.items.map((item, index) => (
              <Chip key={index} $color={item.color ?? defaultChoiceColor}>
                {item.text}
              </Chip>
            ))}
          </Chips>
        </CellButton>
      );

    case "number":
      return (
        <CellButton $editable={false} $number>
          {formatRollupNumber(
            value.value,
            property.options.rollupCalculation,
            target
          )}
        </CellButton>
      );

    case "percent":
      return (
        <CellButton $editable={false} $number>
          {formatRollupPercent(value.value)}
        </CellButton>
      );

    case "date":
      return (
        <CellButton $editable={false}>
          {formatDateValue(value.value, locale)}
        </CellButton>
      );

    default:
      return <CellButton $editable={false} />;
  }
});
