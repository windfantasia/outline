import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { v4 as uuidv4 } from "uuid";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  type DatabasePropertyChoice,
} from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import type { DatabaseCsvLookups } from "@shared/utils/DatabaseCsvHelper";
import { errToString } from "@shared/utils/error";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import { InputSelect, type Option } from "~/components/InputSelect";
import useStores from "~/hooks/useStores";
import { client } from "~/utils/ApiClient";
import { createChoice } from "./cells/choices";
import {
  buildRows,
  dataRows,
  guessMapping,
  importableProperties,
  type CsvTarget,
} from "./csvImport";
import { uniqueName } from "./propertyTypes";

type Props = {
  /** The database the rows are added to. */
  databaseId: string;
  /** The parsed file, the header row first. */
  table: string[][];
  /** Called when rows have been added, to load the view again. */
  onImported: () => void;
};

const titleValue = "title";
const newValue = "new";
const skipValue = "skip";
const propertyPrefix = "property:";

/** The select value of a target. */
const valueOf = (target: CsvTarget) =>
  target.kind === "property"
    ? `${propertyPrefix}${target.propertyId}`
    : target.kind === "title"
      ? titleValue
      : target.kind === "new"
        ? newValue
        : skipValue;

/** The target a select value stands for. */
const targetOf = (value: string): CsvTarget =>
  value.startsWith(propertyPrefix)
    ? { kind: "property", propertyId: value.slice(propertyPrefix.length) }
    : value === titleValue
      ? { kind: "title" }
      : value === newValue
        ? { kind: "new" }
        : { kind: "skip" };

/**
 * Asks where each column of a CSV file goes, shows the first rows, and adds
 * the rows to the database when confirmed. New text properties and new choices
 * are created first, then the rows are sent in batches.
 */
