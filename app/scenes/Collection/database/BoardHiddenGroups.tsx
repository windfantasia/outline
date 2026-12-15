import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { BoardColumnLayout } from "./boardGroups";
import { mobileQuery } from "./common";

type Props = {
  /** The hidden columns. */
  groups: BoardColumnLayout[];
  /** Whether the user may show a column again. */
  canEdit: boolean;
  /** Called with the id of a column to show again. */
  onShow: (id: string) => void;
};

/** The list at the end of a board with the columns that are hidden. */
export function BoardHiddenGroups({ groups, canEdit, onShow }: Props) {
  const { t } = useTranslation();

  return (
    <Box aria-label={t("Hidden groups")}>
      <Title>{t("Hidden groups")}</Title>
      {groups.map((group) => (
        <Item
          key={group.id}
          type="button"
          disabled={!canEdit}
          title={canEdit ? t("Show") : undefined}
          onClick={() => onShow(group.id)}
        >
          <Dot $color={group.color} />
          <Name>{group.name}</Name>
          <Count>{group.count}</Count>
        </Item>
      ))}
    </Box>
  );
}

const Box = styled.div`
  flex: 0 0 200px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px;

  ${mobileQuery} {
    flex-basis: 60vw;
  }
`;

const Title = styled.div`
  padding: 2px 4px 4px;
  font-size: 13px;
  font-weight: 500;
  color: ${s("textTertiary")};
`;

const Item = styled.button`
  display: flex;
  align-items: center;
  gap: 6px;
  border: 0;
  padding: 4px;
  border-radius: 4px;
  background: transparent;
  color: ${s("textSecondary")};
  font-size: 13px;
  text-align: start;
  cursor: var(--pointer);

  &:hover:not(:disabled) {
    background: ${s("backgroundSecondary")};
    color: ${s("text")};
  }

  &:disabled {
    cursor: default;
  }
`;

const Dot = styled.span<{ $color: string }>`
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: ${(props) => props.$color};
`;

const Name = styled.span`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Count = styled.span`
  color: ${s("textTertiary")};
`;
