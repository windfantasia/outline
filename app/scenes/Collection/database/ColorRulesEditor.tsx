import { ArrowIcon, PlusIcon, TrashIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseColorRule } from "@shared/types";
import {
  databaseChoiceColors,
  maxDatabaseColorRules,
} from "@shared/utils/databaseColors";
import NudeButton from "~/components/NudeButton";
import useStores from "~/hooks/useStores";
import { observer } from "mobx-react";
import { TextButton } from "./common";
import { newFilter } from "./filterTree";
import { FilterCondition } from "./Filters";

type Props = {
  /** The database the rows belong to. */
  databaseId: string;
  /** The color rules of the view, the first rule that matches a row wins. */
  rules: DatabaseColorRule[];
  /** Whether the user may only look at the rules. */
  readOnly: boolean;
  /** Called with the changed list of rules. */
  onChange: (rules: DatabaseColorRule[]) => void;
};

/**
 * Edits the color rules of a view: each rule has a condition and a color, and
 * a row takes the color of the first rule it matches, so the order matters.
 */
export const ColorRulesEditor = observer(function ColorRulesEditor_({
  databaseId,
  rules,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const properties = database.propertiesFor(databaseId);

  const handleUpdate = (index: number, rule: DatabaseColorRule) => {
    onChange(rules.map((item, i) => (i === index ? rule : item)));
  };

  const handleDelete = (index: number) => {
    onChange(rules.filter((_, i) => i !== index));
  };

  const handleMove = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= rules.length) {
      return;
    }
    const next = [...rules];
    next[index] = rules[target];
    next[target] = rules[index];
    onChange(next);
  };

  const handleAdd = () => {
    onChange([
      ...rules,
      { filter: newFilter(), color: databaseChoiceColors[0] },
    ]);
  };

  return (
    <List>
      {rules.length === 0 && (
        <Empty>{t("No color rules. Add a rule to color rows.")}</Empty>
      )}
      {rules.map((rule, index) => (
        <Rule key={index}>
          <Condition>
            <FilterCondition
              filter={rule.filter}
              properties={properties}
              readOnly={readOnly}
              onChange={(filter) => handleUpdate(index, { ...rule, filter })}
            />
          </Condition>
          <Swatches role="radiogroup" aria-label={t("Color")}>
            {databaseChoiceColors.map((color) => (
              <Swatch
                key={color}
                type="button"
                role="radio"
                aria-checked={rule.color.toLowerCase() === color}
                aria-label={color}
                disabled={readOnly}
                $color={color}
                $selected={rule.color.toLowerCase() === color}
                onClick={() => handleUpdate(index, { ...rule, color })}
              />
            ))}
          </Swatches>
          {!readOnly && (
            <Controls>
              <NudeButton
                size={24}
                aria-label={t("Move rule up")}
                disabled={index === 0}
                onClick={() => handleMove(index, -1)}
              >
                <Up size={18} />
              </NudeButton>
              <NudeButton
                size={24}
                aria-label={t("Move rule down")}
                disabled={index === rules.length - 1}
                onClick={() => handleMove(index, 1)}
              >
                <Down size={18} />
              </NudeButton>
              <NudeButton
                size={24}
                aria-label={t("Delete rule")}
                onClick={() => handleDelete(index)}
              >
                <TrashIcon size={18} />
              </NudeButton>
            </Controls>
          )}
        </Rule>
      ))}
      {!readOnly && (
        <div>
          <TextButton
            type="button"
            disabled={rules.length >= maxDatabaseColorRules}
            onClick={handleAdd}
          >
            <PlusIcon size={18} /> {t("Add rule")}
          </TextButton>
        </div>
      )}
    </List>
  );
});

const List = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
`;

const Empty = styled.div`
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const Rule = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
`;

const Condition = styled.div`
  display: flex;
  flex: 1 1 100%;
  align-items: center;
  gap: 6px;
  min-width: 0;
`;

const Swatches = styled.div`
  display: flex;
  flex: 1 1 auto;
  gap: 6px;
`;

const Swatch = styled.button<{ $color: string; $selected: boolean }>`
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid
    ${(props) => (props.$selected ? props.theme.text : "transparent")};
  background: ${(props) => props.$color};
  cursor: var(--pointer);

  &:disabled {
    cursor: default;
  }
`;

const Controls = styled.div`
  display: flex;
  align-items: center;
`;

const Up = styled(ArrowIcon)`
  transform: rotate(-90deg);
`;

const Down = styled(ArrowIcon)`
  transform: rotate(90deg);
`;