export const CsvImportDialog = observer(function CsvImportDialog_({
  databaseId,
  table,
  onImported,
}: Props) {
  const { t } = useTranslation();
  const { database, users, dialogs } = useStores();
  const headers = table[0] ?? [];
  const rows = dataRows(table);
  const [mapping, setMapping] = useState<CsvTarget[]>(() =>
    guessMapping(headers, database.propertiesFor(databaseId))
  );
  // The ids stay the same when the import is sent or started again, so that
  // the rows that were already added are not added twice.
  const [rowIds] = useState(() => rows.map(() => uuidv4()));
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState<string>();
  const importing = progress !== undefined;
  const tooMany = rows.length > DatabaseValidation.maxImportRows;

  const candidates = importableProperties(database.propertiesFor(databaseId));
  const options: Option[] = [
    { type: "item", label: t("Name"), value: titleValue },
    ...candidates.map((property): Option => ({
      type: "item",
      label: property.name,
      value: `${propertyPrefix}${property.id}`,
    })),
    { type: "item", label: t("New text property"), value: newValue },
    { type: "item", label: t("Do not import"), value: skipValue },
  ];

  const choose = (index: number, value: string) => {
    const target = targetOf(value);
    setMapping((current) =>
      current.map((existing, i) =>
        i === index
          ? target
          : target.kind === "title" && existing.kind === "title"
            ? { kind: "skip" }
            : existing
      )
    );
  };

  const lookups = (): DatabaseCsvLookups => ({
    users: Object.fromEntries(
      users.orderedData.map((user) => [
        user.id,
        { name: user.name, email: user.email },
      ])
    ),
  });

  const run = async () => {
    setError(undefined);
    setProgress({ done: 0, total: rows.length });
    let added = 0;
    try {
      // New text properties come first, the mapping then refers to them.
      let resolved = mapping;
      for (const [index, target] of mapping.entries()) {
        if (target.kind !== "new") {
          continue;
        }
        const taken = database
          .propertiesFor(databaseId)
          .map((property) => property.name);
        const propertyId = await database.createProperty(databaseId, {
          name: uniqueName(headers[index].trim() || t("Text"), taken),
          type: DatabasePropertyType.Text,
        });
        resolved = resolved.map((item, i) =>
          i === index ? { kind: "property", propertyId } : item
        );
        setMapping(resolved);
      }

      // Choices the file uses that the properties do not have are added.
      const first = buildRows(
        table,
        resolved,
        database.propertiesFor(databaseId),
        lookups()
      );
      for (const [propertyId, names] of Object.entries(first.newChoices)) {
        const property = database
          .propertiesFor(databaseId)
          .find((item) => item.id === propertyId);
        if (!property) {
          continue;
        }
        const choices: DatabasePropertyChoice[] = [
          ...(property.options.choices ?? []),
        ];
        for (const name of names) {
          choices.push(
            createChoice(
              choices,
              name,
              property.type === DatabasePropertyType.Status ? "todo" : undefined
            )
          );
        }
        await database.updateProperty(property, {
          options: { ...property.options, choices },
        });
      }

      const { rows: converted } = buildRows(
        table,
        resolved,
        database.propertiesFor(databaseId),
        lookups()
      );
      const size = DatabaseValidation.maxImportBatch;
      for (let start = 0; start < converted.length; start += size) {
        const batch = converted.slice(start, start + size);
        await client.post("/databaseRows.import", {
          databaseId,
          rows: batch.map((row, i) => ({ ...row, id: rowIds[start + i] })),
        });
        added += batch.length;
        setProgress({ done: added, total: converted.length });
      }
      toast.success(t("{{count}} rows imported", { count: added }));
      dialogs.closeAllModals();
      onImported();
    } catch (err) {
      setError(
        t("{{count}} rows were imported before it stopped", { count: added }) +
          ` ${errToString(err)}`
      );
      setProgress(undefined);
      if (added > 0) {
        onImported();
      }
    }
  };

  const preview = rows.slice(0, 5);

  return (
    <Flex column gap={16}>
      <Columns>
        {headers.map((header, index) => (
          <Column key={index}>
            <ColumnName title={header}>{header || `#${index + 1}`}</ColumnName>
            <InputSelect
              label={header || `#${index + 1}`}
              labelHidden
              disabled={importing}
              value={valueOf(mapping[index] ?? { kind: "skip" })}
              options={options}
              onChange={(value) => choose(index, value)}
            />
          </Column>
        ))}
      </Columns>
      <PreviewScroll>
        <Preview>
          <thead>
            <tr>
              {headers.map((header, index) => (
                <th key={index}>{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {headers.map((_, index) => (
                  <td key={index}>{row[index] ?? ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </Preview>
      </PreviewScroll>
      <Flex align="center" justify="space-between" gap={12}>
        <Note>
          {tooMany
            ? t("A file can hold up to {{max}} rows", {
                max: DatabaseValidation.maxImportRows,
              })
            : progress
              ? `${progress.done} / ${progress.total}`
              : t("{{count}} rows will be added", { count: rows.length })}
        </Note>
        <Button
          type="button"
          disabled={importing || tooMany || rows.length === 0}
          onClick={() => void run()}
        >
          {t("Import")}
        </Button>
      </Flex>
      {error && <ErrorNote role="alert">{error}</ErrorNote>}
    </Flex>
  );
});

const Columns = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
`;

const Column = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: center;
  gap: 12px;
`;

const ColumnName = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  color: ${s("text")};
`;

const PreviewScroll = styled.div`
  overflow-x: auto;
  border: 1px solid ${s("divider")};
  border-radius: 4px;
`;

const Preview = styled.table`
  border-collapse: collapse;
  font-size: 12px;
  color: ${s("textSecondary")};
  width: 100%;

  th,
  td {
    padding: 4px 8px;
    text-align: left;
    white-space: nowrap;
    max-width: 200px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  th {
    font-weight: 500;
    color: ${s("text")};
    border-bottom: 1px solid ${s("divider")};
  }
`;

const Note = styled.span`
  font-size: 13px;
  color: ${s("textTertiary")};
`;

const ErrorNote = styled.p`
  margin: 0;
  font-size: 13px;
  color: ${s("danger")};
`;
