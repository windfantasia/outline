import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { HeaderButton, TextButton } from "./common";
import {
  movePropertyId,
  setPropertyVisible,
  visibleProperties,
} from "./tableColumns";

type Props = {
  /** The properties of the collection in schema order. */
  properties: DatabaseProperty[];
  /** The saved ids of the properties shown, in order, all when unset. */
  visibleIds?: string[];
  /** Whether the user may only look at the columns. */
  readOnly: boolean;
  /** Called with the ids of the properties to show, in display order. */
  onChange: (visibleIds: string[]) => void;
};

/** A button that opens a panel to show, hide and reorder table columns. */
export function PropertiesPanel({
  properties,
  visibleIds,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const shown = visibleProperties(properties, visibleIds);
  const shownIds = new Set(shown.map((property) => property.id));
  const hidden = properties.filter((property) => !shownIds.has(property.id));

  const row = (property: DatabaseProperty, index?: number) => {
    const isShown = index !== undefined;
    return (
      <Row key={property.id}>
        <label>
          <input
            type="checkbox"
            checked={isShown}
            disabled={readOnly}
            onChange={(ev) =>
              onChange(
                setPropertyVisible(
                  properties,
                  visibleIds,
                  property.id,
                  ev.target.checked
                )
              )
            }
          />{" "}
          {property.name}
        </label>
        {isShown && !readOnly && (
          <Moves>
            <HeaderButton
              type="button"
              aria-label={t("Move up")}
              disabled={index === 0}
              onClick={() =>
                onChange(
                  movePropertyId(properties, visibleIds, property.id, -1)
                )
              }
            >
              ↑
            </HeaderButton>
            <HeaderButton
              type="button"
              aria-label={t("Move down")}
              disabled={index === shown.length - 1}
              onClick={() =>
                onChange(movePropertyId(properties, visibleIds, property.id, 1))
              }
            >
              ↓
            </HeaderButton>
          </Moves>
        )}
      </Row>
    );
  };

  return (
    <Anchor>
      <TextButton
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {t("Properties")}
      </TextButton>
      {open && (
        <Panel>
          {shown.map((property, index) => row(property, index))}
          {hidden.map((property) => row(property))}
        </Panel>
      )}
    </Anchor>
  );
}

const Anchor = styled.div`
  position: relative;
`;

const Panel = styled.div`
  position: absolute;
  right: 0;
  top: 100%;
  z-index: 10;
  min-width: 220px;
  max-height: 320px;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
  background: ${s("background")};
  box-shadow: ${s("menuShadow")};
`;

const Row = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: ${s("text")};
`;

const Moves = styled.div`
  display: flex;
  gap: 2px;
`;
