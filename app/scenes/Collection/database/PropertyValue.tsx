import { observer } from "mobx-react";
import { DatabasePropertyType } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { ButtonCell } from "./cells/ButtonCell";
import { ChoiceCell } from "./cells/ChoiceCell";
import { ComputedCell } from "./cells/ComputedCell";
import { DateCell } from "./cells/DateCell";
import { FileCell } from "./cells/FileCell";
import { RelationCell } from "./cells/RelationCell";
import { TextCell } from "./cells/TextCell";
import type { CellProps } from "./cells/CellProps";

export { formatNumber } from "./cells/formatNumber";

/**
 * Displays the value of a database property and edits it in place, with an
 * editor that fits the type of the property. The value is shown as is, and
 * clicking it starts editing, in the cell itself or in a popover.
 */
const PropertyValue = observer(function PropertyValue_(props: CellProps) {
  const { property, value, readOnly, onChange } = props;

  // A button holds no value, so it is shown even though nothing is stored.
  if (property.type === DatabasePropertyType.Button) {
    return (
      <ButtonCell
        property={property}
        documentId={props.documentId}
        readOnly={readOnly}
        compact={props.compact}
      />
    );
  }

  if (DatabasePropertyHelper.isComputed(property.type)) {
    return (
      <ComputedCell
        property={property}
        value={value}
        documentId={props.documentId}
      />
    );
  }

  switch (property.type) {
    case DatabasePropertyType.Checkbox:
      return (
        <input
          type="checkbox"
          checked={value === true}
          disabled={readOnly}
          aria-label={property.name}
          onChange={(ev) => onChange(ev.target.checked ? true : null)}
        />
      );

    case DatabasePropertyType.Select:
    case DatabasePropertyType.Status:
    case DatabasePropertyType.MultiSelect:
    case DatabasePropertyType.Person:
      return <ChoiceCell {...props} />;

    case DatabasePropertyType.Relation:
      return <RelationCell {...props} />;

    case DatabasePropertyType.Date:
      return <DateCell {...props} />;

    case DatabasePropertyType.File:
      return <FileCell {...props} />;

    default:
      return <TextCell {...props} />;
  }
});

export default PropertyValue;
