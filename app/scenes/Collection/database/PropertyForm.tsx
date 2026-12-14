import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { v4 as uuidv4 } from "uuid";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  type DatabasePropertyOptions,
} from "@shared/types";
import Button from "~/components/Button";

type Props = {
  /** Called with the definition of the new property. */
  onSubmit: (attrs: {
    name: string;
    type: DatabasePropertyType;
    options?: DatabasePropertyOptions;
  }) => void | Promise<void>;
  /** Called when the form is dismissed, the cancel button is hidden if unset. */
  onCancel?: () => void;
};

const choiceColors = [
  "#4e5ba6",
  "#2f9e6f",
  "#d98a1f",
  "#c84b4b",
  "#8b5cc9",
  "#2b8fb3",
  "#7a8699",
];

/**
 * A form to define a new database property: its name, type and, for select
 * types, the choices it offers.
 */
function PropertyForm({ onSubmit, onCancel }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [type, setType] = useState(DatabasePropertyType.Text);
  const [choices, setChoices] = useState("");
  const [saving, setSaving] = useState(false);

  const hasChoices =
    type === DatabasePropertyType.Select ||
    type === DatabasePropertyType.MultiSelect;

  const typeLabels: Record<DatabasePropertyType, string> = {
    [DatabasePropertyType.Text]: t("Text"),
    [DatabasePropertyType.Number]: t("Number"),
    [DatabasePropertyType.Select]: t("Select"),
    [DatabasePropertyType.MultiSelect]: t("Multi-select"),
    [DatabasePropertyType.Date]: t("Date"),
    [DatabasePropertyType.Person]: t("Person"),
    [DatabasePropertyType.Checkbox]: t("Checkbox"),
    [DatabasePropertyType.Url]: t("URL"),
    [DatabasePropertyType.Relation]: t("Relation"),
  };

  const handleSubmit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!name.trim() || saving) {
      return;
    }
    const names = Array.from(
      new Set(
        choices
          .split(",")
          .map((choice) => choice.trim())
          .filter(Boolean)
      )
    );
    setSaving(true);
    try {
      await onSubmit({
        name: name.trim(),
        type,
        options: hasChoices
          ? {
              choices: names.map((choice, index) => ({
                id: uuidv4(),
                name: choice,
                color: choiceColors[index % choiceColors.length],
              })),
            }
          : undefined,
      });
      setName("");
      setChoices("");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Form onSubmit={handleSubmit}>
      <Field
        value={name}
        placeholder={t("Property name")}
        aria-label={t("Property name")}
        maxLength={100}
        autoFocus
        onChange={(ev) => setName(ev.target.value)}
      />
      <TypeSelect
        value={type}
        aria-label={t("Type")}
        onChange={(ev) => setType(ev.target.value as DatabasePropertyType)}
      >
        {Object.values(DatabasePropertyType).map((value) => (
          <option key={value} value={value}>
            {typeLabels[value]}
          </option>
        ))}
      </TypeSelect>
      {hasChoices && (
        <Field
          value={choices}
          placeholder={t("Choices, separated by commas")}
          aria-label={t("Choices, separated by commas")}
          style={{ minWidth: 240 }}
          onChange={(ev) => setChoices(ev.target.value)}
        />
      )}
      <Button type="submit" disabled={!name.trim() || saving}>
        {t("Add")}
      </Button>
      {onCancel && (
        <Button type="button" neutral onClick={onCancel}>
          {t("Cancel")}
        </Button>
      )}
    </Form>
  );
}

const Form = styled.form`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
`;

const Field = styled.input`
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 14px;
  padding: 6px 8px;
  min-width: 180px;
`;

const TypeSelect = styled.select`
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 14px;
  padding: 6px 8px;
`;

export default PropertyForm;
