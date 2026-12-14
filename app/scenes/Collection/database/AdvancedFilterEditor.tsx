import { PlusIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseFilterGroup, DatabaseFilterItem } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { InputSelect } from "~/components/InputSelect";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { TextButton } from "./common";
import {
  addFilter,
  addGroup,
  canAddCondition,
  canAddGroup,
  canWrapInGroup,
  getItem,
  newFilter,
  removeFilter,
  setGroupOperator,
  updateFilter,
  wrapInGroup,
  type FilterJoin,
  type FilterPath,
} from "./filterTree";
import { FilterCondition } from "./Filters";
import { FilterRowMenu } from "./FilterRowMenu";

type Props = {
  /** The whole tree of filters of the view. */
  filters: DatabaseFilterItem[];
  /** The path of the group to edit. */
  path: FilterPath;
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the filters. */
  readOnly: boolean;
  /** Called with the changed tree of filters. */
  onChange: (filters: DatabaseFilterItem[]) => void;
};

/**
 * Edits a group of filters: a rule per line, joined with "and" or "or", and
 * groups inside it, down to the depth the server accepts. The second line
 * chooses how the whole group is joined.
 */
export function AdvancedFilterEditor({
  filters,
  path,
  properties,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const group = getItem(filters, path);

  if (!group || !DatabasePropertyHelper.isFilterGroup(group)) {
    return null;
  }

  const join = (index: number, current: DatabaseFilterGroup) => {
    if (index === 0) {
      return <JoinText>{t("Where")}</JoinText>;
    }
    if (index === 1) {
      return (
        <JoinSelect>
          <InputSelect
            label={t("Join")}
            labelHidden
            disabled={readOnly}
            value={current.operator}
            options={[
              { type: "item", label: t("And"), value: "and" },
              { type: "item", label: t("Or"), value: "or" },
            ]}
            onChange={(value) =>
              onChange(setGroupOperator(filters, path, value as FilterJoin))
            }
          />
        </JoinSelect>
      );
    }
    return (
      <JoinText>{current.operator === "and" ? t("And") : t("Or")}</JoinText>
    );
  };

  return (
    <Group>
      {group.filters.map((item, index) => {
        const itemPath = [...path, index];
        const menu = !readOnly && (
          <FilterRowMenu
            onDelete={() => onChange(removeFilter(filters, itemPath))}
            onWrap={
              DatabasePropertyHelper.isFilterGroup(item) ||
              !canWrapInGroup(itemPath)
                ? undefined
                : () => onChange(wrapInGroup(filters, itemPath))
            }
          />
        );

        if (DatabasePropertyHelper.isFilterGroup(item)) {
          return (
            <Line key={index}>
              {join(index, group)}
              <Nested>
                <AdvancedFilterEditor
                  filters={filters}
                  path={itemPath}
                  properties={properties}
                  readOnly={readOnly}
                  onChange={onChange}
                />
              </Nested>
              {menu}
            </Line>
          );
        }
        return (
          <Line key={index}>
            {join(index, group)}
            <FilterCondition
              filter={item}
              properties={properties}
              readOnly={readOnly}
              onChange={(next) =>
                onChange(updateFilter(filters, itemPath, next))
              }
            />
            {menu}
          </Line>
        );
      })}
      {!readOnly && (
        <Actions>
          {canAddCondition(filters) && (
            <TextButton
              type="button"
              onClick={() => onChange(addFilter(filters, newFilter(), path))}
            >
              <PlusIcon size={18} /> {t("Add filter rule")}
            </TextButton>
          )}
          {canAddGroup(path) && (
            <TextButton
              type="button"
              onClick={() => onChange(addGroup(filters, path))}
            >
              <PlusIcon size={18} /> {t("Add filter group")}
            </TextButton>
          )}
        </Actions>
      )}
    </Group>
  );
}

const Group = styled.div`
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
`;

const Line = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
`;

const JoinText = styled.div`
  flex: 0 0 64px;
  padding-inline-start: 4px;
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const JoinSelect = styled.div`
  flex: 0 0 64px;
`;

const Nested = styled.div`
  flex: 1 1 0;
  min-width: 0;
  padding: 8px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
  background: ${s("backgroundSecondary")};
`;

const Actions = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;

  button {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
`;
