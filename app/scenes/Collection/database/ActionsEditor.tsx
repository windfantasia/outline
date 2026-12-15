import { ArrowIcon, PlusIcon, TrashIcon } from "outline-icons";
import { observer } from "mobx-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseFeatureValidation,
  DatabasePropertyType,
  type DatabaseAction,
  type DatabaseActionValue,
} from "@shared/types";
import Input from "~/components/Input";
import { InputSelect, type Option } from "~/components/InputSelect";
import NudeButton from "~/components/NudeButton";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import {
  dropNulls,
  isActionComplete,
  isActorValue,
  isNowValue,
  isWritableType,
  moveItem,
  newAction,
  omitKey,
  plainValue,
} from "./actionValues";
import { TextButton } from "./common";
import PropertyValue from "./PropertyValue";

/** Stands for no property in a list of properties. */
const NONE = "none";

type Props = {
  /** The database the actions run in. */
  databaseId: string;
  /** The actions, in the order they run. */
  actions: DatabaseAction[];
  /** Called with the changed actions. */
  onChange: (actions: DatabaseAction[]) => void;
};

/**
 * Edits a list of actions, as used by buttons and automations. Actions run in
 * order and are one of editing properties of the row, adding a page to a
 * database and sending a notification.
 */
export const ActionsEditor = observer(function ActionsEditor_({
  databaseId,
  actions,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const { database, users } = useStores();
  const counter = useRef(actions.length);
  const [keys, setKeys] = useState(() => actions.map((_, i) => `k${i}`));
  const rowKeys = actions.map((_, i) => keys[i] ?? `k${i}`);
  const full = actions.length >= DatabaseFeatureValidation.maxActions;

  useEffect(() => {
    void database.fetchProperties(databaseId).catch(() => undefined);
    void database.fetchDatabases().catch(() => undefined);
    void users.fetchPage({ limit: 100 }).catch(() => undefined);
  }, [database, users, databaseId]);

  const handleAdd = () => {
    counter.current += 1;
    setKeys([...rowKeys, `k${counter.current}`]);
    onChange([...actions, newAction("set_values", databaseId)]);
  };

  const handleChange = (index: number, action: DatabaseAction) => {
    onChange(actions.map((item, i) => (i === index ? action : item)));
  };

  const handleMove = (index: number, offset: number) => {
    setKeys(moveItem(rowKeys, index, index + offset));
    onChange(moveItem(actions, index, index + offset));
  };

  const handleDelete = (index: number) => {
    setKeys(rowKeys.filter((_, i) => i !== index));
    onChange(actions.filter((_, i) => i !== index));
  };

  return (
    <List>
      {actions.length === 0 && (
        <Hint>{t("No actions yet. Add an action to run.")}</Hint>
      )}
      {actions.map((action, index) => (
        <ActionCard
          key={rowKeys[index]}
          databaseId={databaseId}
          action={action}
          first={index === 0}
          last={index === actions.length - 1}
          onChange={(next) => handleChange(index, next)}
          onMove={(offset) => handleMove(index, offset)}
          onDelete={() => handleDelete(index)}
        />
      ))}
      <div>
        <TextButton type="button" disabled={full} onClick={handleAdd}>
          <PlusIcon size={18} /> {t("Add action")}
        </TextButton>
      </div>
      {full && (
        <Hint>
          {t("An action list can have up to {{ count }} actions.", {
            count: DatabaseFeatureValidation.maxActions,
          })}
        </Hint>
      )}
    </List>
  );
});

type ActionCardProps = {
  databaseId: string;
  action: DatabaseAction;
  first: boolean;
  last: boolean;
  onChange: (action: DatabaseAction) => void;
  onMove: (offset: number) => void;
  onDelete: () => void;
};

const ActionCard = observer(function ActionCard_({
  databaseId,
  action,
  first,
  last,
  onChange,
  onMove,
  onDelete,
}: ActionCardProps) {
  const { t } = useTranslation();
  const typeOptions: Option[] = [
    { type: "item", label: t("Edit property"), value: "set_values" },
    { type: "item", label: t("Add page to"), value: "create_row" },
    { type: "item", label: t("Send notification"), value: "notify" },
  ];

  const handleType = (type: string) => {
    if (type === action.type) {
      return;
    }
    if (type === "create_row" || type === "notify" || type === "set_values") {
      onChange(newAction(type, databaseId));
    }
  };

  return (
    <Card>
      <CardHeader>
        <TypeSelect>
          <InputSelect
            label={t("Action type")}
            labelHidden
            value={action.type}
            options={typeOptions}
            onChange={handleType}
          />
        </TypeSelect>
        <Controls>
          <NudeButton
            size={24}
            aria-label={t("Move action up")}
            disabled={first}
            onClick={() => onMove(-1)}
          >
            <Up size={18} />
          </NudeButton>
          <NudeButton
            size={24}
            aria-label={t("Move action down")}
            disabled={last}
            onClick={() => onMove(1)}
          >
            <Down size={18} />
          </NudeButton>
          <NudeButton
            size={24}
            aria-label={t("Delete action")}
            onClick={onDelete}
          >
            <TrashIcon size={18} />
          </NudeButton>
        </Controls>
      </CardHeader>
      {action.type === "set_values" && (
        <ValuesEditor
          databaseId={databaseId}
          values={action.values}
          allowClear
          onChange={(values) => onChange({ ...action, values })}
        />
      )}
      {action.type === "create_row" && (
        <CreateRowFields
          databaseId={databaseId}
          action={action}
          onChange={onChange}
        />
      )}
      {action.type === "notify" && (
        <NotifyFields
          databaseId={databaseId}
          action={action}
          onChange={onChange}
        />
      )}
      {!isActionComplete(action) && (
        <Hint>{t("Complete this action to save it.")}</Hint>
      )}
    </Card>
  );
});

type CreateRowFieldsProps = {
  databaseId: string;
  action: Extract<DatabaseAction, { type: "create_row" }>;
  onChange: (action: DatabaseAction) => void;
};

const CreateRowFields = observer(function CreateRowFields_({
  databaseId,
  action,
  onChange,
}: CreateRowFieldsProps) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [title, setTitle] = useState(action.title ?? "");

  useEffect(() => {
    void database.fetchProperties(action.databaseId).catch(() => undefined);
  }, [database, action.databaseId]);

  const known = [...database.databases.values()];
  const options: Option[] = known.map((item) => ({
    type: "item",
    label: item.title || t("Untitled"),
    value: item.id,
  }));
  if (!database.databases.has(action.databaseId)) {
    options.unshift({
      type: "item",
      label:
        action.databaseId === databaseId
          ? t("This database")
          : t("Unknown database"),
      value: action.databaseId,
    });
  }

  const handleDatabase = (id: string) => {
    if (id !== action.databaseId) {
      // The values belong to the properties of the database that was left.
      onChange({ type: "create_row", databaseId: id, title: action.title });
    }
  };

  const handleTitle = () => {
    const next = title.trim();
    if (next !== (action.title ?? "")) {
      onChange({ ...action, title: next || undefined });
    }
  };

  return (
    <Fields>
      <InputSelect
        label={t("Database")}
        value={action.databaseId}
        options={options}
        onChange={handleDatabase}
      />
      <Input
        label={t("Title")}
        value={title}
        onChange={(ev) => setTitle(ev.target.value)}
        onBlur={handleTitle}
      />
      <Label>{t("Values")}</Label>
      <ValuesEditor
        databaseId={action.databaseId}
        values={action.values ?? {}}
        allowClear={false}
        onChange={(values) =>
          onChange({ ...action, values: dropNulls(values) })
        }
      />
    </Fields>
  );
});

