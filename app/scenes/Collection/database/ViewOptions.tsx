import {
  BackIcon,
  EditIcon,
  ExportIcon,
  ImportIcon,
  MoreIcon,
  PaletteIcon,
  SubscribeIcon,
} from "outline-icons";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseColorRule,
  type DatabaseFilterItem,
  type DatabaseSort,
  type DatabaseViewConfig,
} from "@shared/types";
import {
  DatabasePropertyHelper,
  DatabaseValidation,
} from "@shared/utils/DatabasePropertyHelper";
import { decodeCsv, parseCsv } from "@shared/utils/csv";
import { InputSelect, type Option } from "~/components/InputSelect";
import NudeButton from "~/components/NudeButton";
import Switch from "~/components/Switch";
import {
  MenuButton,
  MenuIconWrapper,
  MenuLabel,
} from "~/components/primitives/components/Menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";
import { client } from "~/utils/ApiClient";
import { download } from "~/utils/download";
import { CalendarFeedDialog } from "./CalendarFeedDialog";
import { ChartOptions } from "./ChartOptions";
import { ColorRulesEditor } from "./ColorRulesEditor";
import { CsvImportDialog } from "./CsvImportDialog";
import { ToolbarButton, showError } from "./common";
import { PropertiesEditor } from "./PropertiesEditor";
import { selfRelationProperties } from "./rollup";
import { setPropertyVisible } from "./tableColumns";
import { isGroupable } from "./tableGroups";
import { viewProperties } from "./viewProperties";

/** The type of an Excel workbook, as the file of an export is made. */
const xlsxType =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The largest CSV or Excel file that is imported, in bytes. */
const maxCsvBytes = 5 * 1024 * 1024;

/** The value standing for no property in a select. */
const none = "none";

/** The rules of a view that has none, one list so that it stays equal. */
const noRules: DatabaseColorRule[] = [];

type Props = {
  /** The view the options are of. */
  view: DatabaseView;
  /** The properties of the database. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the options. */
  readOnly: boolean;
  /** The filters of the view that are complete enough to apply. */
  filters: DatabaseFilterItem[];
  /** How the top level filters are combined, "and" when unset. */
  filterOperator?: "and" | "or";
  /** The sorts of the view. */
  sorts: DatabaseSort[];
  /** Called when rows have been imported, to load the view again. */
  onImported: () => void;
  /** Called with the part of the view configuration that changed. */
  onChange: (config: DatabaseViewConfig) => void;
};

/**
 * A "⋯" button that opens the options of the layout of a view: what the board
 * is grouped by, the date property of a calendar and timeline, the timeline
 * color, the property it is grouped by, dependencies, auto shift and whether
 * its table is shown, the card preview and size of a gallery, and the sub-items and grouping of a table, and how pages are
 * opened from rows. The properties of the database are edited here as well.
 */
