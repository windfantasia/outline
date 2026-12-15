import { PlusIcon } from "outline-icons";
import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseFeatureValidation,
  DatabasePropertyType,
  type DatabaseAction,
  type DatabaseAutomation,
  type DatabaseAutomationTrigger,
  type DatabaseFilter,
} from "@shared/types";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import { InputSelect, type Option } from "~/components/InputSelect";
import Switch from "~/components/Switch";
import useStores from "~/hooks/useStores";
import { describeTrigger, isActionComplete } from "./actionValues";
import { ActionsEditor } from "./ActionsEditor";
import { Message, TextButton, showError } from "./common";
import { isCompleteFilter, newFilter } from "./filterTree";
import { FilterCondition } from "./Filters";

/** Stands for no property in a list of properties. */
const NONE = "none";

/** The types of property whose changes cannot start an automation. */
const unwatchable = new Set<DatabasePropertyType>([
  DatabasePropertyType.Button,
  DatabasePropertyType.Rollup,
  DatabasePropertyType.Formula,
]);

type Props = {
  /** The database whose automations are listed. */
  databaseId: string;
  /** Called to close the panel. */
  onClose: () => void;
};

/** An automation being edited, which is not saved yet. */
type Draft = {
  /** The automation being changed, undefined for a new one. */
  automation?: DatabaseAutomation;
  name: string;
  trigger: DatabaseAutomationTrigger;
  actions: DatabaseAction[];
};

/**
 * Lists the automations of a database and edits them. An automation runs
 * actions when a row is created or the value of a property changes.
 */