type NotifyFieldsProps = {
  databaseId: string;
  action: Extract<DatabaseAction, { type: "notify" }>;
  onChange: (action: DatabaseAction) => void;
};

const NotifyFields = observer(function NotifyFields_({
  databaseId,
  action,
  onChange,
}: NotifyFieldsProps) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [message, setMessage] = useState(action.message);
  const properties = database.propertiesFor(databaseId);
  const people = properties.filter(
    (property) => property.type === DatabasePropertyType.Person
  );
  const peopleProperty = useMemo(
    (): DatabaseProperty => ({
      id: "notify-users",
      databaseId,
      name: t("People"),
      type: DatabasePropertyType.Person,
      options: {},
      index: null,
    }),
    [databaseId, t]
  );

  const options: Option[] = [
    { type: "item", label: t("None"), value: NONE },
    ...people.map((property): Option => ({
      type: "item",
      label: property.name,
      value: property.id,
    })),
  ];
  const missing =
    !!action.personPropertyId &&
    !people.some((property) => property.id === action.personPropertyId);
  if (missing && action.personPropertyId) {
    options.push({
      type: "item",
      label: t("Deleted property"),
      value: action.personPropertyId,
    });
  }

  const handleUsers = (value: unknown) => {
    const ids = Array.isArray(value)
      ? value
          .filter((id): id is string => typeof id === "string")
          .slice(0, DatabaseFeatureValidation.maxNotifyUsers)
      : [];
    onChange({ ...action, userIds: ids.length ? ids : undefined });
  };

  const handleProperty = (id: string) => {
    onChange({ ...action, personPropertyId: id === NONE ? undefined : id });
  };

  const handleMessage = () => {
    if (message !== action.message) {
      onChange({ ...action, message });
    }
  };

  return (
    <Fields>
      <Label>{t("People to notify")}</Label>
      <PropertyValue
        property={peopleProperty}
        value={action.userIds}
        onChange={handleUsers}
      />
      <InputSelect
        label={t("Also notify the people in")}
        value={action.personPropertyId ?? NONE}
        options={options}
        onChange={handleProperty}
      />
      <Input
        type="textarea"
        label={t("Message")}
        value={message}
        maxLength={DatabaseFeatureValidation.maxMessageLength}
        rows={3}
        onChange={(ev) => setMessage(ev.target.value)}
        onBlur={handleMessage}
      />
    </Fields>
  );
});

