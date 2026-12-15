import type { DragEndEvent } from "@dnd-kit/core";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BackIcon, CloseIcon } from "outline-icons";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  type DatabasePropertyChoice,
  type DatabasePropertyOptions,
  type DatabaseStatusGroup,
} from "@shared/types";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";
import NudeButton from "~/components/NudeButton";
import Switch from "~/components/Switch";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { ButtonSetup } from "./ButtonSetup";
import { choiceColors, createChoice, statusGroups } from "./cells/choices";
import { TextButton, showError } from "./common";
import { NumberFormatSelect } from "./NumberFormatSelect";
import { propertyTypeLabels } from "./propertyTypes";
import { RollupFields, type RollupConfig } from "./RollupFields";

type Props = {
  /** The property to edit. */
  property: DatabaseProperty;
  /** Called to go back to the menu of the property. */
  onBack: () => void;
  /** Whether the name can be edited as well, when no menu offers that. */
  showName?: boolean;
};

/**
 * The settings of a property that depend on its type, such as the choices of
 * a select. Changes are saved as they are made.
 */
export function PropertyEditor({ property, onBack, showName }: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const options = property.options;
  const relationTarget = DatabasePropertyHelper.relationTarget(property);
  const isRelation = property.type === DatabasePropertyType.Relation;

  useEffect(() => {
    if (isRelation && !database.databases.has(relationTarget)) {
      void database.fetchDatabases().catch(() => undefined);
    }
  }, [database, isRelation, relationTarget]);
  const choices = options.choices ?? [];

  const save = (next: DatabasePropertyOptions) =>
    database.updateProperty(property, { options: next }).catch(showError);

  const saveChoices = (next: DatabasePropertyChoice[]) =>
    save({ ...options, choices: next });

  const groupLabels: Record<DatabaseStatusGroup, string> = {
    todo: t("To-do"),
    in_progress: t("In progress"),
    done: t("Complete"),
  };

  const isStatus = property.type === DatabasePropertyType.Status;
  const rollupConfig: RollupConfig = {
    relationId: options.rollupRelationPropertyId,
    targetId: options.rollupTargetPropertyId,
    calculation: options.rollupCalculation,
  };

  const renderChoices = (group?: DatabaseStatusGroup) => {
    const subset = group
      ? choices.filter((choice) => (choice.group ?? "todo") === group)
      : choices;
    // Replaces the choices of the group, keeping the choices of the others.
    const merge = (next: DatabasePropertyChoice[]) =>
      group
        ? statusGroups.flatMap((other) =>
            other === group
              ? next
              : choices.filter((choice) => (choice.group ?? "todo") === other)
          )
        : next;
    return (
      <ChoiceList
        choices={subset}
        onChange={(next) => saveChoices(merge(next))}
        onAdd={() =>
          saveChoices([...choices, createChoice(choices, t("Option"), group)])
        }
      />
    );
  };

  return (
    <Panel>
      <Header>
        <NudeButton size={24} aria-label={t("Back")} onClick={onBack}>
          <BackIcon size={20} />
        </NudeButton>
        <Title>{t("Edit property")}</Title>
      </Header>

      {showName && <NameField key={property.id} property={property} />}

      <Field>
        <Label>{t("Type")}</Label>
        <Value>{propertyTypeLabels(t)[property.type]}</Value>
      </Field>

      {(property.type === DatabasePropertyType.Select ||
        property.type === DatabasePropertyType.MultiSelect) &&
        renderChoices()}

      {isStatus &&
        statusGroups.map((group) => (
          <div key={group}>
            <Label>{groupLabels[group]}</Label>
            {renderChoices(group)}
          </div>
        ))}

      {property.type === DatabasePropertyType.Number && (
        <Field>
          <Label>{t("Number format")}</Label>
          <NumberFormatSelect
            value={options.numberFormat}
            onChange={(numberFormat) => void save({ ...options, numberFormat })}
          />
        </Field>
      )}

      {property.type === DatabasePropertyType.Date && (
        <>
          <Switch
            label={t("Include time")}
            checked={options.includeTime === true}
            onChange={(checked) =>
              void save({ ...options, includeTime: checked })
            }
          />
          <Switch
            label={t("Allow range")}
            checked={options.allowRange !== false}
            onChange={(checked) =>
              void save({ ...options, allowRange: checked })
            }
          />
        </>
      )}

      {property.type === DatabasePropertyType.Relation && (
        <>
          <Field>
            <Label>{t("Related to")}</Label>
            <Value>
              {database.databases.has(relationTarget)
                ? database.databases.get(relationTarget)?.title || t("Untitled")
                : t("Unknown")}
            </Value>
          </Field>
          <Switch
            label={t("Two-way relation")}
            checked={!!options.relatedPropertyId}
            disabled
          />
        </>
      )}

      {property.type === DatabasePropertyType.Rollup && (
        <RollupFields
          databaseId={property.databaseId}
          value={rollupConfig}
          onChange={(next) =>
            void save({
              ...options,
              rollupRelationPropertyId: next.relationId,
              rollupTargetPropertyId: next.targetId,
              rollupCalculation: next.calculation,
            })
          }
        />
      )}

      {property.type === DatabasePropertyType.Button && (
        <ButtonSetup
          databaseId={property.databaseId}
          options={options}
          onChange={(next) => void save(next)}
        />
      )}

      {property.type === DatabasePropertyType.UniqueId && (
        <PrefixField
          key={options.prefix ?? ""}
          prefix={options.prefix ?? ""}
          onCommit={(prefix) =>
            void save({ ...options, prefix: prefix || undefined })
          }
        />
      )}
    </Panel>
  );
}

