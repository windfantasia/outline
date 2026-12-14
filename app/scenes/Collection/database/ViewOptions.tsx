import { MoreIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import {
  DatabasePropertyType,
  DatabaseViewType,
  type DatabaseViewConfig,
} from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { InputSelect, type Option } from "~/components/InputSelect";
import Switch from "~/components/Switch";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";
import { ToolbarButton } from "./common";
import { isGroupable } from "./tableGroups";
import type { Zoom } from "./timelineScale";

/** The value standing for no property in a select. */
const none = "none";

type Props = {
  /** The view the options are of. */
  view: DatabaseView;
  /** The properties of the collection. */
  properties: DatabaseProperty[];
  /** Whether the user may only look at the options. */
  readOnly: boolean;
  /** Called with the part of the view configuration that changed. */
  onChange: (config: DatabaseViewConfig) => void;
};

/**
 * A "⋯" button that opens the options of the layout of a view: what the board
 * is grouped by, the date property of a calendar and timeline, the timeline
 * color, the property it is grouped by, dependencies, auto shift and zoom, the card preview and size of a
 * gallery, and the sub-items and grouping of a table, and how pages are
 * opened from rows.
 */
export function ViewOptions({ view, properties, readOnly, onChange }: Props) {
  const { t } = useTranslation();
  const { config } = view;

  const choiceProperties = properties.filter((property) =>
    DatabasePropertyHelper.isSingleChoice(property.type)
  );
  const groupProperties = properties.filter((property) =>
    isGroupable(property.type)
  );
  const dateProperties = properties.filter(
    (property) => property.type === DatabasePropertyType.Date
  );
  const relationProperties = properties.filter(
    (property) => property.type === DatabasePropertyType.Relation
  );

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
    { type: "item", label: t("None"), value: "none" },
  ];

  const cardSizeOptions: Option[] = [
    { type: "item", label: t("Small"), value: "small" },
    { type: "item", label: t("Medium"), value: "medium" },
    { type: "item", label: t("Large"), value: "large" },
  ];

  const zoomOptions: Option[] = [
    { type: "item", label: t("Day"), value: "day" },
    { type: "item", label: t("Week"), value: "week" },
    { type: "item", label: t("Month"), value: "month" },
    { type: "item", label: t("Quarter"), value: "quarter" },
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
      content = field(
        t("Group by"),
        config.groupByPropertyId ?? choiceProperties[0]?.id,
        choiceProperties,
        false,
        (id) => onChange({ groupByPropertyId: id })
      );
      break;
    case DatabaseViewType.List:
      break;
    case DatabaseViewType.Gallery:
      content = (
        <>
          <Field>
            <InputSelect
              label={t("Card preview")}
              disabled={readOnly}
              value={config.gallery?.preview ?? "content"}
              options={previewOptions}
              onChange={(preview) =>
                onChange({
                  gallery: {
                    ...config.gallery,
                    preview: preview as "content" | "none",
                  },
                })
              }
            />
          </Field>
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
            <InputSelect
              label={t("Zoom")}
              disabled={readOnly}
              value={config.timeline?.zoom ?? "week"}
              options={zoomOptions}
              onChange={(zoom) =>
                onChange({
                  timeline: { ...config.timeline, zoom: zoom as Zoom },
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

  return (
    <Popover>
      <PopoverTrigger>
        <ToolbarButton type="button" aria-label={t("View options")}>
          <MoreIcon size={20} />
        </ToolbarButton>
      </PopoverTrigger>
      <PopoverContent width={260} align="end" aria-label={t("View options")}>
        {content}
        <Field>
          <InputSelect
            label={t("Open pages in")}
            disabled={readOnly}
            value={config.openIn ?? "side"}
            options={openInOptions}
            onChange={(openIn) =>
              onChange({ openIn: openIn as DatabaseViewConfig["openIn"] })
            }
          />
        </Field>
      </PopoverContent>
    </Popover>
  );
}

const Field = styled.div`
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
`;