type ValuesEditorProps = {
  /** The database the properties belong to. */
  databaseId: string;
  /** The values by property id. */
  values: Record<string, DatabaseActionValue | null>;
  /** Whether a value can be empty, which clears the value of the property. */
  allowClear: boolean;
  /** Called with the changed values. */
  onChange: (values: Record<string, DatabaseActionValue | null>) => void;
};

const ValuesEditor = observer(function ValuesEditor_({
  databaseId,
  values,
  allowClear,
  onChange,
}: ValuesEditorProps) {
  const { t } = useTranslation();
  const { database } = useStores();
  // Properties that were added but have no value yet, when none can be empty.
  const [pending, setPending] = useState<string[]>([]);
  const all = database.propertiesFor(databaseId);
  const writable = all.filter((property) => isWritableType(property.type));
  const ids = [
    ...Object.keys(values),
    ...pending.filter((id) => !(id in values)),
  ];
  const free = writable.filter((property) => !ids.includes(property.id));

  const handleAdd = (id: string) => {
    if (allowClear) {
      onChange({ ...values, [id]: null });
    } else {
      setPending([...pending, id]);
    }
  };

  const handleValue = (id: string, value: DatabaseActionValue | null) => {
    if (value === null && !allowClear) {
      setPending(pending.includes(id) ? pending : [...pending, id]);
      onChange(omitKey(values, id));
      return;
    }
    setPending(pending.filter((other) => other !== id));
    onChange({ ...values, [id]: value });
  };

  const handleRemove = (id: string) => {
    setPending(pending.filter((other) => other !== id));
    onChange(omitKey(values, id));
  };

  const addOptions: Option[] = free.map((property) => ({
    type: "item",
    label: property.name,
    value: property.id,
  }));

  return (
    <Fields>
      {allowClear && ids.length > 0 && (
        <Hint>{t("A property left empty is cleared.")}</Hint>
      )}
      {ids.map((id) => {
        const property = all.find((item) => item.id === id);
        return (
          <ValueRow key={id}>
            <ValueName>{property?.name ?? t("Deleted property")}</ValueName>
            <ValueInput>
              {property && (
                <ActionValueInput
                  property={property}
                  value={values[id] ?? null}
                  onChange={(value) => handleValue(id, value)}
                />
              )}
            </ValueInput>
            <NudeButton
              size={24}
              aria-label={t("Remove value")}
              onClick={() => handleRemove(id)}
            >
              <TrashIcon size={18} />
            </NudeButton>
          </ValueRow>
        );
      })}
      {addOptions.length > 0 && (
        <InputSelect
          key={ids.length}
          label={t("Property")}
          value={null}
          options={addOptions}
          onChange={handleAdd}
        />
      )}
    </Fields>
  );
});

