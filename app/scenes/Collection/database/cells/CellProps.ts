import type { DatabasePropertyValue } from "@shared/types";
import type { DatabaseProperty } from "~/stores/DatabaseStore";

/** What every kind of cell is given. */
export type CellProps = {
  /** The property the value belongs to. */
  property: DatabaseProperty;
  /** The current value, undefined when the document has none. */
  value: DatabasePropertyValue | undefined;
  /** The document the value belongs to, left out of relation choices. */
  documentId?: string;
  /** Whether the value can be edited. */
  readOnly?: boolean;
  /** Whether to show a short summary, as on cards, instead of the full value. */
  compact?: boolean;
  /** Called with the new value, or null to clear it. */
  onChange: (value: DatabasePropertyValue | null) => void;
};
