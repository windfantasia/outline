import { observer } from "mobx-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType } from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import {
  evaluateFormula,
  findFormulaProperty,
  formatFormulaValue,
  formulaResultType,
  parseFormula,
  toFormulaInput,
  toFormulaListInput,
  toDisplayFormula,
  toStoredFormula,
  type FormulaInput,
  type FormulaProperty,
} from "@shared/utils/formula";
import type { DatabaseCsvLookups } from "@shared/utils/DatabaseCsvHelper";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import useCurrentUser from "~/hooks/useCurrentUser";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { showError } from "./common";
import { formulaFunctionGroups, type FormulaFunctionDoc } from "./formulaDocs";
import {
  functionSnippet,
  insertAtCaret,
  propertySnippet,
} from "./formulaEditing";
import { NumberFormatSelect } from "./NumberFormatSelect";

type Props = {
  /** The formula property to edit. */
  property: DatabaseProperty;
};

/**
 * The dialog that edits the formula of a formula property. Properties and
 * functions are picked from lists, and a preview shows the result for a row
 * and what is wrong with the formula, if anything. Properties are written by
 * name here and stored by id.
 */
export const FormulaEditor = observer(function FormulaEditor_({
  property,
}: Props) {
  const { t } = useTranslation();
  const { database, users, dialogs } = useStores();
  const user = useCurrentUser({ rejectOnEmpty: false });
  const { databaseId } = property;
  const properties: FormulaProperty[] = database.propertiesFor(databaseId);
  const others = properties.filter((item) => item.id !== property.id);
  const groups = formulaFunctionGroups(t);

  const [text, setText] = useState(() => {
    const stored = property.options.formula ?? "";
    const display = toDisplayFormula(stored, properties);
    return "formula" in display ? display.formula : stored;
  });
  const [numberFormat, setNumberFormat] = useState(
    property.options.numberFormat
  );
  const [hint, setHint] = useState<FormulaFunctionDoc | undefined>();
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  // The caret moves once the inserted text is in the input.
  useLayoutEffect(() => {
    if (pendingCaret.current !== null && input.current) {
      input.current.focus();
      input.current.setSelectionRange(
        pendingCaret.current,
        pendingCaret.current
      );
      pendingCaret.current = null;
    }
  }, [text]);

  const insert = (snippet: string, caretOffset?: number) => {
    const start = input.current?.selectionStart ?? text.length;
    const end = input.current?.selectionEnd ?? start;
    const next = insertAtCaret(text, start, end, snippet, caretOffset);
    pendingCaret.current = next.caret;
    setText(next.text);
  };

  const isEmpty = text.trim() === "";
  const parsed = isEmpty ? undefined : parseFormula(text);
  const ast = parsed && "ast" in parsed ? parsed.ast : undefined;
  const stored = ast ? toStoredFormula(text, properties) : undefined;
  const error =
    (parsed && "error" in parsed ? parsed.error : undefined) ??
    (stored && "error" in stored ? stored.error : undefined);
  const resultType = ast ? formulaResultType(ast, properties) : "unknown";

  // The preview reads the first row that has any value, or else the first.
  const rows = database.rowDocumentsOf(databaseId);
  const row =
    rows.find((document) =>
      others.some(
        (item) =>
          database.getValue(document.id, item.id) !== undefined ||
          !!database.getRollup(document.id, item.id) ||
          !!database.getFormula(document.id, item.id)
      )
    ) ?? rows[0];

  const readInput = (key: string): FormulaInput => {
    if (!row) {
      return { kind: "empty" };
    }
    const item = findFormulaProperty(key, properties);
    if (!item) {
      return key.trim().toLowerCase() === "title"
        ? toFormulaInput("title", row.title)
        : { kind: "empty" };
    }
    const lookups: DatabaseCsvLookups = {};
    let value: unknown;
    switch (item.type) {
      case DatabasePropertyType.Rollup:
        value = database.getRollup(row.id, item.id);
        break;
      case DatabasePropertyType.Formula:
        value = database.getFormula(row.id, item.id);
        break;
      case DatabasePropertyType.CreatedTime:
        value = row.createdAt;
        break;
      case DatabasePropertyType.UpdatedTime:
        value = row.updatedAt;
        break;
      case DatabasePropertyType.CreatedBy:
        value = row.createdBy?.id;
        break;
      case DatabasePropertyType.UpdatedBy:
        value = row.updatedBy?.id;
        break;
      default:
        value = database.getValue(row.id, item.id);
    }
    if (
      item.type === DatabasePropertyType.Person ||
      item.type === DatabasePropertyType.CreatedBy ||
      item.type === DatabasePropertyType.UpdatedBy
    ) {
      lookups.users = Object.fromEntries(
        users.orderedData.map((other) => [
          other.id,
          { name: other.name, email: other.email },
        ])
      );
    }
    if (item.type === DatabasePropertyType.Relation) {
      lookups.documents = {};
      for (const id of Array.isArray(value) ? value : []) {
        const related = database.relatedDocument(String(id));
        if (related) {
          lookups.documents[related.id] = related.title;
        }
      }
    }
    return toFormulaListInput(item, value, lookups);
  };

  const result =
    ast && row
      ? evaluateFormula(ast, {
          getValue: readInput,
          now: new Date(),
          timeZone: user?.timezone,
        })
      : null;

  const handleDone = async () => {
    if (stored && "error" in stored) {
      return;
    }
    setSaving(true);
    try {
      await database.updateProperty(property, {
        options: {
          ...property.options,
          formula: stored?.formula,
          numberFormat,
        },
      });
      dialogs.closeAllModals();
    } catch (err) {
      showError(err);
      setSaving(false);
    }
  };

  const previewText = result
    ? result.kind === "error"
      ? result.message
      : formatFormulaValue(result, { options: { numberFormat } })
    : "";

  return (
    <Flex column gap={12}>
      <Input
        ref={input}
        value={text}
        rows={4}
        spellCheck={false}
        maxLength={DatabaseValidation.maxFormulaLength}
        aria-label={t("Formula")}
        placeholder={'prop("Price") * 2'}
        onChange={(ev) => setText(ev.target.value)}
      />
      <Columns>
        <Lists>
          <ListTitle>{t("Properties")}</ListTitle>
          <List>
            <Item
              type="button"
              onClick={() => insert(propertySnippet("title"))}
            >
              {t("Title")}
            </Item>
            {others.map((item) => (
              <Item
                key={item.id}
                type="button"
                onClick={() =>
                  insert(
                    propertySnippet(
                      item.name.trim().toLowerCase() === "title"
                        ? item.id
                        : item.name
                    )
                  )
                }
              >
                {item.name}
              </Item>
            ))}
          </List>
          <ListTitle>{t("Functions")}</ListTitle>
          <List>
            {groups.map((group) => (
              <div key={group.id}>
                <GroupTitle>{group.label}</GroupTitle>
                {group.functions.map((fn) => (
                  <Item
                    key={fn.name}
                    type="button"
                    onClick={() => {
                      const snippet = functionSnippet(fn.name);
                      insert(snippet.insert, snippet.caretOffset);
                    }}
                    onMouseEnter={() => setHint(fn)}
                    onFocus={() => setHint(fn)}
                    onMouseLeave={() => setHint(undefined)}
                    onBlur={() => setHint(undefined)}
                  >
                    {fn.name}
                  </Item>
                ))}
              </div>
            ))}
          </List>
        </Lists>
        <Preview>
          <ListTitle>{t("Preview")}</ListTitle>
          {error ? (
            <Problem role="alert">
              {error.message} (
              {t("Position {{ position }}", { position: error.position + 1 })})
            </Problem>
          ) : result?.kind === "error" ? (
            <Problem role="alert">{previewText}</Problem>
          ) : (
            <Result>
              {previewText ||
                (isEmpty || !row ? "" : <Muted>{t("No result")}</Muted>)}
            </Result>
          )}
          {resultType === "number" && (
            <Flex column gap={4}>
              <ListTitle>{t("Number format")}</ListTitle>
              <NumberFormatSelect
                value={numberFormat}
                onChange={setNumberFormat}
              />
            </Flex>
          )}
          <Docs>
            {hint && (
              <>
                <strong>{hint.name}</strong>
                <div>{hint.description}</div>
                <Example>{hint.example}</Example>
              </>
            )}
          </Docs>
        </Preview>
      </Columns>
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
          disabled={saving || !!error}
          onClick={() => void handleDone()}
        >
          {t("Done")}
        </Button>
      </Flex>
    </Flex>
  );
});

