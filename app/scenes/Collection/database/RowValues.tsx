import { observer } from "mobx-react";
import styled from "styled-components";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import useStores from "~/hooks/useStores";
import PropertyValue from "./PropertyValue";

type Props = {
  /** The id of the document of the row. */
  documentId: string;
  /** The properties to show the values of, in order. */
  properties: DatabaseProperty[];
};

/**
 * Shows the values a row holds for some properties, read only. Properties the
 * row has no value for are skipped.
 */
export const RowValues = observer(function RowValues_({
  documentId,
  properties,
}: Props) {
  const { database } = useStores();

  return (
    <>
      {properties.map((property) => {
        const value = database.getValue(documentId, property.id);
        const empty =
          value === undefined ||
          value === null ||
          value === false ||
          value === "" ||
          (Array.isArray(value) && value.length === 0);
        return empty ? null : (
          <Value key={property.id} title={property.name}>
            <PropertyValue
              property={property}
              documentId={documentId}
              value={value}
              readOnly
              compact
              onChange={() => undefined}
            />
          </Value>
        );
      })}
    </>
  );
});

const Value = styled.div`
  min-width: 0;
  font-size: 13px;
`;