export function ViewOptions({
  view,
  properties,
  readOnly,
  filters,
  filterOperator,
  sorts,
  onChange,
  onImported,
}: Props) {
  const { t } = useTranslation();
  const { dialogs, database } = useStores();
  const [open, setOpen] = useState(false);
  // The page of the popover that edits the properties, or one of them.
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [editingId, setEditingId] = useState<string>();
  // The page of the popover that edits the colors of rows.
  const [colorsOpen, setColorsOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const { config } = view;

  const choiceProperties = properties.filter((property) =>
    DatabasePropertyHelper.isSingleChoice(property.type)
  );
  const groupProperties = properties.filter((property) =>
    isGroupable(property.type)
  );
  const fileProperties = properties.filter(
    (property) => property.type === DatabasePropertyType.File
  );
  const boardGroupId = config.groupByPropertyId ?? choiceProperties[0]?.id;
  const subGroupProperties = choiceProperties.filter(
    (property) => property.id !== boardGroupId
  );
  const dateProperties = properties.filter(
    (property) => property.type === DatabasePropertyType.Date
  );
  const relationProperties = selfRelationProperties(properties);

  const propertyOptions = (
    list: DatabaseProperty[],
    optional: boolean
  ): Option[] => [
    ...(optional
      ? [{ type: "item", label: "—", value: none } satisfies Option]
      : []),
    ...list.map((property): Option => ({
      type: "item",
      label: property.name,
      value: property.id,
    })),
  ];

  const field = (
    label: string,
    value: string | undefined,
    list: DatabaseProperty[],
    optional: boolean,
    onSelect: (id: string | undefined) => void
  ) => (
    <Field>
      <InputSelect
        label={label}
        disabled={readOnly || list.length === 0}
        value={value}
        options={propertyOptions(list, optional)}
        onChange={(id) => onSelect(id === none ? undefined : id)}
      />
    </Field>
  );

  const openInOptions: Option[] = [
    { type: "item", label: t("Side peek"), value: "side" },
    { type: "item", label: t("Center peek"), value: "center" },
    { type: "item", label: t("Full page"), value: "full" },
  ];

  const previewOptions: Option[] = [
    { type: "item", label: t("Page content"), value: "content" },
    { type: "item", label: t("Files"), value: "files" },
    { type: "item", label: t("None"), value: "none" },
  ];
  const preview = config.gallery?.preview ?? "content";

  const cardSizeOptions: Option[] = [
    { type: "item", label: t("Small"), value: "small" },
    { type: "item", label: t("Medium"), value: "medium" },
    { type: "item", label: t("Large"), value: "large" },
  ];

  const dateField = field(
    t("Date"),
    config.datePropertyId ?? dateProperties[0]?.id,
    dateProperties,
    false,
    (id) => onChange({ datePropertyId: id })
  );

  let content = null;
  switch (view.type) {
    case DatabaseViewType.Board:
      content = (
        <>
          {field(t("Group by"), boardGroupId, choiceProperties, false, (id) =>
            onChange({ groupByPropertyId: id })
          )}
          {field(
            t("Sub-group"),
            subGroupProperties.some(
              (property) => property.id === config.board?.subGroupPropertyId
            )
              ? config.board?.subGroupPropertyId
              : none,
            subGroupProperties,
            true,
            (id) =>
              onChange({ board: { ...config.board, subGroupPropertyId: id } })
          )}
          <Field>
            <Switch
              label={t("Hide empty groups")}
              checked={config.board?.hideEmptyGroups === true}
              disabled={readOnly}
              onChange={(checked) =>
                onChange({
                  board: { ...config.board, hideEmptyGroups: checked },
                })
              }
            />
          </Field>
        </>
      );
      break;
    case DatabaseViewType.List:
    case DatabaseViewType.Form:
      break;
    case DatabaseViewType.Chart:
      content = (
        <ChartOptions
          view={view}
          databaseId={view.databaseId}
          properties={properties}
          readOnly={readOnly}
          onChange={onChange}
        />
      );
      break;
    case DatabaseViewType.Gallery:
      content = (
        <>
          <Field>
            <InputSelect
              label={t("Card preview")}
              disabled={readOnly}
              value={preview}
              options={previewOptions}
              onChange={(next) =>
                onChange({
                  gallery: {
                    ...config.gallery,
                    preview: next as "content" | "files" | "none",
                    previewPropertyId:
                      next === "files"
                        ? (config.gallery?.previewPropertyId ??
                          fileProperties[0]?.id)
                        : config.gallery?.previewPropertyId,
                  },
                })
              }
            />
          </Field>
          {preview === "files" &&
            field(
              t("File property"),
              fileProperties.some(
                (property) => property.id === config.gallery?.previewPropertyId
              )
                ? config.gallery?.previewPropertyId
                : fileProperties[0]?.id,
              fileProperties,
              false,
              (id) =>
                onChange({
                  gallery: { ...config.gallery, previewPropertyId: id },
                })
            )}
          <Field>
            <InputSelect
              label={t("Card size")}
              disabled={readOnly}
              value={config.gallery?.cardSize ?? "medium"}
              options={cardSizeOptions}
              onChange={(cardSize) =>
                onChange({
                  gallery: {
                    ...config.gallery,
                    cardSize: cardSize as "small" | "medium" | "large",
                  },
                })
              }
            />
          </Field>
        </>
      );
      break;
    case DatabaseViewType.Calendar:
      content = dateField;
      break;
    case DatabaseViewType.Timeline:
      content = (
        <>
          {dateField}
          {field(
            t("Color"),
            config.groupByPropertyId ?? none,
            choiceProperties,
            true,
            (id) => onChange({ groupByPropertyId: id })
          )}
          {field(
            t("Group by"),
            choiceProperties.some(
              (property) => property.id === config.timeline?.sectionPropertyId
            )
              ? config.timeline?.sectionPropertyId
              : none,
            choiceProperties,
            true,
            (id) =>
              onChange({
                timeline: { ...config.timeline, sectionPropertyId: id },
              })
          )}
          {field(
            t("Dependencies"),
            config.timeline?.dependencyPropertyId ?? none,
            relationProperties,
            true,
            (id) =>
              onChange({
                timeline: { ...config.timeline, dependencyPropertyId: id },
              })
          )}
          {config.timeline?.dependencyPropertyId && (
            <Field>
              <Switch
                label={t("Auto shift")}
                checked={config.timeline.autoShift === true}
                disabled={readOnly}
                onChange={(checked) =>
                  onChange({
                    timeline: { ...config.timeline, autoShift: checked },
                  })
                }
              />
            </Field>
          )}
          <Field>
            <Switch
              label={t("Show table")}
              checked={config.timeline?.showTable !== false}
              disabled={readOnly}
              onChange={(checked) =>
                onChange({
                  timeline: { ...config.timeline, showTable: checked },
                })
              }
            />
          </Field>
        </>
      );
      break;
    default:
      content = (
        <>
          <Field>
            <Switch
              label={t("Sub-items")}
              checked={config.subItems === true}
              disabled={readOnly}
              onChange={(checked) => onChange({ subItems: checked })}
            />
          </Field>
          {field(
            t("Group by"),
            groupProperties.some(
              (property) => property.id === config.groupByPropertyId
            )
              ? config.groupByPropertyId
              : none,
            groupProperties,
            true,
            (id) => onChange({ groupByPropertyId: id })
          )}
        </>
      );
  }

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setPropertiesOpen(false);
      setEditingId(undefined);
      setColorsOpen(false);
    }
    setOpen(next);
  };

  const handlePropertyCreated = (id: string) => {
    // A view with a list of properties shows the new one as well.
    if (config.visiblePropertyIds) {
      onChange({
        visiblePropertyIds: setPropertyVisible(
          properties,
          config.visiblePropertyIds,
          id,
          true
        ),
      });
    }
    setEditingId(id);
  };

  const handleExport = async (format: "csv" | "xlsx") => {
    setOpen(false);
    const shown =
      view.type === DatabaseViewType.Calendar ||
      view.type === DatabaseViewType.Timeline ||
      view.type === DatabaseViewType.Chart ||
      view.type === DatabaseViewType.Form
        ? properties
        : viewProperties(properties, view.type, config.visiblePropertyIds);
    try {
      const res = await client.post("/databaseRows.export", {
        databaseId: view.databaseId,
        filters,
        filterOperator,
        sorts,
        propertyIds: shown.map((property) => property.id),
        ...(format === "xlsx" ? { format } : {}),
      });
      if (format === "xlsx") {
        const bytes = Uint8Array.from(atob(res.data.xlsx), (char) =>
          char.charCodeAt(0)
        );
        download(
          new Blob([bytes], { type: xlsxType }),
          res.data.fileName,
          xlsxType
        );
      } else {
        download(res.data.csv, res.data.fileName, "text/csv;charset=utf-8");
      }
      if (res.data.truncated) {
        toast.info(
          t("Only the first {{count}} rows were exported", {
            count: DatabaseValidation.maxExportRows,
          })
        );
      }
    } catch (err) {
      showError(err);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    if (file.size > maxCsvBytes) {
      toast.error(t("The file is larger than {{size}}", { size: "5 MB" }));
      return;
    }
    try {
      const isExcel = file.name.toLowerCase().endsWith(".xlsx");
      // Excel files are read by the server, which returns the cells like a CSV file.
      const table = isExcel
        ? await database.parseSpreadsheet(view.databaseId, file)
        : parseCsv(decodeCsv(await file.arrayBuffer()));
      if (table.length === 0 || table[0].every((cell) => cell.trim() === "")) {
        toast.error(t("The file has no rows"));
        return;
      }
      setOpen(false);
      dialogs.openModal({
        title: t("Merge with CSV or Excel"),
        content: (
          <CsvImportDialog
            databaseId={view.databaseId}
            table={table}
            onImported={onImported}
          />
        ),
      });
    } catch (err) {
      showError(err);
    }
  };

  const handleOpenSubscription = () => {
    setOpen(false);
    dialogs.openModal({
      title: t("Calendar subscription"),
      content: <CalendarFeedDialog viewId={view.id} />,
    });
  };

  const hasRows =
    view.type !== DatabaseViewType.Chart && view.type !== DatabaseViewType.Form;
  const canSubscribe =
    view.type === DatabaseViewType.Calendar ||
    view.type === DatabaseViewType.Timeline;

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger>
        <ToolbarButton type="button" aria-label={t("View options")}>
          <MoreIcon size={20} />
        </ToolbarButton>
      </PopoverTrigger>
      <PopoverContent width={260} align="end" aria-label={t("View options")}>
        {colorsOpen ? (
          <>
            <Header>
              <NudeButton
                size={24}
                aria-label={t("Back")}
                onClick={() => setColorsOpen(false)}
              >
                <BackIcon size={20} />
              </NudeButton>
              <span>{t("Conditional color")}</span>
            </Header>
            <ColorRulesEditor
              databaseId={view.databaseId}
              rules={config.colorRules ?? noRules}
              readOnly={readOnly}
              onChange={(colorRules) => onChange({ colorRules })}
            />
          </>
        ) : propertiesOpen && !readOnly ? (
          <PropertiesEditor
            databaseId={view.databaseId}
            properties={properties}
            editingId={editingId}
            onEdit={setEditingId}
            onCreated={handlePropertyCreated}
            onBack={() => setPropertiesOpen(false)}
            onClose={() => setOpen(false)}
          />
        ) : (
          <>
            {!readOnly && (
              <>
                {content}
                {hasRows && (
                  <>
                    <Field>
                      <InputSelect
                        label={t("Open pages in")}
                        value={config.openIn ?? "side"}
                        options={openInOptions}
                        onChange={(openIn) =>
                          onChange({
                            openIn: openIn as DatabaseViewConfig["openIn"],
                          })
                        }
                      />
                    </Field>
                    <MenuButton
                      type="button"
                      onClick={() => setColorsOpen(true)}
                    >
                      <MenuIconWrapper aria-hidden>
                        <PaletteIcon size={20} />
                      </MenuIconWrapper>
                      <MenuLabel>{t("Conditional color")}</MenuLabel>
                    </MenuButton>
                  </>
                )}
                <MenuButton
                  type="button"
                  onClick={() => setPropertiesOpen(true)}
                >
                  <MenuIconWrapper aria-hidden>
                    <EditIcon size={20} />
                  </MenuIconWrapper>
                  <MenuLabel>{t("Edit properties")}</MenuLabel>
                </MenuButton>
              </>
            )}
            {canSubscribe && (
              <MenuButton type="button" onClick={handleOpenSubscription}>
                <MenuIconWrapper aria-hidden>
                  <SubscribeIcon size={20} />
                </MenuIconWrapper>
                <MenuLabel>{t("Calendar subscription")}</MenuLabel>
              </MenuButton>
            )}
            <MenuButton type="button" onClick={() => void handleExport("csv")}>
              <MenuIconWrapper aria-hidden>
                <ExportIcon size={20} />
              </MenuIconWrapper>
              <MenuLabel>{t("Export CSV")}</MenuLabel>
            </MenuButton>
            <MenuButton type="button" onClick={() => void handleExport("xlsx")}>
              <MenuIconWrapper aria-hidden>
                <ExportIcon size={20} />
              </MenuIconWrapper>
              <MenuLabel>{t("Export as Excel")}</MenuLabel>
            </MenuButton>
            {!readOnly && (
              <>
                <MenuButton
                  type="button"
                  onClick={() => fileInput.current?.click()}
                >
                  <MenuIconWrapper aria-hidden>
                    <ImportIcon size={20} />
                  </MenuIconWrapper>
                  <MenuLabel>{t("Merge with CSV or Excel")}</MenuLabel>
                </MenuButton>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".csv,.xlsx,text/csv"
                  hidden
                  onChange={(ev) => {
                    const file = ev.target.files?.[0];
                    ev.target.value = "";
                    void handleFile(file);
                  }}
                />
              </>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

const Header = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 4px;
  font-size: 14px;
  font-weight: 500;
  color: ${s("text")};
`;

const Field = styled.div`
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
`;