const Input = styled.textarea`
  width: 100%;
  resize: vertical;
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-family: ${s("fontFamilyMono")};
  font-size: 13px;
  padding: 8px;

  &:focus {
    outline: 0;
    border-color: ${s("accent")};
  }
`;

const Columns = styled.div`
  display: flex;
  gap: 16px;
  min-height: 0;
`;

const Lists = styled.div`
  flex: 1;
  min-width: 0;
  max-height: 280px;
  overflow-y: auto;
`;

const Preview = styled.div`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const ListTitle = styled.div`
  font-size: 12px;
  font-weight: 500;
  color: ${s("textTertiary")};
  margin: 4px 0;
`;

const GroupTitle = styled.div`
  font-size: 11px;
  color: ${s("textTertiary")};
  margin: 6px 0 2px 6px;
`;

const List = styled.div`
  display: flex;
  flex-direction: column;
`;

const Item = styled.button`
  display: block;
  width: 100%;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: ${s("text")};
  font-size: 13px;
  text-align: left;
  padding: 3px 6px;
  cursor: var(--pointer);

  &:hover,
  &:focus-visible {
    background: ${s("backgroundSecondary")};
  }
`;

const Result = styled.div`
  min-height: 28px;
  padding: 4px 8px;
  border-radius: 4px;
  background: ${s("backgroundSecondary")};
  color: ${s("text")};
  font-size: 14px;
  overflow-wrap: anywhere;
`;

const Problem = styled(Result)`
  color: ${s("danger")};
`;

const Muted = styled.span`
  color: ${s("textTertiary")};
`;

const Docs = styled.div`
  min-height: 72px;
  font-size: 13px;
  color: ${s("textSecondary")};
`;

const Example = styled.code`
  display: block;
  margin-top: 4px;
  font-family: ${s("fontFamilyMono")};
  font-size: 12px;
  overflow-wrap: anywhere;
`;
