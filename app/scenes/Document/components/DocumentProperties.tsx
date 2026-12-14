import { observer } from "mobx-react";
import { useEffect } from "react";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type Document from "~/models/Document";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import PropertyValue from "~/scenes/Collection/database/PropertyValue";

type Props = {
  /** The document to show the database properties of. */
  document: Document;
};

/**
 * Lists the database properties of the collection a document belongs to,
 * with the values this document holds. Renders nothing when the collection
 * defines no properties.
 */
const DocumentProperties = observer(function DocumentProperties_({
  document,
}: Props) {
  const { database, users } = useStores();
  const can = usePolicy(document);
  const { id, collectionId } = document;
  const properties = collectionId ? database.propertiesFor(collectionId) : [];
  const hasProperties = properties.length > 0;

  useEffect(() => {
    if (collectionId) {
      // Failing to load properties must not get in the way of the document.
      void database.fetchSchema(collectionId).catch(() => undefined);
    }
  }, [database, collectionId]);

  useEffect(() => {
    if (hasProperties) {
      void database.fetchValues(id).catch(() => undefined);
      void users.fetchPage({ limit: 100 }).catch(() => undefined);
    }
  }, [database, users, id, hasProperties]);

  if (!hasProperties) {
    return null;
  }

  return (
    <List>
      {properties.map((property) => (
        <Row key={property.id}>
          <Name>{property.name}</Name>
          <Value>
            <PropertyValue
              property={property}
              documentId={id}
              value={database.getValue(id, property.id)}
              readOnly={
                !can.update || DatabasePropertyHelper.isComputed(property.type)
              }
              onChange={(value) =>
                database
                  .setValue(id, property.id, value)
                  .catch((err) =>
                    toast.error(
                      err instanceof Error ? err.message : String(err)
                    )
                  )
              }
            />
          </Value>
        </Row>
      ))}
    </List>
  );
});

const List = styled.div`
  margin: 0 0 16px;
  padding: 8px 0;
  border-top: 1px solid ${s("divider")};
  border-bottom: 1px solid ${s("divider")};
`;

const Row = styled.div`
  display: flex;
  align-items: center;
  min-height: 32px;
`;

const Name = styled.div`
  flex: 0 0 160px;
  font-size: 14px;
  color: ${s("textTertiary")};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Value = styled.div`
  flex: 1;
  min-width: 0;
`;

export default DocumentProperties;
