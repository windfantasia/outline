import { useTheme } from "styled-components";
import type { DatabaseView } from "~/stores/DatabaseStore";
import { useComputed } from "~/hooks/useComputed";
import useStores from "~/hooks/useStores";
import { rowColor, rowColorBackground } from "./rowColors";

/**
 * Returns the background the color rules of a view give to a row. The
 * component that calls this re-renders only when that color changes.
 *
 * @param view the view whose color rules apply, none while there are no views.
 * @param rowId the id of the row document.
 * @returns the background as a color value, or undefined when no rule matches.
 */
export function useRowColorBackground(
  view: DatabaseView | undefined,
  rowId: string
): string | undefined {
  const { database, documents } = useStores();
  const theme = useTheme();
  const color = useComputed(() => {
    const document = documents.get(rowId);
    if (!view || !view.config.colorRules?.length || !document) {
      return undefined;
    }
    return rowColor(view, document, database);
  }, [view, rowId, documents, database]);

  return color ? rowColorBackground(color, theme.isDark) : undefined;
}
