import type {
  DatabaseDateValue,
  DatabasePropertyOptions,
  DatabasePropertyType,
} from "../../types";

/** An error found while reading or converting a formula. */
export type FormulaError = {
  /** What is wrong, in English. */
  message: string;
  /** The zero based offset in the formula the error was found at. */
  position: number;
};

/** The operators that take two operands. */
export type FormulaBinaryOperator =
  | "or"
  | "and"
  | "=="
  | "!="
  | "<"
  | "<="
  | ">"
  | ">="
  | "+"
  | "-"
  | "*"
  | "/"
  | "%"
  | "^";

/** A node of the tree a formula is read into. */
export type FormulaNode =
  | { type: "number"; value: number; position: number }
  | { type: "string"; value: string; position: number }
  | { type: "boolean"; value: boolean; position: number }
  | {
      /** A reference to a property, by name or id, or "title". */
      type: "prop";
      key: string;
      position: number;
    }
  | {
      /**
       * The item a list function is at, or its position, inside the
       * expression a list function calculates for each item.
       */
      type: "variable";
      name: "current" | "index";
      position: number;
    }
  | {
      type: "unary";
      operator: "-" | "not";
      operand: FormulaNode;
      position: number;
    }
  | {
      type: "binary";
      operator: FormulaBinaryOperator;
      left: FormulaNode;
      right: FormulaNode;
      position: number;
    }
  | {
      type: "call";
      /**
       * The name of the function as written. A method call, such as
       * x.map(...), is the call of the function with x as first argument. The
       * method x.prop("id") is a call of prop with two arguments, which reads
       * a property of the related row x.
       */
      name: string;
      args: FormulaNode[];
      position: number;
    };

/**
 * A value a formula reads, which is the value of a property converted by
 * toFormulaInput. An error is the failed result of another formula, which
 * makes every formula that reads it fail.
 */
export type FormulaInput =
  | { kind: "number"; value: number }
  | { kind: "text"; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "date"; value: DatabaseDateValue }
  | { kind: "error"; message: string }
  | {
      /**
       * The values of a property that holds many, such as people, choices of
       * a multi-select, related rows or the original values of a rollup.
       */
      kind: "list";
      items: FormulaInput[];
      /** The list as text, used where the list is read as text. */
      text: string;
    }
  | {
      /** A related row, whose properties are read with prop(). */
      kind: "row";
      id: string;
      title: string;
    }
  | { kind: "empty" };

/** What evaluateFormula needs to read values and tell the time. */
export type FormulaContext = {
  /**
   * Gives the value of a property of the row.
   *
   * @param key the name or id written in prop(), or "title".
   * @returns the value, empty when the row has none.
   */
  getValue: (key: string) => FormulaInput;
  /**
   * Gives the value of a property of a related row, as read by
   * current.prop("id"). Related rows read as empty when unset.
   *
   * @param rowId the id of the related row.
   * @param key the id of a property of the database of the related row, or
   * "title".
   * @returns the value, empty when the row or property is not known.
   */
  getRelatedValue?: (rowId: string, key: string) => FormulaInput;
  /** The current time, as now() and today() read it. */
  now: Date;
  /** The IANA time zone dates are read in, UTC when unset or not valid. */
  timeZone?: string;
};

/** The type of the result of a formula, as far as it is known beforehand. */
export type FormulaResultType =
  | "number"
  | "text"
  | "boolean"
  | "date"
  | "unknown";

/** The part of a property that formulas need to find and read it. */
export type FormulaProperty = {
  /** The id of the property. */
  id: string;
  /** The name of the property. */
  name: string;
  /** The type of the property. */
  type: DatabasePropertyType;
  /** The options of the property. */
  options?: DatabasePropertyOptions | null;
};
