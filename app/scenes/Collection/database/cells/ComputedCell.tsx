import { observer } from "mobx-react";
import { DatabasePropertyType } from "@shared/types";
import Time from "~/components/Time";
import useStores from "~/hooks/useStores";
import { CellButton, Chip, Chips } from "./cellStyles";
import type { CellProps } from "./CellProps";
import { defaultChoiceColor } from "./choices";
import { FormulaCell } from "./FormulaCell";
import { RollupCell } from "./RollupCell";

/**
 * Displays a value the server maintains, such as creation time or a unique
 * id. These are never editable, they are read from the document itself.
 */
export const ComputedCell = observer(function ComputedCell_({
  property,
  value,
  documentId,
}: Pick<CellProps, "property" | "value" | "documentId">) {
  const { documents } = useStores();
  const document = documentId ? documents.get(documentId) : undefined;

  switch (property.type) {
    case DatabasePropertyType.UniqueId: {
      if (typeof value !== "number") {
        return <CellButton $editable={false} />;
      }
      const prefix = property.options.prefix;
      return (
        <CellButton $editable={false}>
          {prefix ? `${prefix}-${value}` : value}
        </CellButton>
      );
    }

    case DatabasePropertyType.CreatedTime:
    case DatabasePropertyType.UpdatedTime: {
      const dateTime =
        property.type === DatabasePropertyType.CreatedTime
          ? document?.createdAt
          : document?.updatedAt;
      return (
        <CellButton $editable={false}>
          {dateTime ? <Time dateTime={dateTime} addSuffix /> : null}
        </CellButton>
      );
    }

    case DatabasePropertyType.CreatedBy:
    case DatabasePropertyType.UpdatedBy: {
      const user =
        property.type === DatabasePropertyType.CreatedBy
          ? document?.createdBy
          : document?.updatedBy;
      return (
        <CellButton $editable={false}>
          <Chips>
            {user && <Chip $color={defaultChoiceColor}>{user.name}</Chip>}
          </Chips>
        </CellButton>
      );
    }

    case DatabasePropertyType.Rollup:
      return <RollupCell property={property} documentId={documentId} />;

    case DatabasePropertyType.Formula:
      return <FormulaCell property={property} documentId={documentId} />;

    default:
      return <CellButton $editable={false} />;
  }
});
