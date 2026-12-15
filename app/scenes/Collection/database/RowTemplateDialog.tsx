import { observer } from "mobx-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  type DatabasePropertyValue,
  type DatabaseRowTemplate,
} from "@shared/types";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";
import { DocumentValidation } from "@shared/validations";
import type { JSONValue } from "@shared/types/prosemirror";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import { InputSelect, type Option } from "~/components/InputSelect";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { showError } from "./common";
import PropertyValue from "./PropertyValue";

type Props = {
  /** The database the template is for. */
  databaseId: string;
  /** The template to edit, a new one is created when left out. */
  template?: DatabaseRowTemplate;
};

/** The select value standing for no content template. */
const none = "none";

/** Tells whether a template can hold a value of a property. */
const isTemplatable = (property: DatabaseProperty) =>
  !DatabasePropertyHelper.isComputed(property.type) &&
  property.type !== DatabasePropertyType.Relation &&
  property.type !== DatabasePropertyType.File;

/**
 * Edits a row template: its name, the title and property values new rows
 * start with, and the Outline template used as their body. The values are held
 * in the dialog and only stored with the template, never on a row.
 */
export const RowTemplateDialog = observer(function RowTemplateDialog_({
  databaseId,
  template,
}: Props) {
  const { t } = useTranslation();
  const { database, documents, templates, dialogs } = useStores();
  const collectionId = documents.get(databaseId)?.collectionId;
  const properties = database.propertiesFor(databaseId).filter(isTemplatable);
  const [name, setName] = useState(template?.name ?? "");
  const [title, setTitle] = useState(template?.title ?? "");
  const [values, setValues] = useState<Record<string, JSONValue>>(() => {
    const initial: Record<string, JSONValue> = {};
    for (const property of properties) {
      const value = template?.values[property.id];
      if (value !== undefined && value !== null) {
        initial[property.id] = value as JSONValue;
      }
    }
    return initial;
  });
  const [templateId, setTemplateId] = useState(template?.templateId ?? none);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void templates.fetchAll.ifNeeded().catch(() => undefined);
  }, [templates]);

  const contentOptions: Option[] = [
    { type: "item", label: t("None"), value: none },
    ...templates.published
      .filter(
        (item) => !item.collectionId || item.collectionId === collectionId
      )
      .map((item): Option => ({
        type: "item",
        label: item.displayTitle,
        value: item.id,
      })),
  ];

  const changeValue = (
    propertyId: string,
    value: DatabasePropertyValue | null
  ) =>
    setValues((previous) => {
      const next = { ...previous };
      if (value === null) {
        delete next[propertyId];
      } else {
        next[propertyId] = value as JSONValue;
      }
      return next;
    });

  const handleSave = async () => {
    setSaving(true);
    try {
      const attrs = {
        title: title.trim() || null,
        values,
        templateId: templateId === none ? null : templateId,
      };
      if (template) {
        await database.updateRowTemplate(template, {
          ...attrs,
          name: name.trim(),
        });
      } else {
        await database.createRowTemplate(databaseId, {
          ...attrs,
          name: name.trim(),
        });
      }
      dialogs.closeAllModals();
    } catch (err) {
      showError(err);
      setSaving(false);
    }
  };

  return (
    <Flex column gap={16}>
      <Input
        label={t("Template name")}
        value={name}
        maxLength={DatabaseValidation.maxNameLength}
        autoFocus
        onChange={(ev) => setName(ev.target.value)}
      />
      <Input
        label={t("Title")}
        value={title}
        maxLength={DocumentValidation.maxTitleLength}
        onChange={(ev) => setTitle(ev.target.value)}
      />
      {properties.length > 0 && (
        <Values>
          {properties.map((property) => (
            <Line key={property.id}>
              <PropertyName title={property.name}>{property.name}</PropertyName>
              <div>
                <PropertyValue
                  property={property}
                  value={values[property.id] as DatabasePropertyValue}
                  onChange={(value) => changeValue(property.id, value)}
                />
              </div>
            </Line>
          ))}
        </Values>
      )}
      <InputSelect
        label={t("Content template")}
        value={templateId}
        options={contentOptions}
        onChange={setTemplateId}
      />
      <Flex justify="flex-end" gap={8}>
        <Button
          type="button"
          neutral
          disabled={saving}
          onClick={() => dialogs.closeAllModals()}
        >
          {t("Cancel")}
        </Button>
        <Button
          type="button"
          disabled={saving || name.trim() === ""}
          onClick={() => void handleSave()}
        >
          {t("Save")}
        </Button>
      </Flex>
    </Flex>
  );
});

const Values = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 280px;
  overflow-y: auto;
`;

const Line = styled.div`
  display: grid;
  grid-template-columns: 1fr 2fr;
  align-items: center;
  gap: 12px;
  min-height: 32px;
`;

const PropertyName = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  color: ${s("textSecondary")};
`;
