import type { FormulaError } from "./types";

/** A piece of a formula. */
export type FormulaToken =
  | { type: "number"; value: number; start: number; end: number }
  | { type: "string"; value: string; start: number; end: number }
  | { type: "ident"; value: string; start: number; end: number }
  | { type: "operator"; value: string; start: number; end: number }
  | { type: "paren"; value: "(" | ")"; start: number; end: number }
  | { type: "comma"; value: ","; start: number; end: number }
  | { type: "dot"; value: "."; start: number; end: number }
  | { type: "eof"; value: ""; start: number; end: number };

const identStart = /[\p{L}_]/u;
const identPart = /[\p{L}\p{N}_]/u;
const digit = /[0-9]/;
const whitespace = /\s/;

const twoCharOperators = new Set(["==", "!=", "<=", ">=", "&&", "||"]);
const oneCharOperators = new Set(["+", "-", "*", "/", "%", "^", "<", ">", "!"]);

/**
 * Splits a formula into tokens. Whitespace is skipped.
 *
 * @param source the formula.
 * @returns the tokens ending with an eof token, or the first error found.
 */
export function tokenize(
  source: string
): { tokens: FormulaToken[] } | { error: FormulaError } {
  const tokens: FormulaToken[] = [];
  let i = 0;
  const fail = (message: string, position: number) => ({
    error: { message, position },
  });

  while (i < source.length) {
    const char = source[i];
    if (whitespace.test(char)) {
      i++;
      continue;
    }

    if (digit.test(char)) {
      const start = i;
      while (i < source.length && digit.test(source[i])) {
        i++;
      }
      if (source[i] === "." && digit.test(source[i + 1] ?? "")) {
        i++;
        while (i < source.length && digit.test(source[i])) {
          i++;
        }
      }
      if (i < source.length && identStart.test(source[i])) {
        return fail("Invalid number", start);
      }
      const value = Number(source.slice(start, i));
      if (!Number.isFinite(value)) {
        return fail("Invalid number", start);
      }
      tokens.push({ type: "number", value, start, end: i });
      continue;
    }

    if (char === '"') {
      const start = i;
      i++;
      let value = "";
      let closed = false;
      while (i < source.length) {
        const current = source[i];
        if (current === "\\") {
          const next = source[i + 1];
          if (next === '"' || next === "\\") {
            value += next;
            i += 2;
            continue;
          }
          return fail("Invalid escape sequence in string", i);
        }
        if (current === '"') {
          closed = true;
          i++;
          break;
        }
        value += current;
        i++;
      }
      if (!closed) {
        return fail("Unterminated string", start);
      }
      tokens.push({ type: "string", value, start, end: i });
      continue;
    }

    if (identStart.test(char)) {
      const start = i;
      while (i < source.length && identPart.test(source[i])) {
        i++;
      }
      tokens.push({
        type: "ident",
        value: source.slice(start, i),
        start,
        end: i,
      });
      continue;
    }

    if (char === "(" || char === ")") {
      tokens.push({ type: "paren", value: char, start: i, end: i + 1 });
      i++;
      continue;
    }

    if (char === ",") {
      tokens.push({ type: "comma", value: ",", start: i, end: i + 1 });
      i++;
      continue;
    }

    // A dot calls a function as a method, as in prop("Tags").length().
    if (char === ".") {
      tokens.push({ type: "dot", value: ".", start: i, end: i + 1 });
      i++;
      continue;
    }

    const pair = source.slice(i, i + 2);
    if (twoCharOperators.has(pair)) {
      tokens.push({ type: "operator", value: pair, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    if (oneCharOperators.has(char)) {
      tokens.push({ type: "operator", value: char, start: i, end: i + 1 });
      i++;
      continue;
    }

    return fail(`Unexpected character "${char}"`, i);
  }

  tokens.push({
    type: "eof",
    value: "",
    start: source.length,
    end: source.length,
  });
  return { tokens };
}

/**
 * Writes text as a string literal of a formula.
 *
 * @param text the text.
 * @returns the text in double quotes with quotes and backslashes escaped.
 */
export function quoteFormulaString(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
