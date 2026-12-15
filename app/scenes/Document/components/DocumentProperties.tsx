import { observer } from "mobx-react";
import { CollapsedIcon } from "outline-icons";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type Document from "~/models/Document";
import NudeButton from "~/components/NudeButton";
import usePersistedState from "~/hooks/usePersistedState";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import PropertyValue from "~/scenes/Collection/database/PropertyValue";

type Props = {
  /** The document to show the database properties of. */
  document: Document;
};

/**
 * Lists the database properties of the database a document is a row of,
 * with the values this document holds. Renders nothing when the document is
 * not a row or the database defines no properties. Properties without a value are left out until they
 * are asked for, and the list as a whole can be collapsed, which is
 * remembered per database.
 */
const DocumentProperties = observer(function DocumentProperties_({
  document,
}: Props) {
  const { database, users } = useStores();
  const can = usePolicy(document);
  const { id, parentDocumentId, isDeleted } = document;
  const databaseId = database.databaseIdFor(id);
  const properties = databaseId ? database.propertiesFor(databaseId) : [];
  const hasProperties = properties.length > 0;
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = usePersistedState<boolean>(
    `document-properties-collapsed:${databaseId ?? ""}`,
    false
  );
  const [showEmptyOf, setShowEmptyOf] = useState<string>();
  const showEmpty = showEmptyOf === id;

  useEffect(() => {
    // A row always has a parent, the database or another row.
    if (parentDocumentId && !isDeleted) {
      // Tells which database the document is a row of, if any.
      void database.fetchValues(id).catch(() => undefined);
    }
  }, [database, id, parentDocumentId, isDeleted]);

  useEffect(() => {
    if (databaseId) {
      // Failing to load properties must not get in the way of the document.
      void database.fetchSchema(databaseId).catch(() => undefined);
    }
  }, [database, databaseId]);

  useEffect(() => {
    if (hasProperties) {
      void database.fetchValues(id).catch(() => undefined);
      void users.fetchPage({ limit: 100 }).catch(() => undefined);
    }
  }, [database, users, id, hasProperties]);

  if (!hasProperties) {
    return null;
  }

  const isEmpty = (property: (typeof properties)[number]) => {
    switch (property.type) {
      case DatabasePropertyType.CreatedTime:
      case DatabasePropertyType.CreatedBy:
      case DatabasePropertyType.UpdatedTime:
      case DatabasePropertyType.UpdatedBy:
      case DatabasePropertyType.UniqueId:
      case DatabasePropertyType.Button:
        return false;
      case DatabasePropertyType.Rollup:
        return !database.getRollup(id, property.id);
      case DatabasePropertyType.Formula:
        return !database.getFormula(id, property.id);
      case DatabasePropertyType.Checkbox:
        return database.getValue(id, property.id) !== true;
      default:
        return DatabasePropertyHelper.isEmpty(
          database.getValue(id, property.id)
        );
    }
  };
  const emptyCount = properties.filter(isEmpty).length;
  const shown = showEmpty
    ? properties
    : properties.filter((property) => !isEmpty(property));

  return (
    <List>
      <Header>
        <Toggle
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Disclosure $collapsed={collapsed} size={20} />
          {t("Properties")}
          {collapsed ? <Count>{properties.length}</Count> : null}
        </Toggle>
      </Header>
      {collapsed
        ? null
        : shown.map((property) => (
            <Row key={property.id}>
              <Name>{property.name}</Name>
              <Value>
                <PropertyValue
                  property={property}
                  documentId={id}
                  value={database.getValue(id, property.id)}
                  readOnly={
                    !can.update ||
                    (DatabasePropertyHelper.isComputed(property.type) &&
                      property.type !== DatabasePropertyType.Button)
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
      {!collapsed && emptyCount > 0 ? (
        <More
          type="button"
          onClick={() => setShowEmptyOf(showEmpty ? undefined : id)}
        >
          {showEmpty
            ? t("Hide {{ count }} empty properties", { count: emptyCount })
            : t("{{ count }} more properties", { count: emptyCount })}
        </More>
      ) : null}
    </List>
  );
});

const List = styled.div`
  margin: 0 0 16px;
  padding: 8px 0;
  border-top: 1px solid ${s("divider")};
  border-bottom: 1px solid ${s("divider")};
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  min-height: 28px;
`;

const Toggle = styled(NudeButton)`
  display: flex;
  align-items: center;
  width: auto;
  height: 24px;
  margin-left: -6px;
  padding-right: 6px;
  font-size: 13px;
  font-weight: 500;
  color: ${s("textTertiary")};

  &:hover {
    color: ${s("textSecondary")};
  }
`;

const Disclosure = styled(CollapsedIcon)<{ $collapsed: boolean }>`
  flex-shrink: 0;
  transition: transform 100ms ease-in-out;
  transform: rotate(${(props) => (props.$collapsed ? "-90deg" : "0deg")});
`;

const Count = styled.span`
  margin-left: 6px;
  color: ${s("textTertiary")};
  font-weight: 400;
`;

const More = styled(NudeButton)`
  display: block;
  width: auto;
  height: 28px;
  font-size: 13px;
  color: ${s("textTertiary")};

  &:hover {
    color: ${s("textSecondary")};
  }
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
