import { quoteFormulaString } from "@shared/utils/formula/tokenizer";

/** The text of an editor after something was inserted, and the caret in it. */
export type FormulaInsertion = {
  /** The new text. */
  text: string;
  /** The offset the caret is put at. */
  caret: number;
};

/**
 * Inserts text at the caret of an editor, replacing what is selected.
 *
 * @param text the text of the editor.
 * @param start the offset the selection starts at.
 * @param end the offset the selection ends at.
 * @param insert the text to insert.
 * @param caretOffset where the caret goes, counted from the start of the
 * inserted text. At the end of it when left out.
 * @returns the new text and the offset of the caret.
 */
export function insertAtCaret(
  text: string,
  start: number,
  end: number,
  insert: string,
  caretOffset?: number
): FormulaInsertion {
  const from = Math.max(0, Math.min(start, end, text.length));
  const to = Math.min(text.length, Math.max(start, end));
  return {
    text: text.slice(0, from) + insert + text.slice(to),
    caret: from + (caretOffset ?? insert.length),
  };
}

/**
 * Writes a call of a function with the caret between the parentheses.
 *
 * @param name the name of the function.
 * @returns the text to insert and the offset of the caret in it.
 */
export function functionSnippet(name: string): {
  insert: string;
  caretOffset: number;
} {
  return { insert: `${name}()`, caretOffset: name.length + 1 };
}

/**
 * Writes a reference to a property, as it is shown in the editor.
 *
 * @param key the name of the property, or its id when the name would read as
 * the title of the row.
 * @returns the reference, such as prop("Price").
 */
export function propertySnippet(key: string): string {
  return `prop(${quoteFormulaString(key)})`;
}
