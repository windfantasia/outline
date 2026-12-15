import { observer } from "mobx-react";
import { DatabaseIcon, DocumentIcon } from "outline-icons";
import Icon from "@shared/components/Icon";
import useStores from "~/hooks/useStores";
import type { SearchIndexDocument } from "./SearchIndex";

interface Props {
  /** The matched document to show an icon for. */
  document: SearchIndexDocument;
  /** Icon size, applied by the command bar when rendering the action. */
  size?: number;
}

/**
 * Displays the icon for a document in the command bar, falling back to a
 * generic document or database icon when it has none of its own.
 */
export const SearchResultIcon = observer(function SearchResultIcon({
  document,
  size,
}: Props) {
  const { database } = useStores();

  if (!document.icon) {
    return database.isDatabase(document.id) ? (
      <DatabaseIcon size={size} />
    ) : (
      <DocumentIcon size={size} />
    );
  }

  return (
    <Icon
      value={document.icon}
      initial={document.title}
      color={document.color ?? undefined}
      size={size}
    />
  );
});
