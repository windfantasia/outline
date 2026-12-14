import { CaretDownIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type {
  DatabaseFilter,
  DatabaseFilterGroup,
  DatabaseFilterItem,
  DatabaseViewConfig,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { AddFilterMenu } from "./AddFilterMenu";
import { AdvancedFilterEditor } from "./AdvancedFilterEditor";
import {
  canAddCondition,
  countConditions,
  removeFilter,
  updateFilter,
} from "./filterTree";
import { FilterCondition, useFilterSummary } from "./Filters";
import { FilterRowMenu } from "./FilterRowMenu";

type Props = {
  /** The filters and groups of the view. */
  filters: DatabaseFilterItem[];
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the filters. */
  readOnly: boolean;
  /** The index of the chip whose popover is open, if any. */
  openIndex?: number;
  /** Called when a chip asks to open or close its popover. */
  onOpenIndexChange: (index: number | undefined) => void;
  /** Called with the part of the view configuration that changed. */
  onChange: (config: DatabaseViewConfig) => void;
  /** Called to add a condition on a property, or on the title when unset. */
  onAdd: (property: DatabaseProperty | undefined) => void;
  /** Called to add a group of conditions. */
  onAddAdvanced: () => void;
};

/**
 * The filters of a view as chips: a chip per condition, naming the property
 * and what it compares with, and one for each group, counting its rules.
 * A chip opens a popover to edit it.
 */
export function FilterBar({
  filters,
  properties,
  readOnly,
  openIndex,
  onOpenIndexChange,
  onChange,
  onAdd,
  onAddAdvanced,
}: Props) {
  const { t } = useTranslation();
  const summarize = useFilterSummary(properties);

  if (filters.length === 0) {
    return null;
  }

  const popoverProps = (index: number) => ({
    open: openIndex === index,
    onOpenChange: (open: boolean) =>
      onOpenIndexChange(
        open ? index : openIndex === index ? undefined : openIndex
      ),
  });

  const handleDelete = (index: number) => {
    onOpenIndexChange(undefined);
    onChange({ filters: removeFilter(filters, [index]) });
  };

  const renderCondition = (filter: DatabaseFilter, index: number) => {
    const { name, summary } = summarize(filter);
    return (
      <Popover key={index} {...popoverProps(index)}>
        <PopoverTrigger>
          <Chip type="button">
            <span>{summary ? `${name}: ${summary}` : name}</span>
            <CaretDownIcon size={16} />
          </Chip>
        </PopoverTrigger>
        <PopoverContent width={380} align="start" aria-label={name}>
          <Header>
            <Title>{name}</Title>
            {!readOnly && (
              <FilterRowMenu onDelete={() => handleDelete(index)} />
            )}
          </Header>
          <Fields>
            <FilterCondition
              filter={filter}
              properties={properties}
              readOnly={readOnly}
              pickProperty={false}
              onChange={(next) =>
                onChange({ filters: updateFilter(filters, [index], next) })
              }
            />
          </Fields>
        </PopoverContent>
      </Popover>
    );
  };

  const renderGroup = (group: DatabaseFilterGroup, index: number) => (
    <Popover key={index} {...popoverProps(index)}>
      <PopoverTrigger>
        <Chip type="button">
          <span>
            {countConditions(group.filters) === 1
              ? t("1 rule")
              : t("{{count}} rules", {
                  count: countConditions(group.filters),
                })}
          </span>
          <CaretDownIcon size={16} />
        </Chip>
      </PopoverTrigger>
      <PopoverContent width={640} align="start" aria-label={t("Filter")}>
        <Header>
          <Title>{t("Advanced filter")}</Title>
          {!readOnly && <FilterRowMenu onDelete={() => handleDelete(index)} />}
        </Header>
        <AdvancedFilterEditor
          filters={filters}
          path={[index]}
          properties={properties}
          readOnly={readOnly}
          onChange={(next) => onChange({ filters: next })}
        />
      </PopoverContent>
    </Popover>
  );

  return (
    <Bar>
      {filters.map((item, index) =>
        DatabasePropertyHelper.isFilterGroup(item)
          ? renderGroup(item, index)
          : renderCondition(item, index)
      )}
      {!readOnly && (
        <AddFilterMenu
          properties={properties}
          disabled={!canAddCondition(filters)}
          onAdd={onAdd}
          onAddAdvanced={onAddAdvanced}
        >
          <AddChip type="button">{t("+ Add filter")}</AddChip>
        </AddFilterMenu>
      )}
    </Bar>
  );
}

const Bar = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
`;

const Chip = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 260px;
  border: 1px solid ${s("accent")};
  border-radius: 14px;
  padding: 2px 6px 2px 10px;
  background: transparent;
  color: ${s("accent")};
  font-size: 13px;
  cursor: var(--pointer);

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &:hover {
    background: ${s("backgroundSecondary")};
  }
`;

const AddChip = styled.button`
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 0;
  border-radius: 4px;
  padding: 3px 6px;
  background: transparent;
  color: ${s("textTertiary")};
  font-size: 13px;
  cursor: var(--pointer);

  &:hover:not(:disabled) {
    color: ${s("text")};
    background: ${s("backgroundSecondary")};
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
`;

const Title = styled.div`
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
`;

const Fields = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
`;