type ActionValueInputProps = {
  property: DatabaseProperty;
  value: DatabaseActionValue | null;
  onChange: (value: DatabaseActionValue | null) => void;
};

/** Edits one value of an action, which can be the moment or the user. */
const ActionValueInput = observer(function ActionValueInput_({
  property,
  value,
  onChange,
}: ActionValueInputProps) {
  const { t } = useTranslation();
  const isDate = property.type === DatabasePropertyType.Date;
  const isPerson = property.type === DatabasePropertyType.Person;

  if (isDate && isNowValue(value)) {
    return (
      <Marker>
        <span>{t("Now")}</span>
        <TextButton type="button" onClick={() => onChange(null)}>
          {t("Choose a date")}
        </TextButton>
      </Marker>
    );
  }

  if (isPerson && isActorValue(value)) {
    return (
      <Marker>
        <span>{t("Person who triggered")}</span>
        <TextButton type="button" onClick={() => onChange(null)}>
          {t("Choose people")}
        </TextButton>
      </Marker>
    );
  }

  return (
    <Marker>
      <ValueBox>
        <PropertyValue
          property={property}
          value={plainValue(value)}
          onChange={onChange}
        />
      </ValueBox>
      {isDate && (
        <TextButton type="button" onClick={() => onChange({ $now: true })}>
          {t("Now")}
        </TextButton>
      )}
      {isPerson && (
        <TextButton type="button" onClick={() => onChange({ $actor: true })}>
          {t("Person who triggered")}
        </TextButton>
      )}
    </Marker>
  );
});

const List = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
`;

const Hint = styled.div`
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const Label = styled.div`
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
`;

const Card = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
  min-width: 0;
`;

const CardHeader = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
`;

const TypeSelect = styled.div`
  flex: 1;
  min-width: 0;
`;

const Controls = styled.div`
  display: flex;
  align-items: center;
`;

const Fields = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
`;

const ValueRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
`;

const ValueName = styled.div`
  flex: 0 0 120px;
  min-width: 0;
  font-size: 13px;
  color: ${s("textSecondary")};
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const ValueInput = styled.div`
  flex: 1 1 160px;
  min-width: 0;
`;

/** The cell of a value fills the box, so that an empty value can be clicked. */
const ValueBox = styled.div`
  flex: 1 1 120px;
  min-width: 0;
  min-height: 32px;
  padding: 2px 4px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
`;

const Marker = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  color: ${s("text")};
`;

const Up = styled(ArrowIcon)`
  transform: rotate(-90deg);
`;

const Down = styled(ArrowIcon)`
  transform: rotate(90deg);
`;
