import { toast } from "sonner";
import styled from "styled-components";
import { breakpoints, s } from "@shared/styles";
import type { DatabaseFilterItem, DatabaseSort } from "@shared/types";
import type Collection from "~/models/Collection";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";

/** What every kind of database view is given to display. */
export type ViewProps = {
  /** The collection the rows belong to. */
  collection: Collection;
  /** The view being displayed. */
  view: DatabaseView;
  /** The properties of the collection, in display order. */
  properties: DatabaseProperty[];
  /** The filters of the view that are complete enough to apply. */
  filters: DatabaseFilterItem[];
  /** How the top level filters are combined, "and" when unset. */
  filterOperator?: "and" | "or";
  /** The sorts of the view. */
  sorts: DatabaseSort[];
};

/** The media query that matches the narrow screens of phones. */
export const mobileQuery = `@media (max-width: ${breakpoints.tablet - 1}px)`;

/** Reports a failed request to the user. */
export const showError = (err: unknown) => {
  toast.error(err instanceof Error ? err.message : String(err));
};

export const Select = styled.select`
  border: 1px solid ${s("inputBorder")};
  border-radius: 4px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 13px;
  padding: 3px 6px;
  max-width: 180px;
`;

export const TextButton = styled.button`
  border: 0;
  padding: 4px 6px;
  border-radius: 4px;
  background: transparent;
  color: ${s("textTertiary")};
  font-size: 13px;
  white-space: nowrap;
  cursor: var(--pointer);

  &:hover {
    color: ${s("text")};
    background: ${s("backgroundSecondary")};
  }
`;

export const HeaderButton = styled.button`
  border: 0;
  padding: 0 4px;
  background: none;
  color: ${s("textTertiary")};
  font-size: 15px;
  line-height: 1;
  cursor: var(--pointer);
  opacity: 0.6;

  &:hover {
    opacity: 1;
    color: ${s("danger")};
  }
`;

export const Message = styled.p`
  margin: 16px 8px;
  color: ${s("textTertiary")};
  font-size: 14px;
`;

/** A button of the toolbar of a database, highlighted while it has an effect. */
export const ToolbarButton = styled.button<{ $active?: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  padding: 4px 8px;
  border-radius: 4px;
  background: ${(props) =>
    props.$active ? s("backgroundSecondary") : "transparent"};
  color: ${(props) => (props.$active ? s("accent") : s("textTertiary"))};
  font-size: 13px;
  white-space: nowrap;
  cursor: var(--pointer);

  &:hover,
  &[data-state="open"] {
    color: ${(props) => (props.$active ? s("accent") : s("text"))};
    background: ${s("backgroundSecondary")};
  }
`;
