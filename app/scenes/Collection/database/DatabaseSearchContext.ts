import { createContext, useContext } from "react";

/**
 * The text rows are searched for, shared by the views of a database. It is
 * not saved and stays when another view is shown. An empty text matches all
 * rows.
 */
export const DatabaseSearchContext = createContext<string>("");

/** @returns the text rows are searched for, empty when there is no search. */
export function useDatabaseSearch(): string {
  return useContext(DatabaseSearchContext);
}
