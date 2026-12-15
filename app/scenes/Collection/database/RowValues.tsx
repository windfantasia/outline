import { observer } from "mobx-react";
import styled from "styled-components";
import { DatabasePropertyType } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import useStores from "~/hooks/useStores";
import PropertyValue from "./PropertyValue";
import { isRollupEmpty } from "./rollup";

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
  const { database, policies } = useStores();
  // The values are read only, but the buttons of a row run for those who can edit it.
  const canEdit = policies.abilities(documentId).update;

  return (
    <>
      {properties.map((property) => {
        if (property.type === DatabasePropertyType.Rollup) {
          return isRollupEmpty(
            database.getRollup(documentId, property.id)
          ) ? null : (
            <Value key={property.id} title={property.name}>
              <PropertyValue
                property={property}
                documentId={documentId}
                value={undefined}
                readOnly
                compact
                onChange={() => undefined}
              />
            </Value>
          );
        }
        if (property.type === DatabasePropertyType.Button) {
          return (
            <Value key={property.id} title={property.name}>
              <PropertyValue
                property={property}
                documentId={documentId}
                value={undefined}
                readOnly={!canEdit}
                compact
                onChange={() => undefined}
              />
            </Value>
          );
        }
        if (property.type === DatabasePropertyType.Formula) {
          return database.getFormula(documentId, property.id) ? (
            <Value key={property.id} title={property.name}>
              <PropertyValue
                property={property}
                documentId={documentId}
                value={undefined}
                readOnly
                compact
                onChange={() => undefined}
              />
            </Value>
          ) : null;
        }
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
