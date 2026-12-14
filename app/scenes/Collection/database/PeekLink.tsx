import type { MouseEvent } from "react";
import type { LinkProps } from "react-router-dom";
import { Link } from "react-router-dom";
import { isPlainClick, useRowPeek } from "./RowPeekContext";

type Props = LinkProps & {
  /** The id of the document of the row the link opens. */
  rowId: string;
  /** The ids of the rows in the order the view shows them. */
  rowIds?: string[];
};

/**
 * A link to the page of a row that opens the row as the view is set to open
 * pages when clicked. A click with a modifier key or of another button follows
 * the link to the page of the document.
 */
export function PeekLink({ rowId, rowIds, onClick, ...rest }: Props) {
  const { openRow, embedded } = useRowPeek();

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (!isPlainClick(event)) {
      return;
    }
    event.preventDefault();
    openRow(rowId, rowIds);
  };

  return (
    <Link
      {...rest}
      target={embedded ? "_top" : rest.target}
      onClick={handleClick}
    />
  );
}