/** An input for the name of a property, saved as it is left. */
function NameField({ property }: { property: DatabaseProperty }) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [draft, setDraft] = useState(property.name);
  const latest = useRef({ draft, property });
  useEffect(() => {
    latest.current = { draft, property };
  });

  const commit = () => {
    const current = latest.current;
    const name = current.draft.trim();
    if (name && name !== current.property.name) {
      database.updateProperty(current.property, { name }).catch(showError);
    }
  };

  // Closing the popover removes the field without a blur event.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => commit, []);

  return (
    <Field>
      <Label>{t("Name")}</Label>
      <TextField
        value={draft}
        maxLength={DatabaseValidation.maxNameLength}
        aria-label={t("Property name")}
        onFocus={(ev) => ev.currentTarget.select()}
        onChange={(ev) => setDraft(ev.target.value)}
        onBlur={commit}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.currentTarget.blur();
          }
        }}
      />
    </Field>
  );
}

type PrefixFieldProps = {
  prefix: string;
  onCommit: (prefix: string) => void;
};

/** An input for the prefix of a unique id, saved when it loses focus. */
function PrefixField({ prefix, onCommit }: PrefixFieldProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(prefix);
  const commit = () => {
    const next = draft.trim();
    if (next !== prefix) {
      onCommit(next);
    }
  };
  return (
    <Field>
      <Label>{t("Prefix")}</Label>
      <TextField
        value={draft}
        maxLength={DatabaseValidation.maxPrefixLength}
        aria-label={t("Prefix")}
        onChange={(ev) => setDraft(ev.target.value)}
        onBlur={commit}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.currentTarget.blur();
          }
        }}
      />
    </Field>
  );
}

type ChoiceListProps = {
  choices: DatabasePropertyChoice[];
  onChange: (choices: DatabasePropertyChoice[]) => void;
  onAdd: () => void;
};