export const AutomationsPanel = observer(function AutomationsPanel_({
  databaseId,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | undefined>();
  const automations = database.automationsFor(databaseId);
  const properties = database.propertiesFor(databaseId);

  useEffect(() => {
    void database.fetchProperties(databaseId).catch(() => undefined);
    database
      .fetchAutomations(databaseId)
      .catch(showError)
      .finally(() => setLoading(false));
  }, [database, databaseId]);

  if (draft) {
    return (
      <AutomationEditor
        databaseId={databaseId}
        draft={draft}
        onChange={setDraft}
        onDone={() => setDraft(undefined)}
      />
    );
  }

  const full = automations.length >= DatabaseFeatureValidation.maxAutomations;

  const handleAdd = () =>
    setDraft({
      name: "",
      trigger: { type: "row_created" },
      actions: [],
    });

  const handleToggle = (automation: DatabaseAutomation, enabled: boolean) => {
    database.updateAutomation(automation, { enabled }).catch(showError);
  };

  const summaryOf = (automation: DatabaseAutomation) => {
    const summary = describeTrigger(automation.trigger, properties);
    if (summary.type === "row_created") {
      return t("When a page is added");
    }
    return t("When {{ name }} changes", {
      name: summary.name ?? t("Deleted property"),
    });
  };

  return (
    <Flex column gap={12}>
      <Hint>
        {t(
          "Automations run with the permissions of the person who last edited them."
        )}
      </Hint>
      {!loading && automations.length === 0 && (
        <Message>
          {t("No automations yet. Add one to run actions automatically.")}
        </Message>
      )}
      <List aria-label={t("Automations")}>
        {automations.map((automation) => (
          <Item key={automation.id}>
            <Open type="button" onClick={() => setDraft(toDraft(automation))}>
              <Name>{automation.name}</Name>
              <Summary>
                {summaryOf(automation)}
                {" · "}
                {t("{{ count }} action", { count: automation.actions.length })}
              </Summary>
            </Open>
            <Switch
              aria-label={t("Enabled")}
              checked={automation.enabled}
              onChange={(checked) => handleToggle(automation, checked)}
            />
          </Item>
        ))}
      </List>
      <div>
        <TextButton type="button" disabled={full} onClick={handleAdd}>
          <PlusIcon size={18} /> {t("Add automation")}
        </TextButton>
      </div>
      {full && (
        <Hint>
          {t("A database can have up to {{ count }} automations.", {
            count: DatabaseFeatureValidation.maxAutomations,
          })}
        </Hint>
      )}
      <Flex justify="flex-end">
        <Button type="button" neutral onClick={onClose}>
          {t("Close")}
        </Button>
      </Flex>
    </Flex>
  );
});

/** @returns the draft that edits an automation. */
function toDraft(automation: DatabaseAutomation): Draft {
  return {
    automation,
    name: automation.name,
    trigger: automation.trigger,
    actions: automation.actions,
  };
}

type EditorProps = {
  databaseId: string;
  draft: Draft;
  onChange: (draft: Draft) => void;
  onDone: () => void;
};

const AutomationEditor = observer(function AutomationEditor_({
  databaseId,
  draft,
  onChange,
  onDone,
}: EditorProps) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const properties = database.propertiesFor(databaseId);
  const { trigger, actions, automation } = draft;
  const watched = trigger.type === "values_changed" ? trigger : undefined;

  const triggerOptions: Option[] = [
    { type: "item", label: t("When a page is added"), value: "row_created" },
    {
      type: "item",
      label: t("When a property changes"),
      value: "values_changed",
    },
  ];
  const propertyOptions: Option[] = [
    { type: "item", label: t("Choose a property"), value: NONE },
    ...properties
      .filter((property) => !unwatchable.has(property.type))
      .map((property): Option => ({
        type: "item",
        label: property.name,
        value: property.id,
      })),
  ];
  if (
    watched?.propertyId &&
    !properties.some((property) => property.id === watched.propertyId)
  ) {
    propertyOptions.push({
      type: "item",
      label: t("Deleted property"),
      value: watched.propertyId,
    });
  }

  const missing = (() => {
    if (draft.name.trim() === "") {
      return t("Enter a name.");
    }
    if (watched && !watched.propertyId) {
      return t("Choose the property to watch.");
    }
    if (watched?.filter && !isCompleteFilter(watched.filter)) {
      return t("Complete the condition or remove it.");
    }
    if (actions.length === 0) {
      return t("Add at least one action.");
    }
    if (!actions.every(isActionComplete)) {
      return t("Complete every action.");
    }
    return undefined;
  })();

  const handleTrigger = (type: string) => {
    if (type === "row_created") {
      onChange({ ...draft, trigger: { type: "row_created" } });
    } else if (type === "values_changed" && !watched) {
      onChange({ ...draft, trigger: { type, propertyId: "" } });
    }
  };

  const handleProperty = (id: string) =>
    onChange({
      ...draft,
      trigger: {
        type: "values_changed",
        propertyId: id === NONE ? "" : id,
        filter: watched?.filter,
      },
    });

  const handleFilter = (filter: DatabaseFilter | undefined) => {
    if (watched) {
      onChange({
        ...draft,
        trigger: { ...watched, filter },
      });
    }
  };

  const handleSave = async () => {
    if (missing) {
      return;
    }
    setSaving(true);
    try {
      const attrs = {
        name: draft.name.trim(),
        trigger: draft.trigger,
        actions: draft.actions,
      };
      if (automation) {
        await database.updateAutomation(automation, attrs);
      } else {
        await database.createAutomation(databaseId, attrs);
      }
      onDone();
    } catch (err) {
      showError(err);
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!automation) {
      return;
    }
    setSaving(true);
    try {
      await database.deleteAutomation(automation);
      onDone();
    } catch (err) {
      showError(err);
      setSaving(false);
    }
  };

  return (
    <Flex column gap={12}>
      <Hint>
        {t(
          "Automations run with the permissions of the person who last edited them."
        )}
      </Hint>
      <Input
        label={t("Name")}
        value={draft.name}
        maxLength={DatabaseFeatureValidation.maxAutomationNameLength}
        onChange={(ev) => onChange({ ...draft, name: ev.target.value })}
      />
      <InputSelect
        label={t("Trigger")}
        value={trigger.type}
        options={triggerOptions}
        onChange={handleTrigger}
      />
      {watched && (
        <>
          <InputSelect
            label={t("Property")}
            value={watched.propertyId || NONE}
            options={propertyOptions}
            onChange={handleProperty}
          />
          {watched.filter ? (
            <Condition>
              <FilterCondition
                filter={watched.filter}
                properties={properties}
                readOnly={false}
                onChange={handleFilter}
              />
              <TextButton type="button" onClick={() => handleFilter(undefined)}>
                {t("Remove condition")}
              </TextButton>
            </Condition>
          ) : (
            <div>
              <TextButton
                type="button"
                onClick={() => handleFilter(newFilter())}
              >
                <PlusIcon size={18} /> {t("Add condition")}
              </TextButton>
            </div>
          )}
        </>
      )}
      <Heading>{t("Actions")}</Heading>
      <ActionsEditor
        databaseId={databaseId}
        actions={actions}
        onChange={(next) => onChange({ ...draft, actions: next })}
      />
      {missing && <Hint>{missing}</Hint>}
      {confirming && automation && (
        <Hint role="alert">
          {t("Delete this automation? This cannot be undone.")}
        </Hint>
      )}
      <Flex justify="space-between" gap={8}>
        <div>
          {automation && !confirming && (
            <Button
              type="button"
              neutral
              disabled={saving}
              onClick={() => setConfirming(true)}
            >
              {t("Delete")}
            </Button>
          )}
          {automation && confirming && (
            <Flex gap={8}>
              <Button
                type="button"
                neutral
                disabled={saving}
                onClick={() => setConfirming(false)}
              >
                {t("Keep")}
              </Button>
              <Button
                type="button"
                danger
                disabled={saving}
                onClick={() => void handleDelete()}
              >
                {t("Delete")}
              </Button>
            </Flex>
          )}
        </div>
        <Flex gap={8}>
          <Button type="button" neutral disabled={saving} onClick={onDone}>
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            disabled={saving || !!missing}
            onClick={() => void handleSave()}
          >
            {t("Save")}
          </Button>
        </Flex>
      </Flex>
    </Flex>
  );
});

const Hint = styled.div`
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const Heading = styled.div`
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
`;

const List = styled.ul`
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
`;

const Item = styled.li`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
`;

const Open = styled.button`
  flex: 1;
  min-width: 0;
  border: 0;
  padding: 0;
  background: none;
  color: ${s("text")};
  text-align: left;
  cursor: var(--pointer);

  &:focus-visible {
    outline: 2px solid ${s("accent")};
  }
`;

const Name = styled.div`
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const Summary = styled.div`
  font-size: 12px;
  color: ${s("textTertiary")};
`;

const Condition = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 8px;
  border: 1px solid ${s("divider")};
  border-radius: 6px;
`;