/** A list of choices that can be reordered, renamed, recolored and deleted. */
function ChoiceList({ choices, onChange, onAdd }: ChoiceListProps) {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } })
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) {
      return;
    }
    const from = choices.findIndex((choice) => choice.id === active.id);
    const to = choices.findIndex((choice) => choice.id === over.id);
    if (from >= 0 && to >= 0) {
      onChange(arrayMove(choices, from, to));
    }
  };

  return (
    <div>
      <DndContext
        sensors={sensors}
        modifiers={[restrictToVerticalAxis]}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={choices.map((choice) => choice.id)}
          strategy={verticalListSortingStrategy}
        >
          {choices.map((choice) => (
            <ChoiceRow
              key={choice.id}
              choice={choice}
              onChange={(next) =>
                onChange(choices.map((c) => (c.id === choice.id ? next : c)))
              }
              onDelete={() =>
                onChange(choices.filter((c) => c.id !== choice.id))
              }
            />
          ))}
        </SortableContext>
      </DndContext>
      {choices.length < DatabaseValidation.maxChoices && (
        <TextButton type="button" onClick={onAdd}>
          + {t("Add an option")}
        </TextButton>
      )}
    </div>
  );
}

type ChoiceRowProps = {
  choice: DatabasePropertyChoice;
  onChange: (choice: DatabasePropertyChoice) => void;
  onDelete: () => void;
};

/** A single choice, with a handle to drag it and controls to edit it. */
function ChoiceRow({ choice, onChange, onDelete }: ChoiceRowProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(choice.name);
  const [picking, setPicking] = useState(false);
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: choice.id });

  const commit = () => {
    const name = draft.trim();
    if (!name) {
      setDraft(choice.name);
    } else if (name !== choice.name) {
      onChange({ ...choice, name });
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <Row>
        <Handle
          type="button"
          aria-label={t("Drag to reorder")}
          {...attributes}
          {...listeners}
        >
          ⋮⋮
        </Handle>
        <Swatch
          type="button"
          $color={choice.color ?? choiceColors[0]}
          aria-label={t("Color")}
          onClick={() => setPicking((value) => !value)}
        />
        <TextField
          value={draft}
          aria-label={t("Name")}
          maxLength={DatabaseValidation.maxNameLength}
          onChange={(ev) => setDraft(ev.target.value)}
          onBlur={commit}
          onKeyDown={(ev) => {
            if (ev.key === "Enter") {
              ev.currentTarget.blur();
            }
          }}
        />
        <NudeButton size={20} aria-label={t("Delete")} onClick={onDelete}>
          <CloseIcon size={16} />
        </NudeButton>
      </Row>
      {picking && (
        <Palette>
          {choiceColors.map((color) => (
            <Swatch
              key={color}
              type="button"
              $color={color}
              $selected={color === choice.color}
              aria-label={color}
              onClick={() => {
                onChange({ ...choice, color });
                setPicking(false);
              }}
            />
          ))}
        </Palette>
      )}
    </div>
  );
}

const Panel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 8px 10px;
  max-height: 420px;
  overflow-y: auto;
`;

const Header = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
`;

const Title = styled.div`
  font-size: 14px;
  font-weight: 500;
  color: ${s("text")};
`;

const Field = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const Label = styled.div`
  font-size: 12px;
  font-weight: 500;
  color: ${s("textTertiary")};
`;

const Value = styled.div`
  font-size: 14px;
  color: ${s("textSecondary")};
`;

const TextField = styled.input`
  flex: 1;
  min-width: 0;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 13px;
  padding: 4px 6px;
`;

const Row = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0;
`;

const Handle = styled.button`
  border: 0;
  padding: 0 2px;
  background: none;
  color: ${s("textTertiary")};
  cursor: grab;
  touch-action: none;
  font-size: 12px;
  letter-spacing: -2px;
`;

const Swatch = styled.button<{ $color: string; $selected?: boolean }>`
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid
    ${(props) => (props.$selected ? props.theme.text : "transparent")};
  background: ${(props) => props.$color};
  cursor: var(--pointer);
`;

const Palette = styled.div`
  display: flex;
  gap: 6px;
  padding: 2px 0 4px 26px;
`;
